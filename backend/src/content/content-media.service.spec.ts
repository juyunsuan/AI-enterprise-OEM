import type { CurrentUser } from '../auth/current-user';
import { stub } from '../../test/doubles';
import { ContentMediaService, type JobControl } from './content-media.service';
import type { ContentModelSettingService } from './model-setting.service';

const user = stub<CurrentUser>({ userId: 'u1' });
const input = {
  url: 'https://upstream.example/result.png',
  kind: 'image',
  name: 'x.png',
};

function build() {
  const registerUrl = jest.fn(async () => ({
    id: -12,
    url: 'https://oss.example/local.png',
  }));
  const service = new ContentMediaService(stub<ContentModelSettingService>({}));
  service.setLocalAssetSink({
    putLocal: jest.fn(async () => ({
      id: -11,
      url: 'https://oss.example/local.png',
    })),
    registerUrl,
  });
  const deliver = (source: string) =>
    (
      service as unknown as {
        registerDeliverable: (
          control: JobControl,
          user: CurrentUser,
          input: { url: string; kind: string; name: string },
        ) => Promise<{
          ok: boolean;
          assetId: string;
          url: string;
          message: string;
        }>;
      }
    ).registerDeliverable({ source }, user, input);
  return { deliver, registerUrl };
}

describe('ContentMediaService 产物登记分流', () => {
  it('画布 / 工作室产物交给任务层入本站台账', async () => {
    const { deliver, registerUrl } = build();
    for (const source of ['canvas', 'studio', 'workbench']) {
      const result = await deliver(source);
      expect(result).toMatchObject({ ok: true, assetId: '', url: input.url });
    }
    expect(registerUrl).not.toHaveBeenCalled();
  });

  it('普通小工具产物下载后存本站 OSS 台账', async () => {
    const { deliver, registerUrl } = build();
    const result = await deliver('tool');
    expect(result).toMatchObject({
      ok: true,
      assetId: '-12',
      url: 'https://oss.example/local.png',
    });
    expect(registerUrl).toHaveBeenCalledTimes(1);
  });
});
