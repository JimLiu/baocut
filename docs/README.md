# BaoCut 文档

BaoCut 是一个源码可用（source-available）的、给 Agent 用的视频编辑器：用户用自然语言把任务交给 Agent（应用内的会话智能体，或 Claude Code、Codex 等外部 Agent），Agent 用命令创作、剪辑并持续修改视频；所有结果落在可编辑的视频里，用户验收和微调，随时可以在编辑器里接管、精修和导出。许可摘要见[根 README](../README.md#许可)，正式条款见 [LICENSE](../LICENSE)。

本目录是 BaoCut 的产品、架构与格式规范的唯一来源。每个主题一篇完整文档，文首有目录，按任务跳到相关章节读。

## 目录

| 文档 | 内容 |
| --- | --- |
| [`product/product-design.md`](product/product-design.md) | **产品设计**：定位与范围、界面（Home / Space / 编辑器）、任务与对话、自主执行与权限、质量与交付、十二个端到端工作流、需求清单、发布路线与指标 |
| [`architecture/architecture-design.md`](architecture/architecture-design.md) | **系统架构设计**：模块与状态所有权、进程与生命周期、Agent Harness、业务协议、存储、模型、任务调度、代码运行时、渲染与导出、依赖失效、客户端、安全、代码组织 |
| [`spec/video-format-spec.md`](spec/video-format-spec.md) | **视频格式规范**：时间模型、视频与序列、素材与文档、录制（清单、指针轨、屏幕取景与联动组）、语音与字幕、口播剪辑、配音与语言版本、便携包 |
| [`spec/code-bundle-spec.md`](spec/code-bundle-spec.md) | **代码包规范**：代码合成包的清单、实例、作者合同、时间依赖与 Bake |
| [`spec/command-protocol-spec.md`](spec/command-protocol-spec.md) | **命令与协议规范**：命令信封、编辑事务、回执、时间输入、批量预检、撤销、事件与错误合同 |
| [`spec/model-worker-protocol-spec.md`](spec/model-worker-protocol-spec.md) | **Model Worker 协议规范**：Runtime 与本地推理进程的 stdio 消息、模型包描述、staging 目录与 `baocut.asr-result/v1` 输出合同 |
| [`spec/node-protocol-spec.md`](spec/node-protocol-spec.md) | **节点协议规范**：局域网能力共享的 HTTP 端点、配对与令牌、任务与事件流、清理规则，以及本机网关的 `nodes` 方法 |
| [`spec/puppet-format-spec.md`](spec/puppet-format-spec.md) | **角色格式规范**：分层角色包（`.bcpuppet`）的布局与 `model.json`、mesh-avatar 角色包（`.mavatar`）、参数与表情、动作轨、按时刻出帧的语义、与 LivLiv v4 的差异 |
| [`spec/template-spec.md`](spec/template-spec.md) | **模板包规范**：Home 创作模板的目录布局、清单字段与分类、封面与预览、素材、路径与语言约束、场景模板的简报引导 |
| [`acceptance/acceptance-spec.md`](acceptance/acceptance-spec.md) | **验收与测试**：测试策略、发布门槛、性能目标、验收矩阵 |
| [`acceptance/agent-surface-e2e.md`](acceptance/agent-surface-e2e.md) | **Agent 面端到端验收记录**：2026-10-06 用 Claude Code 经 skill 与 MCP 走「链接 → 转录 → 自译 → 双语字幕 → 导出」的结论、证据位置、修复与发现 |
| [`acceptance/windows-validation.md`](acceptance/windows-validation.md) | **Windows 实机验证记录**：MSVC 原生媒体与导出、EcoQoS、Runtime IPC、凭据与 Windows 路径回归的实际通过项、失败项和未测边界 |
| [`design/subtitle/`](design/subtitle/README.md) | **字幕与翻译设计（移植自 v2）**：转录后处理、翻译载体、字幕对齐与切分、字幕导出的设计记录；实现在 `crates/speech-doc`，文中的数据模型名指 v2，与 v3 的对应见架构设计 §14 |
| [`design/export/windows-media-path-todo.md`](design/export/windows-media-path-todo.md) | **Windows 导出媒体路径待办**：成片导出在 Windows 上的解码直写缓冲、行搬运、编码输入拷贝、EcoQoS 验证、硬件解码、编码节流与三家显卡兼容；每条写明位置、做法、像素会不会变与验证方法 |
| [`design/export/composition-ops-bake.md`](design/export/composition-ops-bake.md) | **代码包的指令烘焙**：Canvas 2D 录制 → DrawOp → 多线程光栅 → ProRes 的做法、文字与对拍的取舍、s02 实测与第二期 |
| [`design/export/gpu-compositing.md`](design/export/gpu-compositing.md) | **导出合成上 GPU（方案稿）**：现有的 wgpu 部件、帧级合成目标的接缝、回读与硬件编码衔接的三级、像素一致性的容差、回落与报告、上线门槛与分期 |
| [`design/brand/app-icon.md`](design/brand/app-icon.md) | **App 图标设计**：图形组成、三色配色与备选变体、外形模板、否决过的方向；绘制源码在 `tools/app-icon/` |
| [`design/timeline/`](design/timeline/README.md) | **时间线语义与元素模型（移植自 v2）**：v2 元素模型与 v3 视频格式的逐项对照（接线各批的输入），以及剪辑域、剪口播、元素几何、`timeline.json` 的设计记录；实现在 `crates/timeline`，文中的数据模型名指 v2 |
| [`design/agent-surface/`](design/agent-surface/README.md) | **面向外部 Agent 的能力面（方案稿）**：CLI、MCP 服务与 BaoCut skill 共用工具目录的设计，Agent 面的命令目录、CLI 与 MCP 约定、skill 的结构与实施顺序；不开桌面端只用 CLI 与 CLI 独立发布的方案 |
| [`design/artifacts/`](design/artifacts/README.md) | **作品（Open Artifacts）**：幻灯片、文档、设计稿、表格等交给 Open Artifacts 做成作品；Runtime 作为它的适配器：提供的类型、BaoCut 自己的 home、daemon 与随应用带的运行时、三个作品工具与审批、作品回执与评论唤醒、作品标签与宿主桥、`/artifacts` 命令 |
| [`design/embedding/`](design/embedding/README.md) | **本地语义能力（方案稿）**：EmbeddingGemma 2 的检索集成方案，以及用同一套本地索引改善写作选材与出处、章节、术语、翻译记忆、重录候选与智能体取材的产品与技术设计 |
| [`design/motion-video/`](design/motion-video/README.md) | **章节化代码动画片（方案稿）**：HTML / JS + Canvas 或 HyperFrames 的讲解片与 MV 进 AI 编辑器：章节表与按章重做、旁白与配乐按角色分轨、代码包在播放器里实时播放、章节页看改脚本、后台烘焙与导出；从 baoyu-design 的做法借鉴什么 |
| [`design/lite-editor/`](design/lite-editor/README.md) | **轻量编辑器（方案稿）**：同一编辑器的另一种视图，给看一遍、指出哪里要改的人：画面 + 按段分格的播放条 + 当前段的脚本与逐句侧栏；段统一场景与章节；按轨道生成的图层开关；画面上的标记带段落落点发给会话；顶栏与时间线视图切换，共用一份状态；默认打开规则与偏好 |
| [`design/version-history/`](design/version-history/README.md) | **视频的版本记录（一期、二期已实现；三期方案待确认）**：不依赖 git，每部视频保存最新快照与最近 10 个版本的 diff，按版本回滚；版本边界与动作清单、保留与清理、重建与外部改动导入；有 git 时快照随时可提交 |
| [`design/video-dubbing/seed-audio-dubbing.md`](design/video-dubbing/seed-audio-dubbing.md) | **视频翻译配音接 Seed Audio 1.5（方案稿，待实测与确认）**：整段视频翻配的接口事实、本地视频的托管办法、流程与结果落地，逐句配音的改进、云端分轨、费用与实测清单 |
| [`design/shorts-framing/`](design/shorts-framing/README.md) | **短视频的分屏同框（一期已实现；二期待做）**：横版多人访谈剪成竖版时，多人全景镜头每人一格上下排开：什么时候分屏、不频繁切换、两到四人的版式与取景换算、`VideoItem.panels`、派生的输入与警告、结果页版式条与编辑器的「版式」段 |
| [`design/color-lut/`](design/color-lut/README.md) | **时间线上的 LUT 效果（方案稿）**：统一色调不再烧进新文件：LUT 存成素材、`fx.lut` 的引用与强度、整数四面体采样与一致性夹具、导出性能的实测与门槛、`match-color` 改写效果、版本号、分期与待裁决的问题 |
| [`design/custom-elements/`](design/custom-elements/README.md) | **自定义元素**。智能体制作动效模板，在本机按名称保存和跨项目复用。以演唱会歌曲卡片为例，说明每首歌如何换文字与封面、烘焙成独立的透明代码包、原地修改指定片段 |
| [`design/screen-recording/`](design/screen-recording/README.md) | **屏幕录制与可编辑的录制素材（方案稿；格式已定）**：屏幕、摄像头、麦克风、系统音频作为普通片段进时间线；录制清单与录制时间、指针轨、键盘轨、屏幕取景（鼠标跟随的缩放与另画的光标）、联动组；入口与录制过程（启动器、选取覆盖层、控制条、摄像头预览、提词窗）、`record` 与 `recordings` 命令、智能体怎样唤起、录完怎样编辑；自己实现的 Recording Worker 的职责、与 Cap 数据的对照、分期与已定的裁决 |
| [`design/teleprompter/`](design/teleprompter/README.md) | **录制提词器（第一期已在桌面端实现，真机录制的几项验收还没做）**：录制时悬浮、不进画面的提词窗：入口、稿子来源、匀速 / 有声才滚 / 跟随语音三种滚动；语音跟随的实测、声音通路、在稿子里找位置的规则与兜底；按窗口排除、键盘、隐私、分期与验收 |
| [`design/bot-mode/`](design/bot-mode/README.md) | **Bot 模式（Bots 的引擎）**：按主题建频道、每个频道一条持续对话；协调者分派、后台线程做活并回报；任务的产生、状态与流转、Make（建议任务与周期任务）、对话里的智能提示、后台常驻服务；需求与交互设计、技术方案各一份 |
| [`design/bots/`](design/bots/README.md) | **Bots（已实现；Web 是第二期）**：Home 侧栏里与项目平级的 bot；每个 bot 的说明、协调者与任务两套智能体设置；内置的场景 bot；素材、产物与作品项目；建在 Bot 模式的引擎上，只写变化的部分 |
| [`design/browser/`](design/browser/README.md) | **内置浏览器（设计稿，未实现）**：智能体读网页与操作网页：沿用功能区的网页标签，主进程经调试器驱动页面，Runtime 经浏览器宿主通道派发；`browser_*` 工具、正文与元素快照、标签归属与「交给智能体」、操作的风险分级与审批、登录与不可信内容、标签上的标记、接管与网页标注；实测门、分期与已定的裁决 |
| [`glossary.md`](glossary.md) | **术语表**：同一概念只用一个词 |
| [`repo-conventions.md`](repo-conventions.md) | **仓库约定**：顶层目录、代码放置与文件命名 |
| [`development-workflow.md`](development-workflow.md) | **开发流程**：规范与实现同步、验证入口、多端同步、语言与平台、工作区与产物、新工具的入口；按任务读取相关章节 |
| [`macos-signing.md`](macos-signing.md) | **macOS 签名与备份**：Developer ID 身份、公证凭据、跨 Mac 恢复与 GitHub Actions Secrets |

## 阅读路线

| 你想做什么 | 读 |
| --- | --- |
| 了解 BaoCut 是什么、首版做什么 | 产品设计 §1、§11 |
| 设计或实现界面 | 产品设计 §2–§5；架构设计 §11 |
| 实现智能体接入与工具 | 架构设计 §3–§4；产品设计 §6–§7 |
| 实现视频引擎与编辑语义 | 视频格式规范 §2–§4；命令与协议规范；架构设计 §5 |
| 实现字幕、翻译、口播剪辑、配音 | 视频格式规范 §5–§7 |
| 实现代码动画与渲染 | 代码包规范；架构设计 §8–§10 |
| 实现角色（卡通主播，分层与 mesh-avatar）的渲染、动作轨与角色贴纸 | 角色格式规范；视频格式规范 §3.7、§4.1 |
| 实现模型接入与长任务 | 架构设计 §6–§7；Model Worker 协议规范 |
| 实现局域网能力共享 | 架构设计 §6.7、§12.7；节点协议规范 |
| 实现对外服务（MCP 服务、模型接口、Web） | 架构设计 §4.8、§12.8 |
| 实现 CLI、MCP 工具或 BaoCut skill（给外部 Agent 的能力面） | [`design/agent-surface/`](design/agent-surface/README.md)；架构设计 §3.5、§4.8 |
| 让 CLI 不开桌面端也能用：PATH 入口、两份安装的版本规则、CLI 拉起的 Runtime 的环境、MCP stdio、CLI 独立发布 | [`design/agent-surface/cli-standalone-design.md`](design/agent-surface/cli-standalone-design.md)；架构设计 §2.2、§2.6 |
| 实现用户库、偏好设置与跨视频检索 | 架构设计 §5.9–§5.11 |
| 实现视频的版本记录（快照、版本回滚、可选的 git） | 视频格式规范 §9；架构设计 §5.12；[`design/version-history/`](design/version-history/README.md) |
| 接入本机语义模型、语义检索与写作选材 | [`design/embedding/`](design/embedding/README.md)；架构设计 §5.11、§6.3 |
| 做讲解片、MV 等代码动画片：章节、分轨、实时播放、导出 | [`design/motion-video/`](design/motion-video/README.md)；代码包规范；架构设计 §8、§9.4 |
| 做轻量编辑器：段、按段分格的播放条、侧栏脚本与逐句、图层开关、画面标记、与时间线视图的切换 | [`design/lite-editor/`](design/lite-editor/README.md)；产品设计 §5.3；[`design/motion-video/`](design/motion-video/README.md) §2、§5 |
| 改剪成短视频的取景：多人全景分屏、版式、`panels` | [`design/shorts-framing/`](design/shorts-framing/README.md)；产品设计 §5.10；视频格式规范 §3.4、§3.5 |
| 做非破坏的调色：LUT 效果、统一色调（`match-color`） | [`design/color-lut/`](design/color-lut/README.md)；视频格式规范 §3.9、§4.1；架构设计 §9.1、§9.3 |
| 让智能体制作、保存和复用动效模板，批量放置或单独修改一张卡片 | [`design/custom-elements/`](design/custom-elements/README.md)；架构设计 §3.5、§8.2；代码包规范 §3.3、§6、§7 |
| 做屏幕录制：录制素材进时间线、摄像头、鼠标跟随的缩放、成组剪辑 | [`design/screen-recording/`](design/screen-recording/README.md)；视频格式规范 §3.18、§4.7–§4.10、§1.4 |
| 做录制提词器：提词窗、滚动、语音跟随 | [`design/teleprompter/`](design/teleprompter/README.md)；[`design/screen-recording/`](design/screen-recording/README.md) §7、§11；Model Worker 协议规范 §2.5.8；架构设计 §7.7 |
| 让智能体读网页、操作网页：浏览器宿主通道、`browser_*` 工具、风险分级 | [`design/browser/`](design/browser/README.md)；架构设计 §12.10、§3.5、§3.12；产品设计 §3.3 |
| 做 Bot 模式：频道、协调者与后台线程、任务状态、Make、智能提示、后台常驻 | [`design/bot-mode/`](design/bot-mode/README.md)；架构设计 §3、§3.13、§7.2；产品设计 §3.2.5、§7.8 |
| 做 Home 里的 Bots：说明、模型设置、内置 bot、素材与产物位置 | [`design/bots/`](design/bots/README.md)；引擎规则查 [`design/bot-mode/`](design/bot-mode/README.md) |
| 实现工具页任务、固定流程与各种导出 | 架构设计 §7.9、§9.13 |
| 管理外部工具、安装动作与应用更新 | 架构设计 §12.9、§2.6 |
| 实现 Home 模板库、新增内置模板 | 模板包规范；产品设计 §3.2.1 |
| 写测试或判断能否发布 | 验收与测试 |
| 新建文件、包或 crate | 仓库约定 |
| 验证改动、同步多端、处理依赖或 worktree | 开发流程对应章节 |

## 文档约定

### 规范用语

- **必须 / 不得**：硬约束。违反即是缺陷。
- **应 / 不应**：默认做法。偏离需要写明理由。
- **可**：允许的选择。
- 「默认」「建议值」是可调的产品参数，不是保证。

### 范围标记

| 标记 | 含义 |
| --- | --- |
| P0 | 首个完整闭环必须具备 |
| P1 | 完整版扩展体验 |
| P2 | 后续的规模与协作 |
| G | 全阶段约束：对任何已开放的功能都生效，不因阶段而豁免 |

P0 / P1 的划分不授权删除已经稳定的能力。某项功能尚未接入智能体时可以保留手工入口，但对话不得宣称能够执行。

### 合同的状态

文档中的类型、接口、状态机与错误码是**目标合同**，用 TypeScript 写法表达 DTO 概要，不代表已生成的 SDK 或 Schema。性能数值是待基准校准的目标。验收条目是定义，执行状态由测试记录维护。

未知的源码可编辑性、未验证的图形一致性、缺失的沙箱、状态不明的外部计费，都不得用一个「成功」状态掩盖。这条贯穿全部文档。

### ID 体系

| 前缀 | 含义 | 定义位置 |
| --- | --- | --- |
| `AG` `UX` `SPC` `CON` `CRE` `EDT` `LNG` `AST` `COL` `AUT` `QUA` `OUT` `SET` `NFR` | 产品需求 | 产品设计 §10 |
| `S01`–`S12` | 端到端工作流 | 产品设计 §9 |
| `R0`–`R4` | 发布阶段 | 产品设计 §11 |
| `0.1`–`0.4` | 起步版本：R0 与 R1 前半的拆分 | 产品设计 §11.1 |
| `D01`–`D14` | 关键架构决定 | 架构设计 §1.6 |
| `TIME-01`–`TIME-08` | 时间模型规则 | 视频格式规范 §2.1 |
| `AT` `UI` `T` `A` `C` `M` `TM` | 验收条目 | 验收与测试 §6 |

ID 一经发布不复用、不改含义。废弃的条目保留编号并标注废弃。

### 版本轴

文档版本、`videoSchemaVersion`、`bundleSchemaVersion`、`adapterContractVersion`、`eventProtocolVersion`、`timeContractVersion`、`runtimeVersion`、`engineVersion` 彼此独立演进。正文中的「v1」指首版数据或执行合同。细则见架构设计 §13.3。

### 写作规则

- **给人读的：一个主题一篇文档**。设计文档、规范这类给人读的文档不按章拆成多个文件，可以是大文件；文首维护目录，章节编号保持稳定，跨文档引用写「文档名 §章节号」。
- **给 agent 读的：拆小、按需读**。`AGENTS.md`、skill（`skills/`）、提示词与工具说明这类给 agent 读的文字，入口页只放路由与通用规则，细则一个主题一页，写明什么时候读，让 agent 只取当前任务要的那一页；一页长到一次读不完或混了几件事就拆。要原样拷走或运行的代码、模板与样例写成真实文件，不包在 Markdown 的代码块里。给 agent 读的副本由给人读的大文档生成时，同样按主题拆成小页。
- **一事一处**。每个事实只在一处定义，其他地方引用。发现要把同一段话写进两处时，其中一处改成引用。
- **整合，不追加**。行为变了就改写拥有该主题的那一节，不在文末补一段。
- **写规则，不写过程**。文档描述系统应该是什么，不记录讨论经过、修订历史或取舍来源；历史在 git 里。
- **放置规则**：用户可见的行为与范围 → 产品设计；服务、进程、机制 → 架构设计；持久格式、DTO、数值规则 → `spec/`；可判定的通过标准 → 验收与测试。
- 尚待评审、实验或用户研究确认的事项，写在所属文档末尾的「待评审事项」一章。
- 文档用中文撰写；代码标识符、协议字段与命令保持英文原样。产品本身与语言无关：媒体、文稿、译文和配音可以是任何语言，例子里出现的语言只是示意。
