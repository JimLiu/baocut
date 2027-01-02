---
description: 给视频加字幕、翻译字幕、做双语字幕、导出字幕文件的整条流程：转录、润色、说话人实名、自己翻译、建字幕层、导出。做这几件事只读这一页。
---

# 字幕：从视频到字幕

做字幕只读这一页；别的页在下面点名的情况才查。SKILL.md 的硬规则照样适用。

顺序固定：转录 → 润色 → 说话人 → 翻译 → 字幕层 → 导出。润色会改分句，先译后润等于译两遍。已有的视频先 {{tool:videos_inspect}}，从做到的那一步接着做：转写（kind `speech`）、同语言的译文（`translation`）、字幕层（`caption`）已有就接着用，不建第二份。没说译成什么语言时先问一次。

<!-- surface: cli -->
```bash
baocut transcribe --file talk.mp4 --no-captions          # 链接用 --url；只要原文字幕时去掉 --no-captions
baocut documents read demo --document-id doc_1 --result-file doc.json   # demo 是视频，doc_1 是转写
baocut edits apply demo --label "Polish transcript" --expected-revision 4 --operations @ops.json
baocut translations plan demo --to zh-Hans --terms 'agent = 智能体' --terms 'token = token'
baocut translations apply demo --to zh-Hans --answers @answers.txt    # 重复到它说全部译完
baocut captions create demo --document-id doc_2 --bilingual                    # doc_2 是译文
baocut export demo --kind subtitles --format srt --bilingual --bilingual-order translation-first --dir ./out   # 目录要先建好
```
<!-- /surface -->

## 1. 转录

{{tool:transcribe}}：本机文件给 {{arg:file}}，链接给 {{arg:url}}，已有视频给 {{arg:video}}；知道原文语言就给 {{arg:language}}。要译文或双语时加 {{arg:noCaptions}}，只要原文字幕时不加。等到完成，从结果记下视频与转写的 `documentId`。听错几个词不重转，下一步改；没有转写服务时照 `next` 告诉用户，停下。

## 2. 润色

只改听错的词、术语与专名的写法、标点。一个词对一个词：不增、删、并、拆、挪，不改语法，不删口癖，不翻译。唯一的例外：一个名字或术语被听成了几个词（`Open` `AI` 其实是 `OpenAI`），整个写进第一个词，其余几个写成空串 `""`，标点跟着写在第一个词上。用户说不要润色时跳过。

<!-- surface: cli -->
1. `doc.json` 很大，用脚本只打印要的字段。`translationBasis.sentences` 是整句，打印 `id` 与 `text` 通读找错；`body.words` 是词，要改的词在这里查 `id`（句子 `s-w-000018` 从词 `w-000018` 开始），标点贴在词上。
2. 要改的词写进 `ops.json`，一笔提交：

```json
[{"type":"updateWords","documentId":"doc_1","words":[{"id":"w-000018","text":"Claude"},{"id":"w-000020","text":"Code,"}]}]
```
<!-- /surface -->
<!-- surface: agent -->
1. {{tool:documents_read}} 读转写，有 `nextCursor` 就读完；要改的词记下 id，标点贴在词上。
2. {{tool:edits_apply}} 一笔提交 `{"type":"updateWords","documentId":"doc_1","words":[{"id":"w-000018","text":"Claude"}]}`，只传改过的词。
<!-- /surface -->

{{arg:label}} 与 {{arg:expectedRevision}} 必填。后者是**视频**的版本（{{tool:videos_inspect}} 或上一笔回执的 `revision`），不是文档的版本。

标题、简介里的专名写法（{{tool:videos_inspect}} 的 `assets[].source`）只在说话人明显在说它时照改。拿不准的不改，交付时列出来。转写几乎没有标点、要大段补标点时，读 {{skill:polish-transcript}}。

## 3. 说话人

`speakers[]` 里还是「说话人 1」「Speaker 1」这类占位名时，看 `body.words[].speaker` 知道哪句是谁说的，凭自我介绍、对方引介或标题简介里的证据换成真名，没有证据就留着：{{tool:edits_apply}} 提交 `{"type":"renameSpeakers","documentId":"doc_1","speakers":[{"id":"spk-1","name":"Katelyn Lesse"}]}`。跳过润色时也做。

## 4. 翻译

你自己翻译，不用 {{tool:translate}}。

1. {{tool:translations_plan}} 给 {{arg:to}}（BCP 47）；用户点名的译法给 {{arg:terms}}，一条写一次。返回第一包：一行一句，带编号和写法说明。
2. 照包里的说明写答案，一行一句，行首是编号：

```text
#summary 一段关于模型评测的访谈。
#term agent = 智能体
1 大家好。
2 我们最后的做法，｜花了好一阵子才想明白，｜就是让模型先审一遍。
```

3. {{tool:translations_apply}} 把答案给 {{arg:answers}}。合格的已写进视频；没收的连同原因排在下一包最前面。照回执末尾的 `next` 接着做，直到它说全部译完。
4. 译完的那次回执把原文和译文并排列出来：当成别人译的，对着通读一遍，只改会让人看错意思的，措辞和长短不动，一次交完。**读完改完再建字幕层、再导出。** 一页列不完时 `next` 给出下一页的命令。

版本号、句子 id、对齐都由命令处理，不写译文 JSON。

译法：

- 先按整句译得自然，再放 `｜`；它不顶替标点，该有的逗号、句号照写。译法都自然时选顺序跟着原文的那种，观众边听边读。
- 意思排第一：否定、数字、限定、因果、说话人留的余地（「可能」「就我记得」），还有谁做了什么，一样不丢，哪怕这句因此变长。意思一样时才选字少的；口头填充、起了头又重说的、重复的词不译。口语译成口语。
- 比喻、行话按它在这里的意思译，不逐字译。谁在对谁说、「这个」「他们」指什么，看前后句再定。
- 术语、人名全文一致；用户点名的译法逐字照用。
- 译成简体中文时：用中文标点，汉字与拉丁字母之间空一格，不写翻译腔。

默认自己译完。超过 8 包（约 40 分钟的讲话）时，可以把整件翻译交给**一个**便宜的子代理：给它视频、目标语言、术语和本节，别拆给几个。

回执的「Look at these」是已经写进去、可以再看一眼的句子，留着不改也行；只有新写法一点意思都不少时才改，不为变短删意思。改一句（以后改也一样）就是再提交那个编号，交**整句**，不只交改了的那一截；回执的「Replaced」列出原来与现在，对着看一眼。字幕层已经建了也这样改：画面上的字幕跟着换，不撤销、不重建，只把文件重新导出。原文改过之后再跑一次 {{tool:translations_plan}}，它只列要重译的句子。

## 5. 字幕层

{{tool:captions_create}}，{{arg:documentId}} 给译文；双语加 {{arg:bilingual}}：原文层没有就一起建好，已有就接着用。译文层再建一次会多一层，先看是不是建过。样式、位置用户没要求就不改；竖版要避开平台按钮时查 [subtitles](../catalog/subtitles.md) 的「建字幕层」。

## 6. 导出

用户要文件时才做：{{tool:export}}，{{arg:kind}} `subtitles`，{{arg:format}} `srt`（或 `vtt`）。

- 双语：{{arg:bilingual}}，不用点名文档。上下顺序默认跟画面一样，用户指定时给 {{arg:bilingualOrder}}：`translation-first` 或 `original-first`。
- 单语：给 {{arg:language}}，画面上要有这种语言的字幕层。双语按两种语言都断开的地方分条，条数和单语的不同是正常的。

要几份就导出几次；用户指定了放哪里时给 {{arg:dir}}（已存在的目录）。文件路径取结果 `outputs` 里的 `path`，打开看一眼头几条再交。带字幕的成片、更多格式查 [export](../catalog/export.md)。

## 7. 交付

章节与视频速览照硬规则第 1 条做，失败不挡交付。已经读过整份转写，不用再读；一笔 {{tool:edits_apply}} 写完，时间是秒，视频已有的那一样不写：

```json
[{"type":"setChapters","chapters":[{"at":0,"title":"开场","summary":"一句话"},{"at":95.2,"title":"第二章"}]},
 {"type":"setVideoBrief","brief":{"markdown":"**片名** · 3:54 · 英语\n\n讲什么……","language":"zh-Hans"}}]
```

告诉用户：视频在哪；改了哪些听错的词；译了几句、照用了哪些术语；字幕几条；文件路径；拿不准的地方。

## 例外

- 用户明确只要字幕文件、不要视频，或给的就是一个字幕文件：{{skill:translate-subtitles}} 的最后一节。
<!-- surface: cli -->
- 经 MCP 接入、没有 `translations` 这组命令：{{skill:translate-subtitles}} 第 4 节点名的参考页。
<!-- /surface -->
- 已有讲稿或歌词、只缺时间：[subtitles](../catalog/subtitles.md) 的「已有正文时」。
- 报错照它的 `next` 与 `remedy` 做；`PROJECT_REVISION_CONFLICT` 是视频刚被改过，重读版本再提交。
