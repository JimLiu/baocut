/**
 * 预览的画质（架构设计 §9.4）：停住时按画布像素画内核的原帧（与导出同一份）；播放中画的内容不变，分辨率按实测的耗时定：
 * 先按显示大小画（不超过最高一档预算），画不过来才降，由画布的 CSS 尺寸放大到显示大小。
 */

/** 停住时画原尺寸；播放中按像素预算画。 */
export type PaintQuality = 'exact' | 'playback';

/**
 * 播放中一帧最多画多少像素，从高到低。最低一档是保底：再慢也不往下降。档数少，是因为换一次尺寸，内核要重建那台渲染器的排版与
 * 素材缓存（`RENDERER_SLOTS`，内容多时零点几秒到一秒多）。最高一档不再往上加：4K 30 fps 的视频按 2560×1440 播放
 * 放不下（实测起播后就降档、掉帧），按 1920×1080 放得下。
 */
export const PLAYBACK_BUDGETS = [1920 * 1080, 1280 * 720, 960 * 540] as const;

/** 一帧在主线程上最多占帧间隔的几成：剩下的留给界面更新与浏览器合成。 */
const FRAME_SHARE = 0.75;
/** 按最近这么多帧的中位数判断：一两帧的尖峰不算。 */
const WINDOW = 12;
/** 起播与换尺寸之后的头几帧要建缓存，不算。 */
const WARM_UP = 3;
/** 起播时升回高一档又画不过来：先隔这么多次起播再试。 */
const RETRY_PLAYS = 4;

export interface PaintSize {
  width: number;
  height: number;
}

/**
 * 这一帧画多大：序列画布乘 `scale`（画布像素相对序列画布的比例）取整。播放中超过 `budget`（像素数）的按同一比例缩到预算之内
 * （不比停住时大）。
 */
export function paintSize(canvas: PaintSize, scale: number, quality: PaintQuality, budget: number = PLAYBACK_BUDGETS[0]): PaintSize {
  const pixels = canvas.width * scale * canvas.height * scale;
  const factor = quality === 'playback' && pixels > budget ? Math.sqrt(budget / pixels) : 1;
  return {
    width: Math.max(1, Math.round(canvas.width * scale * factor)),
    height: Math.max(1, Math.round(canvas.height * scale * factor)),
  };
}

/**
 * 媒体元素的画面读成多大：不比输出大（按铺满输出缩小），源区域由内核按比例取。播放中与输出只差取整的 1 像素时就读成输出的尺寸：
 * 整幅的视频与画布逐像素同尺寸时内核直接照拷，差 1 像素就要整幅重采样（1464×824 实测一帧 1 ms 对 11 ms）。停住时不这样取整，
 * 画面与导出的取法一致。
 */
export function pictureSize(source: PaintSize, output: PaintSize, quality: PaintQuality): PaintSize {
  const fit = Math.min(1, Math.max(output.width / source.width, output.height / source.height));
  const width = Math.max(1, Math.round(source.width * fit));
  const height = Math.max(1, Math.round(source.height * fit));
  const near = Math.abs(width - output.width) <= 1 && Math.abs(height - output.height) <= 1;
  return quality === 'playback' && near ? { width: output.width, height: output.height } : { width, height };
}

/** 画一帧花的主线程毫秒：`total` 里 `upload` 是从媒体元素读画面、送进内核的那一段。 */
export interface PaintCost {
  total: number;
  upload: number;
}

/** 一窗里的典型耗时（中位数），与量它时一帧画多少像素。 */
interface Measured extends PaintCost {
  pixels: number;
}

/**
 * 播放与拖动的像素预算：从最高一档起，实测画不过来就降，一次降到估出来画得过来的那一档。估的时候 `upload` 当作不随分辨率变
 * （主要是从视频元素读回画面，1080p 的源几乎不变），其余与像素数成正比。4K 的源读得小也会快一些，所以估出来哪一档都放不下时
 * 只降一档，再量。
 *
 * 播放中只降不升（换尺寸会顿一下）；起播时按上一次播放的耗时看能不能升回去，机器一时忙不会让画面一直糊着。升上去又画不过来，
 * 就隔几次起播再试（每次失败加倍），慢的机器不会每次起播都先顿一下。
 */
export class PlaybackBudget {
  #index = 0;
  #pixels = 0;
  #dragging = false;
  #skip = WARM_UP;
  #costs: PaintCost[] = [];
  /** 最近一次播放量到的（拖动的不算：那里没有对元素与界面更新）。 */
  #played: Measured | null = null;
  /** 这一档是起播时升上来的。 */
  #raised = false;
  /** 还要隔几次起播才再试着升；下一次失败后隔几次。 */
  #wait = 0;
  #backoff = RETRY_PLAYS;

  /** 现在的预算（像素数）。 */
  get pixels(): number {
    return PLAYBACK_BUDGETS[this.#index]!;
  }

  /** 换了一部视频：从头来。 */
  reset(): void {
    this.#index = 0;
    this.#played = null;
    this.#raised = false;
    this.#wait = 0;
    this.#backoff = RETRY_PLAYS;
    this.#clear();
  }

  /** 起播。`display` 是按显示大小画要多少像素，`interval` 是帧间隔（毫秒）。 */
  begin(display: number, interval: number): void {
    this.#clear();
    this.#raised = false;
    if (this.#wait > 0) {
      this.#wait--;
      return;
    }
    const played = this.#played;
    if (!played || display <= this.pixels) return;
    const higher = PLAYBACK_BUDGETS.findIndex((budget) => estimate(played, Math.min(display, budget)) <= interval * FRAME_SHARE);
    if (higher < 0 || higher >= this.#index) return;
    this.#index = higher;
    this.#raised = true;
  }

  /** 画好了一帧：`pixels` 是这一帧画了多少像素，`interval` 是帧间隔（毫秒），`dragging` 是停着拖动时画的。 */
  record(cost: PaintCost, pixels: number, interval: number, dragging = false): void {
    if (pixels !== this.#pixels || dragging !== this.#dragging) this.#clear();
    this.#pixels = pixels;
    this.#dragging = dragging;
    if (this.#skip > 0) {
      this.#skip--;
      return;
    }
    this.#costs.push(cost);
    if (this.#costs.length < WINDOW) return;
    if (this.#costs.length > WINDOW) this.#costs.shift();
    const typical = { total: median(this.#costs, 'total'), upload: median(this.#costs, 'upload'), pixels };
    if (!dragging) this.#played = typical;
    const limit = interval * FRAME_SHARE;
    if (typical.total <= limit) return;
    // 预算比这一帧还大的那几档，降过去画的还是一样大。
    const smaller = PLAYBACK_BUDGETS.findIndex((budget, index) => index > this.#index && budget < pixels);
    if (smaller < 0) return;
    const fits = PLAYBACK_BUDGETS.findIndex((budget, index) => index >= smaller && estimate(typical, budget) <= limit);
    this.#index = fits >= 0 ? fits : smaller;
    if (this.#raised && !dragging) {
      this.#wait = this.#backoff;
      this.#backoff *= 2;
    }
    this.#raised = false;
    this.#clear();
  }

  #clear(): void {
    this.#costs = [];
    this.#skip = WARM_UP;
  }
}

function median(costs: readonly PaintCost[], key: keyof PaintCost): number {
  return costs.map((cost) => cost[key]).sort((a, b) => a - b)[costs.length >> 1]!;
}

/** 画 `pixels` 个像素估计要多少毫秒。 */
function estimate(measured: Measured, pixels: number): number {
  const upload = Math.min(measured.upload, measured.total);
  return upload + ((measured.total - upload) * pixels) / measured.pixels;
}
