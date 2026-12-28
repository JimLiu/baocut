# bots

随应用分发的内置 bot：每个有自己的说明、起手提示与要准备的东西，由 Runtime 加载后显示在 Home 的「Bots」里。一个 bot 一个目录，目录名就是 `id`。规则以 [Bots 设计 §6](../docs/design/bots/bots-design.md#6-内置-bot) 为准。

```text
bots/<id>/
  bot.json            清单：名称、介绍、图标、颜色、起手提示、依据的技能、要准备的东西
  instructions.md     说明（原文语言）
  locales/<lang>.json 名称、介绍、起手提示的译文
  locales/<lang>.md   说明的译文
```

## 几条规则

- 清单里没有 Agent、模型或强度：内置 bot 一律用用户的默认模型，写了会校验失败。
- 全部定义里有且只有一个 `"default": true`（现在是 `general`），它总在，不写 `enabledByDefault`。
- `enabledByDefault` 只在用户第一次用到 Bots 时起作用。之后新增的内置 bot 只出现在「添加 bot」页，不会自己启用。
- 说明只写默认怎么做、什么时候问；做法由技能负责，不重抄流程。`skills` 里的 id 要在 [`skills/baocut/built-in-skills/`](../skills/baocut/built-in-skills/README.md) 里。
- 用户没改过的字段会跟着应用更新换成新的内容，所以改这里的文字就是改用户看到的 bot。

## 新增或修改一个

1. 新建 `bots/<id>/`，写 `bot.json` 与 `instructions.md`；改已有的同时把 `version` 加一档。
2. 给原文以外的每种出货语言写 `locales/<语言小写>.json` 与 `.md`；起手提示与原文条数相同，改了原文时同步改译文。
3. 运行 `npx vitest run packages/runtime-core/src/bot/bot-definitions.test.ts`：校验全部清单、技能、译文，以及默认 bot 只有一个。
4. 说明的效果用真实的智能体跑一遍起手提示再定，测试只查格式。
