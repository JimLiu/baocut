import type { ListenHeard, ListenModel, ListenState, ModelBundleStatus } from '@baocut/protocol';
import type { RecordingPrompterFollow } from '@baocut/ui';

/*
 * 提词窗的「跟随语音」在主进程里的一半（提词器设计 §5）：提词窗不连 Runtime，由这里代它问识别模型装了没有、开始与停下监听、转交
 * 麦克风的声音、下载模型，并把「能不能跟、为什么」交给它显示。
 *   · 提词窗说要听时每隔一会儿说一声还在听：别的任务用完模型、监听被别处停掉，都靠它接上。
 *   · 跟不上（`slow`）与出错（`failed`）的这次录制里不再试；录完、提词窗关掉，或模型重新装好才清掉。
 * 发请求由 recording-service.ts 给进来，所以能不带 Electron 单测。声音与文字只经过，不留。
 */

export interface PrompterListeningDeps {
  model(): Promise<ListenModel>;
  start(language: string | null): Promise<ListenState>;
  push(pcm: string, at: number): Promise<{ state: ListenState; heard: ListenHeard | null }>;
  stop(): Promise<unknown>;
  /** 下载模型；确认的字节数与计划不一致时抛错。不给字节数时只算一遍计划：不能下载的原因从这里抛出来。 */
  install(bundleId: string, confirmBytes: number | null): Promise<unknown>;
  /** 模型包的状态一变就叫一声；返回不再听。 */
  watchModels(onBundle: (bundle: Pick<ModelBundleStatus, 'bundleId'>) => void): () => void;
  onChange(): void;
  beatMs?: number;
}

export interface ListeningContext {
  connected: boolean;
  /** 提词窗活着（藏着的也算）：要知道模型的情形。 */
  alive: boolean;
  /** 正在录的那次；没有时 null。 */
  recordingId: string | null;
  /** 正在收尾：模型要留给导入与转录，不再开始听。 */
  finishing: boolean;
}

export interface PrompterListening {
  sync(context: ListeningContext): void;
  /** 提词窗要不要听，稿子是什么语言（null 是让模型自己判断）。 */
  listen(on: boolean, language: string | null): void;
  /** 一小段声音（16 位小端样本）；轮到识别的那一次带回听到的文字。 */
  push(pcm: Uint8Array, at: number): Promise<ListenHeard | null>;
  download(): Promise<void>;
  view(): RecordingPrompterFollow | null;
  dispose(): void;
}

const IDLE: ListeningContext = { connected: false, alive: false, recordingId: null, finishing: false };

export function createPrompterListening(deps: PrompterListeningDeps): PrompterListening {
  let context = IDLE;
  let model: ListenModel | null = null;
  let wanted: { language: string | null } | null = null;
  /** 监听此刻的状态；`slow` 与 `failed` 留到清掉为止。 */
  let state: ListenState = 'idle';
  let timer: NodeJS.Timeout | null = null;
  /** 停下、断线之后，之前发出去的那些请求的回答都不作数。 */
  let round = 0;
  let asking: { again: boolean } | null = null;
  let unwatch: (() => void) | null = null;

  const over = () => state === 'slow' || state === 'failed';
  const settle = (next: ListenState) => {
    if (state === next) return;
    state = next;
    // 让出模型的这两种要停下才能再开始；停在这里，不让心跳又把它叫起来。
    if (over()) halt();
    deps.onChange();
  };

  const beat = async () => {
    const mine = round;
    try {
      const next = await deps.start(wanted?.language ?? null);
      if (mine === round) settle(next);
    } catch {
      // 断线由 `sync` 管；别的错误下一拍再试。
    }
  };
  /** 不再听：Runtime 那边也停下，把模型让出来。 */
  const halt = () => {
    if (!timer) return;
    clearInterval(timer);
    timer = null;
    round++;
    if (context.connected) void deps.stop().catch(() => {});
  };
  const update = () => {
    const on = !!wanted && context.connected && context.alive && !context.finishing && model?.state === 'ready' && !over();
    if (on && !timer) {
      timer = setInterval(() => void beat(), deps.beatMs ?? 1500);
      void beat();
    } else if (!on && timer) {
      halt();
      settle('idle');
    }
  };

  /** 问一次模型的情形；正问着时记下，问完再问一次。 */
  const refresh = async () => {
    if (asking) return void (asking.again = true);
    const mine = (asking = { again: false });
    try {
      const next = await deps.model();
      if (asking !== mine) return;
      // 刚装好：之前的失败不作数。
      if (next.state === 'ready' && (model?.state === 'missing' || model?.state === 'downloading')) state = 'idle';
      if (JSON.stringify(next) !== JSON.stringify(model)) {
        model = next;
        deps.onChange();
      }
      update();
    } catch {
      // 断线，或 Runtime 正在关：留着上一次的，重连时重新问。
    } finally {
      if (asking === mine) {
        asking = null;
        if (mine.again) void refresh();
      }
    }
  };

  return {
    sync(next) {
      const before = context;
      context = next;
      const live = next.connected && next.alive;
      if (!next.alive || (before.recordingId && before.recordingId !== next.recordingId)) {
        if (over()) state = 'idle';
      }
      if (live && !(before.connected && before.alive)) {
        void refresh();
        unwatch ??= deps.watchModels((bundle) => {
          if (!model || bundle.bundleId === model.bundleId) void refresh();
        });
      } else if (!live && (before.connected || before.alive)) {
        asking = null;
        model = null;
        if (!next.alive) {
          wanted = null;
          unwatch?.();
          unwatch = null;
        }
      }
      update();
    },
    listen(on, language) {
      const changed = !!wanted && wanted.language !== language;
      wanted = on ? { language } : null;
      if (on && changed && timer) void beat();
      update();
    },
    async push(pcm, at) {
      if (!timer) return null;
      const mine = round;
      try {
        const reply = await deps.push(Buffer.from(pcm.buffer, pcm.byteOffset, pcm.byteLength).toString('base64'), at);
        if (mine !== round) return null;
        settle(reply.state);
        return reply.heard;
      } catch {
        return null;
      }
    },
    async download() {
      if (!model || model.state !== 'missing') return;
      try {
        await deps.install(model.bundleId, model.bytes);
      } finally {
        // 开始下载了，或大小变了：都要重新问，按钮上写着的才是现在的。
        await refresh();
      }
    },
    view() {
      if (!context.connected) return { model: 'offline', languages: [], bytes: null, progress: null };
      if (!model) return null;
      const { languages, bytes, progress } = model;
      const now = model.state === 'ready' && (state === 'busy' || state === 'slow' || state === 'failed') ? state : model.state;
      return { model: now, languages, bytes, progress };
    },
    dispose() {
      halt();
      unwatch?.();
      unwatch = null;
    },
  };
}
