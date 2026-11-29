import { describe, expect, it } from 'vitest';
import { AbortedError, NoFrameError, SerialQueue, TimeoutError, captureShot, elementRect, fitWidth, isBlankBitmap, sleep, withTimeout } from './capture.ts';
import { fakeImage } from './testing/fake-tabs.ts';

describe('SerialQueue', () => {
  it('runs tasks one at a time in order, even when one fails', async () => {
    const queue = new SerialQueue();
    const log: string[] = [];
    const task = (name: string, ms: number, fail = false) => async () => {
      log.push(`start ${name}`);
      await sleep(ms);
      log.push(`end ${name}`);
      if (fail) throw new Error(name);
      return name;
    };
    const a = queue.run(task('a', 20, true));
    const b = queue.run(task('b', 1));
    await expect(a).rejects.toThrow('a');
    await expect(b).resolves.toBe('b');
    expect(log).toEqual(['start a', 'end a', 'start b', 'end b']);
  });

  it('skips a task cancelled while it waited', async () => {
    const queue = new SerialQueue();
    let ran = false;
    const first = queue.run(() => sleep(20));
    const controller = new AbortController();
    const second = queue.run(async () => {
      ran = true;
    }, controller.signal);
    controller.abort();
    await first;
    await expect(second).rejects.toBeInstanceOf(AbortedError);
    expect(ran).toBe(false);
  });
});

describe('withTimeout', () => {
  it('fails with TimeoutError when the promise never settles', async () => {
    await expect(withTimeout(new Promise(() => {}), 10, 'capturePage')).rejects.toBeInstanceOf(TimeoutError);
  });
  it('passes the value through', async () => {
    await expect(withTimeout(Promise.resolve(3), 100, 'x')).resolves.toBe(3);
  });
});

describe('geometry', () => {
  it('fits the width to 1280 keeping the ratio', () => {
    expect(fitWidth({ width: 2560, height: 1600 })).toEqual({ width: 1280, height: 800 });
    expect(fitWidth({ width: 800, height: 600 })).toEqual({ width: 800, height: 600 });
  });

  it('detects fully transparent bitmaps', () => {
    expect(isBlankBitmap(new Uint8Array(0))).toBe(true);
    expect(isBlankBitmap(new Uint8Array([10, 20, 30, 0, 1, 1, 1, 0]))).toBe(true);
    expect(isBlankBitmap(new Uint8Array([10, 20, 30, 0, 1, 1, 1, 255]))).toBe(false);
  });

  it('scales the element quad by the zoom factor and clips to the viewport', () => {
    const quad = [10, 20, 110, 20, 110, 70, 10, 70];
    expect(elementRect(quad, 1, { width: 800, height: 600 })).toEqual({ x: 10, y: 20, width: 100, height: 50 });
    expect(elementRect(quad, 1.5, { width: 800, height: 600 })).toEqual({ x: 15, y: 30, width: 150, height: 75 });
    expect(elementRect([700, 500, 900, 500, 900, 700, 700, 700], 1, { width: 800, height: 600 })).toEqual({ x: 700, y: 500, width: 100, height: 100 });
    expect(elementRect([900, 700, 950, 700, 950, 750, 900, 750], 1, { width: 800, height: 600 })).toBeNull();
  });
});

describe('captureShot', () => {
  const fast = { attemptMs: 20, totalMs: 100, retryMs: 5 };

  it('returns a JPEG no wider than 1280 px', async () => {
    const shot = await captureShot(async () => fakeImage(2560, 1440), fast, new SerialQueue());
    expect(shot.width).toBe(1280);
    expect(shot.height).toBe(720);
    expect(Buffer.from(shot.data, 'base64')[0]).toBe(0xff);
  });

  it('retries blank frames and fails with NoFrameError when it never paints', async () => {
    let calls = 0;
    await expect(
      captureShot(
        async () => {
          calls++;
          return fakeImage(800, 600, 0);
        },
        fast,
        new SerialQueue(),
      ),
    ).rejects.toBeInstanceOf(NoFrameError);
    expect(calls).toBeGreaterThan(1);
  });

  it('treats an empty image and a hanging capture as no frame', async () => {
    await expect(captureShot(async () => fakeImage(0, 0), fast, new SerialQueue())).rejects.toBeInstanceOf(NoFrameError);
    await expect(captureShot(() => new Promise(() => {}), fast, new SerialQueue())).rejects.toThrow(/timed out/);
  });

  it('succeeds once the page paints', async () => {
    let calls = 0;
    const shot = await captureShot(async () => (++calls < 3 ? fakeImage(800, 600, 0) : fakeImage(800, 600)), fast, new SerialQueue());
    expect(shot.width).toBe(800);
    expect(calls).toBe(3);
  });

  it('takes one capture at a time across tabs', async () => {
    const queue = new SerialQueue();
    let active = 0;
    let peak = 0;
    const grab = async () => {
      active++;
      peak = Math.max(peak, active);
      await sleep(10);
      active--;
      return fakeImage(10, 10);
    };
    await Promise.all([captureShot(grab, fast, queue), captureShot(grab, fast, queue), captureShot(grab, fast, queue)]);
    expect(peak).toBe(1);
  });
});
