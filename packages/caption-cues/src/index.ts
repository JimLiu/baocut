/**
 * 转写（`baocut.speech/1`）与译文（`baocut.translation/2`）→ 字幕条（`baocut.caption/1` 的正文）。编辑器（`packages/ui`）的
 * 「生成字幕」「放到画面上」、固定流程的「建立字幕层」（`packages/jobs` 的 `caption-layer.ts`）、智能体改稿之后换字幕条，
 * 以及字幕文件导出（runtime-core 的 `text-export.ts`）的折行都从这里取。只有纯函数，不引 Node 或浏览器的模块。
 *
 * 来源（modified）：
 * - 切条的贪心阶梯移植自旧版 `baocut-app/core/crates/bcut-flow-core/src/cue.rs`（`derive_cues` 与 `auto_break`，
 *   规范 §18.5）以及同目录 `atomize.rs` 的 `sentence_end` / `clause_end_char` / 缩写表。只移植贪心派生；
 *   `layout.rs` 的 DP 排版与手工的 break / nobreak 钉不移植（新格式里没有这两张表）。
 * - 贪心阶梯之外多几条规则（见规范 §5.6；cue.rs 没有，Rust 那边成对符号由 `seam.rs` 的译文片缝 lint 管，最短时长由
 *   `layout.rs` 的排版管）：切点不落在一对放得进一行的成对符号（书名号、引号、括号）里面，也不落在一个数字单元（`3 个`、`2 到 3 万`）里面
 *   （`spanGuards` / `pairInteriorGaps` / `numberUnits`）；显示短于 `minCueDisplaySec` 的条并进同一句里相邻的一条，并不进去时从那一条挪几个词过来
 *   （`mergeShortCues`）。按宽度切没有词时间的段（`chopWide`）时成对符号整段是一个单元，切点取单元前后离目标宽度近的一边。
 * - 句子成员关系与字幕文件导出（`text-export.ts` 的 `segmentsOf`）一致，免得「生成的字幕」和「导出的字幕」切法不一样：
 *   行宽是拼好的文字的显示宽度（全角字算 2），不再是 cue.rs 的逐词累加；
 *   导出分句的条件（段首、存了句子时句子变了、没存句子时停顿超过 1 秒或句末标点）在这里一律强制断开，
 *   所以字幕条的边界是导出句子边界的超集，一条字幕不会跨两句。导出还在作用实例变了时分句：字幕在素材时钟上切，
 *   剪切点落在一条字幕中间时，两边各显示这一条被裁开的部分。
 *   拼词有一处不同：韩文词之间照常加空格（`text-export.ts` 自己的 `joinWords` 把谚文算成全角字，词会粘在一起）。
 * - 没有词时间的段（`timingQuality: 'missing'`，整段文字写成一个词，见 packages/jobs 的 speech-document.ts；
 *   或旧文档里文字中间有空白的词）先按空白与句末、从句标点拆开，过宽的再按宽度切，时间按显示宽度在段内线性插值，
 *   免得几十秒的一整段成了一条字幕。
 *
 * 字幕条的 ID：原文是 `q-<首词 ID>`；译文是 `q-<单元 ID>`，同一单元的后几条跟 `~n`。改一句译文时按这个前缀找到它的
 * 几条，只换这几条（`retextCaption`）；Speech Worker 切好的译文字幕条（`workerCaptionBody`）用同一套编号。
 *
 * 架构偏差（架构设计 §14「转录工具的字幕层」）：
 * - 这套规则本该在 `crates/speech-doc`（Rust）里，与翻译流程共用一份。换过去会改变字幕条的切点与 ID，另行安排。
 * - 中文词边界（`hanInteriorGaps`）交给运行环境的 `Intl.Segmenter`，crate 用 ICU4X：数据都是 ICU 的中日文词典，但
 *   浏览器与 Runtime 的 Node 带的 ICU 版本可能不同，词典没收或新收的词偶尔会让两边的切点差一个词。
 */
export {
  NO_SPACE_BEFORE,
  SENTENCE_END,
  WIDE,
  clauseEndChar,
  countSentences,
  displayWidth,
  hanInteriorGaps,
  joinTokens,
  joinWords,
  numberUnitAt,
  numberUnits,
  sentenceEnd,
} from './cue-text.ts';
export { CUE_PARAMS, readSpeechWords, splitUntimed, type CueParams, type SpeechWord, type SpeechWords } from './speech-words.ts';
export { deriveCues, type DerivedCue } from './derive-cues.ts';
export { CAPTION_SCHEMA, SPEECH_CAPTION_EXTENSION, TRANSLATION_CAPTION_EXTENSION, captionBody, workerCaptionBody } from './caption-body.ts';
export {
  blockTiming,
  cueOfUnit,
  retextCaption,
  translationCues,
  workerUnitCues,
  type CueTranslationUnit,
  type RetextCue,
} from './translation-cues.ts';
export { rewordSpeechCaption, type RewordedCaption } from './reword-caption.ts';
