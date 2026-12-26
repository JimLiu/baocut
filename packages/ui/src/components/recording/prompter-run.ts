import { create } from 'zustand';
import {
  advance,
  carryPosition,
  initRun,
  MAX_UNITS,
  moveRun,
  nudgeSpeed,
  onPhase,
  parseScript,
  posAt,
  speedOf,
  stepLine,
  stepSentence,
  toggleRun,
  yAt,
  type PrompterDoc,
  type PrompterKey,
  type PrompterLine,
  type PrompterMode,
  type PrompterPhase,
  type PrompterRun,
} from '../../model/recording-prompter.ts';
import { useRecordingPrompter } from '../../state/recording-prompter-store.ts';

/*
 * 提词窗这一扇窗里的状态与动作（录制提词器设计 §2–§4）：切好的稿子、念到哪、在不在滚、是不是在编辑。只活在提词窗的页面里，
 * 不写盘；稿子与外观在 state/recording-prompter-store.ts。收起提词窗只是把窗藏起来，这里的位置还在，再打开接着念。
 */

export interface PrompterRunStore {
  doc: PrompterDoc;
  run: PrompterRun;
  phase: PrompterPhase;
  editing: boolean;
  /** 进编辑时的稿子与位置：改完按原来那一句找回位置。 */
  base: { doc: PrompterDoc; pos: number; start: number } | null;
  /** 窗里量好的每一行（阅读区写进来）。 */
  lines: PrompterLine[];
}

const first = parseScript(useRecordingPrompter.getState().text);

export const usePrompterRun = create<PrompterRunStore>()(() => ({
  doc: first,
  run: initRun(),
  phase: 'closed',
  editing: !first.total,
  base: null,
  lines: [],
}));

const get = usePrompterRun.getState;
const set = usePrompterRun.setState;
const prefs = () => useRecordingPrompter.getState();

export const currentSpeed = (): number => speedOf(get().doc, prefs().speed);

// ---- 稿子 ----

export function setScript(text: string): void {
  prefs().patch({ text });
  set({ doc: parseScript(text) });
}

export function editScript(): void {
  const s = get();
  if (!s.editing) set({ editing: true, base: { doc: s.doc, pos: s.run.pos, start: s.run.start } });
}

/** 改完：留在原来念到的那一句；没有稿子或超过上限时还留在编辑里。 */
export function doneEdit(): void {
  const { editing, doc, base, run } = get();
  if (!editing || !doc.total || doc.total > MAX_UNITS) return;
  const pos = base ? carryPosition(base.doc, base.pos, doc) : 0;
  const start = base ? carryPosition(base.doc, base.start, doc) : 0;
  set({ editing: false, base: null, run: { ...run, pos, start } });
}

/** 换成另一份稿子（带入、清空）：从头开始。返回换掉的那份，撤销用。 */
export function replaceScript(text: string): string {
  const old = prefs().text;
  set({ base: null });
  setScript(text);
  return old;
}

/** 提词窗打开：没有稿子时直接进编辑。 */
export function onOpened(): void {
  if (!get().doc.total) set({ editing: true });
}

// ---- 滚动 ----

export function enterPhase(phase: PrompterPhase): void {
  const from = get().phase;
  if (from === phase) return;
  // 倒计时一开始就要能念：编辑自动完成。
  if (phase === 'countdown' || phase === 'starting') doneEdit();
  set((s) => ({ phase, run: onPhase(s.run, from, phase) }));
}

/** 匀速与有声才滚走一步；念完就停。 */
export function tick(dt: number, mode: PrompterMode, speaking: boolean): void {
  const { run, doc } = get();
  const next = advance(run, dt, { mode, speed: currentSpeed(), total: doc.total, now: Date.now(), speaking });
  if (next !== run) set({ run: next.pos >= doc.total ? { ...next, playing: false } : next });
}

/** 跟随语音认到的位置；念到结尾就停。 */
export function followTo(pos: number, done: boolean): void {
  const { run } = get();
  if (!run.playing || Date.now() < run.holdUntil) return;
  if (pos !== run.pos || done) set({ run: { ...run, pos, playing: !done } });
}

function moveTo(pos: number): void {
  const { run, doc, phase } = get();
  set({ run: moveRun(run, pos, doc.total, phase, Date.now()) });
}

/** 滚轮、触控板：按像素挪，立即生效。 */
export function scrollBy(dy: number): void {
  const { lines, run } = get();
  moveTo(posAt(lines, yAt(lines, run.pos) + dy));
}

/** 键盘、工具条与全局快捷键共用的动作。 */
export function act(key: Exclude<PrompterKey, 'blur'>): void {
  const { run, doc, lines } = get();
  if (key === 'toggle') set({ run: toggleRun(run, doc.total) });
  else if (key === 'prev' || key === 'next') moveTo(stepSentence(doc, run.pos, key === 'next' ? 1 : -1));
  else if (key === 'line-prev' || key === 'line-next') moveTo(stepLine(lines, run.pos, key === 'line-next' ? 1 : -1));
  else prefs().patch({ speed: nudgeSpeed(currentSpeed(), key === 'faster' ? 1 : -1) });
}
