# 开发流程

按任务读取相关章节。全局完成门见[根 AGENTS.md](../AGENTS.md#强制完成门)，目录与命名见[仓库约定](repo-conventions.md)，领域规范从[文档阅读路线](README.md#阅读路线)进入。

## 目录

- [1. 规范与实现](#1-规范与实现)
  - [1.1 提交分类](#11-提交分类)
  - [1.2 合并前提交整理](#12-合并前提交整理)
- [2. 验证](#2-验证)
- [3. 多端同步](#3-多端同步)
- [4. 语言与平台](#4-语言与平台)
  - [4.1 跨平台系统集成](#41-跨平台系统集成)
- [5. 工作区与产物](#5-工作区与产物)
  - [5.3 开发态数据与会话记录](#53-开发态数据与会话记录)
- [6. 新工具](#6-新工具)

## 1. 规范与实现

开始改动前，找到该行为所属的规范章节、实现与相邻测试。文档中的目标合同和当前实现状态分开判断，不能仅凭规格里有定义就宣称功能已实现。

- 有意修改协议、格式或公开行为时，同一任务更新对应规范、实现与测试；涉及使用方式时同步相关 README。参数、默认值、错误码、退出语义和 JSON 输出都属于公开行为。
- 修复实现以满足现有规范时，不机械改写规范。发现规格缺漏、相互冲突或已有实现偏离时，说明对应章节和差异；超出任务授权的产品决定交由用户裁决，不通过改规格掩盖缺陷。
- 业务语义与状态所有权遵守[架构设计 §1](architecture/architecture-design.md#1-总体架构)；不在 UI、脚本或多个客户端复制权威逻辑。
- 文档按[写作规则](README.md#写作规则)整合到所属主题，一事一处、一个主题一篇，正文保留目录；不为本流程建立独立变更日志，也不往 README 追加过程记录。

### 1.1 提交分类

自动与手动提交都使用 `type(scope): summary`；type 与 scope 用英文，summary 与正文默认用英文，用户明确指定其他语言时按要求处理。scope 是二级分类，使用稳定的模块或功能主题名（lowercase-dashed），如 `file-location`、`preview`、`release`。同一类修复的多个提交必须沿用同一个 scope，优先复用已有分类，不在每个提交中换名称；其他无法合理归属的单独事项可省略 scope。按实际变更目的选类型，便于发布时从 commits／PR 整理日志：

| type | 适用变化 |
| --- | --- |
| `feat` | 新增或扩展产品能力、用户可见行为 |
| `fix` | 修复缺陷，使行为符合预期 |
| `docs` | 文档、规范、开发代理指令或 skill 的说明变更 |
| `refactor` | 重构实现，不改变外部行为 |
| `perf` | 改善性能 |
| `test` | 仅新增或调整测试 |
| `build` | 构建、打包机制或依赖变化 |
| `ci` | 持续集成与发布工作流变化 |
| `chore` | 不属于以上类型的日常维护，如版本号与已验证发布版本钉更新 |
| `revert` | 撤销既有变更；正文注明被撤销的 commit 与原因 |

summary 写清动作、对象及关键结果，不使用 `update`、`fix some issues`、`auto commit` 等空泛摘要。例如同类文件定位修复统一为 `fix(file-location): handle Windows extended paths`、`fix(file-location): handle directory names with spaces`；发布说明使用 `docs(release): require complete batched changelog summaries`。需要解释原因、影响或兼容性时写进正文；破坏兼容的变化在类型／scope 后加 `!`，并在正文用 `BREAKING CHANGE:` 写明影响与迁移方式。

为 GitHub issue 做的提交（修复、实现或按 issue 调整文档）在正文末尾单独一行写 `Refs #<编号>`，issue 不在本仓库时写 `owner/repo#<编号>`，关联几个就写几行；推送后 GitHub 在 issue 的时间线上列出这些提交。默认只关联不关闭：`Fixes`、`Closes` 这类关键字会在合入默认分支时自动关掉 issue，只在用户明确要求时用。同一 issue 的每个提交都带上，按 §1.2 归并或 squash 之后保留这一行。

每个 commit 表达一个可理解的变更目的。一个功能或修复及其对应文档、测试同属一个提交，类型按主要目的选择；互不相关的改动分开提交，不为分类拆散同一变更。发布日志仍须核对实际内容，不能仅凭类型跳过来源或推断用户影响。

### 1.2 合并前提交整理

任务分支或 worktree 合并回 `main` 前，先审阅该分支相对合入基线的全部改动，把开发过程中的尝试、补丁、修正和对应测试／文档归并为 1–N 条有意义的事项提交。数量由独立事项决定：同一功能或同一修复通常一条，多个独立事项保留少量分开的提交；不按原始提交数量机械保留，也不把互不相关的内容压成一条笼统的「合并分支」。同一 scope 只辅助归类，不代表所有修复都必须压成一条。

整理后的每条提交按 §1.1 命名，摘要描述最终交付结果，正文列出需要保留的具体修复、限制、迁移要求与 PR／issue 依据，使它可以直接作为 changelog 的来源。已撤销的尝试不写成最终能力；独立修复不能在归并时丢掉。PR squash 合入时，PR 标题与 squash 正文也遵循这些要求，不能沿用临时分支名或流水账。

可以在本任务独占分支中 squash／rebase，或在合入时生成整理后的提交。整理仅限本任务尚未合入的内容，不改写 `main` 或已发布 tag 的历史；共享分支与他人提交保留原历史，通过合入时归并达到相同结果。核对整理前后的净改动等价，处理冲突后按实际影响重新验证，并在合入后确认提交边界与摘要。分支整理不包含 push 或 force push 授权；worktree、分支与专用 target 的清理仍遵守根 AGENTS.md。

## 2. 验证

先根据改动范围选检查，再执行。行为变化补充或调整能覆盖该行为的测试；修 bug 优先覆盖原失败场景。通过标准与测试层次见[验收与测试](acceptance/acceptance-spec.md)，下表只提供当前仓库的执行入口。

命令默认从仓库根运行，`<受影响 crate>`、`<测试文件>` 替换为实际名称或路径。

源码开发的系统依赖与平台安装步骤见[英文 README](../README.md#run-from-source)／[中文 README](../README.zh-Hans.md#从源码运行)。`npm run doctor` 只检查环境，缺少必需工具时返回非零；`npm run setup` 检查并构建原生 Worker、取内置的 audio.cpp 引擎（`npm run build:audiocpp`）并构建 WASM。`npm run dev` 自动执行 setup，构建失败时停止启动；无 Rust 的外壳开发使用 `npm run dev:lite`，启动前明确输出能力限制，不将其作为原生功能的验收环境。Node 的推荐版本由根 `.node-version` 固定为 24.22.1 LTS，CI 使用同一版本；兼容范围为 `^22.23.4 || ^24.22.1 || ^26.12.1`，`doctor` 拒绝缺少 2026 年 10 月安全补丁的旧版本与不受支持的大版本。直接执行 TypeScript 源码的 npm scripts 保留显式的 `--experimental-strip-types`。修改这组开发入口时运行 `npm test -- tools/dev-check.test.ts`，并核对正常启动与失败退出路径；跨平台模拟测试不能替代对应操作系统的实际构建。

| 改动范围 | 检查入口与范围 |
| --- | --- |
| TypeScript / React | `npm run typecheck`；`npm test -- <测试文件>` 跑受影响测试，跨模块影响难以收窄时跑 `npm test`。测试分两个 vitest 项目：源码里有 `startRuntime(` 或 `CompositionHost` 的文件（会再拉起 engine-host、模型 worker、ffmpeg 与 Electron）归 `process`，等 `unit` 跑完后至多两个并发跑，新写的这类测试自动归入；`--project unit` 或 `--project process` 只跑一组 |
| Rust | `cargo fmt --all -- --check`；`cargo test --locked -p <受影响 crate>`，跨 crate 时覆盖相关消费者，广泛改动再跑 `cargo test --locked --workspace` |
| Rust ↔ WASM | `npm run build:wasm`，并验证实际消费方；仅宿主 Rust 测试通过不足以证明 WASM 可构建、可加载 |
| Electron 装配或打包 | `npm run build`（本检出有从 `apps/desktop/out` 运行的应用时构建会拒绝，不在这里构建，见 [§5.1](#51-依赖与生成物)）；渲染进程的资源加载（字体、WASM、`base`）、Electron 版本、fuse 或打包配置有变化时跑 `npm run check:file-fonts`（会先构建）；Runtime 按路径读的随应用分发的数据（`packages/models/assets` 等）、主进程的构建入口或打包配置有变化时跑 `npm run check:model-assets`（会先构建；用 Electron 的 Node 运行产物里的自检入口，原地与模拟打包各核对一遍每个文件都解析得到）；用 `npm run dev` 或 `npm start` 检查受影响流程，按任务选择开发态或打包后的运行方式；改了开发态的进程监管（`apps/desktop/tools/dev-runner.mjs`、`dev-process-group.mjs`）时跑 `node --test apps/desktop/tools/dev-process-group.test.mjs`，并在终端里按 Ctrl+C、关掉终端各停一次，确认 electron-vite、Electron 与 Runtime 都退出 |
| Windows 安装包 | 改了打包脚本、`<resources>` 布局、随应用分发的原生程序或 Runtime / Worker 的路径解析时跑。Windows 上在 MSVC 环境里 `npm run package:win`（CUDA 版 `npm run package:win:cuda`，NVIDIA 专用、candle 与 Whisper 都走 CUDA，要 CUDA Toolkit 13.1；Vulkan 版 `npm run package:win:vulkan`，给 AMD / Intel 显卡、Whisper 走 Vulkan，要 Vulkan SDK）出 NSIS 与 zip 到 `apps/desktop/dist/<变体>`，再 `node apps/desktop/tools/check-packaged-app.mjs <win-unpacked 或安装目录>` 起一遍每个 Worker 并核对 Runtime 的解析；没有 Windows 机器时手动触发 `desktop-windows` 工作流。macOS 上只能用 `--target x86_64-pc-windows-gnu --bin-dir <交叉编译的目录>` 核对包的结构，不能代替 Windows 上的自检。细节见[桌面端 README](../apps/desktop/README.md#windows-打包) |
| 预览性能（可选） | 改预览的出帧路径（`preview-engine`、`render-planner`、预览 WASM、frame-render 与光栅）时可跑。内核逐帧：`npm run build:wasm` 后 `node tools/preview-bench.ts`，缺省画一致性夹具拼成的合成场景，按阶段（求计划、送画面、画帧、取帧）报 p50/p95 并逐层消融；`--video <视频目录>` 量本机的视频（先 `cargo build -p engine-host`，只用副本），`--wasm` 给两份时逐帧轮流画，比改动前后。机器忙时绝对值会飘，看输出里的负载，比值以轮流画的为准。端到端：`npm run bench:preview`（会先构建，要 `engine-host`）在 Electron 的隐藏窗口里以生产构建连隔离的 Runtime（临时 Home、不注册智能体、不碰钥匙串、只放行本机请求），打开视频，拖几下播放头、跳一下再放一段，报画上去的帧率、掉帧、长任务、每个 tick 的主线程时间、媒体元素的偏差与重新定位，以及拖动与跳转到第一次画上去、到画上精确那一帧的时间；缺省场景是 ffmpeg 生成的合成素材，`-- --video <视频目录>` 量本机视频的副本 |
| 导出性能 | 改成片导出的出帧路径（`export-worker`、`media-core` 的解码与编码、`frame-render`、字幕排版与光栅、`render-raster` 的合成）时必须跑，并把命令与结果（中位数、比值、负载）写进提交正文或任务报告。先把改动前的 Worker 另存（如 `cp target/release/export-worker /tmp/export-worker.base`），改完 `cargo build --release -p export-worker`，再 `node tools/export-bench.ts --baseline <改动前的 Worker>`：两个构建交替跑（每轮轮换先后，缺省各 3 次），报各自的中位数与比值，本次比基线慢超过 10% 时退出码为 1。夹具在系统临时目录里用 ffmpeg 合成 1920×1080、30 fps 的画面（缺省 60 秒，`--seconds`）与每 2.5 秒一句、带逐词转写的双语字幕，用 Runtime 的 `workerInput` 拼输入，主视频按两种摆法各跑一遍（`cover`：旧夹具的形状；`contain`：真实项目的形状，`mode: fullscreen`、`fit: contain`、`bg: black`，源与输出同大），每次报墙钟、合成时间（`renderSeconds`）、每帧毫秒、输出帧率、字幕层真正光栅了几张（`done.captionRasters`）、编解码后端（`done.video`）与负载，最后一行给两种摆法的帧率比（都是恒等几何，应在 ±10% 内；`contain` 明显慢先查 render_media_element 的恒等直通，见 commit 099c1db）。字幕不逐帧动而光栅次数接近帧数，说明缓存键过细（架构设计 §9.12）。`--style` 选字幕样式预设（缺省 `studio-color` 只在句词边界变；`studio-transition`、`studio-wordbox`、`designed`、`boxed-reveal`、`boxed-motion` 走逐帧重画的路径；`catalog:<目录 id>` 用编辑器逐词动画目录的一格），`--mono` 只烧原文、`--no-captions` 不烧字幕；`--input <Worker 输入>` 不合成夹具，直接量一个真实工程（导出进行中从 `<Home>/staging/jobs/<任务>/<n>.input.json` 复制，输出改写到临时目录、去掉声音）；`--worker <路径>` 换本次的构建（缺省 release，没有时退回 debug 并警告），`--runs N`，`--json <文件>` 另存原始结果，`--keep` 保留夹具。`BAOCUT_EXPORT_NATIVE=0` 强制整条走 ffmpeg，`BAOCUT_EXPORT_PRIORITY=0` 不调调度优先级（架构设计 §9.11）。不含声音的混音与封装。机器空闲时 1080p 的帧率顶在硬件编解码的吞吐上（M4 约 215 fps，M5 Max 约 450 fps），省下的合成 CPU 要在机器有负载时才看得出；负载会让绝对值飘，比值以交替跑的为准。基线见[验收与测试 §4](acceptance/acceptance-spec.md#4-性能目标) |
| 面板性能（可选） | 改虚拟列表（字幕、译文、文稿）、时间线的裁剪与缩放、页签切换、字幕查找替换等面板的渲染路径时可跑（M12）。`npm run bench:panels`（会先构建，要 `engine-host` 或 `BAOCUT_ENGINE_HOST`、ffmpeg 与 ffprobe、Google Chrome 或 `BAOCUT_CHROME`）用渲染进程的真实生产构建（`electron-vite build` 的产物原样由本地 HTTP 服务提供），在系统临时目录里起隔离的 Runtime（临时 Home、不注册智能体、不碰钥匙串，网关只放行这个本地来源），程序化合成大小两档夹具（ffmpeg 生成的纯色素材、逐词转写、字幕、译文、剪口与配音块），用无头 Chrome 经 CDP 注入宿主桥后打开，屏蔽 Typekit；每档 3 次新载入，每次载入前等 1 分钟负载降到 3 以下（最多等 3 分钟），量各面板挂载数、连续滚动的帧间隔 P95、页签切换、时间线缩放一步与整片入镜、字幕全部替换与撤销的最长任务，输出环境、两档规模和与[验收与测试 §4](acceptance/acceptance-spec.md#4-性能目标) M12 基线逐行对应的表。`-- --tier small --runs 1` 只跑一档一次，`-- --json <文件>` 另存每次的原始结果；临时目录与 Chrome 用户目录都在仓库外，结束时删掉。负载高时操作的绝对值会飘，挂载数应与基线一致 |
| 检索排序与阈值 | 改 `space.searchV2` 的融合、排序、去重、弱命中阈值，或改画面取帧方式时必须跑，并把改前改后的数字写进提交正文或报告：先在改动前的代码上跑一次存成基线，改完再跑。`node --experimental-strip-types tools/embedding-eval/search-eval.ts --models <模型目录> --tools <Runtime Home 的 tools/> --frames <frames-eval 目录> --label <名字> --out <文件>`（Worker 用 `BAOCUT_MODEL_WORKER` 或仓库构建出的 `model-worker`；要装好 EmbeddingGemma 2 的文字包与 740M 包）。按路线与查询类别报 R@1、R@5、MRR 与弱命中的两面；数据与复现见 [embedding-eval README](../tools/embedding-eval/README.md)，历次结果在其 `reports/` |
| 嵌入引擎升级 | 升级 LiteRT-LM、改 Model Worker 的嵌入实现或编译选项、换嵌入模型包时必须跑：`node --experimental-strip-types tools/embedding-eval/reference-vectors.ts --models <模型目录> --tools <Runtime Home 的 tools/>`，把固定的文字与合成帧重新编码，与 `fixtures/reference-vectors.json` 比。全部一致（余弦 ≥ 0.9999）时 `encoderProfileId` 不变、旧索引照用；有不一致就把 `EMBEDDING_VECTOR_COMPAT` 加一并带 `--write` 重新生成参考，一起提交。设了 `BAOCUT_EMBED_REFERENCE_MODELS` 与 `BAOCUT_EMBED_REFERENCE_TOOLS` 时 `tools/embedding-reference.test.ts` 做同样的比较 |
| Web 装配或共享 UI | `npm run build:web`；依赖的 WASM 有变化或尚未生成时先跑 `npm run build:wasm`，再通过实际 Web 入口验证 |
| 原型 | 按[局部协议「验证」](../designs/baocut/AGENTS.md#验证)执行构建、测试、设计系统检查与 HTTP 预览，不在这里维护第二份命令清单 |
| 文档 | 审阅 diff，核对改动涉及的相对链接与锚点、路径、命令及术语；纯文档任务可跳过代码测试 |

- 构建成功、自动测试通过和视觉验收分别报告。UI 变化打开实际页面检查目标状态、交互与控制台；按影响覆盖主题、尺寸、弹层与键盘焦点。原型截图不能证明 Electron 或 Web 实现通过。
- 共享 Rust 代码涉及宿主 / WASM feature 边界或其他平台时，覆盖受影响的目标配置；本机无法验证的目标明确列为未测，不用本机通过代替跨平台结果。
- 需要工具链、模型、凭据或特定平台而无法执行时，报告跳过项及原因。验收条目是定义，不能当作已经执行的记录。
- 开发启动脚本可能在引擎或 WASM 构建失败后继续启动；必须检查构建结果，不能以窗口打开判定相关能力通过。
- 检查通过后，只在新增修改、失败或仍有疑点时扩大或重复验证。交付说明报告实际检查结果与已知未测项。

## 3. 多端同步

用户可见的布局、视觉、交互、文案或状态行为变化，先在原型定稿，再审计以下已有表面的对应功能：

| 表面 | 实现与约束入口 |
| --- | --- |
| 原型 | `designs/baocut`；先读[局部协议](../designs/baocut/AGENTS.md)，共享组件变化按其规则检查 App / Web 入口 |
| Electron | `apps/desktop` 装配，公共界面在 `packages/ui` |
| Web | `apps/web` 装配，复用 `packages/ui`；范围以当前产品与架构规范及入口能力限制为准 |

- **按改动分档**：原型始终是设计来源；分档只决定是否停下等用户确认原型，不决定是否改原型。拿不准归哪档时，按更高一档处理。
  - **小而明确，直接开工**：意图没有歧义、只有一种显然的做法、不引入新交互、不动信息架构，如文案、间距、颜色、对齐、图标替换、已有组件的参数微调。同一任务里改原型和 Electron / Web（`packages/ui`、`apps/desktop`、`apps/web`），完成下面的审计后一起交付。原型里没有对应界面的改动，以及不改变设计的缺陷修复，也归这一档，交付说明写明原因。
  - **简单但要取舍，问评审**：范围小，但有两三种都说得通的做法，如局部新增控件、局部调整布局。先请会话里更强的评审模型（如 `advisor` 工具）挑方案，再按上一档直接做完，交付说明写明选了哪个方案和其他备选。会话里没有评审模型时，按下一档处理。
  - **复杂或不可逆，停下确认**：新页面或新流程、信息架构变化、删除或隐藏功能、改变产品行为（因而要改规格），或牵涉数据、格式、协议等返工成本高的改动。先只在原型里做，验证、提交后交用户确认；确认之前不改 Electron 与 Web。交付说明写明真实页面尚未改动、等待确认；用户确认原型后，再按确认的结果改 Electron / Web 并完成下面的审计。
- 同步适用的对应功能，复用公共组件和语义，不做目录级复制。共享 UI 已覆盖多个客户端时仍分别验证各入口，关注宿主能力、权限与资源加载差异。
- 某表面没有对应功能或不在其范围内，不补占位实现；在交付说明中写明不适用及依据。不沿用其他仓库的 Web 冻结或桌面端迁移状态。
- 纯协议、架构、引擎或后台改动尚未改变用户可见 UI 时，不因将来可能接入某个表面而提前同步。
- 原型与规格的差异按其[同步纪律](../designs/baocut/AGENTS.md#同步纪律)列明。任务已授权改变产品行为时同步对应规格；否则先报告差异，不擅改产品决定。
- 图标的尺寸、语义与同步检查统一引用[仓库约定 §4](repo-conventions.md#4-界面图标)。

## 4. 语言与平台

代理回复语言遵守[根规则](../AGENTS.md#阅读与语言)，产品处理的媒体、文稿、译文与配音可以是任何语言，两者分别判断。

- 产出语言优先采用用户明确要求，其次采用已记录偏好，再从任务上下文推断。不得因代码、文档或例子使用某种语言，就把它设为产品缺省。
- 提示词、任务合同、长度、语速与断行规则采用适合目标语言的度量；数字若只适用于某种文字，写明范围与其他语言的处理方式。
- 按语言或文字分支时，未列语言必须有明确兜底，不悄悄当成英文。新增或修复此类行为时覆盖对应语言及兜底路径；模型支持语言等客观限制照实保留。
- 给人看的文字走统一的多语言机制（[仓库约定 §5](repo-conventions.md#5-文案与多语言)），英文与每种出货语言同时写；布局不假定固定字数或文字方向。
- 平台专属 API、依赖与后端通过目标配置或能力检测隔离，避免无条件引入 Apple-only 等接口。平台不可用时有明确行为，不静默更换用户指定的后端。
- 修改提示词、缺省值、语言校验或平台分支后，审阅改动中的语言与平台假设，按 §2 验证相关路径并报告未覆盖环境。

### 4.1 跨平台系统集成

修改文件或目录的打开、定位、选择、拖入，以及系统菜单、外部程序启动等宿主能力时，必须审计 Windows、macOS 与 Web 的适用性，不以开发机上的表现推断其他平台。

- **文案与动作一致**：文件管理器定位统一采用[术语表](glossary.md#界面英文用词)的「在文件夹中显示 / Show in Folder」，不在共享界面写死 Finder 等平台名称。区分「在 BaoCut 中打开」「用系统默认应用打开」与「在文件夹中显示」；项目未登记或当前格式不能在应用内打开，不等于磁盘上的文件或目录不能被定位，提示须写清受限的是哪种动作。
- **路径跨边界检查**：追踪 Runtime / Rust 返回的路径、界面拼接与宿主调用，分别检查文件与目录。Windows 覆盖盘符路径、UNC 网络共享、`\\?\C:\…` 与 `\\?\UNC\server\share\…` 扩展路径、混合分隔符，以及空格和非 ASCII 名称；macOS 覆盖 POSIX 路径。使用目标平台的路径规则与既有转换入口，不把 `path.normalize` 当作移除 Windows 扩展命名空间的保证，不盲目删除未知命名空间前缀。
- **按宿主能力提供入口**：桌面端通过宿主桥调用系统接口；Web 不能定位 Runtime 所在电脑的本机目录，不提供暗示可用的操作。其他平台缺失的能力有明确的隐藏、禁用或解释行为，不显示可点却静默无效的按钮。
- **覆盖原失败场景**：除路径单元测试外，在目标系统分别定位源文件、项目目录与视频目录，覆盖 CLI 创建后进入桌面端、关闭后重开，以及不存在或不可访问的目标；检查实际打开的文件管理器与选中的目标、失败提示和控制台。路径转换测试或 IPC 调用成功不足以证明系统文件管理器已打开。
- **如实报告验证边界**：按 §2 执行与影响相称的检查；没有 Windows / macOS 实机时仍验证可执行的路径分支，并明确列出未测的系统交互，不把本机或模拟测试结果写成跨平台通过。

## 5. 工作区与产物

### 5.1 依赖与生成物

- 依赖变化使用对应包管理器更新并提交 lockfile，不手工编辑。根 npm workspace 对应 `package-lock.json`，Cargo workspace 对应 `Cargo.lock`；独立目录（如原型）维护自己的 lockfile。
- 构建产物按[仓库约定](repo-conventions.md#2-放置规则)处理；原型中需要入库的生成物按[局部协议](../designs/baocut/AGENTS.md#验证)重建并提交，不手改。已有历史生成物不在无关任务中顺手暂存。
- 内置的 audio.cpp 引擎（本地语音合成与音乐）不从源码构建：`npm run build:audiocpp` 按 `packages/models/src/audio-cpp-engine.ts` 的登记把上游预编译包下载、核对后解开到 Cargo 产物目录的 `audiocpp/`，打包脚本取目标平台的同一版本。取的是本机能跑的包时，换上前核对 CLI 与常驻服务的版本和 CLI 的模型族（含 ACE Music），不符就停下、不退回旧引擎。升级版本时同步登记的大小、sha256 与标签指向的提交（`AUDIO_CPP_REVISION`）、`THIRD_PARTY_NOTICES.md` 的 audio.cpp 一节与 `packages/models/licenses/audio.cpp.txt`，取到新引擎后用 `npm run build:audiocpp-catalog` 重新生成可添加的模型目录，并同步原型的 `designs/baocut/app/model-audiocpp-catalog.js`；新的专用 target 目录要重新取一次。
- Windows x64 的 LiteRT-LM C 库（本机语义检索）上游没有发布，由 BaoCut 从上游源码构建，压缩包提交在 `packages/models/vendor/litertlm-runtime/`：`npm run build:litertlm-runtime` 按 `packages/models/src/embedding-bundles.ts` 的登记核对后解开到 Cargo 产物目录的 `litertlm-runtime/`，打包脚本放进安装包的 `resources/bin/litertlm-runtime/`。升级 LiteRT-LM 或重编时按那里的 README 重建，同步登记的大小与 sha256、`THIRD_PARTY_NOTICES.md` 的 LiteRT-LM 一节与 `packages/models/licenses/litert-lm.txt`，并在 Windows 上跑参考向量回归。
- 开发态自动定位原生程序时，保持 Cargo 产物目录的查找优先级，在第一个有该程序的目录中选 `release` / `debug` 修改时间较新的文件；时间相同取 `release`，避免旧 release 遮住刚构建的 debug。显式程序路径、`BAOCUT_BIN_DIR` 与打包资源仍优先；已驻留的 Worker 要卸载或重启应用后才会换程序。
- `apps/desktop/out` 也是正在运行的应用读的文件：`npm start`（`electron-vite preview`）启动后按需从这里读渲染进程的 chunk，预览的渲染内核（`out/renderer/assets/preview-*.js`）到第一次打开编辑器才载入。`npm run build` 与会先构建的 `check:*`、`bench:*`、`package:*` 清空并重写 `out/`，哈希变了的旧 chunk 随之消失；已经开着的应用之后打开编辑器，预览报「预览渲染模块没有载入：Failed to fetch dynamically imported module」，用渲染内核画的缩略图也一样，只能重启。因此：
  - electron-vite 的构建（`npm run build`、`npm start` 启动前的构建、`npm run dev`）开头先查有没有应用在用这份产物：有进程以产物里 `main/runtime.js` 的绝对路径为参数（本检出的应用拉起的 Runtime，`npm run dev` 的也算；退出时选了在后台继续、还没空闲退出的 Runtime 同样算），就让构建失败并写明 pid，`out/` 不动（`tools/running-app-guard.ts`）。`npm run build`、`npm start`、`npm run dev` 都打印原因后以非零退出，不启动应用。遇到它就不在这个检出里构建；确认那个进程不是在用这份产物的应用时，设 `BAOCUT_BUILD_FORCE=1` 照样构建。列不出进程时只提醒、不拦，这时自己查：macOS / Linux `ps -axo pid,command | grep '[a]pps/desktop/out/main/runtime.js'`，Windows `Get-CimInstance Win32_Process | Where-Object CommandLine -like '*apps\desktop\out\main\runtime.js*'`。
  - 只确认能否构建时，在 `apps/desktop` 里运行 `npx electron-vite build --outDir <仓库外的绝对路径>`：main、preload、renderer 都落在那里，不碰 `out/`（相对路径会把 renderer 放进 `src/renderer/` 下）。这份产物在仓库外解析不到外置的依赖，不能直接运行；要运行或跑 `check:*`、`bench:*` 时在自己的 worktree 里构建。
  - `out/` 已经在应用运行时被重写过，就请用户退出应用，再依次运行 `npm run setup`、`npm run build`、`npm start`。`npm start` 只重新构建 JS，不重建原生程序与 WASM；crate 有变化时靠 setup 重建。
- 临时答案、截图、渲染帧、测试项目与媒体放仓库外的临时目录；有意维护的测试夹具放所属测试目录，不把用户素材、模型权重或临时输出当作夹具提交。

### 5.2 worktree 与预览

- 在当前任务所属检出中工作，不切回主检出修改或验证另一份代码；任务前已有或并发出现的改动属于用户，不覆盖、不用裸 `git stash` 收走。
- 每个 worktree 使用独立的 `CARGO_TARGET_DIR`，不与主检出或其他 worktree 共享。先核对主检出的本机 target 配置与可用空间；需要外置盘时，在同一存储位置创建以 worktree 名命名的专用目录。
- 本机配置模板见 [`.cargo/config.local.toml.example`](../.cargo/config.local.toml.example)。被忽略的本机配置不会自动进入 worktree；构建前用 `cargo metadata --format-version 1 --no-deps` 核对返回的 `target_directory`，同一任务的构建与验证沿用该路径。
- 预览服务必须指向当前检出，使用独立端口，并读取本次修改的资源确认服务来源。原型的 HTTP 预览细节见[局部协议](../designs/baocut/AGENTS.md#验证)；不能以另一个检出的页面作为本次验收证据。
- 收尾停止本任务启动的预览服务；worktree、分支与专用 target 目录按[强制完成门](../AGENTS.md#强制完成门)处理，只清理本任务拥有的资源。

### 5.3 开发态数据与会话记录

要复盘「刚才那次运行做了什么」（智能体调了哪些工具、参数是什么、改了视频哪里、产物在哪）时，直接读 Runtime 的数据目录，不凭界面截图或智能体的自述推断。

- **位置**：开发态（`npm run dev` 启动的 Electron、从仓库启动的 Runtime）把 BaoCut 主目录放在仓库里被忽略的 `.dev/baocut-home/`（见 `apps/desktop/src/main/index.ts`，`BAOCUT_HOME` 可覆盖）；打包后的应用用 `~/.baocut`，用户项目目录是 `~/BaoCut`（`packages/runtime-storage/src/home.ts`）。`~/Library/Application Support/BaoCut/` 是 v2 的数据，与 v3 无关。
- **把已有工程拿进开发态**：Electron 只列出登记在当前 Home 里的项目，所以磁盘上已有的 BaoCut 工程（带 `.bcut/project.json` 的目录）要在开发态打开时先用 CLI 登记：`BAOCUT_HOME=.dev/baocut-home npm run -s cli -- projects create <目录> --name <显示名>`，已有标记的目录原样登记、不动别的文件，登记持久在 `store/projects.json`，不用每次重做。只有成片 mp4 的旧项目，先 `videos create <名> --project <目录> --width <w> --height <h>` 建空视频，再 `edits apply <videoId> --expected-revision <rev> --label <说明> --operations '[{"type":"importAsset","path":"<mp4 绝对路径>","ref":"main"},{"type":"addItem","asset":{"ref":"main"},"at":0}]'` 放上时间线；素材默认链接原文件、不复制。登记的目录是 git 仓库时，把 `.bcut/`、`.bcut-trash/`、`video.db*`、`video.lock`、`blobs/` 加进它的 `.gitignore`。不再需要的登记用 `BAOCUT_HOME=.dev/baocut-home npm run -s cli -- projects remove <项目> --yes` 去掉（连同它的会话，目录不动），不手改 `store/` 下的文件。
- **无项目会话的文件**：不属于项目的会话在自己的工作目录里建视频、写文件（架构设计 §3.10）。主目录是默认的 `~/.baocut` 时在用户的影片文件夹下（macOS `~/Movies/BaoCut/<会话 id>/`，Windows `%USERPROFILE%\Videos\BaoCut\`，Linux `${XDG_VIDEOS_DIR:-~/Videos}/BaoCut/`；旧版本在系统给应用的数据目录下的 `BaoCut/Sessions/`，启动时搬过来）；开发态与其他 `BAOCUT_HOME` 下是主目录里的 `scratch/<会话 id>/`；`BAOCUT_SESSIONS_DIR` 可覆盖。会话记录里的 `conversation.cwd` 就是它。
- **会话记录**：`store/conversations/conv_<id>.jsonl`，只追加的日志（架构设计 §3.10）：第一行是文件头，第二行是快照（完整记录），之后的 `item` 行按 `item.id` 替换或追加、`meta` 行替换元数据，不能整文件 `JSON.parse`。`grep -l` 找文件照常有效；要完整记录时先重放，例如 `node -e 'const L=require("fs").readFileSync(process.argv[1],"utf8").split("\n").filter(Boolean).flatMap(l=>{try{return[JSON.parse(l)]}catch{return[]}});const r=L[1];const ix=new Map(r.items.map((x,i)=>[x.id,i]));for(const l of L.slice(2)){if(l.op==="item"){const i=ix.get(l.item.id);i===undefined?(ix.set(l.item.id,r.items.length),r.items.push(l.item)):r.items[i]=l.item}else if(l.op==="meta"){Object.assign(r,{...l,op:undefined,tasks:{...r.tasks,...l.tasks}})}}console.log(JSON.stringify(r))' <文件>`。`.json.migrated` 是迁移前的旧文件，`.corrupt-*` 是认不出而保留的文件。重放后顶层是 `conversation`（标题、`cwd`、`driverId`、时间）与 `items[]`；`items[].kind` 有 `user-message`、`agent-message`、`reasoning`、`task`、`tool-call`、`video-created`、`video-change`、`slides-created`。工具调用的字段是 `tool`（`mcp` / `command` / `web-search`）、`title`（MCP 工具名，如 `baocut.speak`）、`detail`（参数 JSON 字符串）、`output`（结果）、`status`、`durationMs`；视频改动有 `label`、`transactionId`、前后 `videoRevision` 与 `durationSeconds`。按标题或 `grep -l` 关键词找到文件后用脚本按 `kind` 过滤，不要整文件读。
- **任务与产物**：`store/jobs.jsonl` 是任务记录（只追加：第一行文件头，之后 `put` / `remove` 行，同一个 `jobId` 以最后一条 `put` 为准、遇到 `remove` 就删掉，例如 `jq -c 'select(.op=="put")'` 后按 `.record.jobId` 取最后一条；应用账本 `store/applications.jsonl` 同理）；产物在 `artifacts/<sha256>.<扩展名>`（合成的音频、导出的字幕、保存的 JSON 都在这里，`artifactId` 去掉 `sha256:` 前缀就是文件名）；没有项目的会话在 `scratch/conv_<id>/` 里工作，智能体保存到工作目录的文件与导出都在里面；会话第一次新建视频时会绑定到一个新项目，目录里的东西搬进项目、`scratch/` 下的目录消失（架构设计 §3.10）；运行日志在 `logs/runtime.log`。
- **边界**：这些是用户的数据，只读；需要加工时把结果写到仓库外的临时目录。

## 6. 新工具

新增工具（工具页、固定流程、`ToolCatalog` 目录项），或给已有工具加了能力时，在同一任务里评估 CLI 与 skill 两个入口，并在最终回复写明结论；不加入的写出原因。只有工具页的能力也要评估：终端里的 Agent 同样可能用到页面背后的流程。

| 入口 | 默认 | 可以不加入 | 加入时要做 |
| --- | --- | --- | --- |
| CLI | 加入 | 离不开界面交互或当前会话，如 `surfaces` 只标 `agent` 的那类（[Agent 能力面设计 §2.2](design/agent-surface/agent-surface-design.md#22-目录项的形状)） | `surfaces` 含 `cli`；命名与帮助符合同一文档的 [§4.1](design/agent-surface/agent-surface-design.md#41-命名规则) 与 [§5.7](design/agent-surface/agent-surface-design.md#57-帮助的形态)；运行 `npm run build:catalog`；用临时的 `BAOCUT_HOME` 真实调用一次 |
| skill | 加入 | 只是已有工具的小参数，或 `--help` 已足够说清什么时候用 | 在 `skills/baocut/references/catalog/` 对应的页写什么时候用、关键参数和结果怎么读；相关工作流的[内置 skill](../skills/baocut/built-in-skills/README.md) 也提到它；运行 `npm run build:agent-skill` |

`--help` 在没有 Runtime 时读构建时的快照，能看到命令不代表调得通，所以 CLI 一定要真实调用，选哪个 Runtime 见 [Agent 能力面设计 §5.6](design/agent-surface/agent-surface-design.md#56-runtime-的归属)。
