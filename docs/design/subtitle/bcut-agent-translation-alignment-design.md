# 智能体自译的整体通读与分段对齐

状态：**已定方案 C，§7 第 1–5 步已完成**（2026-11-29 提出并选定，同日实施第 1–4 步，第 5 步按实现路径复测过门，见 §6.2；§8 第 2–4 项按推荐定下，第 1、5 项待评审）。2027-01-01 起智能体默认走 §4.9 的纯文字翻译包，§4.1–§4.5 的写法由它代写。

范围：会话里的智能体自己翻译视频转写（`agentTranslate`，[架构设计 §3.5](../../architecture/architecture-design.md#35-工具目录) 的 `documents_read` translateTo）这条路，从读句子、写译文到建字幕层。翻译流程（`translate`，[架构设计 §7.9](../../architecture/architecture-design.md#79-没有-task-的-job-与固定流程)）的行为不变。

## 目录

1. [问题](#1-问题)
2. [目标与不做的事](#2-目标与不做的事)
3. [方案比较](#3-方案比较)
4. [推荐方案](#4-推荐方案)
5. [要改的规范、实现与测试](#5-要改的规范实现与测试)
6. [验收](#6-验收)
7. [实施顺序](#7-实施顺序)
8. [待评审事项](#8-待评审事项)

## 1. 问题

### 1.1 两条翻译路径的差别

视频转写的翻译有两条路径，翻译这一层大体对齐了，对齐这一层没有：

| 环节 | 翻译流程（`translate`，配置好的文本模型） | 智能体自译（`agentTranslate`，当前默认） |
| --- | --- | --- |
| 整体通读 | 译向简报（[`engines/brief.rs`](../../../crates/speech-doc/src/engines/brief.rs)）：概要、术语、专名，存进检查点，续跑沿用；简报里的双语术语还会成为对齐的硬锚点（`bilingual_anchors`） | skill 要求先通读全文、定下概要与术语（[translate-subtitles §2](../../../skills/baocut/built-in-skills/translate-subtitles/SKILL.md)），但结果只留在智能体的上下文里，没有落盘；上下文被压缩或换回合之后就没了 |
| 翻译 | 分页整句翻译，`lines/1` 载体（[精简载体设计 §3](bcut-lean-llm-carrier-design.md#3-行文本载体-lines1)） | 逐句整句翻译，每 50–100 句一批，用 `documents_put` / `patchDocument` 写进视频 |
| 分段对齐 | 翻译时同时标首尾锚词块（`lines/1` 融合），落成 `llm-lines+anchor/1` 块对齐；没标好的句子再走一轮 `align-edges/1` | **没有**。Runtime 把每句补成句级对齐 `{correspondence: 'sentence', blocks: []}`（[`translation-alignment.ts`](../../../packages/runtime-core/src/agent-tools/translation-alignment.ts)） |
| 字幕切条 | 按块切分，由 Speech Worker 在 `speech-doc` 里派生，每片取它对应那段源词的时间 | `translationCues`（[`packages/caption-cues`](../../../packages/caption-cues/src/translation-cues.ts)，jobs 与编辑器共用）按标点与显示宽度切开整句译文，**句内时间按显示宽度线性插值** |

[精简载体设计 §8.16](bcut-lean-llm-carrier-design.md#816-2026-10-14-v3-runtime-接入与默认载体) 已经把「Agent 路径」列为没接上的部分；skill 把智能体自译定为默认（[SKILL.md](../../../skills/baocut/SKILL.md)「文字工作自己做」），于是大多数视频的翻译走的是没有对齐的那条路。

### 1.2 后果

- 只有句首和句尾对得上声音。长句切成两三条字幕后，中间的切点和当时说的话没有语义对应；访谈、播客这类长句多的视频偏得最明显。精简载体的实测里，句级兜底按句时长摊开，就是对齐指标里算作「兜底」的那一类（[§8.16 对照表](bcut-lean-llm-carrier-design.md#816-2026-10-14-v3-runtime-接入与默认载体)）；智能体自译的每一句都是这一类。
- skill 里「顺着原文语序翻译」那条规则（[translate-subtitles §3](../../../skills/baocut/built-in-skills/translate-subtitles/SKILL.md)）只能减轻这个问题，代替不了对齐：语序跟着原文，插值出来的切点也还是按字数，不按意思。
- 长视频（例：1 小时 10 分、1124 句）要分十来页读完。先通读、再逐页翻译时，前面定下的术语和专名只在上下文里，一旦压缩就可能前后不一致。
- 界面文案把单位叫 "lines"（`Agent translating line by line`、`Translated 105 / 1124 lines`），实际计的是原文句子数，和字幕的「行」混在一起。

## 2. 目标与不做的事

目标：

- **G1 分段对齐。** 智能体自译的句子，凡是会切成两条及以上字幕的，都要落成块对齐（`correspondence: 'block'`，[视频格式规范 §5.3](../../spec/video-format-spec.md)）；只有一条放得下的句子和证据不足的句子才用句级，而且句级是明确标出的降级。
- **G2 整体通读要落盘。** 通读的结果（概要、术语、专名）是这次翻译的产物，续跑和换回合时读得回来，对齐也用得上它的双语术语。
- **G3 一套对齐核心。** 锚词解析、交叉判定、块规划和按块切条都用 `speech-doc` 里翻译流程那一套（经 `editor-wasm`）；不得在 TypeScript 里另写一份。
- **G4 成本跟着需要走。** 一条字幕放得下的短句不要求标块，额外输出只花在要切的句子上。

不做的事：

- 不改翻译流程的步骤、载体和默认值。
- 不改 `baocut.translation/2` 已有字段的含义：块、切分与对齐器标识都已在 §5.3 里。
- 本版不给智能体开显示改写（`displayRewrite` / `lines/1` 的 `~`），见 §8。

## 3. 方案比较

**约束（已定，2026-11-29）：** 智能体路径的翻译和对齐都由智能体自己完成，不调用 Runtime 里配置的文本模型，也不拿它兜底。智能体补做之后仍定位不了的句子，落成标明的句级对齐。

所以只剩两个选择：

| 方案 | 做法 | 好处 | 代价 |
| --- | --- | --- | --- |
| S 维持句级（现状） | 智能体只写整句译文，字幕按显示宽度在句内插值 | 不加机制，智能体输出最少 | 句内切点没有语义对应，长句越多偏得越远（§1.2） |
| C 智能体自己标块 | 智能体写译文时，给要切的句子按 `lines/1` 的写法标首尾锚词块；Runtime 用同一个解析器定位、规划，落成块对齐 | 一遍完成，等于把翻译流程里效果最好的融合路径（`llm-lines+anchor/1`）用到智能体上；和翻译流程共用一种载体和一套代码 | 要切的句子输出变多；要把 `speech-doc` 的解析与规划经 `editor-wasm` 暴露出来；要改 skill |

不采用的两种做法都要调用配置的文本模型，违反上面的约束：一是配了模型就让智能体改用 `translate`，二是智能体译完后由 Runtime 用配置的模型只做对齐（Speech Worker 能对预先填好的译文只做对齐，[`translate.rs`](../../../crates/speech-worker/src/translate.rs) 里翻译记忆沿用的句子就是这样）。

**已定，2026-11-29：选 C。** 依据是 §6.1 的对照数据：C 补做一次后 99.3% 的要切句子落成块对齐，S 有约 10% 的句内切点和块对齐差 1 秒以上，块标记的代价约是智能体可见输出的四分之一。S 不再作为可选做法保留，只是 C 补做后仍定位不了的句子的降级。

## 4. 推荐方案

### 4.1 流程

1. **读全文。** `documents_read` 给 translateTo，用 `view: 'sentences'` 分页读完（现状）。
2. **写简报。** 动笔翻译之前，把通读的结论写进译文文档的 `brief`（§4.2）：第一批用 `documents_put` 新建译文时一起写入。
3. **逐页翻译与标块。** 按页翻译；`translationBasis` 标出要切的句子（§4.3），这些句子在单元里附 `alignDraft`（§4.4）。每页写进视频一批（现状的分批规则不变）。
4. **处理回执。** 回执列出锚词定位失败的句子（§4.5）；智能体对这几句重标一次，再失败就保留句级对齐。
5. **建字幕层。** `captions_create` 按块切条（§4.6）。

上下文被压缩或换了回合时，智能体重新读译文文档就能拿回 `brief` 与覆盖进度，从 `nextSentenceId` 接着做。

### 4.2 简报落盘

`baocut.translation/2` 加一个可选字段：

```ts
interface TranslationBrief {
  summary: string;                                   // 一两句话：视频讲什么
  terms: Array<{ source: string; target: string }>;  // 术语与专名的译法，全文一种
  notes?: string;                                    // 语气、风格等用户要求
}
// TranslationDocumentVersion 增加：brief?: TranslationBrief
```

- 写入方是智能体；翻译流程也可以把它的译向简报写进来（同一个形状），让编辑器和后续的就地刷新读得到。是否这样做列为 §8 第 2 项。
- Runtime 解析 `alignDraft` 时，把 `terms` 里原样出现在源句和译句中的成对条目当作双语硬锚（与 Speech Worker 的 `bilingual_anchors` 同一种用法），让对齐不必只靠模型的端点。
- 用户的术语表（`glossaryRef`）照旧优先；`brief.terms` 和它冲突时以术语表为准，skill 里写明。

实施记录（第 3 步）：
- 翻译流程不写 `brief`（§8 第 2 项）；视频模型把它当作不认识的字段原样保存（`extra`），Rust 一侧没有读它的地方。
- 形状由 Runtime 在智能体写入时核对（`translation-brief.ts`），错的是 `INVALID_ARGUMENTS`；补丁只收整体替换或去掉 `["brief"]`，不收改其中一条术语，免得核对半截的形状。
- `terms` 作为 `anchors` 交给 `bc_agent_align`，在核心里成为受保护的术语（块内再切不切开它）与锚点同片检查（与翻译流程的 `bilingual_anchors` 同一种用法）：源与译文在一句里各只出现一次时必须落在同一片。

### 4.3 读句子时标出要切的句子

`translationBasis.sentences[]` 的每一句加两个提示字段，口径与翻译流程的 `lines/1` 页相同：

- `budget`：整句的阅读预算，按 `reading_budget_duration` 算（显示秒数 × 目标语言的 cps，向下取整），单位是显示宽度。
- `pieces`：预计要切成几片时，给出带 `¦` 片标的源句（`piece_boundaries` + `with_pieces`）；一条放得下时没有这个字段。

有 `pieces` 的句子要附 `alignDraft`，其余的不用。这两个字段只是读时的提示，不存进任何文档。

实施记录（第 3 步）：
- 由 editor-wasm 的 `bc_agent_hints` 算（`agent_sentence_hints`），只在带 `translateTo` 读时给，`budget` 用 `reading_budget`，`pieces` 用 `TransParams::for_cues(目标语)` 的切法。
- 2027-01-01 起 `pieces` 按画面上字幕条的行宽预计：中日韩一行 21 个全角字（`CUE_LINE_EM`，就是切条的 42 格），之前按翻译流程的 16 个，片数比真正切出的条数多。验收草稿（§4.4）仍用 `TransParams::for_delivery`：切条在一行里遇到逗号也会断，17–21 个字的一句仍可能是两条，块要留着给它们取时间。§6 的对照数据都是按 16 个字的提示测的，改宽之后没有重测。
- 中日文等要词典找词边界。ICU4X 的词典放进 WASM 会让 editor.wasm 多 1.8 MB（逼近 8 MB 的上限），所以 WASM 版不带词典：调用方用 `Intl.Segmenter` 算好每句的词边界（UTF-8 字节偏移）传进来，原生版照旧用 ICU4X。两者对叠词的分法略有不同（ICU4X 给「再看 ¦ 看」，ICU4C 给「再看看」），只影响提示，不影响验收。

### 4.4 写入：`alignDraft`

单元在写入载荷里可以带一个临时字段 `alignDraft`：一条 `lines/1` 翻译输出去掉行首序号之后的那部分，例如

```
|I can..tell you|我可以告诉你，|that we..super excited|我们非常兴奋|to be..World Labs|能收购 World Labs。
```

- 语法、转义、`∅` / `?` 与无正文标记的含义完全按 [精简载体设计 §3.2](bcut-lean-llm-carrier-design.md#32-输出)。
- Runtime 在交给引擎之前处理它（接在 `fillTranslationAlignments` 的位置）：解析 → 各块正文拼起来必须等于 `naturalText`（规范化之后）→ 按 §3.3 联合定位首尾引用、补 `AnchorAligner` 的硬边和 `brief` 的双语锚 → `safe_boundaries` / 最小单调块 / DP → 写成
  `alignment: { basis: 'natural', correspondence: 'block', blocks, sourceWordIds, textHash, split: { mode: 'many-to-one', wordAnchored: true, aligner: 'agent-lines+anchor/1', pieces } }`。
- 这一串步骤由 `speech-doc` 的同一套函数完成（翻译流程里接受 `FusionDraft.lines` 的那条路），经 `editor-wasm` 新增一个入口调用；Runtime 不另写解析器。
- `alignDraft` 不进文档：处理完就从单元上去掉。没带它的单元仍按现状补句级对齐。
- 译文一行放得下的句子带了草稿也验收（`AlignOptions.accept_short_drafts`）：画面上的切条遇到标点就断，短句断成两条时同样要按块取时间。分不出两块时不写对齐，也不报原因。
- 块数超过阅读预算（单调块合不到预算以内）时不改写译文，按现有的块内拆分处理（落成的写 `agent-lines+split/1`），还不行就落句级，计入回执。
- 已有译文可以只补草稿：`patchDocument` 改 `["units", {id}, "alignDraft"]`。Runtime 按译文当前版本里这个单元的译文验收（同一笔前面改了它的 `naturalText` 时按改后的），换成改 `alignment`（格式化后的译文与原来不同时另加改 `naturalText`）的修改；没落成时去掉这条修改，一笔只剩它时留一条把 `alignment` 写回原值的修改（引擎不收空补丁）。

实施（第 1 步）：核心入口是 `speech-doc` 的 [`agent_align::align_agent_drafts`](../../../crates/speech-doc/src/engines/agent_align.rs)，它把每句草稿当作 `FusionDraft.lines` 交给 `run_align_drafts_only`，与翻译流程走同一条 `accept_fused_drafts`，只是没有补做的载体轮（没有模型可调）；`editor-wasm` 的入口是 `bc_agent_align`（TypeScript 的 `agentAlign`），输入转写正文与单元，输出 v3 的 `alignment` 或 `issue`；Runtime 的处理在 [`translation-alignment.ts`](../../../packages/runtime-core/src/agent-tools/translation-alignment.ts)。`brief` 的双语锚（§4.2）入口已经收 `anchors`，Runtime 等 `brief` 字段（第 3 步）落地后再传。

### 4.5 回执与补做

写入回执在 `translationCoverage` 旁边加：

```ts
alignment?: {
  blockAligned: number;              // 这一笔写成块对齐的句数
  sentenceLevel: number;             // 落成句级的句数（没带 alignDraft 的、译文一行放得下而分不成两块的不算）
  issues: Array<{
    unitId: Id;
    sourceSentenceId: Id;
    code: 'syntax' | 'text-mismatch' | 'anchor-unresolved' | 'anchor-ambiguous' | 'no-usable-cut' | 'over-budget';
    message: string;                 // 给模型看的英文，指出哪一块、哪个引用
  }>;
};
```

- `code` 的意思：`syntax` 草稿不合 `lines/1` 的写法（含智能体不该写的 `~` 改写）；`text-mismatch` 块正文拼起来不是 `naturalText`，或句子不在转写里；`anchor-unresolved` 某块的首尾引用在这句的原词里找不到（`|?|` 也算）；`anchor-ambiguous` 引用在句里匹配到不止一处；`no-usable-cut` 块都定位了，但没有一处块缝落在译文能切的地方；`over-budget` 块内再拆一次仍超出阅读预算，要把块标得更多、更短。核对不上（指纹不同、单元过期、转写读不到）而没验收的单元计入 `sentenceLevel`，不进 `issues`。
- 智能体对 `issues` 里的句子用 `patchDocument` 重写一次（只换 `alignDraft`，`naturalText` 不变也可以重写），第二次还失败就留句级。
- 落成句级不算没做完：回合结束的「没做完」检查（[架构设计 §3.2](../../architecture/architecture-design.md#32-taskcontract)）不因此叫醒智能体。交付报告里写明句级的句数。

### 4.6 字幕切条按块

- `captions_create` 与编辑器的「放到画面上」遇到有 `split` 且 `wordAnchored` 的单元时，时间交给 `speech-doc`（经 `editor-wasm`）：块把译文的每个字映射到它 `from..to` 那段源词的时间。
- 在哪里断行仍按现在的标点与显示宽度切，只把每条的起止换成块映射出的时间。§6.1 的抽查里，直接在块缝上断行（Speech Worker 给翻译流程切条的做法）会切出半截短语；翻译流程要不要也改成这样，见 §8。
- 只有句级对齐的单元仍走现在的 `translationCues`。
- 一条读不完、后面又没有人说话时，结束时刻延到读得完（[视频格式规范 §5.6](../../spec/video-format-spec.md)「译文读不完时借静默」）。译文照意思写、不为长度删减之后，读得太快的条变多；这里用静默补回来，不用催短。
- 这样 TypeScript 里的那份切条（[`packages/caption-cues`](../../../packages/caption-cues/src/index.ts) 文件头写明的架构偏差）不再增加新规则；以后把句级切条也挪进 `speech-doc` 时，可以把它删掉。
- 字幕文件导出（[`text-export.ts`](../../../packages/runtime-core/src/exports/text-export.ts)）不用改：只要译文的导出读的是画面上的字幕层，跟着上一条变。双语导出原来每句一条、不切片；2027-01-01 起按字幕行分条，两种语言共用一组时间（[视频格式规范 §5.3](../../spec/video-format-spec.md#53-translationdocument)）。

实施（第 2 步）：判有效与取片时间是 `speech-doc` 的 [`split::block_piece_timings`](../../../crates/speech-doc/src/split.rs)（多对一、不是句级对应、对齐对这门语言有效；取最小单调块，每块取首个源词的起点与末个源词的终点，没有块层时才取片，至少两段。2027-01-01 前只按片：片是几个块按译文一行 14 字并起来的，并进去的断点就只能估时间）；`editor-wasm` 的入口是 `bc_translation_timing`（TypeScript 的 `translationTiming`），输入转写正文与译文正文，只给出有块时间的单元。按块取时间是同一个包里的纯函数 `blockTimedChunks`：断行照旧由 `splitUntimed` 按标点与宽度切出，按去掉空白后的字数把每条首字映射到所在块的时间（块内线性），末字同理；字数对不上时整句退回线性时间。jobs 与 UI 两份 `translationCues` 多收一个可选的片时间表，调用方（`captions_create`、`documents_put` 跟着换字幕条、固定流程的字幕层、换转写时带过去的译文、编辑器的「放到画面上」）从 `editor-wasm` 取；WASM 不可用时按句级切。编辑器里就地改一句译文（retext）不按块：改过的译文使块对齐失效。

### 4.7 进度与文案

- 进度单位改叫「句」："Agent translating sentence by sentence"、"Translated 105 / 1124 sentences"；中文等语言现在已是「逐句」，核对 15 种界面语言的文案一致。
- 视频卡在第一批写入之前显示「通读中」，写了 `brief` 之后显示「翻译中」。这是新加的状态，按 [开发流程 §3](../../development-workflow.md#3-多端同步) 先改原型。

实施记录（第 4 步）：`brief` 随第一批译文写入，所以「通读」与「翻译」按进度记录有没有已覆盖的句数分开，不另加任务状态。视频卡的状态词仍是「翻译中」（它是视频的状态，不分阶段）；任务行、轨条 chip 与字幕面板的运行态头在第一批写入前写「Agent 通读文稿」（面板头的说明是「先通读文稿、定下译法，再逐句翻译」），之后写「Agent 逐句翻译」。进度的单位在 15 种界面语言里都改成「句」（英文、德文、葡萄牙文、土耳其文、越南文、法文、意大利文、日文、波兰文、俄文原来写「行」）。原型（`model-agent-cards.js`、`panel-translate.jsx`）与 Electron / Web 共用的 `packages/ui` 同一笔改；Web 入口没有会话、起不了智能体自译，只在显示别处起的这条进度记录时用到这些文案。产品设计 §3.2.2、§5.7 已同步。

### 4.8 skill

[translate-subtitles](../../../skills/baocut/built-in-skills/translate-subtitles/SKILL.md) 与 `references/craft/translate-subtitles.md` 一起改：

- §2 通读之后把简报写进 `brief`；续做时先读它。
- §3 加一节「给要切的句子标块」：哪些句子要标（有 `pieces` 的）、`alignDraft` 的写法与三个例子（顺序一致、局部调序要合块、功能词 `∅`），以及不要做的（为了标块改译文、用 `?` 糊过实义块）。载体说明只放这一份，不复制精简载体设计的全文。
- §4 回执的 `alignment.issues` 怎么补做、几次为止。
- §7 自查加一项：块对齐的句数与句级的句数。

实施记录（第 5 步）：2.4.1 把「块的译文连起来与 `naturalText` 一字不差」改成先写定 `naturalText`、再逐字抄进草稿只插标记，首轮的 `text-mismatch` 由此从 233 句降到 57 句（§6.2）。

### 4.9 纯文字翻译包

状态：**已实施**（2027-01-01）。`documents_read` → `documents_put` 那条路要智能体自己写 `baocut.translation/2` 的 JSON、抄句子 ID 与指纹、拼 `alignDraft`，一场一小时的访谈里这些字段比译文本身还长，抄错一处就整句退回。`translations_plan` 与 `translations_apply`（CLI `baocut translations plan|apply`）把它们都收到 Runtime 里，智能体只读写一行一句的文字。原来的路保留，用在包做不到的写法上（例如只改一句的 `alignDraft`、写 `displayRewrite`）。

**包**由 `translations_plan { video, to, documentId?, translationId?, terms?, redoFrom?, reviewFrom? }` 给出，只列没译的与过期的句子，句子部分不超过 12,000 字节（UTF-8，约 60–140 句）：

```
Translate into zh-Hans: 135 sentences (1–135 of 1367), 1232 more after this pack.
（写答案的规则，只有第一包带）
#term Claude = Claude

(Katelyn Lesse)
1 So we just rebuilt the whole thing in Rust.
4 [87] As long as you can really boil something down ¦ to like make it verifiable in some way, ¦ then you don't have to look at every ¦ single line of Rust code that's getting written.
```

- 编号是句子在转写里的序号，从 1 起。写答案的规则写明：预算是参考不是上限，意思在前，说话人留的余地、否定、条件、数字、名字、因果与谁做了什么都要留住；口头填充、起了头又重说的、重复的词与观众补得出的主语不译；不为凑记号改写或重复，记号不顶替标点；比喻与行话按意思译，谁在对谁说、「这个」「他们」指什么看前后句再定。`¦` 是 §4.3 的 `pieces`，`[n]` 是 `budget`（原文短于 20 个全角字宽时不写）。不止一个说话人时，换人才写一行 `(名字)`。
- `#summary`、`#note`、`#term` 就是 `brief`（§4.2）。术语依次取参数 `terms`、译文的 `brief.terms`、视频启用的语言相符的翻译术语表，同一个原文写法只取最先的，只列这一包里出现的；术语表的条目不抄进 `brief`。

**答案**交给 `translations_apply { …同上, answers, sourceRevision? }`，一行 `编号 译文`，第一包另带 `#summary` 与 `#term`：

- `｜` 写在与原文 `¦` 对应的地方，片数要相同；某片的词并进了前一片时写 `＿`。整句不超过 21 个全角字宽的可以不分。每片拼成一块 `|整段原文|译文块`，写 `＿` 的原文并进前一块（开头的并进后一块），就是 §4.4 的 `alignDraft`，照旧由 `align_agent_drafts` 验收。两片之间按目标语言补空格，译文不用自己留。
- 逐句核对。片数不对、空译文、没有这个编号的不写，连同原因放进下一包的最前面；别的句子照常写，一次调用是一笔可撤销的修改。
- **细分。** 画面上切条遇到标点就断，译文在一块中间断开的那一条只能按字数估时间。所以一块译文里还有标点断开的几段时，`apply` 在它对着的原文里找同一处断点，把块再分细：译文断点按宽度占比，认原文里位置相差不到四分之一块的标点或 0.3 秒以上的停顿，顺序不交叉；差不多近时先认标点；找不到就不分。没有 `¦` 的短句也这样做。分细的草稿先试着验收，落不成就照模型标的分片写，它的毛病不报给模型。
- 写进去之后只列值得再看的（至多 12 句，每句带原文、译文与原因）：术语没照用、一条字幕放不下（超过 21 个全角字宽）又比预算宽三成以上、照抄原文、`alignment.issues` 里的。开头写明留着不改也行、不许为变短丢意思。一条放得下的短句不提醒太长。
- 再答一次同一个编号就是换掉整句。新译文的宽度不到已存译文的六成时先不写（原来不足 8 个全角字宽的不管，`redoFrom` 整份重译时不查），连同原来的译文退回去：多半只交了改动的那半句。确实要换成短的，编号写成 `47!`。换掉的句子在回执里列出「原来 → 现在」。
- **译完通读。** 把没译的译完（或整份重译到底）的那一次，回执把这一趟写的句子原文、译文上下并排列出来，请智能体以没译过它的编辑的身份对着读一遍，只改会让人看错意思的：谁对谁、以什么身份做了什么，否定、数字、条件、留的余地，逐字硬译的习语，在这里另有所指的词，自相矛盾的句子，前后不一的名字；措辞与长短不动，意思已经说对的意译不往直译改。一页与一包同样大小，放不下的由 `translations_plan` 的 `reviewFrom`（从哪个编号起）接着列。已经人审过的单元（`reviewed`）不列。要改的照常用 `translations_apply` 交，之后不再通读。哪些句子是这一趟写的只记在 Runtime 的内存里，重启之后只通读最后一包。
- `sourceRevision` 是编号所指的转写版本，下一步的命令里已经写好。出包之后转写改过时，按句子 ID 与指纹换到当前版本；原文变了的那几句不写，进下一包。视频的版本号由工具自己取，智能体不经手。
- 写入与 `documents_put` 同一条路：已有的译文写新版本，从它生成的字幕层在同一笔里跟着换。

**结果**是文字（目录项的 `textResult`）：会话里的智能体只收到 `text` 与 `next`，终端没有给 `--json` 时打印的也是它们；`--json` 给整个结果（`written`、`rejected`、`pending`、`alignment`、`revision` 等）。`next` 是写全了参数的下一条命令：还有句子时是下一次 `translations_apply`，译完时先是通读要改的那一次 `translations_apply`，再是 `captions_create`，已经有字幕层时是 `export`。

只在工具桥与 CLI 上；对外的 MCP 服务暂不提供，那边仍用 `documents_read` / `documents_put`。

实施记录：包的格式是纯函数 [`translation-pack.ts`](../../../packages/runtime-core/src/agent-tools/translation-pack.ts)，通读的一页是 [`translation-review.ts`](../../../packages/runtime-core/src/agent-tools/translation-review.ts)，两个工具在 [`translation-tools.ts`](../../../packages/runtime-core/src/agent-tools/translation-tools.ts)。用一场访谈的副本试过机械的一遍（982 句，把已有译文按词界均分成片再交回去）：9 包写完，463 句带块草稿，441 句落成块对齐，列出 33 句要看。分片是机械切的，所以这个数不代表模型译文的对齐率，§6 的门槛没有在这条路上重测。

细分、整句替换的保护与「太长」的收窄来自同日的对照：同样三个视频（352 句）、同样三个模型，旧路与这条路各译一遍，三家盲评。这条路两位以上评审都指出的错误更少（25 对 38），但一致认为严重的有 4 处，旧路没有；其中 3 处是回执造成的（两处为「太长」缩短时丢了意思，一处只重交了半句）。改写过的句子出错率是初译的两倍多（每百句 16 对 6）。起点只能按字数估的字幕条占 17%（330 / 1,938），旧路 13%（261 / 1,972）；把那九份答案重放一遍，细分、短句也验收、时间按块取（§4.6）之后是 7.5%（143 / 1,904），三个模型都低于各自的旧路。拿模型自己标的 1,550 处断点对过：与标的相差 0.12 秒以内的，按字数估是 21%，按标点与停顿找是 66%，平均差从 0.40 秒降到 0.25 秒。

通读来自同一天的后续对照：写答案的规则改了几版（四个视频，437 句，同一模型每版各译两遍），两遍之间的差别比版本之间的还大，一致认定的错误都在 6–11 处，说明剩下的是每次随机译错的几句，再改规则没有用。让模型并排读一遍自己的译文，三份一共改了 22 句，逐句核对都改得更准，没有改坏的；四个视频合计多用 36–39 秒。做进流程后两轮一共改了 76 句，改坏两句，都是往直译改：把「到头来」改回 at the end of the day 的字面，把否定范围译对的一句改反了。说明里因此加了「意译说对了就不往直译改」与「逐字硬译的习语」两条。译文重读的对照里（Codex 来读，第二处另由当初改坏它的 Sonnet 来读，新旧说明各三遍），这两处在新旧说明下都没有重现，改坏是随机的，所以还不能说前一条管用；后一条有用：同一个习语的硬译，旧说明三次改对一次，新说明三次都改对。改的总句数没有变多。

改完之后的总对照：四个英文视频（439 句），三个模型，新旧两条路各跑两遍，三家盲评分两轮。两位以上评审都指出的错误 56 对 80（Sonnet 20 对 30，Codex 9 对 16，Antigravity 27 对 34），两位以上都认为严重的 4 对 8；准确 8.47 对 8.04，自然 8.06 对 7.83，简洁 8.10 对 8.07。第二轮里只有 Codex 更好（3 对 9）；Sonnet 错误 11 对 12，但简洁 7.83 对 8.42、平均名次 4.0 对 3.6，Antigravity 错误 14 对 11、平均名次 4.2 对 3.9，这两个模型的「更好」靠的是第一轮。Sonnet 在快速对谈里每秒超过 12 个汉字的条比旧路多（8–13 对 3–4）。Antigravity 在无人值守的自动模式下，这条路 8 次有 2 次断在通读这一步：它自己的权限检查拒绝了命令（通读的命令 11 条拒 2 条，其余 91 条没有），原因没有查出来。

## 5. 要改的规范、实现与测试

| 层 | 改什么 |
| --- | --- |
| 视频格式规范 §5.3 | `brief` 字段；`split.aligner` 的取值加 `agent-lines+anchor/1` |
| 架构设计 §3.5 | `documents_read` 的 `translationBasis` 加 `budget`、`pieces`；`edits_apply` / `documents_put` 收 `alignDraft`、回执加 `alignment`；`captions_create` 按块切条 |
| 精简载体设计 §8.16 | 「没接的」里去掉 Agent 路径，指向本文 |
| `crates/speech-doc` | 把接受 `lines` 草稿的那段（`engines/align.rs` 的 `accept_fused_drafts` 一带）整理成可以单独调用的入口；按块派生译文字幕条的入口 |
| `bindings/editor-wasm` | 暴露上面两个入口，以及 `piece_boundaries` / `with_pieces` / 阅读预算 |
| `packages/runtime-core` | `documents_read` 的提示字段；`translation-alignment.ts` 处理 `alignDraft`；回执 |
| `packages/jobs`、`packages/ui` | 有块的单元切条走 wasm；进度文案（15 种界面语言） |
| skills | §4.8 |
| 测试 | §6 |

## 6. 验收

单元与集成测试：

- `alignDraft` 解析：顺序一致、局部交叉合块、`∅`、无正文标记、转义、各类 `issues` 的判定；块正文拼起来和 `naturalText` 对不上时拒收且不改译文。
- 分批写入：`patchDocument` 追加的单元同样处理 `alignDraft`，回执按批给出 `alignment`。
- 字幕条：有块的单元每片的起止落在对应源词的时间上；只有句级的单元结果和现在逐条相同。
- 续做：压缩上下文后重新读译文文档，`brief` 和覆盖进度都在。

对照测量（决定能不能当默认）：

- 用 [`scripts/translate-carrier-compare`](../../../scripts/translate-carrier-compare/README.md) 的 7 个真实项目，智能体自译跑一遍新路径，和翻译流程 `lines` 那次（[§8.16](bcut-lean-llm-carrier-design.md#816-2026-10-14-v3-runtime-接入与默认载体)，合计对齐 / 兜底 / 改写 1,205 / 8 / 17）按同样口径比较。门槛：要切的句子里块对齐的比例不低于翻译流程的 95%；补做之后仍是句级的不超过要切句子的 3%。
- 报告智能体这一边的输出 token 比现状多了多少；只计要切的句子，拿不到计费数据时写明是估算。
- 多语言用 [多语言固定基准](../../../crates/speech-doc/bench/fixtures/lean-carrier-multilingual-2026-09-30/README.md) 里的中文、日文、泰文用例，检查片标与锚词落在词边界上。
- 一个 1 小时以上的真实访谈视频，在编辑器里看几处长句的字幕条，和改动前的截图对比。

### 6.1 对照数据

2026-11-29 先用现成的翻译流程代测 C：[`scripts/translate-carrier-compare`](../../../scripts/translate-carrier-compare/README.md) 的 `--generator claude` 让 `claude -p --model sonnet`（智能体用的那类模型）做 `lines/1` 的简报、翻译与标块，补做轮（`align-edges` / `align-rewrite`）也由它答；同一份译文再只留句级对齐，用 `translationCues` 切出 S 的字幕。`timing.ts` 在 S 的句内切点上比两边的时间。6 个真实项目，5 个英译中、1 个中译英，合计 41,617 词、2,671 句：

| 视频 | 词 | 句 | 要切的句子 | 首轮块对齐 | 补做后块对齐 | 句级 / 改写 | S 切点 | 偏差中位 / p90（秒） | 偏差 > 1 秒 | 偏差 > 2 秒 | 费用（美元） |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Karpathy 谈 Sutton | 1,560 | 99 | 60 | 60 | 60 | 0 / 0 | 93 | 0.29 / 0.80 | 7（7.5%） | 0 | 0.22 |
| 黄仁勋 2009 年访谈 | 5,859 | 452 | 199 | 178 | 199 | 0 / 0 | 334 | 0.48 / 1.46 | 81（24.3%） | 18 | 1.02 |
| Will DePue 访谈 | 16,906 | 1,124 | 560 | 549 | 557 | 0 / 3 | 886 | 0.28 / 0.95 | 80（9.0%） | 9 | 2.21 |
| Katie Dill 演讲 | 3,339 | 264 | 144 | 137 | 142 | 1 / 1 | 217 | 0.32 / 0.77 | 8（3.7%） | 2 | 0.49 |
| 中文演讲（译英） | 4,599 | 162 | 139 | 134 | 137 | 0 / 2 | 317 | 0.31 / 0.73 | 14（4.4%） | 2 | 0.46 |
| Claude Code 代码评审 | 9,354 | 570 | 372 | 359 | 369 | 0 / 3 | 589 | 0.29 / 1.00 | 61（10.4%） | 6 | 1.34 |
| **合计** | 41,617 | 2,671 | 1,474 | 1,417（96.1%） | 1,464（99.3%） | 1 / 9 | 2,436 | 0.31 / 1.02 | 251（10.3%） | 37（1.5%） | 5.74 |

读法：

- **C 能做到。** 要切的句子首轮 96.1% 落成块对齐，补做一次后 99.3%；剩下 10 句里 9 句是翻译流程走了显示改写，智能体不开改写（§2）时它们会落成句级，合计 0.7%，在 §6 的 3% 门槛以内。中途有一次运行因为核心两次拒收同一句的合格回答而整个失败，重跑通过；智能体路径按 §4.5 落成句级，不会整份失败。
- **S 的偏差集中在少数切点。** 一半的切点和块对齐相差不到 0.31 秒，看不出来；但每 10 个句内切点有 1 个差 1 秒以上，约占全部字幕条（4,957 条）的 5%。偏差随视频差别很大：语速不匀、停顿多的老访谈有 24% 的切点差 1 秒以上，演讲只有 4% 左右。
- **偏差大的地方 C 是对的。** 抽看最差的几处，都是句内有停顿或译文调了序：例如 “So CUDA is an architecture, [约 2 秒停顿] we actually call it a CUDA.”，S 按字数把「我们实际上称它为CUDA。」提前约 3 秒放出，正落在停顿里；C 和声音对得上。
- **C 现在的切条读起来更差。** Worker 在块缝上切条，会切出「他读到一篇论文，讲怎么」「或加州别处，为了躲避」这样的行；S 按标点与宽度切的行读着更顺。上表量的正是「S 的切法、C 的时间」，所以 §4.6 应当用这种混合做法，而不是照搬 Worker 的切条。
- **成本。** 块标记占 `translate-lines` 回答字数的 27%（中译英）到 72%（英译中，引用的是较长的英文原词）。按英文约 4 字符一个 token 估，约占可见输出的四分之一、含思考的总输出的 8%。这是估算，没有对照跑一份不标块的。

没量到的：用户实际用的 Codex（本机没有 `codex`）；真实会话里智能体经工具读写、上下文会压缩，这里每页是一次无状态调用；切条读起来顺不顺只是抽看，没有逐条打分。

### 6.2 按实现出来的路径复测

2026-11-29 第 1–4 步实施之后，用 [`scripts/translate-carrier-compare/agent-path.ts`](../../../scripts/translate-carrier-compare/README.md) 复测。做法：

- `claude -p --model sonnet` 的系统提示词是整份 translate-subtitles skill。
- 句子与提示（`budget`、`pieces`）由 editor-wasm 的 `speechSentences` / `agentHints` 算出，就是 `documents_read` 带 `translateTo` 会给的。
- 它先写简报，再每批 60 句回 `{id, naturalText, alignDraft}`。
- 每批交给 Runtime 写入时用的 `fillTranslationAlignments` 验收，回执的 `issues` 让它照着重写一次。

同样 6 个项目。「要切的句子」是有 `pieces`、译出来又确实要切的句子；带了草稿、没报问题却落成句级的，是译文一条放得下，不计。

第一轮用 skill 2.4.0：

| 视频 | 要切的句子 | 首轮块对齐 | 补做后块对齐 | 补做后仍是句级 | 输出 token | 费用（美元） |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Karpathy 谈 Sutton | 62 | 61 | 62 | 0 | 29,660 | 0.35 |
| 黄仁勋 2009 年访谈 | 189 | 130 | 179 | 10 | 67,922 | 1.12 |
| Will DePue 访谈 | 530 | 436 | 513 | 17 | 211,015 | 3.19 |
| Katie Dill 演讲 | 134 | 122 | 131 | 3 | 49,354 | 0.71 |
| 中文演讲（译英） | 134 | 133 | 134 | 0 | 42,605 | 0.60 |
| Claude Code 代码评审 | 321 | 229 | 300 | 21 | 112,021 | 1.74 |
| **合计** | 1,370 | 1,111（81.1%） | 1,319（96.3%） | 51（3.7%） | 512,577 | 7.72 |

（Claude Code 代码评审那份有一批回答漏了 50 句，570 句只译出 520 句。这是测量脚本一次回答一整批造成的，与标块无关；表里只计译出来的句子。）

这一轮门槛一过了，门槛二没过：

- 补做后块对齐 96.3%，是翻译流程（99.3%）的 97%，过 95% 的线。
- 补做后仍是句级的 3.7%，超过 3%。

差距几乎全在首轮的 `text-mismatch`。首轮 259 个问题里，233 个是块正文拼起来和 `naturalText` 对不上；另有 `anchor-ambiguous` 9、`syntax` 5、`no-usable-cut` 7、`anchor-unresolved` 4、`over-budget` 1。

逐条看对不上的草稿：八成多是在草稿里换了措辞，例如 `naturalText` 是「很高兴他第一次来到这张桌前。」，草稿拼出来是「很高兴他来到这张桌前，还是第一次。」；其余是调了语序；没有一条只差空白或标点。翻译流程不会这样，因为 `lines/1` 的译文就是块正文拼起来的，只写一遍。智能体路径的单元把同一句译文写了两遍，第二遍会走样。

于是 skill 升到 2.4.1，只改一条规则：`alignDraft` 是在 `naturalText` 上加标记，不是再译一遍；先写定 `naturalText`，再把它逐字抄进草稿，只在块与块之间插入原文标记，用词、语序、标点都不能变，对不上的整句会被拒收。6 个项目重跑：

| 视频 | 要切的句子 | 首轮块对齐 | 补做后块对齐 | 补做后仍是句级 | 输出 token | 费用（美元） |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Karpathy 谈 Sutton | 61 | 60 | 61 | 0 | 26,143 | 0.38 |
| 黄仁勋 2009 年访谈 | 191 | 160 | 185 | 6 | 83,611 | 1.27 |
| Will DePue 访谈 | 555 | 549 | 553 | 2 | 311,097 | 3.67 |
| Katie Dill 演讲 | 131 | 128 | 130 | 1 | 59,018 | 0.74 |
| 中文演讲（译英） | 135 | 134 | 135 | 0 | 43,110 | 0.54 |
| Claude Code 代码评审 | 362 | 325 | 357 | 5 | 162,778 | 2.20 |
| **合计** | 1,435 | 1,356（94.5%） | 1,421（99.0%） | 14（1.0%） | 685,757 | 8.80 |

这一轮 570 句全部译出，要切的句子随译文略有出入。

读法：

- **过门。** 补做后块对齐 99.0%，是翻译流程的 99.7%；补做后仍是句级的 1.0%，在 3% 以内。首轮 94.5%，比翻译流程的 96.1% 低一点，补做一次补齐了。
- **`text-mismatch` 从 233 降到 57**，集中在黄仁勋（25）与代码评审（30）两份；首轮问题合计 79 个。中译英那份两轮都几乎没有问题。
- **成本。** 前 5 份视频两轮都完整译出：输出 token 从 400,556 升到 522,979（+31%），可见回答的字数反而略少（例如 Will DePue 那份从 137,609 降到 130,108 字符）。所以多出来的是思考，逐字照抄让模型多做了核对。只跑了一次，这个增量里有多少是随机波动没有量。草稿占模型回答字数约 40%；草稿里的译文与 `naturalText` 重复，标块本身的开销小于这个数，没有对照跑一份不标块的，这是估算。

结论：第 5 步过门。skill 2.4.1 里标块是必做：有 `pieces` 的句子必须带 `alignDraft`，回执有问题重写一次，之后仍不行的留成句级、交付时说明。回合结束的检查不加这一项（§8 第 3 项）。

还可以再省一步：协议上让带 `alignDraft` 的单元不写 `naturalText`，由块正文拼出来，和翻译流程一样只写一遍。这会改视频格式规范 §5.3 的写入约定与 Runtime 的验收。现在已过门，不急着做，留作以后的选项。

没量到的：

- 和 §6.1 一样没有 Codex。
- 没有工具循环（分页读、`patchDocument` 追加），只用了 sonnet。
- 补做轮的提示词是脚本照回执写的；真实会话里智能体读到的是工具回执本身。
- 每份只跑了一次。

## 7. 实施顺序

1. `speech-doc` 入口与 `editor-wasm` 暴露；`alignDraft` 的写入处理与回执（先不改 skill，用测试驱动）。
2. 字幕切条按块（`captions_create` 与编辑器）。
3. `translationBasis` 的提示字段、`brief` 字段、skill 改写。
4. 文案与进度状态（原型先行）。
5. 用实现出来的路径（智能体经工具读写，含 Codex）复测 §6 的对照，§6.1 只是用翻译流程代测；过门后在 skill 里把标块定为必做。

## 8. 待评审事项

1. **一级动词与点名用配置模型。**（S 还是 C 已定为 C，见 §3。）[架构设计 §3.5](../../architecture/architecture-design.md#35-工具目录) 那句「会话里的智能体优先用一级动词」要按 §3 的约束改：翻译不在其中。用户点名要用配置的模型翻译时，skill 现在让智能体调用 `translate`，这条也要按约束重新定。
2. **简报放在哪。**（已定：放在译文文档里，翻译流程不写。）推荐放在译文文档里（`brief`，跟着译文走、编辑器也读得到）；另一个做法是记在 `agentTranslate` 任务记录上，不改格式，但换回合之后就读不到了。翻译流程要不要也把它的译向简报写进来，一起定。
3. **补做次数。**（已定：1 次，不进回合结束的检查。）推荐 1 次；要不要把「还有要切的句子是句级」放进回合结束的检查。
4. **显示改写。**（已定：本版不开。）智能体能不能对超出阅读预算的句子写 `~` 改写（`displayRewrite`）。本版不开。
5. **翻译流程的切条。** §6.1 看到 Speech Worker 在块缝上断行会切出半截短语。要不要让翻译流程也改成「按标点与宽度断行、按块取时间」（§4.6），和本提案一起定还是另开。
