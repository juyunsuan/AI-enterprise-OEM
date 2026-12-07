import {
  computeMediaCost,
  factsFromInput,
  mergeResultFacts,
  parseMediaMetering,
} from './media.pricing';
import { EMPTY_MEDIA_FACTS } from './media.types';
import type { MediaMetering } from './media.types';

function metering(patch: Partial<MediaMetering>): MediaMetering {
  return parseMediaMetering({
    provider: 'MediaKit',
    tool: 'test',
    basis: 'output_duration',
    unit: 'minute',
    unitScale: 60,
    listPriceRmb: 0.2,
    salePriceRmb: 0.2,
    resolutionTiers: [
      { maxShortEdge: 720, coefficient: 1 },
      { maxShortEdge: 1080, coefficient: 2 },
      { maxShortEdge: 1440, coefficient: 4 },
      { maxShortEdge: 2160, coefficient: 8 },
    ],
    fpsTiers: [
      { max: 30, coefficient: 1 },
      { max: 60, coefficient: 2 },
      { max: 120, coefficient: 4 },
    ],
    ...patch,
  });
}

describe('media pricing', () => {
  it('极速增强：10 分钟 1080P 60fps = 8 元', () => {
    const cost = computeMediaCost(
      metering({}),
      10,
      factsFromInput(
        { duration: 600, resolution: '1080p', fps: 60 },
        metering({}),
      ),
    );
    expect(cost.rmb).toBeCloseTo(8, 6);
    expect(cost.points).toBeCloseTo(80, 4);
    expect(cost.billingUnit).toBe('minute');
    expect(cost.lines[0].coefficient).toBe(4);
  });

  it('字幕擦除按累计擦除时长与版本系数计费', () => {
    const config = metering({
      basis: 'erase_duration',
      listPriceRmb: 1,
      salePriceRmb: 1,
      resolutionTiers: [],
      fpsTiers: [],
      versionCoefficients: { pro: 1, standard: 0.4 },
    });
    const cost = computeMediaCost(
      config,
      10,
      factsFromInput(
        {
          time_segment_filter: [
            [0, 60],
            [120, 180],
          ],
          mode: 'pro',
        },
        config,
      ),
    );
    expect(cost.lines[0].quantity).toBe(120);
    expect(cost.rmb).toBeCloseTo(2, 6);
  });

  it('图像工具按千次换算', () => {
    const config = metering({
      basis: 'image_count',
      unit: 'thousand',
      unitScale: 1000,
      listPriceRmb: 6,
      salePriceRmb: 6,
      resolutionTiers: [],
      fpsTiers: [],
    });
    const cost = computeMediaCost(
      config,
      10,
      factsFromInput({ count: 5000 }, config),
    );
    expect(cost.rmb).toBeCloseTo(30, 6);
  });

  it('Token 行与媒体行同时结算', () => {
    const config = metering({
      basis: 'input_duration',
      listPriceRmb: 0.08,
      salePriceRmb: 0.08,
      resolutionTiers: [],
      fpsTiers: [],
      tokenPricing: {
        inputRmbPerMillion: 6,
        outputRmbPerMillion: 30,
        cacheReadRmbPerMillion: 0,
        cacheWriteRmbPerMillion: 0,
        saleInputRmbPerMillion: 6,
        saleOutputRmbPerMillion: 30,
        costRate: 1,
      },
    });
    const cost = computeMediaCost(
      config,
      10,
      factsFromInput(
        { duration: 600, prompt_tokens: 1_000_000, completion_tokens: 100_000 },
        config,
      ),
    );
    expect(cost.lines).toHaveLength(3);
    expect(cost.rmb).toBeCloseTo(0.8 + 6 + 3, 6);
  });

  it('方舟视频任务从 usage/output 嵌套字段取实际时长', () => {
    const facts = mergeResultFacts(EMPTY_MEDIA_FACTS, {
      usage: { duration: 12, resolution: '720p', fps: 30 },
      output: { video_url: 'https://example.com/out.mp4' },
    });
    expect(facts.outputSeconds).toBe(12);
    expect(facts.resolution).toBe('720p');
    expect(facts.fps).toBe(30);
  });

  it('最低收费兜底', () => {
    const config = metering({
      basis: 'fixed_call',
      unit: 'call',
      unitScale: 1,
      listPriceRmb: 0.01,
      salePriceRmb: 0.01,
      minChargeRmb: 0.1,
      resolutionTiers: [],
      fpsTiers: [],
    });
    const cost = computeMediaCost(config, 10, factsFromInput({}, config));
    expect(cost.rmb).toBeCloseTo(0.1, 6);
  });
});
