import { lookup } from 'node:dns/promises';
import type { LookupAddress } from 'node:dns';
import { INSIGHT_AGENT_SKILLS } from '@enterprise/contracts';
import { aiJson } from '../ai/ai-gateway';
import type { CurrentUser } from '../auth/current-user';
import { LIST_ALL_LIMIT, text } from '../common/api';
import { BusinessException } from '../common/business.exception';
import { ErrorCode } from '../common/error-code';
import { IdentityService } from '../identity/identity.service';
import { httpRequest } from '../http/transport';
import { PrismaService } from '../prisma/prisma.service';
import { asJsonArray, toJsonArray, toJsonObject } from '../shared/json-value';
import {
  concentration,
  correlationMatrix,
  performanceMetrics,
  priceSeriesMetrics,
  returnsFromPrices,
  riskContributions,
  technicalIndicators,
} from './asset-math';
import {
  frontierPoints,
  optimizePortfolio,
  type OptimizationMethod,
} from './portfolio-optimizer';
import {
  deflatedSharpeRatio,
  purgedWalkForwardSplits,
  runBacktest,
} from './backtest-engine';
import {
  bootstrapConcentration,
  concentrationIndices,
} from './concentration-indices';
import {
  creditProfile,
  dpdBuckets,
  ecl,
  expertLgd,
  exposureDistribution,
  stageDistribution,
  transitionMatrix,
  vintageDistribution,
} from './credit-analytics';
import { absWaterfall } from './abs-waterfall';
import { buildScorecard, scoreRecords } from './scorecard-engine';
import { rwaProfile } from './rwa-analytics';

type Row = Record<string, unknown>;

function str(value: unknown, max = 500): string {
  return text(value).slice(0, max);
}

function num(value: unknown, fallback = 0): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function dateOrNull(value: unknown): Date | null {
  const raw = str(value, 40);
  if (!raw) return null;
  const parsed = new Date(raw.length === 10 ? `${raw}T00:00:00.000Z` : raw);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function idOf(value: unknown): number {
  const id = Number(value);
  if (!Number.isInteger(id) || id <= 0) {
    throw new BusinessException(ErrorCode.BAD_REQUEST, '无效的记录 ID');
  }
  return id;
}

function shapeAnalysis(row: {
  id: number;
  kind: string;
  title: string;
  status: string;
  result: unknown;
  model: string;
  error: string;
  createdAt: Date;
}) {
  return {
    id: row.id,
    kind: row.kind,
    title: row.title,
    status: row.status,
    result: toJsonObject(row.result),
    model: row.model,
    error: row.error,
    createdAt: row.createdAt.toISOString(),
  };
}

function finiteArray(values: unknown): number[] {
  return Array.isArray(values) ? values.map(num).filter(Number.isFinite) : [];
}

function covarianceOf(series: number[][]): number[][] {
  const count = series.length;
  if (!count) return [];
  const returns = series.map((values) => returnsFromPrices(values));
  const means = returns.map((values) =>
    values.length
      ? values.reduce((sum, value) => sum + value, 0) / values.length
      : 0,
  );
  const sampleSize = Math.max(
    1,
    Math.min(...returns.map((values) => values.length)) - 1,
  );
  return returns.map((left, i) =>
    returns.map((right, j) => {
      let total = 0;
      for (let k = 0; k <= sampleSize; k += 1) {
        total += ((left[k] ?? 0) - means[i]) * ((right[k] ?? 0) - means[j]);
      }
      return total / sampleSize;
    }),
  );
}

function maskName(value: string): string {
  const clean = str(value, 200);
  if (!clean) return '未命名';
  if (clean.length <= 2) return `${clean.slice(0, 1)}**`;
  return `${clean.slice(0, 1)}${'*'.repeat(Math.min(6, clean.length - 2))}${clean.slice(-1)}`;
}

export class InsightAnalysisService {
  deliverableSink?: (
    userId: string,
    input: {
      bytes: Buffer;
      filename: string;
      labels: string[];
      dir: string;
      source: string;
    },
  ) => Promise<unknown>;

  constructor(
    private readonly prisma: PrismaService,
    private readonly identity: IdentityService,
  ) {}

  private async save(
    user: CurrentUser,
    kind: string,
    title: string,
    input: Row,
    result: Row,
    model = '',
  ) {
    const row = await this.prisma.insightAssetAnalysis.create({
      data: {
        userId: user.userId,
        kind,
        title: title.slice(0, 200),
        status: 'success',
        input: toJsonObject(input),
        result: toJsonObject(result),
        model: model.slice(0, 128),
      },
    });
    await this.identity.audit(user.userId, '资产分析', `生成${title}`);
    return shapeAnalysis(row);
  }

  private async explain(
    user: CurrentUser,
    operation: string,
    system: string,
    payload: Row,
  ): Promise<{ content: Row; model: string } | null> {
    const output = await aiJson(this.prisma, {
      userId: user.userId,
      module: 'insight',
      operation,
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: JSON.stringify(payload).slice(0, 50000) },
      ],
      maxTokens: 2400,
      timeoutMs: 120000,
      purpose: 'batch',
    });
    if (!output) return null;
    return { content: toJsonObject(output.data), model: output.model };
  }

  private async quoteMap(
    user: CurrentUser,
    symbols: string[],
    from?: Date | null,
    to?: Date | null,
  ) {
    if (!symbols.length)
      return new Map<
        string,
        { date: string; close: number; adjClose: number | null }[]
      >();
    const rows = await this.prisma.insightMarketQuote.findMany({
      where: {
        userId: user.userId,
        symbol: { in: symbols },
        ...(from || to
          ? {
              tradeDate: {
                ...(from ? { gte: from } : {}),
                ...(to ? { lte: to } : {}),
              },
            }
          : {}),
      },
      orderBy: [{ tradeDate: 'asc' }],
      take: LIST_ALL_LIMIT,
    });
    const map = new Map<
      string,
      { date: string; close: number; adjClose: number | null }[]
    >();
    for (const row of rows) {
      const list = map.get(row.symbol) ?? [];
      list.push({
        date: row.tradeDate.toISOString().slice(0, 10),
        close: Number(row.close),
        adjClose: row.adjClose === null ? null : Number(row.adjClose),
      });
      map.set(row.symbol, list);
    }
    return map;
  }

  async research(user: CurrentUser, body: Row) {
    const symbol = str(body.symbol, 64);
    if (!symbol)
      throw new BusinessException(ErrorCode.BAD_REQUEST, '请选择资产');
    const from = dateOrNull(body.from);
    const to = dateOrNull(body.to);
    const [instrument, quoteMap, valuations, news] = await Promise.all([
      this.prisma.insightMarketInstrument.findFirst({
        where: { userId: user.userId, symbol },
      }),
      this.quoteMap(user, [symbol], from, to),
      this.prisma.insightAssetValuation.findMany({
        where: { userId: user.userId, symbol },
        orderBy: [{ valuedAt: 'desc' }, { id: 'desc' }],
        take: 200,
      }),
      this.prisma.insightMarketNews.findMany({
        where: {
          userId: user.userId,
          symbol,
          ...(from || to
            ? {
                publishedAt: {
                  ...(from ? { gte: from } : {}),
                  ...(to ? { lte: to } : {}),
                },
              }
            : {}),
        },
        orderBy: [{ publishedAt: 'desc' }],
        take: Math.min(100, Math.max(1, num(body.newsLimit, 30))),
      }),
    ]);
    const quotes = quoteMap.get(symbol) ?? [];
    if (quotes.length < 2) {
      throw new BusinessException(
        ErrorCode.BAD_REQUEST,
        '该资产至少需要两条行情才能计算指标',
      );
    }
    const prices = quotes.map((quote) => quote.adjClose ?? quote.close);
    const returns = returnsFromPrices(prices);
    const metrics = performanceMetrics(returns);
    const seriesMetrics = priceSeriesMetrics(prices);
    const benchmarkSymbol = str(body.benchmarkSymbol, 64);
    let relative: Row | null = null;
    if (benchmarkSymbol && benchmarkSymbol !== symbol) {
      const benchmarkMap = await this.quoteMap(
        user,
        [benchmarkSymbol],
        from,
        to,
      );
      const benchmark = benchmarkMap.get(benchmarkSymbol) ?? [];
      const byDate = new Map(
        benchmark.map((quote) => [quote.date, quote.adjClose ?? quote.close]),
      );
      const pairs = quotes
        .map((quote) => ({
          asset: quote.adjClose ?? quote.close,
          benchmark: byDate.get(quote.date),
        }))
        .filter(
          (pair): pair is { asset: number; benchmark: number } =>
            typeof pair.benchmark === 'number',
        );
      if (pairs.length > 2) {
        const assetReturns = returnsFromPrices(pairs.map((pair) => pair.asset));
        const benchmarkReturns = returnsFromPrices(
          pairs.map((pair) => pair.benchmark),
        );
        const aligned = assetReturns.map((value, index) => ({
          value,
          benchmark: benchmarkReturns[index] ?? 0,
        }));
        const assetMean =
          aligned.reduce((sum, item) => sum + item.value, 0) / aligned.length;
        const benchmarkMean =
          aligned.reduce((sum, item) => sum + item.benchmark, 0) /
          aligned.length;
        let covariance = 0;
        let benchmarkVariance = 0;
        for (const item of aligned) {
          covariance +=
            (item.value - assetMean) * (item.benchmark - benchmarkMean);
          benchmarkVariance += (item.benchmark - benchmarkMean) ** 2;
        }
        const beta = benchmarkVariance ? covariance / benchmarkVariance : null;
        const active = aligned.map((item) => item.value - item.benchmark);
        const trackingError =
          active.length > 1
            ? performanceMetrics(active).annualVolatility
            : null;
        relative = {
          benchmarkSymbol,
          beta,
          alphaAnnual:
            beta === null ? null : (assetMean - beta * benchmarkMean) * 252,
          trackingError,
          informationRatio: trackingError
            ? ((assetMean - benchmarkMean) * 252) / trackingError
            : null,
          excessReturn:
            pairs.length > 1
              ? pairs.at(-1)!.asset / pairs[0].asset -
                1 -
                (pairs.at(-1)!.benchmark / pairs[0].benchmark - 1)
              : null,
        };
      }
    }
    const latestValuations = valuations.slice(0, 20);
    const values = latestValuations.map((item) => Number(item.value));
    const mean = values.length
      ? values.reduce((sum, value) => sum + value, 0) / values.length
      : null;
    const dispersion =
      mean && values.length > 1
        ? Math.sqrt(
            values.reduce((sum, value) => sum + (value - mean) ** 2, 0) /
              values.length,
          ) / Math.abs(mean)
        : null;
    const valuationQuality = {
      count: latestValuations.length,
      coefficientOfVariation: dispersion,
      latest: latestValuations[0]
        ? {
            source: latestValuations[0].source,
            value: Number(latestValuations[0].value),
            valuedAt: latestValuations[0].valuedAt?.toISOString() ?? null,
            confidence:
              latestValuations[0].confidence === null
                ? null
                : Number(latestValuations[0].confidence),
          }
        : null,
      staleDays: latestValuations[0]?.valuedAt
        ? Math.max(
            0,
            Math.floor(
              (Date.now() - latestValuations[0].valuedAt.getTime()) / 86400000,
            ),
          )
        : null,
    };
    const evidence = news.map((item) => ({
      newsId: item.id,
      date: item.publishedAt.toISOString(),
      source: item.sourceUrl,
      title: item.title,
      summary: item.content.slice(0, 600),
      sentiment: item.sentiment,
    }));
    const sentimentTimeline = Object.values(
      evidence.reduce<
        Record<
          string,
          {
            date: string;
            count: number;
            score: number;
            positive: number;
            negative: number;
          }
        >
      >((acc, item) => {
        const date = item.date.slice(0, 10);
        const current = acc[date] ?? {
          date,
          count: 0,
          score: 0,
          positive: 0,
          negative: 0,
        };
        current.count += 1;
        if (item.sentiment === 'positive') {
          current.positive += 1;
          current.score += 1;
        }
        if (item.sentiment === 'negative') {
          current.negative += 1;
          current.score -= 1;
        }
        acc[date] = current;
        return acc;
      }, {}),
    ).sort((a, b) => a.date.localeCompare(b.date));
    const baseResult: Row = {
      instrument: instrument
        ? {
            symbol: instrument.symbol,
            name: instrument.name,
            market: instrument.market,
            assetClass: instrument.assetClass,
            currency: instrument.currency,
            industry: instrument.industry,
          }
        : { symbol },
      range: {
        from: quotes[0]?.date ?? null,
        to: quotes.at(-1)?.date ?? null,
        bars: quotes.length,
        adjusted: quotes.some((quote) => quote.adjClose !== null),
      },
      metrics: { ...metrics, ...seriesMetrics },
      series: quotes.map((quote) => ({
        date: quote.date,
        price: quote.adjClose ?? quote.close,
      })),
      technical: technicalIndicators(prices),
      relative,
      valuationQuality,
      sentimentTimeline,
      news: evidence,
      ai: null,
      warnings: [
        ...(quotes.some((quote) => quote.adjClose === null)
          ? ['部分行情未复权，收益口径以可用价格计算。']
          : []),
        ...(latestValuations.length <= 1
          ? ['估值来源不足，未伪造多源共识。']
          : []),
        '仅供研究参考，不构成投资建议。',
      ],
    };
    const ai = await this.explain(
      user,
      'asset.research',
      '你是企业内部金融研究助手。只能解释给定指标与新闻，不输出目标价、买卖评级、必涨必跌或收益承诺。每个积极因素与担忧必须引用输入中的 newsId；没有证据就放入 dataGaps。只返回 JSON：stance,positiveDevelopments,concerns,scenarios,valuationNotes,dataGaps,disclaimer。',
      {
        instrument: baseResult.instrument,
        metrics: baseResult.metrics,
        relative,
        valuationQuality,
        sentimentTimeline,
        news: evidence.slice(0, 30),
      },
    );
    if (ai) {
      const allowed = new Set(news.map((item) => item.id));
      const sanitizeItems = (value: unknown) =>
        Array.isArray(value)
          ? value
              .slice(0, 12)
              .map((item) => {
                const row = toJsonObject(item);
                const evidenceNewsIds = Array.isArray(row.evidenceNewsIds)
                  ? row.evidenceNewsIds.map(num).filter((id) => allowed.has(id))
                  : [];
                return { ...row, evidenceNewsIds };
              })
              .filter((item) => item.evidenceNewsIds.length > 0)
          : [];
      baseResult.ai = {
        stance: str(ai.content.stance, 20) || 'neutral',
        positiveDevelopments: sanitizeItems(ai.content.positiveDevelopments),
        concerns: sanitizeItems(ai.content.concerns),
        scenarios: Array.isArray(ai.content.scenarios)
          ? ai.content.scenarios.slice(0, 6).map(toJsonObject)
          : [],
        valuationNotes: Array.isArray(ai.content.valuationNotes)
          ? ai.content.valuationNotes
              .map((item) => str(item, 1000))
              .slice(0, 20)
          : [],
        dataGaps: Array.isArray(ai.content.dataGaps)
          ? ai.content.dataGaps.map((item) => str(item, 500)).slice(0, 20)
          : [],
        disclaimer: 'AI 生成，需人工复核；仅供研究参考，不构成投资建议。',
      };
    } else {
      baseResult.warnings = [
        ...(baseResult.warnings as string[]),
        'AI 通道不可用，已降级为指标与新闻列表。',
      ];
    }
    return this.save(
      user,
      'research',
      `资产研究 · ${symbol}`,
      body,
      baseResult,
      ai?.model ?? '',
    );
  }

  private async portfolioData(
    user: CurrentUser,
    portfolioId: number,
    lookbackDays: number,
  ) {
    const portfolio = await this.prisma.insightMarketPortfolio.findFirst({
      where: { id: portfolioId, userId: user.userId },
    });
    if (!portfolio)
      throw new BusinessException(ErrorCode.NOT_FOUND, '组合不存在');
    const holdings = asJsonArray(portfolio.holdings)
      .map((item) => {
        const row = toJsonObject(item);
        return {
          symbol: str(row.symbol, 64),
          quantity: num(row.quantity),
          cost: num(row.cost),
          marketValue: num(row.marketValue, num(row.quantity) * num(row.cost)),
          currency: str(row.currency, 8) || portfolio.baseCurrency,
        };
      })
      .filter((item) => item.symbol);
    const symbols = [...new Set(holdings.map((item) => item.symbol))];
    const from = new Date(Date.now() - lookbackDays * 86400000);
    const [quoteMap, benchmarkMap] = await Promise.all([
      this.quoteMap(user, symbols, from),
      portfolio.benchmarkSymbol
        ? this.quoteMap(user, [portfolio.benchmarkSymbol], from)
        : Promise.resolve(
            new Map<
              string,
              { date: string; close: number; adjClose: number | null }[]
            >(),
          ),
    ]);
    const dateSets = symbols.map(
      (symbol) =>
        new Set((quoteMap.get(symbol) ?? []).map((quote) => quote.date)),
    );
    const dates = dateSets.length
      ? [...dateSets[0]]
          .filter((date) => dateSets.every((set) => set.has(date)))
          .sort()
      : [];
    const series = symbols.map((symbol) =>
      dates.map((date) => {
        const quote = quoteMap.get(symbol)?.find((item) => item.date === date);
        return quote?.adjClose ?? quote?.close ?? 0;
      }),
    );
    const marketValues = holdings.map((holding) => holding.marketValue);
    const total = marketValues.reduce((sum, value) => sum + value, 0);
    const weights = marketValues.map((value) =>
      total > 0 ? value / total : 0,
    );
    return {
      portfolio,
      holdings,
      symbols,
      dates,
      series,
      quoteMap,
      benchmarkMap,
      weights,
      total,
    };
  }

  async portfolio(user: CurrentUser, body: Row) {
    const portfolioId = idOf(body.portfolioId);
    const data = await this.portfolioData(
      user,
      portfolioId,
      Math.min(2000, Math.max(30, num(body.lookbackDays, 252))),
    );
    const valid = data.series.map((values) =>
      values.filter((value) => value > 0),
    );
    const returnSeries = valid.map(returnsFromPrices);
    const portfolioReturns =
      returnSeries[0]?.map((_, index) =>
        returnSeries.reduce(
          (sum, values, assetIndex) =>
            sum + (values[index] ?? 0) * data.weights[assetIndex],
          0,
        ),
      ) ?? [];
    const covariances = covarianceOf(valid);
    const expectedReturns = returnSeries.map((values) =>
      values.length
        ? (values.reduce((sum, value) => sum + value, 0) / values.length) * 252
        : 0,
    );
    const portfolioVolatility = Math.sqrt(
      Math.max(
        0,
        data.weights.reduce(
          (sum, weight, i) =>
            sum +
            data.weights.reduce(
              (inner, otherWeight, j) =>
                inner + weight * otherWeight * (covariances[i]?.[j] ?? 0),
              0,
            ),
          0,
        ),
      ),
    );
    const benchmarkSymbol = data.portfolio.benchmarkSymbol;
    const benchmarkQuotes = benchmarkSymbol
      ? (data.benchmarkMap.get(benchmarkSymbol) ?? [])
      : [];
    const benchmarkPrices = data.dates
      .map((date) => {
        const quote = benchmarkQuotes.find((item) => item.date === date);
        return quote?.adjClose ?? quote?.close ?? 0;
      })
      .filter((value) => value > 0);
    let benchmarkMetrics = null;
    if (benchmarkPrices.length > 2) {
      const benchmarkReturns = returnsFromPrices(benchmarkPrices);
      const active = portfolioReturns.map(
        (value, index) => value - (benchmarkReturns[index] ?? 0),
      );
      benchmarkMetrics = {
        symbol: benchmarkSymbol,
        metrics: performanceMetrics(benchmarkReturns),
        excessReturn:
          (data.series[0]?.at(-1) ?? 1) / (data.series[0]?.[0] || 1) -
          1 -
          (benchmarkPrices.at(-1)! / benchmarkPrices[0] - 1),
        trackingError: performanceMetrics(active).annualVolatility,
      };
    }
    const result: Row = {
      portfolio: {
        id: data.portfolio.id,
        name: data.portfolio.name,
        baseCurrency: data.portfolio.baseCurrency,
        asOfDate: data.portfolio.asOfDate.toISOString().slice(0, 10),
      },
      holdings: data.holdings.map((holding, index) => ({
        ...holding,
        weight: data.weights[index],
      })),
      dates: data.dates,
      equityCurve: [
        1,
        ...portfolioReturns.map((_, index) =>
          portfolioReturns
            .slice(0, index + 1)
            .reduce((product, value) => product * (1 + value), 1),
        ),
      ],
      returns: portfolioReturns,
      metrics: {
        ...performanceMetrics(portfolioReturns),
        annualVolatility: portfolioVolatility * Math.sqrt(252),
      },
      correlation: correlationMatrix(returnSeries),
      riskContributions: riskContributions(data.weights, covariances),
      concentration: concentration(data.weights),
      exposure: {
        industry: Object.fromEntries(
          data.holdings.map((holding) => [holding.symbol, holding.marketValue]),
        ),
        currency: data.holdings.reduce<Record<string, number>>(
          (acc, holding) => {
            acc[holding.currency] =
              (acc[holding.currency] ?? 0) + holding.marketValue;
            return acc;
          },
          {},
        ),
      },
      benchmark: benchmarkMetrics,
      stress: [-0.01, -0.05, -0.1, -0.2].map((shock) => ({
        shock,
        estimatedLoss: data.total * shock,
      })),
      expectedReturns,
      warnings: [
        ...(data.dates.length < 30
          ? ['有效对齐交易日不足 30 天，风险指标仅供观察。']
          : []),
        ...(data.symbols.some(
          (symbol) =>
            (data.quoteMap.get(symbol) ?? []).length !== data.dates.length,
        )
          ? ['部分资产存在缺行情，已按共同交易日对齐。']
          : []),
        '压力窗口为线性近似，历史表现不代表未来。',
      ],
    };
    const ai = await this.explain(
      user,
      'asset.portfolio',
      '你是组合风险分析助手。只解释给定指标、集中度、风险贡献与压力结果，不得输出买卖评级、目标价或收益承诺。返回 JSON：{"summary":string,"risks":[string],"actions":[string],"dataGaps":[string]}。',
      {
        portfolio: data.portfolio.name,
        metrics: result.metrics,
        concentration: result.concentration,
        riskContributions: result.riskContributions,
        benchmark: benchmarkMetrics,
        stress: result.stress,
      },
    );
    if (ai)
      result.ai = {
        ...ai.content,
        model: ai.model,
        disclaimer: 'AI 生成，需人工复核；仅供内部风险观察。',
      };
    return this.save(
      user,
      'portfolio',
      `组合诊断 · ${data.portfolio.name}`,
      body,
      result,
      ai?.model ?? '',
    );
  }

  async optimize(user: CurrentUser, body: Row) {
    const portfolioId = idOf(body.portfolioId);
    const data = await this.portfolioData(
      user,
      portfolioId,
      Math.min(2000, Math.max(60, num(body.lookbackDays, 252))),
    );
    if (!data.symbols.length || data.symbols.length > 200)
      throw new BusinessException(
        ErrorCode.BAD_REQUEST,
        '组合资产数需在 1–200 之间',
      );
    const returnSeries = data.series
      .filter((values) => values.length > 2)
      .map(returnsFromPrices);
    const expectedReturns = returnSeries.map((values) =>
      values.length
        ? (values.reduce((sum, value) => sum + value, 0) / values.length) * 252
        : 0,
    );
    const covariances = covarianceOf(
      data.series.filter((values) => values.length > 2),
    );
    const bounds = toJsonObject(body.bounds);
    const optimization = optimizePortfolio({
      weights: data.weights,
      expectedReturns,
      covariances,
      method: ([
        'equal',
        'inverseVolatility',
        'minVariance',
        'riskParity',
        'hrp',
        'monteCarlo',
      ].includes(str(body.method, 30))
        ? str(body.method, 30)
        : 'hrp') as OptimizationMethod,
      bounds: { min: num(bounds.min, 0), max: num(bounds.max, 1) },
      monteCarloSamples: Math.min(
        20000,
        Math.max(100, num(body.monteCarloSamples, 2000)),
      ),
      seed: 42,
    });
    const currentValue = data.total;
    const rebalance = data.holdings.map((holding, index) => {
      const targetMarketValue = currentValue * optimization.weights[index];
      const difference = targetMarketValue - holding.marketValue;
      return {
        symbol: holding.symbol,
        currentWeight: data.weights[index],
        targetWeight: optimization.weights[index],
        currentValue: holding.marketValue,
        targetValue: targetMarketValue,
        tradeValue: difference,
        action:
          Math.abs(difference) < 1e-6
            ? 'hold'
            : difference > 0
              ? 'buy'
              : 'sell',
      };
    });
    const result: Row = {
      portfolioId,
      method: optimization.method,
      weights: data.symbols.map((symbol, index) => ({
        symbol,
        weight: optimization.weights[index],
      })),
      metrics: {
        expectedReturn: optimization.expectedReturn,
        expectedVolatility: optimization.expectedVolatility,
        sharpe: optimization.sharpe,
      },
      turnover: optimization.turnover,
      frontier: frontierPoints(
        expectedReturns,
        covariances,
        { min: num(bounds.min, 0), max: num(bounds.max, 1) },
        16,
      ).map((point) => ({
        expectedReturn: point.expectedReturn,
        expectedVolatility: point.expectedVolatility,
        sharpe: point.sharpe,
      })),
      rebalance,
      notes: [
        ...(Array.isArray(optimization.notes) ? optimization.notes : []),
        '只生成再平衡建议，不自动修改持仓；历史表现不代表未来。',
      ],
    };
    return this.save(
      user,
      'optimize',
      `组合优化 · ${data.portfolio.name}`,
      body,
      result,
    );
  }

  async backtest(user: CurrentUser, body: Row) {
    const symbols = Array.isArray(body.symbols)
      ? body.symbols.map((value) => str(value, 64)).filter(Boolean)
      : [];
    if (!symbols.length)
      throw new BusinessException(ErrorCode.BAD_REQUEST, '请选择回测标的');
    const from = dateOrNull(body.from);
    const to = dateOrNull(body.to);
    const allSymbols = [
      ...new Set([...symbols, str(body.benchmarkSymbol, 64)].filter(Boolean)),
    ];
    const quoteMap = await this.quoteMap(user, allSymbols, from, to);
    const prices: Record<string, number[]> = {};
    for (const symbol of symbols)
      prices[symbol] = (quoteMap.get(symbol) ?? []).map(
        (quote) => quote.adjClose ?? quote.close,
      );
    const benchmark = (quoteMap.get(str(body.benchmarkSymbol, 64)) ?? []).map(
      (quote) => quote.adjClose ?? quote.close,
    );
    const signal = toJsonObject(body.signal);
    const backtest = runBacktest({
      symbols,
      prices,
      benchmark,
      signal: {
        type:
          str(signal.type, 30) === 'movingAverage'
            ? 'movingAverage'
            : str(signal.type, 30) === 'equalWeight'
              ? 'equalWeight'
              : 'momentum',
        lookback: Math.max(2, num(signal.lookback, 20)),
        topK: Math.max(1, num(signal.topK, 10)),
      },
      rebalanceEvery: Math.max(1, num(body.rebalanceEvery, 5)),
      costBps: Math.max(0, num(body.costBps, 10)),
      tripleBarrier: { takeProfit: 0.1, stopLoss: 0.05, maxHold: 20 },
    });
    const returns = finiteArray(
      backtest.metrics && toJsonObject(backtest.metrics).returns,
    );
    const dsr = deflatedSharpeRatio(
      num(toJsonObject(backtest.metrics).sharpe),
      20,
      returns.length || 100,
      0,
      3,
    );
    const result: Row = {
      ...backtest,
      validation: {
        deflatedSharpeRatio: dsr,
        purgedWalkForward: purgedWalkForwardSplits(
          Math.min(...symbols.map((symbol) => prices[symbol]?.length ?? 0)),
          60,
          20,
          5,
          5,
        ),
        overfitRisk:
          Number.isFinite(dsr) && dsr > 0.95
            ? 'low'
            : Number.isFinite(dsr) && dsr > 0.8
              ? 'medium'
              : 'high',
        note: 'Deflated Sharpe 使用 20 次试验的保守假设；只用于过拟合观察，不表示策略可用。',
      },
      disclaimer: '历史回测不代表未来；信号仅使用当日及以前数据。',
    };
    return this.save(
      user,
      'backtest',
      `策略回测 · ${symbols.length} 个标的`,
      body,
      result,
    );
  }

  async credit(user: CurrentUser, body: Row) {
    const snapshotId = idOf(body.snapshotId);
    const snapshot = await this.prisma.insightCreditSnapshot.findFirst({
      where: { id: snapshotId, userId: user.userId },
    });
    if (!snapshot)
      throw new BusinessException(ErrorCode.NOT_FOUND, '信贷快照不存在');
    const loans = await this.prisma.insightCreditLoan.findMany({
      where: { userId: user.userId, snapshotId },
      take: LIST_ALL_LIMIT,
    });
    const shaped = loans.map((loan) => ({
      loanId: loan.loanId,
      counterparty: maskName(loan.counterparty),
      industry: loan.industry,
      region: loan.region,
      product: loan.product,
      currency: loan.currency,
      balance: Number(loan.balance),
      originalAmount:
        loan.originalAmount === null ? null : Number(loan.originalAmount),
      interestRate:
        loan.interestRate === null ? null : Number(loan.interestRate),
      startDate: loan.startDate?.toISOString().slice(0, 10) ?? null,
      maturityDate: loan.maturityDate?.toISOString().slice(0, 10) ?? null,
      dpd: loan.dpd,
      stage: loan.stage,
      classification: loan.classification,
      collateralValue:
        loan.collateralValue === null ? null : Number(loan.collateralValue),
      collateralType: loan.collateralType,
      ltv: loan.ltv === null ? null : Number(loan.ltv),
      forbearance: loan.forbearance,
      restructured: loan.restructured,
      status: loan.status,
      allowance: num(toJsonObject(loan.raw).allowance),
      recovery: num(toJsonObject(loan.raw).recovery),
    }));
    const previousId = body.previousSnapshotId
      ? idOf(body.previousSnapshotId)
      : null;
    const previousLoans = previousId
      ? (
          await this.prisma.insightCreditLoan.findMany({
            where: { userId: user.userId, snapshotId: previousId },
            take: LIST_ALL_LIMIT,
          })
        ).map((loan) => ({
          loanId: loan.loanId,
          currency: loan.currency,
          balance: Number(loan.balance),
          dpd: loan.dpd,
          stage: loan.stage,
          classification: loan.classification,
        }))
      : [];
    const pdOf = (loan: Row) =>
      loan.dpd && num(loan.dpd) >= 90
        ? 1
        : num(loan.stage) === 3
          ? 1
          : num(loan.stage) === 2
            ? 0.15
            : num(loan.dpd) >= 30
              ? 0.08
              : 0.01;
    const eclRows = shaped.map((loan) => {
      const ead = Math.max(0, loan.balance);
      const lgd = expertLgd(loan.recovery, ead);
      const pd = pdOf(loan);
      return { loanId: loan.loanId, ead, pd, lgd, ecl: ecl(pd, lgd, ead) };
    });
    const result: Row = {
      snapshot: {
        id: snapshot.id,
        name: snapshot.name,
        asOfDate: snapshot.asOfDate.toISOString().slice(0, 10),
        rowCount: snapshot.rowCount,
      },
      profile: creditProfile(shaped),
      dpdBuckets: dpdBuckets(shaped),
      stages: stageDistribution(shaped),
      distributions: {
        industry: exposureDistribution(shaped, 'industry'),
        region: exposureDistribution(shaped, 'region'),
        product: exposureDistribution(shaped, 'product'),
        collateral: exposureDistribution(shaped, 'collateralType'),
      },
      concentration: concentrationIndices(shaped.map((loan) => loan.balance)),
      concentrationInterval: bootstrapConcentration(
        shaped.map((loan) => loan.balance),
        500,
        42,
      ),
      vintage: vintageDistribution(shaped),
      lgdEcl: {
        method: '专家法；PD 按 DPD / Stage 默认映射，仅作内部试算',
        totalEcl: eclRows.reduce((sum, row) => sum + row.ecl, 0),
        weightedLgd: eclRows.length
          ? eclRows.reduce((sum, row) => sum + row.lgd * row.ead, 0) /
            Math.max(
              1,
              eclRows.reduce((sum, row) => sum + row.ead, 0),
            )
          : null,
        rows: eclRows.slice(0, 200),
      },
      transition: previousLoans.length
        ? transitionMatrix(previousLoans, shaped)
        : null,
      warnings: [
        ...(!previousLoans.length
          ? ['需要至少两期同口径快照才能计算迁徙率。']
          : []),
        '交易对手名称已脱敏；PD / LGD / ECL 不替代会计计提、监管报送或授信决策。',
      ],
    };
    const ai = await this.explain(
      user,
      'asset.credit',
      '你是信贷组合风险分析助手。只解释组合质量、集中度、迁徙和 ECL 试算，不得输出授信通过/拒绝、自动决策或会计结论。返回 JSON：{"summary":string,"risks":[string],"monitoring":[string],"dataGaps":[string]}。',
      {
        profile: result.profile,
        concentration: result.concentration,
        stages: result.stages,
        lgdEcl: {
          totalEcl: result.lgdEcl && toJsonObject(result.lgdEcl).totalEcl,
          method: result.lgdEcl && toJsonObject(result.lgdEcl).method,
        },
        transitionAvailable: Boolean(result.transition),
      },
    );
    if (ai)
      result.ai = {
        ...ai.content,
        model: ai.model,
        disclaimer: 'AI 生成，需人工复核；不替代授信、会计或监管判断。',
      };
    return this.save(
      user,
      'credit',
      `信贷组合 · ${snapshot.name}`,
      body,
      result,
      ai?.model ?? '',
    );
  }

  async importDataset(user: CurrentUser, body: Row) {
    const rows = Array.isArray(body.rows) ? body.rows : [];
    if (!rows.length)
      throw new BusinessException(ErrorCode.BAD_REQUEST, '建模样本不能为空');
    const labelColumn = str(body.labelColumn, 80) || 'label';
    for (let index = 0; index < rows.length; index += 1) {
      const label = num(toJsonObject(rows[index])[labelColumn], -1);
      if (label !== 0 && label !== 1)
        throw new BusinessException(
          ErrorCode.BAD_REQUEST,
          `第 ${index + 1} 行标签必须为 0 或 1`,
        );
    }
    const dataset = await this.prisma.insightCreditModelDataset.create({
      data: {
        userId: user.userId,
        name: str(body.name, 120),
        labelColumn,
        rows: toJsonArray(rows),
        rowCount: rows.length,
      },
    });
    await this.identity.audit(
      user.userId,
      '信用建模',
      `导入样本 ${dataset.name}`,
    );
    return { id: dataset.id, rows: dataset.rowCount };
  }

  async buildScorecard(user: CurrentUser, body: Row) {
    const dataset = await this.prisma.insightCreditModelDataset.findFirst({
      where: { id: idOf(body.datasetId), userId: user.userId },
    });
    if (!dataset)
      throw new BusinessException(ErrorCode.NOT_FOUND, '建模样本集不存在');
    const rows = asJsonArray(dataset.rows).map(toJsonObject);
    const features = Array.isArray(body.features)
      ? body.features.map((value) => str(value, 80))
      : [];
    if (features.includes(dataset.labelColumn))
      throw new BusinessException(ErrorCode.BAD_REQUEST, '特征不能包含标签列');
    const model = buildScorecard(rows, features, dataset.labelColumn, {
      bins: Math.min(20, Math.max(2, num(body.bins, 5))),
      l2: Math.max(0, num(body.l2, 1)),
      baseScore: num(body.baseScore, 600),
      baseOdds: Math.max(0.0001, num(body.baseOdds, 50)),
      pdo: Math.max(0.0001, num(body.pdo, 20)),
    });
    const scored = scoreRecords(rows, model, features);
    const result: Row = {
      datasetId: dataset.id,
      datasetName: dataset.name,
      features,
      ...model,
      scoredRows: scored.slice(0, 200),
      disclaimer: '仅供内部风控参考，不输出通过或拒绝结论。',
    };
    return this.save(
      user,
      'scorecard',
      `评分卡 · ${dataset.name}`,
      body,
      result,
    );
  }

  async runAbs(user: CurrentUser, body: Row) {
    const input = toJsonObject(body.input);
    const base = absWaterfall(input);
    const scenarios = Array.isArray(body.scenarios)
      ? body.scenarios.map((item) => {
          const scenario = toJsonObject(item);
          return {
            name: str(scenario.name, 80),
            result: absWaterfall({
              ...input,
              defaultRate: num(scenario.defaultRate, num(input.defaultRate)),
              prepaymentRate: num(
                scenario.prepaymentRate,
                num(input.prepaymentRate),
              ),
              recoveryRate: num(scenario.recoveryRate, num(input.recoveryRate)),
              poolRate: num(scenario.poolRate, num(input.poolRate)),
            }),
          };
        })
      : [];
    const deal = await this.prisma.insightAbsDeal.create({
      data: {
        userId: user.userId,
        name: str(body.name, 120),
        input: toJsonObject(input),
        result: toJsonObject({ base, scenarios }),
      },
    });
    await this.identity.audit(
      user.userId,
      '结构化融资',
      `运行 ABS ${deal.name}`,
    );
    const row = await this.prisma.insightAssetAnalysis.create({
      data: {
        userId: user.userId,
        kind: 'abs',
        title: `ABS · ${deal.name}`,
        input: toJsonObject(body),
        result: toJsonObject({
          dealId: deal.id,
          base,
          scenarios,
          disclaimer: '现金流与收益率为假设推演，不构成评级或投资建议。',
        }),
      },
    });
    return shapeAnalysis(row);
  }

  private async importRwa(
    user: CurrentUser,
    kind: 'assets' | 'valuations' | 'quotes' | 'settlements',
    body: Row,
  ) {
    const rows = Array.isArray(body.rows) ? body.rows.map(toJsonObject) : [];
    if (!rows.length)
      throw new BusinessException(ErrorCode.BAD_REQUEST, 'RWA 数据不能为空');
    let inserted = 0;
    let updated = 0;
    let skipped = 0;
    for (const row of rows) {
      const chainId = Math.trunc(num(row.chainId));
      const contract = str(row.contract, 120);
      const tokenId = str(row.tokenId, 120);
      if (!contract || !tokenId)
        throw new BusinessException(
          ErrorCode.BAD_REQUEST,
          'chainId / contract / tokenId 不能为空',
        );
      if (kind === 'assets') {
        const data = {
          definitionUrl: str(row.definitionUrl, 1000),
          operatingAgreement: str(row.operatingAgreement, 1000),
          status: str(row.status, 40) || 'active',
          recoveryStatus: str(row.recoveryStatus, 40) || 'normal',
          referencePrice:
            row.referencePrice === undefined ? null : num(row.referencePrice),
          maxPriceDeviation:
            row.maxPriceDeviation === undefined
              ? null
              : num(row.maxPriceDeviation),
          maxQuoteAge:
            row.maxQuoteAge === undefined
              ? null
              : Math.trunc(num(row.maxQuoteAge)),
          maxLtv: row.maxLtv === undefined ? null : num(row.maxLtv),
          raw: toJsonObject(row),
        };
        const existing = await this.prisma.insightRwaAsset.findUnique({
          where: {
            userId_chainId_contract_tokenId: {
              userId: user.userId,
              chainId,
              contract,
              tokenId,
            },
          },
          select: { id: true },
        });
        if (existing) {
          await this.prisma.insightRwaAsset.update({
            where: { id: existing.id },
            data,
          });
          updated += 1;
        } else {
          await this.prisma.insightRwaAsset.create({
            data: { userId: user.userId, chainId, contract, tokenId, ...data },
          });
          inserted += 1;
        }
      } else if (kind === 'valuations') {
        const valuedAt = dateOrNull(row.valuedAt);
        if (!valuedAt)
          throw new BusinessException(
            ErrorCode.BAD_REQUEST,
            'valuedAt 不是有效日期',
          );
        const data = {
          userId: user.userId,
          chainId,
          contract,
          tokenId,
          source: str(row.source, 80),
          value: num(row.value),
          currency: str(row.currency, 8) || 'USD',
          confidence: row.confidence === undefined ? null : num(row.confidence),
          valuedAt,
          writtenAt: dateOrNull(row.writtenAt),
          cycle: row.cycle === undefined ? null : Math.trunc(num(row.cycle)),
          raw: toJsonObject(row),
        };
        await this.prisma.insightRwaValuation.upsert({
          where: {
            userId_chainId_contract_tokenId_source_valuedAt: {
              userId: user.userId,
              chainId,
              contract,
              tokenId,
              source: data.source,
              valuedAt,
            },
          },
          create: data,
          update: data,
        });
        inserted += 1;
      } else if (kind === 'quotes') {
        const timestamp = dateOrNull(row.timestamp);
        if (!timestamp)
          throw new BusinessException(
            ErrorCode.BAD_REQUEST,
            'timestamp 不是有效日期',
          );
        const data = {
          userId: user.userId,
          chainId,
          contract,
          tokenId,
          source: str(row.source, 80),
          price: num(row.price),
          currency: str(row.currency, 8) || 'USD',
          timestamp,
          duration:
            row.duration === undefined ? null : Math.trunc(num(row.duration)),
          raw: toJsonObject(row),
        };
        await this.prisma.insightRwaQuote.upsert({
          where: {
            userId_chainId_contract_tokenId_source_timestamp: {
              userId: user.userId,
              chainId,
              contract,
              tokenId,
              source: data.source,
              timestamp,
            },
          },
          create: data,
          update: data,
        });
        inserted += 1;
      } else {
        const settledAt = dateOrNull(row.settledAt);
        const txHash = str(row.txHash, 120);
        if (!settledAt || !txHash)
          throw new BusinessException(
            ErrorCode.BAD_REQUEST,
            'txHash / settledAt 不能为空',
          );
        const existing = await this.prisma.insightRwaSettlement.findUnique({
          where: { userId_txHash: { userId: user.userId, txHash } },
          select: { id: true },
        });
        if (existing) {
          skipped += 1;
          continue;
        }
        await this.prisma.insightRwaSettlement.create({
          data: {
            userId: user.userId,
            chainId,
            contract,
            tokenId,
            txHash,
            type: str(row.type, 24) || 'trade',
            buyer: str(row.buyer, 200),
            seller: str(row.seller, 200),
            borrower: str(row.borrower, 200),
            price: row.price === undefined ? null : num(row.price),
            payoff: row.payoff === undefined ? null : num(row.payoff),
            maxRepayment:
              row.maxRepayment === undefined ? null : num(row.maxRepayment),
            fee: row.fee === undefined ? null : num(row.fee),
            collateralValue:
              row.collateralValue === undefined
                ? null
                : num(row.collateralValue),
            settledAt,
            status: str(row.status, 40) || 'settled',
            raw: toJsonObject(row),
          },
        });
        inserted += 1;
      }
    }
    await this.identity.audit(
      user.userId,
      '链上资产',
      `导入 RWA ${kind} ${rows.length} 行`,
    );
    return { inserted, updated, skipped };
  }

  importRwaAssets(user: CurrentUser, body: Row) {
    return this.importRwa(user, 'assets', body);
  }
  importRwaValuations(user: CurrentUser, body: Row) {
    return this.importRwa(user, 'valuations', body);
  }
  importRwaQuotes(user: CurrentUser, body: Row) {
    return this.importRwa(user, 'quotes', body);
  }
  importRwaSettlements(user: CurrentUser, body: Row) {
    return this.importRwa(user, 'settlements', body);
  }

  async analyzeRwa(user: CurrentUser, body: Row) {
    const filter = {
      userId: user.userId,
      ...(body.chainId !== undefined
        ? { chainId: Math.trunc(num(body.chainId)) }
        : {}),
      ...(body.contract ? { contract: str(body.contract, 120) } : {}),
      ...(body.tokenId ? { tokenId: str(body.tokenId, 120) } : {}),
    };
    const [assets, valuations, quotes, settlements] = await Promise.all([
      this.prisma.insightRwaAsset.findMany({
        where: filter,
        take: LIST_ALL_LIMIT,
      }),
      this.prisma.insightRwaValuation.findMany({
        where: filter,
        orderBy: [{ valuedAt: 'desc' }],
        take: LIST_ALL_LIMIT,
      }),
      this.prisma.insightRwaQuote.findMany({
        where: filter,
        orderBy: [{ timestamp: 'desc' }],
        take: LIST_ALL_LIMIT,
      }),
      this.prisma.insightRwaSettlement.findMany({
        where: filter,
        orderBy: [{ settledAt: 'desc' }],
        take: LIST_ALL_LIMIT,
      }),
    ]);
    if (!assets.length)
      throw new BusinessException(
        ErrorCode.BAD_REQUEST,
        '没有可分析的 RWA 资产，请先导入',
      );
    const profile = rwaProfile(
      assets.map((asset) => ({
        chainId: asset.chainId,
        contract: asset.contract,
        tokenId: asset.tokenId,
        status: asset.status,
        recoveryStatus: asset.recoveryStatus,
        referencePrice:
          asset.referencePrice === null ? null : Number(asset.referencePrice),
        maxPriceDeviation:
          asset.maxPriceDeviation === null
            ? null
            : Number(asset.maxPriceDeviation),
        maxQuoteAge: asset.maxQuoteAge,
        maxLtv: asset.maxLtv === null ? null : Number(asset.maxLtv),
      })),
      valuations.map((item) => ({
        chainId: item.chainId,
        contract: item.contract,
        tokenId: item.tokenId,
        source: item.source,
        value: Number(item.value),
        currency: item.currency,
        confidence: item.confidence === null ? null : Number(item.confidence),
        valuedAt: item.valuedAt.toISOString(),
        writtenAt: item.writtenAt?.toISOString() ?? null,
        cycle: item.cycle,
      })),
      quotes.map((item) => ({
        chainId: item.chainId,
        contract: item.contract,
        tokenId: item.tokenId,
        source: item.source,
        price: Number(item.price),
        currency: item.currency,
        timestamp: item.timestamp.toISOString(),
        duration: item.duration,
      })),
      settlements.map((item) => ({
        chainId: item.chainId,
        contract: item.contract,
        tokenId: item.tokenId,
        txHash: item.txHash,
        type: item.type,
        buyer: maskName(item.buyer),
        seller: maskName(item.seller),
        borrower: maskName(item.borrower),
        price: item.price === null ? null : Number(item.price),
        payoff: item.payoff === null ? null : Number(item.payoff),
        maxRepayment:
          item.maxRepayment === null ? null : Number(item.maxRepayment),
        fee: item.fee === null ? null : Number(item.fee),
        collateralValue:
          item.collateralValue === null ? null : Number(item.collateralValue),
        settledAt: item.settledAt.toISOString(),
        status: item.status,
      })),
    );
    const result: Row = {
      ...profile,
      disclaimer: '只读观察，不连钱包、不发交易、不做自动清算或全量事件索引。',
    };
    const ai = await this.explain(
      user,
      'asset.rwa',
      '你是 RWA 风险观察助手。只解释估值离散度、报价时效、抵押覆盖与结算偏差，不得输出交易指令或清算建议。返回 JSON：{"summary":string,"risks":[string],"monitoring":[string],"dataGaps":[string]}。',
      {
        assetCount: profile.assetCount,
        valuations: profile.valuations.slice(0, 50),
        quotes: profile.quotes,
        settlements: profile.settlements,
      },
    );
    if (ai)
      result.ai = {
        ...ai.content,
        model: ai.model,
        disclaimer: 'AI 生成，需人工复核；只读观察，不构成交易建议。',
      };
    return this.save(
      user,
      'rwa',
      'RWA 资产分析',
      body,
      result,
      ai?.model ?? '',
    );
  }

  async readRwaContract(user: CurrentUser, body: Row) {
    const rpcUrl = str(body.rpcUrl, 1000);
    const to = str(body.to, 42);
    const data = str(body.data, 200000);
    const chainId = Math.trunc(num(body.chainId));
    let url: URL;
    try {
      url = new URL(rpcUrl);
    } catch {
      throw new BusinessException(ErrorCode.BAD_REQUEST, 'RPC 地址无效');
    }
    if (url.protocol !== 'https:' || url.username || url.password)
      throw new BusinessException(
        ErrorCode.BAD_REQUEST,
        'RPC 仅允许无凭据的 HTTPS 地址',
      );
    const hostname = url.hostname.replace(/^\[|\]$/g, '');
    if (
      hostname === 'localhost' ||
      hostname.endsWith('.localhost') ||
      hostname.endsWith('.local') ||
      hostname.endsWith('.internal')
    )
      throw new BusinessException(
        ErrorCode.BAD_REQUEST,
        'RPC 不允许指向内网地址',
      );
    const addresses: LookupAddress[] = await lookup(hostname, {
      all: true,
    }).catch((): LookupAddress[] => []);
    if (
      !addresses.length ||
      addresses.some((item) =>
        /^(0\.|10\.|127\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.|192\.168\.|::1$|fc|fd|fe80)/i.test(
          item.address,
        ),
      )
    )
      throw new BusinessException(
        ErrorCode.BAD_REQUEST,
        'RPC 域名解析到不安全地址',
      );
    const response = await httpRequest<{
      jsonrpc?: string;
      id?: number;
      result?: string;
      error?: { message?: string };
    }>(rpcUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'eth_call',
        params: [{ to, data }, 'latest'],
      }),
      timeoutMs: 10000,
      maxBytes: 1_000_000,
      operation: 'insight_rwa_eth_call',
      limiterKey: `rwa-rpc:${user.userId}`,
      concurrency: 2,
    });
    if (
      !response.ok ||
      response.data.error ||
      typeof response.data.result !== 'string'
    )
      throw new BusinessException(
        ErrorCode.BAD_REQUEST,
        `RPC 只读调用失败：${response.data.error?.message || `HTTP ${response.status}`}`,
      );
    await this.identity.audit(
      user.userId,
      'RWA 只读观察',
      `eth_call chain=${chainId} to=${to}`,
    );
    return { chainId, to, result: response.data.result, blockTag: 'latest' };
  }

  async listAnalyses(user: CurrentUser, query: Row) {
    const rows = await this.prisma.insightAssetAnalysis.findMany({
      where: {
        userId: user.userId,
        ...(str(query.kind, 40) ? { kind: str(query.kind, 40) } : {}),
      },
      orderBy: [{ createdAt: 'desc' }],
      take: Math.min(200, Math.max(1, num(query.limit, 50))),
    });
    return rows.map(shapeAnalysis);
  }

  async getAnalysis(user: CurrentUser, id: number) {
    const row = await this.prisma.insightAssetAnalysis.findFirst({
      where: { id, userId: user.userId },
    });
    if (!row)
      throw new BusinessException(ErrorCode.NOT_FOUND, '分析记录不存在');
    return shapeAnalysis(row);
  }

  async removeAnalysis(user: CurrentUser, id: number) {
    const result = await this.prisma.insightAssetAnalysis.deleteMany({
      where: { id, userId: user.userId },
    });
    if (result.count)
      await this.identity.audit(user.userId, '资产分析', `删除分析 ${id}`);
    return { id, deleted: result.count > 0 };
  }

  async exportAnalysis(user: CurrentUser, id: number, body: Row) {
    const row = await this.prisma.insightAssetAnalysis.findFirst({
      where: { id, userId: user.userId },
    });
    if (!row)
      throw new BusinessException(ErrorCode.NOT_FOUND, '分析记录不存在');
    if (!this.deliverableSink)
      return {
        format: str(body.format, 8),
        assetId: '',
        downloadUrl: '',
        sheets: [] as string[],
        rowCount: 0,
        error: '产物归档通道未装配，无法导出文件',
      };
    const result = toJsonObject(row.result);
    const format = str(body.format, 8) === 'pptx' ? 'pptx' : 'xlsx';
    const baseName = `insight-${row.kind}-${row.id}-${new Date().toISOString().slice(0, 10)}`;
    if (format === 'xlsx') {
      const ExcelJS = await import('exceljs');
      const workbook = new ExcelJS.Workbook();
      const summary = workbook.addWorksheet('摘要');
      summary.addRow(['字段', '值']);
      summary.addRow(['标题', row.title]);
      summary.addRow(['类型', row.kind]);
      summary.addRow(['状态', row.status]);
      summary.addRow(['模型', row.model]);
      summary.addRow(['生成时间', row.createdAt.toISOString()]);
      summary.getRow(1).font = { bold: true };
      const metrics = toJsonObject(result.metrics);
      const metricSheet = workbook.addWorksheet('指标');
      metricSheet.addRow(['指标', '值']);
      for (const [key, value] of Object.entries(metrics))
        metricSheet.addRow([
          key,
          typeof value === 'object'
            ? JSON.stringify(value)
            : String(value ?? ''),
        ]);
      metricSheet.getRow(1).font = { bold: true };
      const raw = workbook.addWorksheet('完整结果');
      raw.addRow(['JSON']);
      for (
        let index = 0;
        index < JSON.stringify(result, null, 2).length;
        index += 30000
      )
        raw.addRow([
          JSON.stringify(result, null, 2).slice(index, index + 30000),
        ]);
      raw.getRow(1).font = { bold: true };
      const buffer = Buffer.from(await workbook.xlsx.writeBuffer());
      const registered = (await this.deliverableSink(user.userId, {
        bytes: buffer,
        filename: `${baseName}.xlsx`,
        labels: ['智慧分析', row.kind, 'XLSX'],
        dir: 'insight',
        source: 'insight_analysis_export',
      })) as Record<string, unknown> | null;
      return {
        format,
        assetId: str(registered?.id ?? registered?.assetId),
        downloadUrl: str(registered?.url ?? registered?.previewUrl),
        sheets: ['摘要', '指标', '完整结果'],
        rowCount: Object.keys(metrics).length,
        error: '',
      };
    }
    const PptxGenJS = (await import('pptxgenjs')).default;
    const deck = new PptxGenJS();
    deck.layout = 'LAYOUT_WIDE';
    const title = deck.addSlide();
    title.addText(row.title, {
      x: 0.7,
      y: 0.7,
      w: 11.8,
      h: 0.8,
      fontSize: 28,
      bold: true,
    });
    title.addText(
      `类型：${row.kind}    生成时间：${row.createdAt.toLocaleString('zh-CN')}`,
      { x: 0.7, y: 1.6, w: 11.8, h: 0.4, fontSize: 12, color: '666666' },
    );
    const metrics = toJsonObject(result.metrics);
    title.addText(
      Object.entries(metrics)
        .slice(0, 12)
        .map(
          ([key, value]) =>
            `${key}: ${
              value == null
                ? ''
                : typeof value === 'number'
                  ? value.toFixed(4)
                  : typeof value === 'object'
                    ? JSON.stringify(value)
                    : String(value)
            }`,
        )
        .join('\n'),
      { x: 0.7, y: 2.3, w: 11.8, h: 3.8, fontSize: 16, breakLine: false },
    );
    const warnings = Array.isArray(result.warnings)
      ? result.warnings.map(String)
      : [];
    if (warnings.length) {
      const slide = deck.addSlide();
      slide.addText('口径与数据提示', {
        x: 0.7,
        y: 0.6,
        w: 11.8,
        h: 0.6,
        fontSize: 24,
        bold: true,
      });
      slide.addText(warnings.map((item) => `• ${item}`).join('\n'), {
        x: 0.7,
        y: 1.5,
        w: 11.8,
        h: 4.8,
        fontSize: 16,
      });
    }
    const ai = toJsonObject(result.ai);
    if (Object.keys(ai).length) {
      const slide = deck.addSlide();
      slide.addText('AI 解读', {
        x: 0.7,
        y: 0.6,
        w: 11.8,
        h: 0.6,
        fontSize: 24,
        bold: true,
      });
      slide.addText(`${str(ai.summary)}\n\n${str(ai.disclaimer)}`, {
        x: 0.7,
        y: 1.5,
        w: 11.8,
        h: 4.8,
        fontSize: 16,
      });
    }
    const bytes = (await deck.write({ outputType: 'nodebuffer' })) as Buffer;
    const registered = (await this.deliverableSink(user.userId, {
      bytes,
      filename: `${baseName}.pptx`,
      labels: ['智慧分析', row.kind, 'PPTX'],
      dir: 'insight',
      source: 'insight_analysis_export',
    })) as Record<string, unknown> | null;
    return {
      format,
      assetId: str(registered?.id ?? registered?.assetId),
      downloadUrl: str(registered?.url ?? registered?.previewUrl),
      sheets: [],
      rowCount: 0,
      error: '',
    };
  }

  listSkills() {
    return INSIGHT_AGENT_SKILLS.map((skill) => ({ ...skill }));
  }

  listTools() {
    return [
      {
        name: 'insight_analysis_list',
        description: '只读列出当前账号的资产分析记录',
        readOnly: true,
        inputSchema: {
          type: 'object',
          properties: { kind: { type: 'string' }, limit: { type: 'number' } },
        },
      },
      {
        name: 'insight_analysis_get',
        description: '只读查看当前账号的一条资产分析结果',
        readOnly: true,
        inputSchema: {
          type: 'object',
          required: ['id'],
          properties: { id: { type: 'number' } },
        },
      },
      {
        name: 'insight_rwa_profile',
        description: '只读查看当前账号的 RWA 估值、报价与结算观察结果',
        readOnly: true,
        inputSchema: {
          type: 'object',
          properties: {
            chainId: { type: 'number' },
            contract: { type: 'string' },
            tokenId: { type: 'string' },
          },
        },
      },
    ];
  }

  async createAgentRun(user: CurrentUser, body: Row) {
    const skill = INSIGHT_AGENT_SKILLS.find(
      (item) => item.slug === str(body.skillSlug, 120),
    );
    if (!skill)
      throw new BusinessException(ErrorCode.BAD_REQUEST, '未知 Agent 技能');
    const commandCode = `insight-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
    const run = await this.prisma.insightAgentRun.create({
      data: {
        userId: user.userId,
        tool: str(body.tool, 40),
        skillSlug: skill.slug,
        skillVersion: skill.version,
        targetKind: str(body.targetKind, 24) || 'DESKTOP',
        hostId: str(body.hostId, 120),
        commandCode,
        status: 'queued',
        input: toJsonObject(body.input),
      },
    });
    await this.identity.audit(
      user.userId,
      '资产分析 Agent',
      `创建 ${skill.slug} 作业 ${commandCode}`,
    );
    const bundle = {
      schemaVersion: 1,
      runId: run.id,
      commandCode,
      skill: {
        slug: skill.slug,
        version: skill.version,
        dependencies: skill.dependencies,
      },
      input: toJsonObject(body.input),
      inputSchema: skill.inputSchema,
      outputSchema: skill.outputSchema,
      instructions: [
        '将作业目录放入用户 Agent 工作区。',
        '安装技能依赖后执行 SKILL.md 指定脚本。',
        '生成 result.json、run.log、usage.json；usage 缺失可写 {}。',
        '在平台导入 result.json 完成回填。',
      ],
      billing:
        '本地算力与自有渠道由用户承担；平台不代跑 Python，不新增扣费科目。',
    };
    return { run: { id: run.id, status: run.status }, bundle };
  }

  async listAgentRuns(user: CurrentUser) {
    const rows = await this.prisma.insightAgentRun.findMany({
      where: { userId: user.userId },
      orderBy: [{ createdAt: 'desc' }],
      take: 100,
    });
    return rows.map((row) => ({
      id: row.id,
      tool: row.tool,
      skillSlug: row.skillSlug,
      skillVersion: row.skillVersion,
      targetKind: row.targetKind,
      hostId: row.hostId,
      status: row.status,
      input: toJsonObject(row.input),
      result: toJsonObject(row.result),
      artifactPath: row.artifactPath,
      usage: toJsonObject(row.usage),
      error: row.error,
      createdAt: row.createdAt.toISOString(),
    }));
  }

  async updateAgentRun(user: CurrentUser, body: Row) {
    const run = await this.prisma.insightAgentRun.findFirst({
      where: { id: idOf(body.runId), userId: user.userId },
    });
    if (!run)
      throw new BusinessException(ErrorCode.NOT_FOUND, 'Agent 运行不存在');
    const status = str(body.status, 24);
    const updated = await this.prisma.insightAgentRun.update({
      where: { id: run.id },
      data: { status, error: str(body.error, 2000) },
    });
    return { id: updated.id, status: updated.status };
  }

  async importAgentResult(user: CurrentUser, body: Row) {
    const run = await this.prisma.insightAgentRun.findFirst({
      where: { id: idOf(body.runId), userId: user.userId },
    });
    if (!run)
      throw new BusinessException(ErrorCode.NOT_FOUND, 'Agent 运行不存在');
    if (run.status === 'succeeded')
      return { runId: run.id, analysisId: null, imported: false };
    const skill = INSIGHT_AGENT_SKILLS.find(
      (item) => item.slug === run.skillSlug,
    );
    const result = toJsonObject(body.result);
    const required = skill?.outputSchema.required ?? [];
    if (required.some((key) => result[key] === undefined))
      throw new BusinessException(
        ErrorCode.BAD_REQUEST,
        `Agent 结果缺少字段：${required.filter((key) => result[key] === undefined).join(', ')}`,
      );
    const analysis = await this.prisma.insightAssetAnalysis.create({
      data: {
        userId: user.userId,
        kind: 'agent',
        title: `Agent · ${run.skillSlug}`,
        status: 'success',
        input: toJsonObject(run.input),
        result: toJsonObject({
          runId: run.id,
          skillSlug: run.skillSlug,
          result,
        }),
        model: 'agent',
      },
    });
    await this.prisma.insightAgentRun.update({
      where: { id: run.id },
      data: {
        status: 'succeeded',
        result: toJsonObject(result),
        usage: toJsonObject(body.usage ?? { reported: false }),
        artifactPath: str(body.artifactPath, 1000),
        error: '',
      },
    });
    await this.identity.audit(
      user.userId,
      '资产分析 Agent',
      `导入结果 ${run.commandCode}`,
    );
    return { runId: run.id, analysisId: analysis.id, imported: true };
  }
}
