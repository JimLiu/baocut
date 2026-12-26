/*
 * 不录进画面的小窗（提词器设计 §6）：把 BaoCut 也录进去（`includeSelf`）时，提词窗、控制条与摄像头预览按窗口排除。
 * 名单与录制的状态一变就整份交给 Runtime；录制中新开的小窗先登记、再显示，免得头几帧被录进去。
 * 只在 macOS 上用：Windows 靠内容保护。发请求由 recording-service.ts 给进来，所以能不带 Electron 单测。
 */

export interface ExclusionContext {
  /** 提词窗、控制条与摄像头预览的窗口 ID（`sources` 里的写法），藏着的也算。 */
  windowIds: string[];
  /** 正把 BaoCut 也录进去的那次；`on` 是已经在采集（之前只是登记，采集开始才看得出排除成没成）。 */
  recording: { id: string; on: boolean } | null;
}

export interface WindowExclusion {
  sync(context: ExclusionContext): void;
  /** 登记好了再显示；等不到就照样显示。没在录、或整个 BaoCut 都不进画面时马上显示。 */
  whenKeptOut(show: () => void): void;
  /** 断线了：对方忘了名单，重连后重新交。 */
  reset(): void;
  /** 这次录制里有小窗会被录进去。 */
  captured(): boolean;
}

export function createWindowExclusion(deps: { send(windowIds: string[]): Promise<boolean>; onChange(): void; timeoutMs?: number }): WindowExclusion {
  let key: string | null = null;
  let recording: ExclusionContext['recording'] = null;
  let sent: Promise<void> = Promise.resolve();
  let captured = false;
  const settle = (next: boolean) => {
    if (captured === next) return;
    captured = next;
    deps.onChange();
  };

  return {
    sync(context) {
      const windowIds = [...context.windowIds].sort();
      const next = JSON.stringify([windowIds, context.recording]);
      if (next === key) return;
      key = next;
      recording = context.recording;
      if (!recording) settle(false);
      sent = deps.send(windowIds).then(
        (applied) => {
          if (key === next) settle(!!context.recording?.on && !applied);
        },
        () => {
          if (key === next) settle(!!context.recording?.on);
        },
      );
    },
    whenKeptOut(show) {
      if (!recording) return show();
      let shown = false;
      const once = () => {
        if (shown) return;
        shown = true;
        clearTimeout(timer);
        show();
      };
      const timer = setTimeout(once, deps.timeoutMs ?? 1500);
      void sent.then(once);
    },
    reset() {
      key = null;
      recording = null;
      settle(false);
    },
    captured: () => captured,
  };
}

/** Electron 的 `getMediaSourceId()`（`window:<CGWindowID>:0`）里的窗口 ID；取不到时 null。 */
export function windowIdOf(mediaSourceId: string): string | null {
  return /^window:([1-9]\d*):/.exec(mediaSourceId)?.[1] ?? null;
}
