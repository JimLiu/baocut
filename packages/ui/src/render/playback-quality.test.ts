import { expect, test } from 'vitest';

import { PLAYBACK_BUDGETS, PlaybackBudget, paintSize, pictureSize } from './playback-quality.ts';

const [FHD, HD, QUARTER] = PLAYBACK_BUDGETS;
const FPS_30 = 1000 / 30;
const FPS_60 = 1000 / 60;

test('停住时按画布像素画原尺寸', () => {
  expect(paintSize({ width: 1920, height: 1080 }, 0.684, 'exact')).toEqual({ width: 1313, height: 739 });
  expect(paintSize({ width: 1920, height: 1080 }, 1, 'exact')).toEqual({ width: 1920, height: 1080 });
  expect(paintSize({ width: 3840, height: 2160 }, 1, 'exact', QUARTER)).toEqual({ width: 3840, height: 2160 });
  expect(paintSize({ width: 1920, height: 1080 }, 0, 'exact')).toEqual({ width: 1, height: 1 });
});

test('播放中缩到像素预算之内，比例不变，不比停住时大', () => {
  const sizes = [
    { canvas: { width: 1920, height: 1080 }, scale: 0.684 },
    { canvas: { width: 1920, height: 1080 }, scale: 1 },
    { canvas: { width: 3840, height: 2160 }, scale: 1 },
    { canvas: { width: 1080, height: 1920 }, scale: 0.4 },
    { canvas: { width: 1080, height: 1080 }, scale: 1 },
  ];
  for (const budget of PLAYBACK_BUDGETS)
    for (const { canvas, scale } of sizes) {
      const exact = paintSize(canvas, scale, 'exact');
      const playback = paintSize(canvas, scale, 'playback', budget);
      expect(playback.width * playback.height).toBeLessThanOrEqual(budget * 1.01);
      expect(playback.width).toBeLessThanOrEqual(exact.width);
      expect(playback.height).toBeLessThanOrEqual(exact.height);
      expect(Math.abs(playback.width / playback.height - canvas.width / canvas.height)).toBeLessThan(0.01);
    }
  expect(paintSize({ width: 1920, height: 1080 }, 0.684, 'playback', QUARTER)).toEqual({ width: 960, height: 540 });
  // 缺省是最高一档：1080p 的预览按显示大小画。
  expect(paintSize({ width: 1920, height: 1080 }, 0.684, 'playback')).toEqual({ width: 1313, height: 739 });
  // 本来就在预算之内的（竖屏的小预览）不变。
  expect(paintSize({ width: 1080, height: 1920 }, 0.4, 'playback', QUARTER)).toEqual({ width: 432, height: 768 });
});

test('播放中铺满画布的画面读成与输出同一个尺寸；停住时与别的比例照原来的取整', () => {
  const source = { width: 1920, height: 1080 };
  // 1464×824 按比例取整是 1465×824，差 1 像素。
  expect(pictureSize(source, { width: 1464, height: 824 }, 'exact')).toEqual({ width: 1465, height: 824 });
  expect(pictureSize(source, { width: 1464, height: 824 }, 'playback')).toEqual({ width: 1464, height: 824 });
  // 每一种显示大小都一样。
  for (let scale = 0.1; scale <= 1; scale += 0.003)
    for (const canvas of [source, { width: 1080, height: 1920 }]) {
      const output = paintSize(canvas, scale, 'playback');
      expect(pictureSize(canvas, output, 'playback')).toEqual(output);
    }
  // 比例不同的铺满输出、不放大。
  expect(pictureSize({ width: 1254, height: 1254 }, { width: 960, height: 540 }, 'playback')).toEqual({ width: 960, height: 960 });
  expect(pictureSize({ width: 640, height: 360 }, { width: 960, height: 540 }, 'playback')).toEqual({ width: 640, height: 360 });
});

/** 画 `count` 帧：读画面 `upload` 毫秒，其余在 1920×1080 上 `rest` 毫秒、与像素数成正比。返回每帧之后的预算。 */
function run(budget: PlaybackBudget, count: number, { upload = 0, rest, display = FHD as number, interval = FPS_30, dragging = false }: {
  upload?: number;
  rest: number;
  display?: number;
  interval?: number;
  dragging?: boolean;
}): number[] {
  return Array.from({ length: count }, () => {
    const pixels = Math.min(display, budget.pixels);
    budget.record({ total: upload + (rest * pixels) / FHD, upload }, pixels, interval, dragging);
    return budget.pixels;
  });
}

test('画得过来就一直按显示大小', () => {
  const budget = new PlaybackBudget();
  budget.begin(FHD, FPS_30);
  expect(new Set(run(budget, 100, { upload: 8, rest: 12 }))).toEqual(new Set([FHD]));
});

test('画不过来：头几帧不算，看够一窗后一次降到放得下的那一档', () => {
  const budget = new PlaybackBudget();
  budget.begin(FHD, FPS_30);
  const seen = run(budget, 40, { upload: 8, rest: 30 });
  expect(seen.slice(0, 14)).toEqual(Array(14).fill(FHD));
  // 8 + 30 = 38 毫秒超过 25；720p 估 8 + 13.3。
  expect(new Set(seen.slice(14))).toEqual(new Set([HD]));

  // 估得出最低一档才放得下的不逐档试。
  const heavy = new PlaybackBudget();
  expect(new Set(run(heavy, 60, { upload: 8, rest: 60 }))).toEqual(new Set([FHD, QUARTER]));
  // 估出来哪一档都放不下：只降一档再量；到了最低一档不再往下。
  const slow = new PlaybackBudget();
  expect([...new Set(run(slow, 80, { upload: 8, rest: 400 }))]).toEqual([FHD, HD, QUARTER]);
  // 读画面占大头（4K 的源）、小一点就放得下的，停在中间那一档。
  const source = new PlaybackBudget();
  for (let i = 0; i < 80; i++) source.record(source.pixels === FHD ? { total: 32, upload: 30 } : { total: 21, upload: 20 }, source.pixels, FPS_30);
  expect(source.pixels).toBe(HD);
  // 帧间隔短的更早降。
  const fast = new PlaybackBudget();
  expect(run(fast, 40, { upload: 8, rest: 12, interval: FPS_60 }).at(-1)).toBe(QUARTER);
  // 显示得比 720p 还小：720p 那一档画的还是一样大，直接到下一档。
  const small = new PlaybackBudget();
  expect([...new Set(run(small, 60, { rest: 200, display: 1000 * 562 }))]).toEqual([FHD, QUARTER]);
});

test('一两帧的尖峰、换尺寸之后的头几帧不会降档', () => {
  const budget = new PlaybackBudget();
  for (let i = 0; i < 10; i++) {
    run(budget, 10, { rest: 10 });
    run(budget, 2, { rest: 300 });
  }
  expect(budget.pixels).toBe(FHD);
  // 每次换尺寸都先慢 3 帧。
  for (let i = 0; i < 10; i++) {
    run(budget, 3, { rest: 300, display: FHD - i });
    run(budget, 12, { rest: 10, display: FHD - i });
  }
  expect(budget.pixels).toBe(FHD);
});

test('播放中只降不升；下一次起播时估得过来才升回去', () => {
  const budget = new PlaybackBudget();
  budget.begin(FHD, FPS_30);
  run(budget, 15, { rest: 60 });
  expect(budget.pixels).toBe(QUARTER);
  // 还是慢：再起播也不升。
  run(budget, 20, { rest: 60 });
  budget.begin(FHD, FPS_30);
  expect(budget.pixels).toBe(QUARTER);
  // 机器闲下来了：这一次播放里不换，下一次起播升回去。
  expect(new Set(run(budget, 60, { rest: 10 }))).toEqual(new Set([QUARTER]));
  budget.begin(FHD, FPS_30);
  expect(budget.pixels).toBeGreaterThanOrEqual(FHD);
});

test('升上去又画不过来：隔几次起播再试，越隔越久', () => {
  const budget = new PlaybackBudget();
  // 像素一多就慢得不成比例：低档的耗时估不出来。
  const play = () => {
    budget.begin(FHD, FPS_30);
    const started = budget.pixels;
    for (let i = 0; i < 40; i++) {
      const pixels = Math.min(FHD, budget.pixels);
      budget.record({ total: pixels > QUARTER ? 100 : 2, upload: 0 }, pixels, FPS_30);
    }
    return started > QUARTER;
  };
  const tries = Array.from({ length: 20 }, play);
  expect(tries.flatMap((tried, i) => (tried ? [i] : []))).toEqual([0, 1, 6, 15]);
});

test('拖动也按耗时降，但不拿它的耗时来升', () => {
  const budget = new PlaybackBudget();
  run(budget, 30, { rest: 40, interval: 1000 / 15, dragging: true });
  expect(budget.pixels).toBe(FHD);
  run(budget, 30, { rest: 120, interval: 1000 / 15, dragging: true });
  expect(budget.pixels).toBe(QUARTER);
  run(budget, 30, { rest: 1, interval: 1000 / 15, dragging: true });
  budget.begin(FHD, FPS_30);
  expect(budget.pixels).toBe(QUARTER);
});

test('换一部视频从最高一档重来', () => {
  const budget = new PlaybackBudget();
  run(budget, 15, { rest: 60 });
  expect(budget.pixels).toBe(QUARTER);
  budget.reset();
  expect(budget.pixels).toBe(FHD);
});
