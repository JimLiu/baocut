# docs/design/bot-mode/ — Bot 模式

给智能体加一种「长期在岗」的用法：用户按主题建频道，每个频道只有一条持续的对话；智能体在对话里接活，把耗时的活交给后台线程，每件活记成一条有状态的任务，并主动提出建议任务、按时跑周期任务、在对话里给出可点的提示。它建在现有的会话、Task、Job、完成收件箱、定时任务与工具桥之上（[架构设计 §3](../../architecture/architecture-design.md#3-agent-harness)、[§7.2](../../architecture/architecture-design.md#72-任务规格与应用记录)），不另起智能体引擎。

**Home 里的 Bots**：入口、模型设置、说明的作用、内置 bot 与后台默认值改由 [Bots 详细设计](../bots/bots-design.md)规定，与下面两份不同时以它为准（逐条对照见它的 §2）；引擎规则仍以这里为准。

**已删除的部分**：频道分组，以及 Make 的面板、运行（`bot.make.run`）、自动触发、运行记录（`make-runs.jsonl`）与报告的 `followUps`。下面两份里写到它们的地方只作历史记录。保留的是协调者用 `make_suggest` 提的建议、建议卡与它的过滤。以 [Bots 详细设计 §2](../bots/bots-design.md#2-与-bot-模式的关系)为准。

| 文件 | 内容与状态 |
| --- | --- |
| [`bot-mode-requirements.md`](bot-mode-requirements.md) | **方案稿（2026-10-31）**：七项已定决定；频道、频道对话与后台线程、任务的产生、任务状态与流转、Make、智能提示、任务里的持续协作、与视频编辑的结合、确认与安全边界；界面与交互设计（入口、三栏布局、消息流元素、任务面板与详情、Make 面板、记忆页、通知与托盘、首次使用）；从用户角度的行为约定；「你不在时」汇总、「等你」收件箱、免打扰与卡住自动停；31 个典型场景、非功能需求与分期 |
| [`bot-mode-technical-design.md`](bot-mode-technical-design.md) | **方案稿（2026-10-31）**：现有部件与落点；数据模型与存储；协调者（指令、接力）、线程、ThreadRouter（通用投递 `Harness.deliver`、简报、转交、回报、幂等、重启对账）；任务状态机与自动推导；按角色暴露的智能体工具；定时任务的 `work-item` 目标与 Make；智能提示；上下文标签与转义；行为约定的落点与首次使用；用户级记忆；无人在场的授权规则；后台常驻服务；协议方法与主题；界面实现；并发与成本；测试与 PR 拆分 |

**功能开关**：由偏好设置 `features.bot` 控制，默认开，行为见[架构设计 §5.10](../../architecture/architecture-design.md#510-偏好设置)。用 `baocut settings set features.bot false` 关掉。

界面在实施前先做原型并经用户确认（[开发流程 §3](../../development-workflow.md#3-多端同步)）。
