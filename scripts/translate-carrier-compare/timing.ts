/**
 * 句内对时的偏差：同一份译文，按块对齐切出的字幕（Worker 的 `cues.json`，记作 C）与只有句级对齐、按显示宽度插值切出的
 * 字幕（`translationCues`，智能体自译现在的做法，记作 S）比，句内切点的时间差多少。背景见智能体自译对齐设计 §6.1。
 *
 * 用法：node scripts/translate-carrier-compare/timing.ts <corpus> <run-dir>…（run-dir 是 compare.ts 的 `<out>/<videoId>.lines.none`）
 *
 * 口径：每句把两边字幕条的文字去掉空白后首尾相接，得到「译文第 k 个字 → 时间」的分段线性函数（每条字幕内按字数线性）。
 * 在 S 的句内切点（S 的每条字幕的起点，首条除外）上量 S 的时间减 C 的时间：正数是 S 比按块对齐的晚出现。只量 C 落成块对齐
 * （对齐器以 `llm-` 起头）的句子；两边文字去空白后长度不同的句子跳过并计数。另报 C 的切点上的同一差值、各自切成几条的句数、
 * 调用的 token 与费用，以及 `translate-lines` 回答里块标记占的字数。
 */
import fs from 'node:fs';
import path from 'node:path';
import { readSpeechWords, translationCues, type CueTranslationUnit } from '../../packages/jobs/src/pipelines/caption-cues.ts';

type Point = { at: number; t: number };

const strip = (s: string) => s.replace(/\s+/g, '');

/** 字幕条 → (字偏移, 时间) 的折点；每条两个点：起点与终点。 */
function profile(cues: Array<{ text: string; start: number; end: number }>): { points: Point[]; length: number; starts: number[] } {
  const points: Point[] = [];
  const starts: number[] = [];
  let at = 0;
  for (const cue of cues) {
    const n = [...strip(cue.text)].length;
    starts.push(at);
    points.push({ at, t: cue.start }, { at: at + n, t: cue.end });
    at += n;
  }
  return { points, length: at, starts };
}

/** 偏移 k 处的时间：落在某条字幕里按字数线性；正好在两条之间时取后一条的起点（文字出现的时刻）。 */
function timeAt(points: Point[], k: number): number {
  for (let i = 0; i < points.length; i += 2) {
    const a = points[i]!;
    const b = points[i + 1]!;
    if (k < b.at || (k === b.at && i + 2 >= points.length)) {
      if (k <= a.at) return a.t;
      return a.t + ((b.t - a.t) * (k - a.at)) / Math.max(1, b.at - a.at);
    }
  }
  return points.at(-1)!.t;
}

const quantile = (xs: number[], q: number) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(q * s.length))]!;
};
const round = (x: number | null, d = 2) => (x === null ? null : Math.round(x * 10 ** d) / 10 ** d);
const share = (xs: number[], limit: number) => (xs.length ? round(xs.filter((x) => Math.abs(x) > limit).length / xs.length, 3) : null);

function stats(xs: number[]) {
  const abs = xs.map(Math.abs);
  return {
    n: xs.length,
    medianAbs: round(quantile(abs, 0.5)),
    p90Abs: round(quantile(abs, 0.9)),
    maxAbs: round(abs.length ? Math.max(...abs) : null),
    over05: share(xs, 0.5),
    over1: share(xs, 1),
    over2: share(xs, 2),
    meanSigned: round(xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null),
  };
}

const MARK = /\|(?:\\.|[^|\\])*\|/g;

function callStats(file: string) {
  const byKind: Record<string, { calls: number; input: number; output: number; cacheRead: number; cacheWrite: number; cost: number }> = {};
  let answerChars = 0;
  let markChars = 0;
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    if (!line.trim()) continue;
    const call = JSON.parse(line);
    const k = (byKind[call.kind] ??= { calls: 0, input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: 0 });
    k.calls++;
    const u = call.usage ?? {};
    k.input += u.input_tokens ?? u.prompt_tokens ?? 0;
    k.output += u.output_tokens ?? u.completion_tokens ?? 0;
    k.cacheRead += u.cache_read_input_tokens ?? 0;
    k.cacheWrite += u.cache_creation_input_tokens ?? 0;
    k.cost += u.costUSD ?? 0;
    if (call.kind === 'translate-lines' && typeof call.text === 'string') {
      answerChars += call.text.length;
      markChars += (call.text.match(MARK) ?? []).join('').length;
    }
  }
  return { byKind, translateAnswerChars: answerChars, markChars, markShare: round(answerChars ? markChars / answerChars : null, 3) };
}

const [corpus, ...runs] = process.argv.slice(2);
if (!corpus || !runs.length) throw new Error('usage: timing.ts <corpus> <run-dir>…');
const rows: unknown[] = [];
const all = { s: [] as number[], c: [] as number[] };
for (const dir of runs) {
  const videoId = path.basename(dir).split('.')[0]!;
  const doc = JSON.parse(fs.readFileSync(path.join(corpus, `${videoId}.json`), 'utf8'));
  const speech = readSpeechWords(doc.speech);
  if (!speech) throw new Error(`${videoId}: not a speech body`);
  const translation = JSON.parse(fs.readFileSync(path.join(dir, 'translation.json'), 'utf8'));
  const worker = JSON.parse(fs.readFileSync(path.join(dir, 'cues.json'), 'utf8'));
  const scale: number = worker.timescale;
  const cByUnit = new Map<string, Array<{ text: string; start: number; end: number }>>();
  for (const cue of worker.cues) {
    if (!cue.unitId) continue;
    const list = cByUnit.get(cue.unitId) ?? [];
    list.push({ text: cue.text, start: cue.start / scale, end: cue.end / scale });
    cByUnit.set(cue.unitId, list);
  }
  const units = translation.units as Array<CueTranslationUnit & { alignment: { split?: { aligner?: string } } | null }>;
  const sentenceLevel = units.map((u) => ({ ...u, alignment: u.alignment ? { sourceWordIds: (u.alignment as never as { sourceWordIds: string[] }).sourceWordIds } : null }));
  const sCues = translationCues(speech, sentenceLevel);
  const sByUnit = new Map<string, Array<{ text: string; start: number; end: number }>>();
  for (const cue of sCues) {
    const unitId = cue.id.replace(/^q-/, '').replace(/~\d+$/, '');
    // translationCues 的 ID 是 q-<首词 ID>，首词就是那一句的伪词，ID 为单元 ID（后几块跟 ~n）。
    const list = sByUnit.get(unitId) ?? [];
    list.push({ text: cue.text, start: cue.start, end: cue.end });
    sByUnit.set(unitId, list);
  }
  const deltasS: number[] = [];
  const deltasC: number[] = [];
  let measured = 0;
  let skippedText = 0;
  let blockAligned = 0;
  const splitS = units.filter((u) => (sByUnit.get(u.id)?.length ?? 0) > 1).length;
  const splitC = units.filter((u) => (cByUnit.get(u.id)?.length ?? 0) > 1).length;
  const aligners: Record<string, number> = {};
  const examples: unknown[] = [];
  for (const unit of units) {
    const tag = unit.alignment?.split?.aligner ?? (unit.alignment ? 'sentence' : 'none');
    aligners[tag] = (aligners[tag] ?? 0) + 1;
    if (!tag.startsWith('llm-')) continue;
    blockAligned++;
    const s = sByUnit.get(unit.id);
    const c = cByUnit.get(unit.id);
    if (!s || !c) continue;
    const ps = profile(s);
    const pc = profile(c);
    if (ps.length !== pc.length) {
      skippedText++;
      continue;
    }
    if (s.length < 2 && c.length < 2) continue;
    measured++;
    const local: number[] = [];
    for (const k of ps.starts.slice(1)) {
      const d = timeAt(ps.points, k) - timeAt(pc.points, k);
      deltasS.push(d);
      local.push(d);
    }
    for (const k of pc.starts.slice(1)) deltasC.push(timeAt(ps.points, k) - timeAt(pc.points, k));
    if (local.length && Math.max(...local.map(Math.abs)) > 1)
      examples.push({ unit: unit.id, worst: round(Math.max(...local.map(Math.abs))), s, c });
  }
  all.s.push(...deltasS);
  all.c.push(...deltasC);
  rows.push({
    videoId,
    words: doc.words,
    language: doc.language,
    units: units.length,
    aligners,
    blockAligned,
    splitS,
    splitC,
    measured,
    skippedText,
    atSCuts: stats(deltasS),
    atCCuts: stats(deltasC),
    calls: callStats(path.join(dir, 'calls.jsonl')),
    examples: examples.sort((a, b) => (b as { worst: number }).worst - (a as { worst: number }).worst).slice(0, 8),
  });
}
console.log(JSON.stringify({ rows, total: { atSCuts: stats(all.s), atCCuts: stats(all.c) } }, null, 2));
