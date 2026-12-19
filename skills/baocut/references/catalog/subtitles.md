---
description: 文稿与字幕的机制：转录、按已有正文（歌词、讲稿）对时间、润色写回、自己翻译并写成译文、建字幕层、用配置好的文本模型翻译、读文稿写总结与文章。转写、润色、翻译或建字幕层之前读。
---

# 文稿与字幕：转录、润色、翻译、字幕层

## 何时用

- 有媒体（链接、本机文件、已有视频）要转录、加字幕。
- 转写要润色或校对。
- 手上已有歌词、讲稿或台词，要按声音对上时间。
- 已有 ElevenLabs Scribe 转录 JSON，要沿用它的词时间进入翻译或字幕，不重复转录。
- 要译文字幕或双语字幕；原文改过之后要更新译文。
- 要从视频内容写总结、文章、标题与简介（读文稿）。

怎么润色、怎么译、怎么写总结是 craft 的事：{{skill:subtitle-workflow}}、{{skill:polish-transcript}}、{{skill:translate-subtitles}}、{{skill:video-summary}}、{{skill:video-blog}}、{{skill:titles-and-description}}。这一页只讲调用与回执。

## 前置检查

- 在哪个视频上做：{{tool:videos_inspect}} 看文档清单。kind 为 `speech` 的是转写，`translation` 是译文，`caption` 是字幕层的文档。已有的接着用：已有转写不再转一遍，已有同一语言的译文在它上面改。
- 要转写时先 {{tool:models_capabilities}}（能力 `transcribe`）看有没有可用的转写服务。
- 原文语言、人名与术语：用户说了就记下。语言转写时给 {{tool:transcribe}} 的 {{arg:language}}；人名与术语只在转写模型收识别提示时给 {{arg:hint}}：{{tool:models_capabilities}} 里要用的模型（不给模型时是默认的那只）`acceptsHint` 为 true 才给。默认的 MOSS 不收，带了也照常转写，但提示被忽略、转写任务带 `hint-ignored` 提醒；这时人名与术语留给润色，不为了用上提示换模型。
- 来源元数据：从链接导入的素材在 {{tool:videos_inspect}} 的 `assets[].source` 里有标题、发布者、简介与作者章节（见 [media](media.md)）。润色时当背景参考，说话人实名时当证据之一。

## 命令与例子

### 转录

| 输入 | 调用 |
| --- | --- |
| 链接 | {{tool:transcribe}}，{{arg:url}}：新建视频、下载、放上时间线、转写、建字幕层 |
| 本机文件 | {{tool:transcribe}}，{{arg:file}}；可给 {{arg:name}} |
| 已有视频 | {{tool:transcribe}}，{{arg:video}}；素材不止一个时给 {{arg:asset}} |
| 要译文或双语字幕 | 加 {{arg:noCaptions}}：原文层等润色、翻译之后再建，切条按润色后的标点，才和译文层对得上；只要原文字幕时不加，润色写回时字幕层跟着改字 |
| 用户明说只要文稿文件 | 加 {{arg:noVideo}}：只写 TXT 与 SRT，不建视频；本机文件可给 {{arg:outDir}} |
| 只取时间给 BaoCut 之外的渲染用 | 同上，{{arg:noVideo}} 加 {{arg:outDir}}；文字按下面「已有正文时」换成原文 |

可选 {{arg:language}}（不给时自动识别）、{{arg:hint}}（人名、术语、专有名词；只给收提示的模型，见前置检查）、{{arg:diarize}}（区分说话人）。视频里这份素材已有文稿时不在同一部视频里加第二份：缺省（{{arg:target}} 为 new-video）另建一部视频，链接同一份素材；{{arg:target}} 为 replace 时取代当前文稿，一笔可撤销的事务里结转译文、字幕与配音（{{arg:translations}} 为 discard 时不结转译文）。文稿在转录之后被用户改过时取代以 `TRANSCRIPT_EDITED` 拒绝：先问用户，确认丢掉那些修改再加 {{arg:acceptEdited}}。

重转（另建视频或取代）与换模型只在用户要求或结果不能用时做：不因为自己觉得识别得不够好就重转，少量错字、人名与术语听错在润色时改（{{skill:polish-transcript}}）。结果不能用（空的、语言认错、大段乱码）时不用先问，直接重转一次，语言认错就带上正确的 {{arg:language}}；之后告诉用户第一次的结果哪里不能用、重转改了什么、重转后的结果怎样，仍不能用时停下来问用户。

### 导入已有 ElevenLabs 转录

先用 {{tool:videos_inspect}} 核对对应媒体的 `assetId`，确认 JSON 的秒数相对这份原素材。{{tool:documents_put}} 给 `format: "elevenlabs"`、`kind: "speech"`、`sourceAsset` 为这个 `assetId`，`body` 为单份 Scribe JSON 对象；只新建文稿。词必须带有效时间，不能把缺时间的文本估算成词级同步；多声道 `transcripts` 包先选出一份再导入。语言可显式给 {{arg:language}}，不给时取 JSON 的 `language_code`。

结果的 `documentId` 是后续读写的文稿；`imported.wordCount` 与 `imported.skipped` 分别是写入词数和排除的空格、声音事件数，向用户报告排除项。相邻词之间没有 `spacing` token 时用 `glue` 保留无空格词缝，不按语言猜测；空格 token 的数量或具体空白字符不进入词正文。用 {{tool:documents_read}} 读新文稿的 `translationBasis`，接下面的自译流程；要原文字幕时用 {{tool:captions_create}}。无需配转录模型或再次调用 {{tool:transcribe}}。在编辑器核对导入词时间与原素材匹配。

### 润色写回

1. {{tool:documents_read}} 读转写（{{arg:documentId}} 给 speech 文档）。
2. 按 {{skill:polish-transcript}} 改正文，词的时间不动。
3. {{tool:edits_apply}} 用 `updateWords` 写回**同一份**：操作里给 documentId 与 words 的 [{id,text}]，只传改过的词。必须带 expectedRevision：这里是**视频**的版本（{{tool:videos_inspect}} 或上一次写命令回执里的 `revision`），不是 {{tool:documents_read}} 的文档版本；冲突后重新核对，用新 commandId 提交，不拿旧正文覆盖。
4. 已有从这份转写建的原文字幕层时，Runtime 在同一笔里把它的文字跟着改（{{tool:documents_put}} 整份写回同一份转写时也一样），时间与切条不动，撤销一次两边一起回去，不用删掉重建。回执的 `syncedCaptions` 是跟着改了字的字幕文档数；`keptCaptionCues`（`[{documentId, cueIds}]`）是文字被手改过、没跟着改的句子，告诉用户。转写几乎没有句末标点、润色补了很多句末标点时，那层的字幕条仍是按宽度和停顿切的：问过用户再删掉重建。

### 已有正文时：转写只量时间

用户手上已有正确的正文，只缺时间：歌词、讲稿、台词、剧本。这时文字以原文为准，转写只提供时间。

1. **转写照常做**：{{tool:transcribe}}，给 {{arg:language}}；唱的、混了别种语言的段落也按这首歌或这段话的主要语言给。歌唱、念白与伴奏重的音频，句级时间通常可用，字却常听错：同音字、专名，外语的句子会被整句认成别的话。
2. **按顺序对位**：原文一行对转写的一句，按先后顺序与字形、读音的相近程度对上。一行被拆成了几句，或几行被并成了一句时，在转写的词边界上分开或合并；不在一句里按字数比例估时间。
3. **不上屏的行**：原文里的段落标记与舞台说明（`[Verse]`、`[Chorus]`、`(Spoken)` 这类）不是念出来的，不对位、不上字幕；它们用来给画面分段。
4. **对不上的行**：转写里找不到对应句子的行（耳语、和声、压在伴奏下的念白）没有可信的时间，不估、不插。告诉用户是哪几行，请用户给出大概时刻，或者这几行不上字幕。
5. **写回**：要可编辑的视频时，按 {{skill:polish-transcript}} 把转写改成原文。用户的原文就是点名的写法，逐字照用；分摊不了的地方列出来。只取时间给别处用（{{arg:noVideo}} 的 SRT）时，在自己的数据里换成原文，转写的字不上屏。

<!-- surface: cli -->
音频文件可能自带正文：元数据里的歌词（例如 `ffprobe` 显示的 `lyrics` 标签）或内嵌的字幕轨。文字可以当原文用，但时间常是占位（所有行同一个时刻，或者均匀铺开），核对过才用。
<!-- /surface -->

这类转写不做实名、分章与速览。

### 说话人实名

转写的正文有 `speakers[]`（每位 `id` 与 `name`），词的说话人指向它的 `id`。区分说话人后自动起的名字是占位名：「说话人 n」及它在别的界面语言里的对应（`Speaker 1`、`Sprecher 1` …）、识别服务的编号标签（`SPEAKER_00`、`S1`、`spk-1`）、空、等于 id。还有占位名时，润色之后按 {{skill:polish-transcript}} 第 7 节找证据实名：多位说话人时必做；只有一位时，标题、简介写明是谁在讲或说话人自我介绍了也做。不挂在润色上，跳过或只做了一部分润色时照样做。有证据就直接写回、事后报告证据，不先问；拿不准就留着占位名。写回用 {{tool:edits_apply}} 的 `renameSpeakers`，给 documentId 与 speakers 的 [{id,name}]，只传改过的姓名，不上传词或整份正文；只覆盖占位名，用户起的名字不动；同一个人被拆成几个 id 时给同一个名字，不合并 id。

### 自己翻译（默认路径）

翻译由你自己做，不用 {{tool:translate}}：

1. **润色写回之后再读一次转写。** {{tool:documents_read}} 读 speech 文档，结果里的 `translationBasis` 给出 `sourceBasis` 与切好的句子（每句 `id`、`fingerprint`、`text`、`wordIds`，以及素材时钟上的起止 `start`、`end`，单位秒）。润色会改分句与指纹，所以润色之后必须重新读。
2. **逐句翻译**，按 {{skill:translate-subtitles}}：一句对一句，不合并、不拆分、不漏。
3. **写成译文。** {{tool:documents_put}} 新建：{{arg:kind}} `translation`，{{arg:language}} 为目标语言（BCP 47），{{arg:sourceDocument}} 为转写的 documentId，{{arg:body}} 照 {{tool:documents_read}} 说明里的形状（`baocut.translation/2`），`sourceBasis` 用这次读到的。每句的 `alignment` 照说明填，或写 null 让 Runtime 按句补上句级对齐。整体重译已有同一语言的译文时给 {{arg:document}}，不新建第二份；只校订几句时用 {{tool:edits_apply}} 的 `patchDocument`，按 units 的稳定 ID 提交变化的文本、指纹、对齐与状态，必要时局部更新 sourceBasis，用 {{tool:edits_ops}} 查参数格式。上百句的长转写分批写进视频：第一批 {{tool:documents_put}} 新建，之后每批用 `patchDocument` 追加单元（`{"path":["units",{"id":…}],"value":<单元>,"beforeId":null}`），一直写到覆盖全文；回执的 `translationCoverage` 说已覆盖几句、一共几句、下一句是哪句，不再带它就是覆盖完了。没译完的译文接着从 `nextSentenceId` 追加，不重头来（{{skill:translate-subtitles}} 第 4 节）。
4. **建字幕层。** {{tool:captions_create}}，{{arg:documentId}} 给译文；双语加 {{arg:bilingual}}（译文为主、原文为辅，转写还没有原文字幕层时同一笔里一起建）。
5. **要文件再导出。** {{tool:export}}，{{arg:kind}} `subtitles`，{{arg:format}} `srt` 等；双语加 {{arg:bilingual}}（见 [export](export.md)）。

<!-- surface: cli -->
正文大，写进文件再用 `--body @zh.json` 传，不塞进命令行（见 [conventions](../conventions.md) 的「参数怎么写」）。
<!-- /surface -->
<!-- surface: agent -->
几十句的译文可以一次 {{tool:documents_put}} 写完整份；上百句的分批写进视频，不攒到最后一次写，也不只留在上下文或本地草稿里。已有译文的局部校订与追加都用 `patchDocument`，不重复上传全部单元。
<!-- /surface -->

原文改过（润色、剪辑）之后译文会过期：重新读转写，句子 `id` 与 `fingerprint` 都对得上的单元原样保留，其余重译，再写回同一份译文。从这份译文建过的字幕层不用重建：写回时 Runtime 在同一笔里只换改过的句子的字幕条，时间照旧（回执的 `syncedCaptions`）。

### 建字幕层

{{tool:captions_create}}，{{arg:documentId}} 给转写（原文字幕）或译文（译文字幕）；双语给译文并带 {{arg:bilingual}}。BaoCut 按句对齐时间、按宽度切成字幕条，不要自己写字幕文档或拼字幕实例。

同一份文档每调用一次就多建一层，不覆盖：调用前先 {{tool:videos_inspect}} 看是不是已经建过；用户要重做时先说明会多一层，问清是否删掉旧的。

**位置与样式**：建层时给 {{arg:style}}，只写用户要求改的键（缺省样式是用户的设置，没要求不改），键就是字幕样式文档里的键，编辑器的字幕属性页读写的也是它们：

| 键 | 含义 | 缺省 |
| --- | --- | --- |
| `y` | 锚线高度，画面高度的百分比（0 顶、100 底） | 86 |
| `verticalAlign` | 字幕块哪条边落在 `y` 上：`top`、`center`、`bottom`；折成多行时往另一边长 | `center` |
| `x`、`width` | 块中心、最大行宽，画面宽度的百分比；烧进画面时超过 `width` 就折行 | 50、80 |
| `fontSize` | 字号，按 540 短边下的像素（1080 宽的画面乘 2）；双语时两行按比例画：原文是它的 2/3，译文是原文的 1.6 倍（30 时原文 20、译文 32） | 30 |
| `fontColor`、`fontWeight`、`fontFamily` | 字色、字重（100–900）、字体族（本机的系统字体名，如 `Songti SC`）；写 `fontWeight` 时粗体跟着变 | 白、700、system |
| `textAlign`、`alignWithinWrap` | 各行左、中、右对齐；`alignWithinWrap: true` 时贴住折行区的边（左对齐的左边固定在 `x − width/2`），不加时整块按字长居中 | `center`、false |
| `lineHeight`、`letterSpacing` | 行高（字号的倍数）；字距（30 号字下的像素，随字号等比） | 1.2、0 |
| `punct` | true 时画面上的逗号、句号、分号换成空格（数字与网址里的、省略号、`a;b` 这类紧跟字符的 ASCII 分号不换；数字后面的句末句点照样换），顿号、问号、叹号、引号与书名号照原文画，所以一行字幕可能以顿号结尾。这是缺省的样子，不是渲染错误：给用户的视频建字幕时只在用户要求留住标点时写 false；你自己设计、排成书页式的主文可以写 false | true |
| `textOutline`、`dropShadow` | `{"on": false}` 关掉描边、投影；描边还可给 `color`、`width` | 都开着 |
| `background`、`backgroundColor` | 底板开关与颜色 | 关、`#000000B3` |
| `panelSeam` | 开始在分屏画面上的一句，整块的中线落在离 `y` 最近的两格接缝上，到这一句结束不动；`false` 照 `y` 摆 | 开 |
| `order`、`gap` | 双语两行的上下次序（`trans` 译文在上，`orig` 原文在上）；两行的距离（540 短边下的像素，0–40） | `trans`、6 |
| `origStyle`、`transStyle` | 双语里原文、译文一行自己的样式，只写要与共用样式不同的键：`fontSize`（写了就不跟比例）、`fontWeight`、`fontFamily`、`fontColor`、`lineHeight`、`letterSpacing`、`textOutline`、`dropShadow`、`background`、`backgroundColor`；`x`、`y` 一起给时这一行离开两行的堆栈单独摆（`x` 是它的中心，行内的 `verticalAlign` 说哪条边落在 `y` 上），另一行留在根上的 `y`；`null` 去掉这一行的全部覆盖 | 无 |
| `wordAnimation` | 当前词效果，只在带词时间的字幕上起作用：`{"catalogId": "none"}` 不高亮；`{"catalogId": "colourHighlight", "active": {"color": "#F2B544"}}` 念到的词换成这个颜色（不给 `active` 时沿用原来的颜色）。写它时去掉 KTV 扫色 | `colourHighlight`，青绿 `#18E1D6` |
| `textMotion` | 只收 KTV 扫色 `{"karaoke": {"color": …}}`：念到哪里，哪里从 `fontColor` 变成 `color`；`unit: "word"` 整词变色，`guide: true` 边界上跳一个小圆点。开扫色时当前词换成 none，原有的入场、出场保留；`{"karaoke": null}` 去掉扫色。双语的译文行借原文的词时间一起扫 | 无 |

不给 {{arg:style}} 时块的中线在画面高度 86% 处；竖版（9:16）这里落在平台的标题与按钮区，要往上挪：底边放在 78%（1080×1920 上约 y 1500，两行时顶边约 y 1360）写 `{"y": 78, "verticalAlign": "bottom"}`。建好后再改用 {{tool:edits_apply}} 的 `setCaptionStyle`：`itemId` 给字幕实例，`style` 同样的键，合进这层的样式文档。双语的原文与译文共用这份样式：根上的键两行一起变，根上改字号、字色这类外观时两行覆盖里的同名键一起去掉；只改一行写进它的 `origStyle` / `transStyle`，例如原文做成灰色小字 `{"origStyle": {"fontColor": "#9A9A9A", "fontSize": 16}}`。换成视频里另一份样式给 `styleDocumentId`；品牌库的字幕样式先照 {{tool:library_show}} 的正文 `putDocument` 一份（kind `caption-style`），再用 `styleDocument: {"ref": …}` 挂上。

<!-- surface: cli -->
`--style` 写 JSON，例如 `--style '{"y":78,"verticalAlign":"bottom","background":true}'`。
<!-- /surface -->

### 用配置好的文本模型翻译（只在用户明确要求时）

{{tool:translate}}：{{arg:video}} + {{arg:to}} 写成新译文并建字幕层；或 {{arg:file}}（SRT / VTT）+ {{arg:to}} 译成新文件，不碰视频。可选 {{arg:style}}、{{arg:glossary}}、{{arg:bilingual}}。没有配置文本模型时它以 `CAPABILITY_NOT_CONFIGURED` 拒绝：照 `next` 改走上面的自译路径，不请用户去配置。

### 读文稿写总结、文章、标题

纯文字的产出不写回视频（除非用户要章节，见 [editing](editing.md)）：

- 带时间码的文稿：{{tool:export}}，{{arg:kind}} `transcript`，{{arg:format}} `md`，{{arg:timestamps}}；读结果里文件的 `path`。这里的时间是剪辑后时间线上的时间，要点的时间就取它，不自己估。
- 只要正文：{{tool:export}}，{{arg:kind}} `transcript`，{{arg:format}} `txt`；或 {{tool:documents_read}} 读转写的句子。
- 有几份文稿时导出会以 `EXPORT_SOURCE_AMBIGUOUS` 拒绝并列出候选，用 {{arg:documentId}} 指定。

## 结果怎么读

- {{tool:transcribe}} 完成：`pipeline.summary.documentId` 是新转写，`summary.captions` 是字幕层，新建视频时 `summary.videoId` 是视频。给 url 时找不到 documentId 就 {{tool:videos_inspect}} 找来源素材是这段素材的 speech 文档；给 url 时另有 `summary.description`（截断的简介）与 `summary.sourceChapters`（作者章节的条数），大于 0 时分章用 {{tool:chapters_adopt}}（见 [editing](editing.md)）。
- {{tool:documents_put}}：与修改相同的回执（新版本 `revision`、`transactionId`），另有文档的 `documentId`；`filledAlignments` 是 Runtime 补了几句对齐，`syncedCaptions` 是跟着改了的字幕文档数（改已有译文时换改过的句子的字幕条，整份写回转写时原文字幕跟着改字），`keptCaptionCues` 同上面「润色写回」。正文与原来相同时不产生新版本。
- {{tool:captions_create}}：`documentId`（字幕文档）、`trackId`、`itemIds`、`styleDocumentId`（这层的样式文档，按默认样式画时 null）、`cueCount`（字幕条数）、`enabled`；双语另有 `pairedOriginal`（`created` 为 true 是这次顺带建的原文层）。`existing` 不为空说明这份文档原本已有字幕层；有 `styleNote` 时 {{arg:style}} 改的是与原文共用的那份样式。

## 常见错误码

| 错误码 | 下一步 |
| --- | --- |
| `CAPABILITY_NOT_CONFIGURED`（转写） | 没有可用的转写服务：照 `next` 转告用户，或按 [models](models.md) 装本地模型包；停在这里 |
| `CAPABILITY_NOT_CONFIGURED`（{{tool:translate}}） | 文本模型没配：自己翻译，不请用户去配 |
| `TRANSLATION_UNALIGNED` | 译文有 `alignment` 为 null、Runtime 补不上的句子：重新读转写，核对句子 `id` 与 `fingerprint` 后再写一次译文 |
| `CAPTIONS_NOT_ON_TIMELINE` | 文档来源的素材不在时间线上：先放上时间线，或换一份文档 |
| `CAPTIONS_EMPTY` | 没有可显示的字幕条：检查文档是不是空的 |
| `PROJECT_REVISION_CONFLICT` | 见 [conventions](../conventions.md) 的「版本冲突」 |
| `EXPORT_SOURCE_AMBIGUOUS` | 文档不止一份：用 `candidates` 里的 documentId 指定 |

## 下一步

- 字幕层建好、用户要文件：去 [export](export.md)。
- 要配音：去 [voice](voice.md)，带上刚写的译文。
- 要剪口播或分章：去 [editing](editing.md)。

## 验收

- 转写、译文、字幕层都在视频里，没有重复的转写与重复的字幕层；没有用户没要求、结果也并非不能用的重转或换模型；因结果不能用而重转的，已告诉用户原因和重转后的结果。
- 润色在翻译之前，翻译用的是润色之后重新读到的句子。
- 证据够的说话人都实名了（一位说话人时也对过标题与简介）；留着占位名的在报告里说明。
- 译文句数等于转写句数（写入回执不再带 `translationCoverage`）；术语与专名全文一致。
- 字幕层的条数（`cueCount`）报告给用户；竖版的字幕用 {{arg:style}} 挪出了平台控件区。字幕在画面上的位置要在编辑器或导出的成片里看，{{tool:videos_frames}} 的帧里看不到。
