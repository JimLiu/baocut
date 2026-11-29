/**
 * 内置浏览器宿主的截图与排队（docs/design/browser/browser-design.md §6「截图」）。不碰 Electron：截图由调用方给的函数取，
 * 这里管排队、超时、空帧判定与缩放。
 *
 * - 同一时刻只截一张（全局一条队列），每个标签上的命令也一条一条做（`SerialQueue`）。
 * - 每次取帧都带超时：页面不在绘制时 `capturePage` 不报错，只是不返回。
 * - 空的或全透明的图不交出去：重试到时限为止，还是空就是「没有画面」。
 */

/** 超时：调用方据此给出自己的错误码。 */
export class TimeoutError extends Error {
  constructor(label: string, ms: number) {
    super(`${label} did not finish within ${ms} ms`);
    this.name = 'TimeoutError';
  }
}

/** 取消（Runtime 发了 `cancel`，或连接断了）。 */
export class AbortedError extends Error {
  constructor() {
    super('The request was cancelled');
    this.name = 'AbortedError';
  }
}

export function throwIfAborted(signal: AbortSignal | undefined): void {
  if (signal?.aborted) throw new AbortedError();
}

/** 给一个 Promise 加时限。到点以 `TimeoutError` 失败；原来的 Promise 晚到的结果与错误都丢掉。 */
export function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new TimeoutError(label, ms)), ms);
  });
  promise.catch(() => {});
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

/** 等一会儿；取消时立刻以 `AbortedError` 失败。用定时器，不用动画帧：后台页面的动画帧可能是停的。 */
export function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new AbortedError());
    const onAbort = () => {
      clearTimeout(timer);
      reject(new AbortedError());
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

/**
 * 一次只做一件事的队列：后来的等前面的做完（不管成败）。排着队时被取消的不再开始。
 */
export class SerialQueue {
  #tail: Promise<unknown> = Promise.resolve();
  #length = 0;

  get length(): number {
    return this.#length;
  }

  run<T>(task: () => Promise<T>, signal?: AbortSignal): Promise<T> {
    this.#length++;
    const started = this.#tail.then(() => {
      throwIfAborted(signal);
      return task();
    });
    this.#tail = started.catch(() => {}).finally(() => this.#length--);
    return started;
  }
}

export interface Size {
  width: number;
  height: number;
}

export interface Rect extends Size {
  x: number;
  y: number;
}

/** 截图的最大宽度（§5「宽不超过 1280 px」）。 */
export const MAX_SHOT_WIDTH = 1280;

/** 缩到宽不超过 `max`，按比例，至少 1 px。没超的原样返回。 */
export function fitWidth(size: Size, max = MAX_SHOT_WIDTH): Size {
  if (size.width <= max) return { width: size.width, height: size.height };
  return { width: max, height: Math.max(1, Math.round((size.height * max) / size.width)) };
}

/** BGRA / RGBA 位图是不是全透明（或根本没有像素）：每个像素的 alpha 都是 0。 */
export function isBlankBitmap(bitmap: Uint8Array): boolean {
  if (bitmap.length < 4) return true;
  for (let i = 3; i < bitmap.length; i += 4) if (bitmap[i] !== 0) return false;
  return true;
}

/**
 * 元素的截图区域：`quad` 是 CDP 盒模型的四个点（CSS 像素，相对视口），乘上标签的缩放比例换成视图的坐标，与视口求交、取整。
 * 与视口没有交集时为 null。
 */
export function elementRect(quad: readonly number[], zoom: number, viewport: Size): Rect | null {
  if (quad.length < 8 || !(zoom > 0)) return null;
  const xs = [quad[0]!, quad[2]!, quad[4]!, quad[6]!];
  const ys = [quad[1]!, quad[3]!, quad[5]!, quad[7]!];
  const left = Math.max(0, Math.min(...xs) * zoom);
  const top = Math.max(0, Math.min(...ys) * zoom);
  const right = Math.min(viewport.width, Math.max(...xs) * zoom);
  const bottom = Math.min(viewport.height, Math.max(...ys) * zoom);
  const x = Math.floor(left);
  const y = Math.floor(top);
  const width = Math.ceil(right) - x;
  const height = Math.ceil(bottom) - y;
  if (!(width > 0 && height > 0)) return null;
  return { x, y, width, height };
}

/** 截到的图里调用方要用到的部分（Electron 的 `NativeImage`）。 */
export interface FrameImage {
  isEmpty(): boolean;
  getSize(): Size;
  toBitmap(): Uint8Array;
  resize(options: { width: number; height?: number; quality?: 'good' | 'better' | 'best' }): FrameImage;
  toJPEG(quality: number): Uint8Array;
}

export interface CaptureOptions {
  /** 一次取帧的时限。 */
  attemptMs?: number;
  /** 一共试多久：刚挪进停放窗口的视图要等一两帧才有画面。 */
  totalMs?: number;
  /** 两次之间隔多久。 */
  retryMs?: number;
  quality?: number;
  signal?: AbortSignal;
}

export interface Shot {
  data: string;
  width: number;
  height: number;
}

/** 等不到非空画面：调用方回 `BROWSER_SCREENSHOT_NO_FRAME`。 */
export class NoFrameError extends Error {
  constructor(reason: string) {
    super(`No frame from the page: ${reason}`);
    this.name = 'NoFrameError';
  }
}

/** 全局一条截图队列（§6「同一时刻只截一张」）。 */
const shots = new SerialQueue();

/**
 * 取一张非空的画面，缩到宽不超过 1280 px，编成 JPEG 的 base64。全局排队；每次取帧带超时，空的、全透明的或超时的重试，
 * 到 `totalMs` 还没有就以 `NoFrameError` 失败。
 */
export function captureShot(grab: () => Promise<FrameImage>, options: CaptureOptions = {}, queue: SerialQueue = shots): Promise<Shot> {
  const quality = options.quality ?? 80;
  return captureFrame(
    grab,
    (image) => {
      const size = image.getSize();
      const target = fitWidth(size);
      const scaled = target.width === size.width ? image : image.resize({ width: target.width, height: target.height, quality: 'good' });
      const final = scaled.getSize();
      if (!(final.width > 0 && final.height > 0)) return null;
      return { data: Buffer.from(scaled.toJPEG(quality)).toString('base64'), width: final.width, height: final.height };
    },
    options,
    queue,
  );
}

/**
 * 取一张非空的画面交给 `use`（交回 null 算没取到，再试）。全局排队、每次带超时、空图与全透明的重试，到 `totalMs` 还没有就以
 * `NoFrameError` 失败。`captureShot` 与网页标注的截图（`picker.ts`）共用。
 */
export function captureFrame<I extends FrameImage, T>(grab: () => Promise<I>, use: (image: I) => T | null, options: CaptureOptions = {}, queue: SerialQueue = shots): Promise<T> {
  const attemptMs = options.attemptMs ?? 2_000;
  const totalMs = options.totalMs ?? 4_000;
  const retryMs = options.retryMs ?? 50;
  const signal = options.signal;
  return queue.run(async () => {
    const deadline = Date.now() + totalMs;
    let reason = 'the capture returned an empty image';
    for (;;) {
      throwIfAborted(signal);
      try {
        const image = await withTimeout(grab(), attemptMs, 'capturePage');
        if (!image.isEmpty() && !isBlankBitmap(image.toBitmap())) {
          const out = use(image);
          if (out !== null) return out;
        }
        reason = 'the page has not painted a frame';
      } catch (error) {
        if (error instanceof AbortedError) throw error;
        reason = error instanceof TimeoutError ? 'the capture timed out (the page is not painting)' : error instanceof Error ? error.message : String(error);
      }
      if (Date.now() + retryMs >= deadline) throw new NoFrameError(reason);
      await sleep(retryMs, signal);
    }
  }, signal);
}

/**
 * 取一帧，先 `capturePage`（1.5 秒时限，空图不算），不行再走 CDP 的 `Page.captureScreenshot`（屏幕锁着时 `capturePage` 报错，
 * CDP 照常能截，2026-11-28 macOS 实测）。没给 `viaCdp` 时只有前一条。
 */
export async function frameWithFallback<I extends FrameImage>(viaPage: () => Promise<I>, viaCdp?: () => Promise<I>): Promise<I> {
  if (!viaCdp) return viaPage();
  try {
    const image = await withTimeout(viaPage(), 1_500, 'capturePage');
    if (!image.isEmpty() && !isBlankBitmap(image.toBitmap())) return image;
  } catch {
    // 往下走 CDP。
  }
  return viaCdp();
}
