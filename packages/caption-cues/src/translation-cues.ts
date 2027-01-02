import { EditorWasmError, EditorWasmUnavailable, blockTimedChunks, translationTiming, type BlockPieceTiming } from '@baocut/editor-wasm';
import type { Id } from '@baocut/protocol';
import { deriveCues, type DerivedCue } from './derive-cues.ts';
import { displayWidth } from './cue-text.ts';
import { CUE_PARAMS, splitUntimed, type CueParams, type Json, type SpeechWord, type SpeechWords } from './speech-words.ts';

/** 译文 → 字幕条，以及只换一句译文的那几条。 */

/** 译文单元里切字幕要用的几项（`baocut.translation/2`，视频格式规范 §5.3）。 */
export interface CueTranslationUnit {
  id: Id;
  naturalText: string;
  displayRewrite?: { text: string } | undefined;
  alignment: { sourceWordIds: readonly Id[] } | null;
  status: string;
}

/** `w12~3`（没有词时间的段拆出来的块）→ `w12`。 */
export const baseWordId = (id: string) => id.replace(/~\d+$/, '');

/**
 * 译文单元 → 字幕条（素材时钟，秒）：一句译文的时间取原句成员词（`alignment.sourceWordIds`）的时间，按 `splitUntimed`
 * 在空白与标点处拆开、时间按显示宽度插值，再交 `deriveCues` 贪心切条（一条不超过 7 秒、不跨出原句）。显示宽度按
 * `displayWidth`：汉字、假名、谚文与全角符号算 2，其余文字算 1；中文、日文按标点断，韩文与西文按空格断，两样都没有的
 * 文字（如泰文）按宽度切；译文里写着的空格留着，条里的文字就是译文的原样。标了过期的、没有译文的、原句的词一个也找不到的单元不出字幕。字幕条的 ID 是 `q-<单元 ID>`，
 * 同一句拆出来的后几条跟 `~n`。
 *
 * 有块对齐的单元（`timing`，由 editor-wasm 的 `translationTiming` 按字幕与翻译核心的规则给出）断行照旧，拆开的每块改按块取
 * 时间（`blockTimedChunks`：译文的每个字落在哪一片，就在那一片对应源词的时间里按字数取），智能体自译对齐设计 §4.6。
 * 译文常比原话念得慢：一条读不完、后面又没有人说话时，多停一会儿（`holdForReading`）。
 *
 * 来源（modified）：照搬编辑器的 `packages/ui/src/model/translation-cues.ts`（`translationCues`），切法、时间与 ID 都相同，
 * 所以智能体建的译文字幕层，之后在编辑器里改一句译文时 `retextCaption` 照样找得到它的几条。两份并存的原因见文件头的
 * 「架构偏差」；改切法时两处一起改，`caption-layer.test.ts` 用编辑器那份的样例核对两边相同。
 */
export function translationCues(
  speech: SpeechWords,
  units: readonly CueTranslationUnit[],
  params: CueParams = CUE_PARAMS,
  timing?: ReadonlyMap<Id, readonly BlockPieceTiming[]>,
): DerivedCue[] {
  const byBase = new Map<string, SpeechWord[]>();
  for (const word of speech.words) {
    const base = baseWordId(word.id);
    byBase.set(base, [...(byBase.get(base) ?? []), word]);
  }
  const pseudo: SpeechWord[] = [];
  for (const unit of units) {
    const value = (unit.displayRewrite?.text || unit.naturalText || '').trim();
    if (unit.status === 'stale' || !value) continue;
    const words = (unit.alignment?.sourceWordIds ?? []).flatMap((id) => byBase.get(id) ?? []);
    if (!words.length) continue;
    const start = Math.min(...words.map((w) => w.start));
    const end = Math.max(...words.map((w) => w.end));
    const speaker = words.find((w) => w.start === start)!.speaker;
    const chunks = splitUntimed(value, start, end, params.maxChars);
    const pieces = timing?.get(unit.id);
    ((pieces && blockTimedChunks(value, chunks, pieces)) ?? chunks).forEach((piece, n) => {
      pseudo.push({
        id: n === 0 ? unit.id : `${unit.id}~${n + 1}`,
        start: piece.start,
        end: piece.end,
        text: piece.text.trim(),
        // 译文自己写的空格（「的 PR」「3 个」）拼回去时照样在。
        ...(piece.gap ? { gap: true as const } : {}),
        ...(speaker !== undefined ? { speaker } : {}),
        // 一句译文自成一句：不和相邻的译文接成一条。
        sentenceId: unit.id,
        paragraphStart: false,
      });
    });
  }
  return holdForReading(deriveCues(pseudo, params), speech.words, params.minCueDisplaySec);
}

/** 读得过来的速度：每秒的显示宽度。汉字 8.5 个、西文 17 个字母，与核心 `LayoutProfile` 的 `cjk_warn`、`latin_warn` 同一档。 */
const READING_WIDTH = 17;
/** 说完之后最多再停多久（秒），同核心的 `tail_sec`。 */
const HOLD_SECONDS = 1;

/** 读不完的条借后面的静默：停到读得完为止，不碰下一个词（任何人的），也不碰下一条。开始的时刻不动。 */
function holdForReading(cues: readonly DerivedCue[], words: readonly SpeechWord[], minSeconds: number): DerivedCue[] {
  return cues.map((cue, i) => {
    const wanted = Math.min(cue.start + Math.max(minSeconds, displayWidth(cue.text) / READING_WIDTH), cue.end + HOLD_SECONDS);
    if (wanted <= cue.end) return cue;
    let limit = cues[i + 1]?.start ?? Infinity;
    for (const word of words) if (word.end > cue.end + 0.001) limit = Math.min(limit, word.start);
    const end = Math.min(wanted, limit);
    return end > cue.end ? { ...cue, end } : cue;
  });
}

/**
 * 译文里有块对齐的单元的片时间，交 `translationCues` 按块取时间；WASM 不在或正文读不懂时 undefined（都按显示宽度插值）。
 * `speech` 是译文译自的转写正文，`sourceLanguage` 是它的文档记录的 `language`。
 */
export function blockTiming(speech: unknown, translation: unknown, sourceLanguage?: string | null): Map<Id, BlockPieceTiming[]> | undefined {
  try {
    return translationTiming({ speech, translation, ...(sourceLanguage ? { sourceLanguage } : {}) });
  } catch (error) {
    if (error instanceof EditorWasmUnavailable || error instanceof EditorWasmError) return undefined;
    throw error;
  }
}

/** 字幕条是不是这一句译文的：`q-<单元 ID>` 之后要么结束，要么紧跟 `~`（`t-s-w1` 不吞掉 `t-s-w10`）。 */
export function cueOfUnit(cueId: string, unitId: Id): boolean {
  const base = `q-${unitId}`;
  if (!cueId.startsWith(base)) return false;
  const rest = cueId.slice(base.length);
  return rest === '' || rest[0] === '~';
}

/** 换进字幕正文的一条：时间是秒（素材时钟），`speaker` 是转写里的说话人 ID。 */
export interface RetextCue {
  id: string;
  start: number;
  end: number;
  text: string;
  speaker?: string;
}

interface BodyCue {
  id?: unknown;
  start: number;
  end: number;
  text?: unknown;
  speaker?: unknown;
}

/**
 * 换掉一句译文之后的字幕正文：去掉这一句原来的几条，`fresh` 放回原处（没有原来的就按时间插进去；`fresh` 为空就是去掉这一句），
 * 再照 `captionBody` 的取整规矩修掉重叠。别的条原样不动（手工改过的字也保留）。只有原来写了说话人时新条才写（写显示名）。
 *
 * 来源（modified）：照搬编辑器的 `packages/ui/src/model/translation-cues.ts`（`retextCaption`），行为相同；就地重译
 * （`translate.ts`）与智能体写译文之后同步字幕层用它。改规矩时两处一起改。
 */
export function retextCaption(body: Json, unitId: Id, fresh: readonly RetextCue[], speakers: ReadonlyMap<string, string>): Json {
  const scale = typeof body.timescale === 'number' && body.timescale > 0 ? body.timescale : 1000;
  const cues = (Array.isArray(body.cues) ? body.cues : []) as BodyCue[];
  const mine = (cue: BodyCue) => typeof cue.id === 'string' && cueOfUnit(cue.id, unitId);
  const firstOld = cues.findIndex(mine);
  const kept = cues.filter((cue) => !mine(cue));
  const withSpeaker = cues.some((cue) => typeof cue.speaker === 'string');
  const made: BodyCue[] = fresh.map((cue) => ({
    id: cue.id,
    start: Math.round(cue.start * scale),
    end: Math.round(cue.end * scale),
    text: cue.text,
    ...(withSpeaker && cue.speaker !== undefined ? { speaker: speakers.get(cue.speaker) ?? cue.speaker } : {}),
  }));
  let at: number;
  if (firstOld >= 0) at = cues.slice(0, firstOld).filter((cue) => !mine(cue)).length;
  else {
    const from = made[0]?.start ?? 0;
    at = kept.findIndex((cue) => cue.start > from);
    if (at < 0) at = kept.length;
  }
  const merged = [...kept.slice(0, at), ...made, ...kept.slice(at)].map((cue) => ({ ...cue }));
  merged.forEach((cue, i) => {
    const next = merged[i + 1];
    if (next && cue.end > next.start) cue.end = next.start;
    if (cue.end <= cue.start) cue.end = cue.start + 1;
    if (next && next.start < cue.end) next.start = cue.end;
  });
  return { ...body, cues: merged };
}

/**
 * Speech Worker 切好的字幕条里一个单元的那几条 → `retextCaption` 的输入（秒；ID 与 `workerCaptionBody` 同一个编号：
 * `q-<单元 ID>`，后几条跟 `~2`、`~3`……）。
 */
export function workerUnitCues(
  cues: { timescale: number; cues: ReadonlyArray<{ unitId: Id | null; sentenceId: Id; text: string; start: number; end: number }> },
  unitId: Id,
  sentenceSpeakers: ReadonlyMap<string, string>,
): RetextCue[] {
  const base = `q-${unitId}`;
  return cues.cues
    .filter((cue) => cue.unitId === unitId && cue.text.trim() !== '' && cue.end > cue.start)
    .map((cue, i) => {
      const speaker = sentenceSpeakers.get(cue.sentenceId);
      return {
        id: i === 0 ? base : `${base}~${i + 1}`,
        start: cue.start / cues.timescale,
        end: cue.end / cues.timescale,
        text: cue.text.trim(),
        ...(speaker !== undefined ? { speaker } : {}),
      };
    });
}
