import type { RecordingState } from '@baocut/protocol';

/*
 * 录制提词器的纯规则（录制提词器设计 docs/design/teleprompter §2–§7）：切稿子、三种滚动方式与兜底、跟录制状态的关系、
 * 位置与像素的换算、缩放与键盘。视图在 components/recording/surface-prompter*.tsx，语音定位在 prompter-follow.ts。
 *
 * 位置一律用「单元」（字或词的序号，可以是小数）存，不用像素：换字号、换窗口宽度后念稿的节奏不变，匀速、有声才滚、
 * 跟随语音只是三种办法改同一个数。
 */

export const clampN = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(Math.max(lo, hi), v));

// ---- 稿子（§3、§5.3 的切分） ----

export const MAX_UNITS = 100_000;

/** 汉字、假名、谚文按字；泰文等不用空格分词的按字素；其余按词。 */
const CHAR =
  '\\p{Script=Han}\\p{Script=Hiragana}\\p{Script=Katakana}\\p{Script=Hangul}\\p{Script=Thai}\\p{Script=Lao}\\p{Script=Khmer}\\p{Script=Myanmar}';
const UNIT = new RegExp(`(?=\\p{L})[${CHAR}]\\p{M}*|(?:(?![${CHAR}])[\\p{L}\\p{N}\\p{M}])+(?:['’.\\-](?:(?![${CHAR}])[\\p{L}\\p{N}\\p{M}])+)*`, 'gu');
const IS_CHAR = new RegExp(`^[${CHAR}]`, 'u');

export const units = (text: string): string[] => text.match(UNIT) ?? [];
/** 按字数的单元（不是词）。 */
export const isCharUnit = (unit: string): boolean => IS_CHAR.test(unit);

export interface PrompterSentence {
  i: number;
  text: string;
  /** 这一句第一个单元的序号。 */
  start: number;
  /** 有几个单元。 */
  len: number;
  /** 后面在段里换行。 */
  br: boolean;
}

export interface PrompterDoc {
  paras: PrompterSentence[][];
  sents: PrompterSentence[];
  /** 单元总数。 */
  total: number;
  /** 多数单元是词：界面说「词」，不说「字」。 */
  words: boolean;
}

/** 切句交给系统的分句，与语言无关。 */
const segmenter = new Intl.Segmenter(undefined, { granularity: 'sentence' });

/** 稿子切成段与句。空行分段，段里的换行也断句；没有字的行并进上一句。 */
export function parseScript(text: string): PrompterDoc {
  const paras: PrompterSentence[][] = [];
  const sents: PrompterSentence[] = [];
  let total = 0;
  let chars = 0;
  for (const block of text.replace(/\r\n?/g, '\n').split(/\n[ \t]*\n+/)) {
    const row: PrompterSentence[] = [];
    block.split('\n').forEach((line, li, all) => {
      const parts = Array.from(segmenter.segment(line.trim()), (x) => x.segment).filter((x) => x.trim());
      parts.forEach((t, k) => {
        const us = units(t);
        const last = row[row.length - 1];
        if (!us.length) {
          if (last) last.text += t;
          return;
        }
        const s: PrompterSentence = { i: sents.length, text: t, start: total, len: us.length, br: k === parts.length - 1 && li < all.length - 1 };
        total += us.length;
        chars += us.filter(isCharUnit).length;
        sents.push(s);
        row.push(s);
      });
    });
    if (row.length) {
      row[row.length - 1]!.br = false;
      paras.push(row);
    }
  }
  return { paras, sents, total, words: total > 0 && chars * 2 < total };
}

/** Markdown 去掉标记，只留要念的字：代码块、图片、链接地址、标题号、列表号、引用号、强调号与表格线都不念。 */
export function stripMarkdown(md: string): string {
  return md
    .replace(/\r\n?/g, '\n')
    .replace(/^---\n[\s\S]*?\n---\n/, '')
    .replace(/```[\s\S]*?```/g, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/^[ \t]*\|?[ \t:|-]{3,}\|?[ \t]*$/gm, '')
    .replace(/^[ \t]{0,3}(#{1,6}|>+)[ \t]*/gm, '')
    .replace(/^[ \t]*(?:[-*+]|\d+[.)])[ \t]+/gm, '')
    .replace(/(\*\*|__|~~|`)(?=\S)(.+?)\1/g, '$2')
    .replace(/(^|[^\w*])[*_](?!\s)([^*_\n]*[^*_\s])[*_](?!\w)/g, '$1$2')
    .replace(/[ \t]+$/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** 位置所在的那一句（到了结尾就是最后一句）；没有稿子时是 null。 */
export function sentenceAt(doc: PrompterDoc, pos: number): PrompterSentence | null {
  const list = doc.sents;
  let lo = 0;
  let hi = list.length - 1;
  let at = list[0] ?? null;
  while (lo <= hi) {
    const m = (lo + hi) >> 1;
    if (list[m]!.start <= pos) {
      at = list[m]!;
      lo = m + 1;
    } else hi = m - 1;
  }
  return at;
}

/** 改完稿子之后的位置：还能找到原来那一句就留在那里（取离原处最近的），找不到就停在差不多的地方。 */
export function carryPosition(before: PrompterDoc, pos: number, after: PrompterDoc): number {
  const cur = sentenceAt(before, pos);
  if (!cur || !after.total) return 0;
  const text = cur.text.trim();
  let hit: PrompterSentence | null = null;
  for (const s of after.sents) {
    if (s.text.trim() !== text) continue;
    if (!hit || Math.abs(s.i - cur.i) < Math.abs(hit.i - cur.i)) hit = s;
  }
  return hit ? hit.start + Math.min(pos - cur.start, hit.len - 1) : Math.min(pos, after.total);
}

/** 打开编辑时光标放在哪：正念到的那一句的开头（在原文里的字符位置）。 */
export function caretAt(text: string, doc: PrompterDoc, pos: number): number {
  const cur = sentenceAt(doc, pos);
  let from = 0;
  for (const s of doc.sents) {
    const t = s.text.trim();
    const at = text.indexOf(t, from);
    if (at < 0) return from;
    if (s === cur) return at;
    from = at + t.length;
  }
  return from;
}

/** 上一句 / 下一句的开头。念到一句中间时「上一句」先回到这一句的开头。 */
export function stepSentence(doc: PrompterDoc, pos: number, dir: 1 | -1): number {
  const cur = sentenceAt(doc, pos);
  if (!cur) return 0;
  if (dir > 0) return doc.sents[cur.i + 1]?.start ?? doc.total;
  if (pos - cur.start >= 2) return cur.start;
  return cur.i ? doc.sents[cur.i - 1]!.start : 0;
}

/** 照现在的速度念完要多久；几秒、几分钟还是几小时由数量级定，数字留给文案去写。 */
export function readingTime(total: number, speed: number): { unit: 'seconds' | 'minutes' | 'hours'; value: number } {
  const sec = Math.round((total / speed) * 60);
  if (sec < 60) return { unit: 'seconds', value: Math.max(1, sec) };
  if (sec < 3600) return { unit: 'minutes', value: Math.round(sec / 60) };
  return { unit: 'hours', value: Math.round(sec / 360) / 10 };
}

// ---- 滚动（§4） ----

export type PrompterMode = 'steady' | 'gated' | 'follow';
export const PROMPTER_MODES: readonly PrompterMode[] = ['steady', 'gated', 'follow'];
export const SPEED = { min: 60, max: 400, step: 10, chars: 220, words: 140 } as const;
export const SIZE = { min: 20, max: 96, step: 2, def: 32 } as const;
export const ALPHA = { min: 30, max: 100, step: 5, def: 80 } as const;
/** 手动挪位置之后多久自动滚动才接着走。 */
export const HOLD_MS = 1500;
/** 一直有人声却对不上稿子，过这么多秒提示。 */
export const LOST_AFTER = 5;
/** 停顿多久算停了：句子里的小停顿不停，免得一顿一顿的。 */
export const PAUSE_MS = 600;

/** 没调过速度时，按字数的稿子每分钟 220 字，按词的 140 词。 */
export const speedOf = (doc: Pick<PrompterDoc, 'words'>, saved: number | null): number => saved ?? (doc.words ? SPEED.words : SPEED.chars);
export const nudgeSpeed = (v: number, dir: 1 | -1): number => clampN(Math.round(v / SPEED.step + dir) * SPEED.step, SPEED.min, SPEED.max);

/** 识别模型此刻的情形。 */
export type FollowModel = 'ready' | 'missing' | 'downloading' | 'busy' | 'slow' | 'failed' | 'offline' | 'unsupported';
export type PrompterNote = 'no-microphone' | 'no-permission' | 'language' | Exclude<FollowModel, 'ready'>;

export interface PrompterEnv {
  /** 录制选了麦克风。 */
  microphone: boolean;
  /** 系统允许用麦克风。 */
  permission: boolean;
  /** 还没问到时 null。 */
  model: FollowModel | null;
  /** 稿子的语言在模型的语言表里。 */
  language: boolean;
}

/** 选的方式在当前条件下能不能用，不能用退到哪一档、为什么（§5.5）。 */
export function resolveMode(mode: PrompterMode, env: PrompterEnv): { mode: PrompterMode; note: PrompterNote | null; action: 'permission' | 'download' | null } {
  if (mode === 'steady') return { mode: 'steady', note: null, action: null };
  if (!env.microphone) return { mode: 'steady', note: 'no-microphone', action: null };
  if (!env.permission) return { mode: 'steady', note: 'no-permission', action: 'permission' };
  if (mode === 'gated') return { mode: 'gated', note: null, action: null };
  if (env.model === null) return { mode: 'gated', note: null, action: null };
  if (env.model === 'unsupported') return { mode: 'gated', note: 'unsupported', action: null };
  if (!env.language) return { mode: 'gated', note: 'language', action: null };
  if (env.model === 'ready') return { mode: 'follow', note: null, action: null };
  return { mode: 'gated', note: env.model, action: env.model === 'missing' ? 'download' : null };
}

// ---- 有没有在说话（只看麦克风电平） ----

export interface VoiceGate {
  /** 环境底噪（0–1，与 `meterLevel` 同一刻度）。 */
  floor: number;
  /** 最近一次听到人声的时刻（毫秒）；没听到过时 null。 */
  last: number | null;
}

export const initGate = (): VoiceGate => ({ floor: 0.2, last: null });
/** 高出底噪多少算有人声；安静的房间里也至少要这么响。 */
const GATE_ABOVE = 0.14;
const GATE_MIN = 0.3;

/** 收到一格电平：安静时底噪很快降下来，持续的噪声让它慢慢升上去（约 10 秒追上）。 */
export function gateLevel(gate: VoiceGate, level: number, dt: number, now: number): VoiceGate {
  const loud = level > Math.max(GATE_MIN, gate.floor + GATE_ABOVE);
  const floor = level < gate.floor ? gate.floor + (level - gate.floor) * Math.min(1, dt * 4) : gate.floor + (level - gate.floor) * Math.min(1, dt * 0.1);
  return { floor, last: loud ? now : gate.last };
}

/** 此刻算不算在说话：停下来不到 `PAUSE_MS` 的还算；跟随语音数出了几秒声时收得更紧（`hang`）。 */
export const isSpeaking = (gate: VoiceGate, now: number, hang: number = PAUSE_MS): boolean => gate.last !== null && now - gate.last <= hang;

// ---- 运行状态，以及与录制状态的关系（§2 那张表） ----

/** 提词窗眼里录制走到哪一步。 */
export type PrompterPhase = 'launcher' | 'picker' | 'countdown' | 'starting' | 'recording' | 'paused' | 'finishing' | 'closed';

/**
 * 从录制状态看走到哪一步：正在录的那次（准备、倒计时、录制中、收尾）优先，没有时看启动器与选取。两样都没有时 null——
 * 刚按下开始、Runtime 还没报来那次录制时就是这样，提词窗照旧等着。
 */
export function prompterPhase(recording: RecordingState | null, session: 'launcher' | 'picker' | null): PrompterPhase | null {
  if (recording === 'countdown' || recording === 'recording' || recording === 'paused') return recording;
  if (recording === 'preparing') return 'starting';
  if (recording === 'stopping' || recording === 'finalizing' || recording === 'importing') return 'finishing';
  return session;
}

export interface PrompterRun {
  /** 念到哪。 */
  pos: number;
  /** 开始录制时回到哪。 */
  start: number;
  /** 正在自动滚。 */
  playing: boolean;
  /** 用户自己按了暂停：录制的「继续」不替他恢复。 */
  held: boolean;
  /** 手动挪过位置，到这个时刻（毫秒）之前自动滚动不动。 */
  holdUntil: number;
}

export const initRun = (): PrompterRun => ({ pos: 0, start: 0, playing: false, held: false, holdUntil: 0 });
const beforeRecording = (phase: PrompterPhase): boolean => phase === 'launcher' || phase === 'picker';

/** 匀速与有声才滚走一步，dt 秒。跟随语音的位置由 prompter-follow 给，不走这里。 */
export function advance(run: PrompterRun, dt: number, o: { mode: PrompterMode; speed: number; total: number; now: number; speaking: boolean }): PrompterRun {
  if (!run.playing || o.now < run.holdUntil || o.mode === 'follow') return run;
  if (o.mode === 'gated' && !o.speaking) return run;
  return { ...run, pos: Math.min(o.total, run.pos + (o.speed / 60) * dt) };
}

/**
 * 录制走到下一个阶段时提词窗怎么动：倒计时与正在开始停在起点；录制中自动滚；录制暂停跟着停，继续时接着滚，
 * 但用户自己按过暂停的不替他恢复；重新开始与丢弃回到起点；收尾停下。录制会话结束后，下一次从头开始。
 */
export function onPhase(run: PrompterRun, from: PrompterPhase, to: PrompterPhase): PrompterRun {
  if (from === to) return run;
  if (to === 'closed') return initRun();
  if (to === 'countdown' || to === 'starting' || beforeRecording(to)) {
    // 启动器与选取覆盖层之间来回，试讲不受影响。
    if (beforeRecording(from) && beforeRecording(to)) return run;
    return { ...run, pos: run.start, playing: false, held: false, holdUntil: 0 };
  }
  if (to === 'recording') return { ...run, playing: !run.held };
  return { ...run, playing: false };
}

/** 按暂停 / 继续。念完了再按就从头来。 */
export function toggleRun(run: PrompterRun, total: number): PrompterRun {
  if (run.playing) return { ...run, playing: false, held: true };
  return { ...run, pos: run.pos >= total ? 0 : run.pos, playing: true, held: false, holdUntil: 0 };
}

/** 手动挪位置：立即生效，之后 1.5 秒自动滚动才从新位置接着走。录制开始前没在滚时，挪到的地方就是新的起点。 */
export function moveRun(run: PrompterRun, pos: number, total: number, phase: PrompterPhase, now: number): PrompterRun {
  const p = clampN(pos, 0, total);
  const next = { ...run, pos: p, holdUntil: run.playing ? now + HOLD_MS : 0 };
  if (!run.playing && (beforeRecording(phase) || phase === 'countdown')) next.start = p;
  return next;
}

// ---- 位置与像素（视图量好每句占的行交过来） ----

/** 一行：顶端的高度，从第几个单元开始。 */
export interface PrompterLine {
  y: number;
  pos: number;
}

/**
 * 每一行从第几个字词开始：rows[i] 是第 i 句占的几段（一段在一行里，y 是行顶），一句的字词按各段的宽分摊。
 * 按行而不是按句换算：一行里有好几句、一句占好几行时，滚动都匀。
 */
export function lineMap(doc: PrompterDoc, rows: ReadonlyArray<ReadonlyArray<{ y: number; w: number }>>): PrompterLine[] {
  const lines: PrompterLine[] = [];
  doc.sents.forEach((s, i) => {
    const parts = rows[i] ?? [];
    const all = parts.reduce((n, r) => n + r.w, 0);
    let w = 0;
    for (const r of parts) {
      if (!lines.length || r.y > lines[lines.length - 1]!.y + 1) lines.push({ y: r.y, pos: s.start + (all ? (w / all) * s.len : 0) });
      w += r.w;
    }
  });
  return lines;
}

function lineAt(lines: readonly PrompterLine[], key: 'y' | 'pos', v: number): number {
  let i = lines.length - 1;
  while (i > 0 && lines[i]![key] > v) i--;
  return i;
}

/** 念到 pos 时，阅读线对着的高度。最后一行到了就停住：念完时它正好在阅读线上。 */
export function yAt(lines: readonly PrompterLine[], pos: number): number {
  if (!lines.length) return 0;
  const i = lineAt(lines, 'pos', pos);
  const l = lines[i]!;
  const n = lines[i + 1];
  return n ? l.y + (n.y - l.y) * clampN((pos - l.pos) / (n.pos - l.pos), 0, 1) : l.y;
}

export function posAt(lines: readonly PrompterLine[], y: number): number {
  if (!lines.length) return 0;
  const i = lineAt(lines, 'y', y);
  const l = lines[i]!;
  const n = lines[i + 1];
  return n ? l.pos + (n.pos - l.pos) * clampN((y - l.y) / (n.y - l.y), 0, 1) : l.pos;
}

/** 跟随语音只在换行时动，不在一行里微抖：念到哪一行，就对着哪一行。 */
export const snapLine = (lines: readonly PrompterLine[], pos: number): number => (lines.length ? lines[lineAt(lines, 'pos', pos)]!.y : 0);

/** 往回 / 往前一行（返回字词位置）；到头了就停在头上。 */
export function stepLine(lines: readonly PrompterLine[], pos: number, dir: 1 | -1): number {
  const hit = dir > 0 ? lines.find((l) => l.pos > pos + 0.01) : lines.filter((l) => l.pos < pos - 0.01).pop();
  return hit ? hit.pos : pos;
}

/** 一句切成一个个字词（标点跟着前一个）：跟随语音时当前句里念过的逐个变暗。切开的只是颜色，换行不变。 */
export function pieces(sent: PrompterSentence): Array<{ text: string; pos: number }> {
  const out: Array<{ text: string; pos: number }> = [];
  let end = 0;
  for (const m of sent.text.matchAll(UNIT)) {
    if (out.length) out[out.length - 1]!.text += sent.text.slice(end, m.index);
    out.push({ text: (out.length ? '' : sent.text.slice(0, m.index)) + m[0], pos: sent.start + out.length });
    end = m.index + m[0].length;
  }
  if (out.length) out[out.length - 1]!.text += sent.text.slice(end);
  return out;
}

// ---- 窗（§2）。摆在哪块屏幕、收进屏幕里由主进程管（apps/desktop 的 recording-rules.ts） ----

export interface PrompterBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export const PROMPTER_MIN = { width: 320, height: 120 } as const;

/** 选区域时的工具条：缺省在屏幕顶上往下 48；被提词窗压住时让到它下面 12，下面放不下就不动。坐标都相对这块屏幕。 */
export const AREA_TOOLS = { width: 560, height: 48, top: 48, gap: 12 } as const;
export function areaToolsTop(prompter: PrompterBox | null, screen: { x: number; y: number; width: number; height: number }): number {
  if (!prompter) return AREA_TOOLS.top;
  const left = (screen.width - AREA_TOOLS.width) / 2;
  const x = prompter.x - screen.x;
  const y = prompter.y - screen.y;
  const overlaps = x < left + AREA_TOOLS.width && left < x + prompter.width && y < AREA_TOOLS.top + AREA_TOOLS.height && AREA_TOOLS.top < y + prompter.height;
  const below = y + prompter.height + AREA_TOOLS.gap;
  return overlaps && below + AREA_TOOLS.height <= screen.height ? below : AREA_TOOLS.top;
}

/** 拖四边四角缩放：对边不动，不小于 320 × 120。 */
export function resizeBox(box: PrompterBox, handle: string, dx: number, dy: number): PrompterBox {
  let x0 = box.x;
  let y0 = box.y;
  let x1 = box.x + box.width;
  let y1 = box.y + box.height;
  if (handle.includes('w')) x0 = Math.min(x0 + dx, x1 - PROMPTER_MIN.width);
  if (handle.includes('e')) x1 = Math.max(x1 + dx, x0 + PROMPTER_MIN.width);
  if (handle.includes('n')) y0 = Math.min(y0 + dy, y1 - PROMPTER_MIN.height);
  if (handle.includes('s')) y1 = Math.max(y1 + dy, y0 + PROMPTER_MIN.height);
  return { x: Math.round(x0), y: Math.round(y0), width: Math.round(x1 - x0), height: Math.round(y1 - y0) };
}

/** 窄到放不下时速度收进「外观」里（320 是最小宽度）。 */
export const speedInBar = (width: number): boolean => width >= 420;

// ---- 键盘（§7，提词窗有焦点时） ----

export type PrompterKey = 'blur' | 'toggle' | 'line-prev' | 'line-next' | 'prev' | 'next' | 'slower' | 'faster';
const KEYS: Record<string, PrompterKey> = {
  ArrowUp: 'line-prev',
  ArrowDown: 'line-next',
  PageUp: 'prev',
  PageDown: 'next',
  ArrowLeft: 'slower',
  ArrowRight: 'faster',
};

/** 按键换成动作；null 表示不接。编辑稿子时只接 Esc；焦点在按钮上时空格仍是按那个按钮。 */
export function keyAction(key: string, o: { editing?: boolean; onControl?: boolean } = {}): PrompterKey | null {
  if (key === 'Escape') return 'blur';
  if (o.editing) return null;
  if (key === ' ') return o.onControl ? null : 'toggle';
  return KEYS[key] ?? null;
}

// ---- 记住的设置 ----

export interface PrompterPrefs {
  open: boolean;
  text: string;
  mode: PrompterMode;
  /** 稿子的语言：`auto` 或 BCP-47 语言码。 */
  language: string;
  speed: number | null;
  size: number;
  alpha: number;
  mirror: boolean;
  /** 上次的位置与大小（屏幕坐标）；没挪过时 null。 */
  box: PrompterBox | null;
}

export const DEFAULT_PROMPTER: PrompterPrefs = {
  open: false,
  text: '',
  mode: 'steady',
  language: 'auto',
  speed: null,
  size: SIZE.def,
  alpha: ALPHA.def,
  mirror: false,
  box: null,
};

/** 读回存着的设置：不认识的值退回缺省，数值收进范围。 */
export function mergePrompterPrefs(saved: unknown): PrompterPrefs {
  const v = (saved && typeof saved === 'object' ? saved : {}) as Record<string, unknown>;
  const num = <T>(x: unknown, r: { min: number; max: number }, d: T): number | T => (typeof x === 'number' && Number.isFinite(x) ? clampN(x, r.min, r.max) : d);
  const b = v.box as Record<string, unknown> | null | undefined;
  const box = b && typeof b === 'object' && ['x', 'y', 'width', 'height'].every((k) => Number.isFinite(b[k])) ? b : null;
  return {
    open: v.open === true,
    text: typeof v.text === 'string' ? v.text : '',
    mode: PROMPTER_MODES.includes(v.mode as PrompterMode) ? (v.mode as PrompterMode) : 'steady',
    language: typeof v.language === 'string' && v.language ? v.language : 'auto',
    speed: num(v.speed, SPEED, null),
    size: num(v.size, SIZE, SIZE.def),
    alpha: num(v.alpha, ALPHA, ALPHA.def),
    mirror: v.mirror === true,
    box: box ? { x: box.x as number, y: box.y as number, width: box.width as number, height: box.height as number } : null,
  };
}
