<!-- 由 tools/sync-agent-skill.ts 从 skills/baocut/built-in-skills/translate-subtitles/references/write-json.md 生成，不要手改：改源文件后运行 npm run build:agent-skill -->

# 用 JSON 写译文

平时用 `baocut translations plan` 与 `baocut translations apply`（SKILL.md 第 4 节），不用看这一页。没有那两个工具（经 MCP 接入），或者要写它们写不了的字段时才照这里做。译法的规则仍按 SKILL.md 第 2、3 节，只有读句子、标断开处和写回的方式不同。

## 1. 读句子，写简报

用 `baocut documents read` 读转写，translateTo 给目标语言、view 给 `sentences`：BaoCut 据此在视频卡与字幕面板显示「正在翻译」，写进视频的这门语言的译文覆盖了每一句时结束。它带的 translationBasis 给出切好的句子（id、fingerprint、text、speaker、起止秒，以及给你的提示 budget 与 pieces，见第 2 节）。长转写一次放不下：结果带 `nextCursor` 时把它给 cursor 接着读（同样给 translateTo），读到没有 `nextCursor` 为止，所有页的句子合起来才是全文；只读到一页时不要当成全文，也不要只译读到的那几句。

通读的结论写成译文的 brief，随第一批译文一起写进视频（`baocut documents put` 的 body 里与 units 并列）：`{"summary": 内容概要, "terms": [{"source": 原文写法, "target": 译法}], "notes": 语气风格等用户要求}`，notes 没有时省掉，terms 只放全文要统一的术语与专名、两边都不空，别的字段不加。接着做没译完的、或重译变了的句子时，先读已有译文里的 brief；译法要改时用 `baocut edits apply` 的 patchDocument 整体替换 `["brief"]`（value 给完整的简报）。

## 2. 给要切的句子标块

带 translateTo 读到的每句有 `budget`：整句译文的阅读预算（显示宽度，一个汉字算 1，拉丁字母、数字约算半个），是长度的上限参考，排在意思后面。放一条字幕放不下、预计要切成几条的句子另有 `pieces`：原句按 BaoCut 预计的切点用 ` ¦ ` 分成几片。

有 pieces 的句子，单元除了 naturalText 再带一个 `alignDraft`，一行写完：`|首词..尾词|译文块|首词..尾词|译文块…`。每块先写它对着的原文（这段原文的第一个词与最后一个词，照原句的写法抄，连着词上的标点；只有一个词或整段很短时可以写 `|整段原文|`），再写这块的译文。规则：

- alignDraft 是在 naturalText 上加标记，不是再译一遍：先写定 naturalText，再把它逐字抄进 alignDraft，只在块与块之间插入 `|首词..尾词|`。块的译文按顺序连起来必须与 naturalText 一字不差，用词、语序、标点都不能变；对不上的整句会被拒收，只落成句级。
- 一片 pieces 大致一块；自然的译文在别处断开时就按译文断，不必照 ¦。不要把 ¦ 写进草稿。
- 先定好自然的译文再标块，标块不改译文。译文调了语序、一块对不上一片原文时，把相关的几片并成一块。
- 原文里没有、译文为通顺补出来的词（补出的主语、语气词）单独成块时写 `|∅|`；其余每块都要标出真实对着的原文，`|?|` 只用于确实说不清对着哪几个词的那一小块。
- 没有 pieces 的句子不用写 alignDraft。

三个例子（英译中，只是示意）：

```text
原文 pieces：So what we ended up doing, ¦ and this took us a while to figure out, ¦ was to let the model review first.
naturalText：我们最后的做法，花了好一阵子才想明白，就是让模型先审一遍。
alignDraft：|So..doing,|我们最后的做法，|and..out,|花了好一阵子才想明白，|was..first.|就是让模型先审一遍。
```

顺序与原文一致，一片一块。

```text
原文 pieces：I pitched her on joining the ¦ best company in the world, ¦ and she said yes right away.
naturalText：我劝她加入全世界最好的公司，她马上就答应了。
alignDraft：|I..on|我劝她|joining..world,|加入全世界最好的公司，|and..away.|她马上就答应了。
```

预计的切点落在「the」后面，但译文在「她」后面断更自然，就按译文断。

```text
原文 pieces：Worked on it all night long ¦ with the whole team, ¦ and shipped it right at dawn.
naturalText：我们和整个团队熬了一整夜，天一亮就发布了。
alignDraft：|∅|我们|Worked..team,|和整个团队熬了一整夜，|and..dawn.|天一亮就发布了。
```

「和整个团队」挪到了前面，前两片并成一块；补出来的主语「我们」原文没有，写 `|∅|`。

不要做的：为了让块好标而改写或调整译文；把整句写成一块、或用 `|?|` 糊过有实义的块；引原文时改词、缩写或用省略号；块的译文连起来和 naturalText 不一样。

## 3. 写回视频

- 照 `baocut documents read` 说明里的写法写入译文：新建时用 `baocut documents put`，给 kind `translation`、language 为目标语言、sourceDocument 为转写的 documentId；整体重译已有的译文时给 document。只修订已有译文的几句时，用 `baocut edits apply` 的 patchDocument，按 units 的稳定 id 只提交改过的 naturalText、sourceFingerprint、alignment 与 status 等字段；更新依据的 sourceBasis 时也只传变化的字段，不上传全部 units。改动放在 `changes` 里：`{"type":"patchDocument","documentId":"doc_2","changes":[{"path":["units",{"id":"t-s-w-000018"},"naturalText"],"value":"新的译文"}]}`；`baocut edits apply` 的 label 与 expectedRevision（视频的版本，不是文档的）必填。每句一个单元，sourceBasis 用这次读到的 translationBasis，每个单元的对齐信息照说明填：用 `sentences` 视图读到的句子没有 wordIds，alignment 写 null，Runtime 写入时按句子补上；不省略、不自己发明字段。写完时单元数与全文的句数相同。
- **长转写分批写进视频。** 几十句的转写可以一次 `baocut documents put` 写完整份；上百句的不要攒到最后一次写，也不要只留在自己的上下文或本地草稿文件里：译完一批（大约 50–100 句，或分页读到的一页）就写进视频。第一批用 `baocut documents put` 新建译文；之后每批用 `baocut edits apply` 的 patchDocument 按句序追加单元，每个单元一项 `{"path":["units",{"id":"t-<句子 id>"}],"value":<完整的单元>,"beforeId":null}`，expectedRevision 用上一笔回执的 `revision.after`。还没覆盖完全文时，回执带 translationCoverage：已覆盖几句（covered）、一共几句（total）、下一句没译的句子（nextSentenceId）；回执不再带它，就是每一句都有了。句子多不是停下的理由：一批接一批写到覆盖全文，再照 SKILL.md 第 5 节交付。
- **接着没译完的译文做。** 已有同一语言的译文、但还没覆盖全文（回执的 translationCoverage 或 `<baocut-unfinished>` 说覆盖了几句）时，不重头来，也不新建第二份：重新 `baocut documents read` 转写（同样给 translateTo），跳过已经有单元的句子，从 nextSentenceId 那句起接着译，照上一条分批追加。术语与专名照已有译文的用法。
- **只重译变了的句子**（转写改过、剪过之后，或用户说译文过期了）：重新 `baocut documents read` 转写（同样给 translateTo）拿最新的 translationBasis，再读已有的译文。句子 id 与 fingerprint 都和已有单元对得上的，原样保留那一单元；对不上的和新出现的重新翻译；转写里已经没有的句子不再写。sourceBasis 换成新的。写回之后从这份译文建过的字幕层由 Runtime 跟着换掉改过的句子，不要再建一层。用户要求整份重译时才全部重来：没变的句子重译一遍，只会让用户已经看过、改过的译文又变样。
- **看回执里的 alignment。** 带了 alignDraft 的写入，回执的 alignment 报这一笔有几句落成块对齐（blockAligned）、几句带了草稿却只落成句级（sentenceLevel），issues 逐句给出原因（unitId、code、message）。照 message 把这些句子的草稿重写一次，用 `baocut edits apply` 的 patchDocument 改 `["units",{"id":单元 id},"alignDraft"]`（value 是新草稿，按这句现在的译文写），不用重写单元。只重写一次：第二次仍不行的留成句级，交付时说一句。
- 写之前转写又被改过（版本冲突或读到的已不是当前版本）时，重新读，按新的句子来。
