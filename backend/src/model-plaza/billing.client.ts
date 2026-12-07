import { createHash, createHmac } from 'node:crypto';
import { httpRequest, TransportError } from '../http/transport';
import { BusinessException } from '../common/business.exception';
import { ErrorCode } from '../common/error-code';

export type VolcBillingCredential = {
  accessKey: string;
  secretKey: string;
  region: string;
  action: string;
  version: string;
};

export type VolcBillRow = {
  product: string;
  tool: string;
  unit: string;
  quantity: number;
  amountRmb: number;
  raw: Record<string, unknown>;
};

const HOST = 'billing.volcengineapi.com';
const SERVICE = 'billing';

function sha256Hex(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

function hmac(key: Buffer | string, value: string): Buffer {
  return createHmac('sha256', key).update(value).digest();
}

function objectOf(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function pick(row: Record<string, unknown>, keys: string[]): unknown {
  for (const key of keys) {
    const value = row[key];
    if (value !== undefined && value !== null && value !== '') return value;
  }
  return undefined;
}

function num(value: unknown): number {
  const n = typeof value === 'number' ? value : Number(value ?? 0);
  return Number.isFinite(n) ? n : 0;
}

function str(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

/** 火山 RPC 签名（HMAC-SHA256 v4），用于 Billing OpenAPI。 */
export async function queryVolcengineBill(
  credential: VolcBillingCredential,
  period: string,
): Promise<VolcBillRow[]> {
  if (!credential.accessKey || !credential.secretKey) {
    throw new BusinessException(
      ErrorCode.BAD_REQUEST,
      '未配置火山账单 AK/SK，自动对账未启用',
    );
  }
  const month = period.slice(0, 7);
  const now = new Date();
  const xDate = now
    .toISOString()
    .replace(/[-:]/g, '')
    .replace(/\.\d{3}Z$/, 'Z');
  const date = xDate.slice(0, 8);
  const query = new URLSearchParams({
    Action: credential.action,
    Version: credential.version,
  }).toString();
  const body = new URLSearchParams({
    BillPeriod: month,
    Limit: '100',
    Offset: '0',
  }).toString();
  const payloadHash = sha256Hex(body);
  const canonicalHeaders = [
    'content-type:application/x-www-form-urlencoded',
    `host:${HOST}`,
    `x-content-sha256:${payloadHash}`,
    `x-date:${xDate}`,
    '',
  ].join('\n');
  const signedHeaders = 'content-type;host;x-content-sha256;x-date';
  const canonicalRequest = [
    'POST',
    '/',
    query,
    canonicalHeaders,
    signedHeaders,
    payloadHash,
  ].join('\n');
  const credentialScope = `${date}/${credential.region}/${SERVICE}/request`;
  const stringToSign = [
    'HMAC-SHA256',
    xDate,
    credentialScope,
    sha256Hex(canonicalRequest),
  ].join('\n');
  const kDate = hmac(credential.secretKey, date);
  const kRegion = hmac(kDate, credential.region);
  const kService = hmac(kRegion, SERVICE);
  const kSigning = hmac(kService, 'request');
  const signature = createHmac('sha256', kSigning)
    .update(stringToSign)
    .digest('hex');
  const authorization = `HMAC-SHA256 Credential=${credential.accessKey}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;
  let response;
  try {
    response = await httpRequest<string>(`https://${HOST}/?${query}`, {
      method: 'POST',
      headers: {
        Authorization: authorization,
        'Content-Type': 'application/x-www-form-urlencoded',
        'X-Date': xDate,
        'X-Content-Sha256': payloadHash,
        Host: HOST,
      },
      body,
      timeoutMs: 30_000,
      readAs: 'text',
      operation: 'model-plaza:billing',
    });
  } catch (error) {
    if (error instanceof TransportError) {
      throw new BusinessException(
        ErrorCode.SERVICE_UNAVAILABLE,
        '火山账单接口不可达或超时',
      );
    }
    throw error;
  }
  if (!response.ok) {
    throw new BusinessException(
      ErrorCode.SERVICE_UNAVAILABLE,
      `火山账单接口返回 HTTP ${response.status}`,
    );
  }
  let payload: Record<string, unknown>;
  try {
    payload = JSON.parse(response.data) as Record<string, unknown>;
  } catch {
    throw new BusinessException(
      ErrorCode.SERVICE_UNAVAILABLE,
      '火山账单接口返回的不是合法 JSON',
    );
  }
  const meta = objectOf(payload.ResponseMetadata);
  if (meta.Error) {
    const error = objectOf(meta.Error);
    throw new BusinessException(
      ErrorCode.SERVICE_UNAVAILABLE,
      `火山账单接口失败：${str(error.Message) || str(error.Code) || '未知错误'}`,
    );
  }
  const result = objectOf(payload.Result || payload.result);
  const lists = [
    result.BillOverviewList,
    result.BillDetailList,
    result.BillList,
    result.List,
    result.Items,
  ];
  const rows: Record<string, unknown>[] = [];
  for (const list of lists) {
    if (Array.isArray(list)) rows.push(...list.map((item) => objectOf(item)));
  }
  return rows.map((row) => ({
    product:
      str(
        pick(row, ['Product', 'ProductName', 'BillProduct', 'CommodityName']),
      ) || '未识别产品',
    tool:
      str(pick(row, ['BillItem', 'ItemName', 'SubProduct', 'InstanceName'])) ||
      '',
    unit: str(pick(row, ['Unit', 'BillingUnit', 'UsageUnit'])) || '',
    quantity: num(pick(row, ['Usage', 'Quantity', 'Count', 'AmountUsage'])),
    amountRmb: num(
      pick(row, ['PayableAmount', 'BillAmount', 'Amount', 'RealAmount']),
    ),
    raw: row,
  }));
}
