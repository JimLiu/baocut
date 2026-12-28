# 术语表

同一概念只用一个词。界面文案与文档用词不一致时，以界面文案为准并回改文档。

## 界面

| 术语 | 定义 |
| --- | --- |
| Home | 一级入口之一。以会话为中心的三栏界面：项目与会话列表、当前会话、功能区。见产品设计 §3 |
| Space | 一级入口之一。跨所有项目的派生视图：视频、素材与其他产物，也是二次编辑的入口。见产品设计 §4 |
| 工具 | Rail 一级入口，位于 Space 下方。不经过会话，直接调用模型或固定流程完成确定的任务，不启动 Agent loop。见产品设计 §2.7 |
| Bot | Home 侧栏「项目」上方的入口：带着自己的说明、智能体设置与作品项目的长期会话，说一件事就开一个任务去做，做完汇总回来。默认有一个通用 bot，其余内置的可以停用、改了再启用（[设计](design/bots/bots-design.md)） |
| 任务（bot 里的） | bot 交出去做的一件事，有自己的会话、步骤与产物；与「后台任务」（转写、导出这类 Job）不是一回事 |
| 协调者 | bot 主会话里分派任务、汇总结果的那个智能体，只在选它用哪个模型时出现这个词 |
| 后台任务 | Rail 二级入口，位于服务下方。查看跨会话、跨项目的任务状态与结果；不是任务发起的主入口 |
| 设置 | Rail 底部的全局入口，管理偏好、默认值、模型与 Agent 等能力配置。入口归属原则见产品设计 §2.1 |
| 功能区 | Home 的第三栏，在会话右侧，按需打开。打开的对象各占一个标签页；打开视频时显示完整编辑器，也用来查看候选、产物与任务详情。视图分会话、分屏与完整视图，见产品设计 §3.3 |
| 编辑器 | 预览、时间线、文稿、检查器与内容面板组成的编辑界面，打开的是一个视频。Home 的功能区与 Space 用同一套组件、同一个布局，都带这部视频的会话（Home 在左侧，Space 是右下角的悬浮会话）。见产品设计 §5 |
| Space 条目 | Space 中的一行或一张卡片：一个视频、一份素材，或一个产物。条目是视图，不是第二份存储 |
| 作品 | Open Artifacts 的 artifact：幻灯片、文档、设计稿、设计系统、表格、白板、数据看板等可以评论与协作的成品，由本机的 Open Artifacts 服务保存，属于做它的会话。在功能区的作品标签里打开，线程里是一张产物卡；与 Job 的「产物」、模板库的「作品示例」都不是一回事。见[作品设计](design/artifacts/artifacts-design.md) |
| 内置浏览器 | 智能体用来读网页、开标签、截图的浏览器，就是功能区的网页标签那一套，用的是用户在网页标签里的登录状态。用户自己开的网页标签可以「交给智能体」，之后能「收回」；交给了智能体的标签、智能体自己开的标签在页签条上带智能体的标记，地址栏下面有一条提示条，按「停止」或「我来操作」接管、按「交还给智能体」交还。设置的隐私一节可以整个关掉。「浏览器宿主」是实现里的说法（替 Runtime 管网页视图的那一方，桌面主进程），不进界面。见产品设计 §3.2.2、§3.3，[内置浏览器设计](design/browser/browser-design.md) |
| 引用标签 | 输入框上方显示的上下文引用，例如某个对象、某句话、某段时间、某个版本 |
| 网页标注 | 在功能区的网页标签里点选的一个元素加一句话（可以不写），随下一条消息发给会话：输入框上方一条一个引用标签「网页标注 / 元素的名字」，发送时带结构化文字与一张元素截图「网页标注 N.png」。和视频标注一样只用来定位，不改网页。见产品设计 §3.3。 |
| 任务卡片 | 对话中由真实事件驱动的结构化卡片：目标、阶段、候选、变更、授权、问题、交付等 |
| 提词器 | 录制时的悬浮小窗，显示要念的稿子并自动往下滚；窗本身叫提词窗，不录进画面。滚动方式有匀速、有声才滚、跟随语音三种。见[提词器设计](design/teleprompter/README.md) |
| 在文件夹中显示 | 打开系统的文件管理器并选中目标文件或目录。所有平台同一个说法，不写「访达」「Finder」「资源管理器」等平台专有名词 |

## 界面英文用词

英文界面的说法。英文是界面的缺省语言，同一概念在英文里也只用一个词；中文列与上下各表一致。

| 中文 | English | 备注 |
| --- | --- | --- |
| 项目 | Project | |
| 视频 | Video | 只指编辑对象；导出的文件是 Export |
| 短视频（切出的子视频） | Short | 工具名是 Cut into shorts |
| 会话 / 新会话 | Session / New session | |
| 分叉 / 在新会话中接着做 | Fork / Continue in a new session | 从会话的某一轮分出一条新会话；不写 Branch、Clone、Duplicate |
| 子智能体 / 在后台运行 | Subagent / Running in background | 主智能体交出去的一步；不写 Sub-agent、Child agent、Worker |
| Bot / 添加 bot | Bot / Add bot | 句中小写 bot；各语言不译（西里尔字母写 Бот）。不写 Assistant、Agent、Channel |
| 任务（bot 里的） | Task | 界面不出现 Thread、Work item |
| 说明（bot 的） | Instructions | 不写 Prompt、Purpose |
| 协调者 | Coordinator | 只在选模型处出现 |
| 后台命令 | Background commands | 智能体放在后台、回合结束后还在跑的命令与监视；「后台任务」（Background tasks）专指 BaoCut 自己的任务，不混用 |
| 导入（外部会话） | Import | 把 Claude Code / Codex 在终端里的本机会话接到 BaoCut 里继续；不写 Migrate、Sync |
| 定时任务 / 定时运行 | Scheduled task / Run on a schedule | 按频率把同一段话发给会话；后台任务侧栏的段头是「定时」/ Scheduled。不写 Cron job、Routine、Automation |
| 工作目录 | Working folder | |
| 素材 | Asset | |
| 产物 | Output | |
| 成片 | Export | 动作也是 Export |
| 文稿 | Transcript | |
| 字幕 | Subtitles | |
| 译文 / 翻译 | Translation / Translate | |
| 转录 / 重新转录 | Transcribe / Re-transcribe | |
| 配音 | Voice-over | |
| 音色 | Voice | |
| 语音合成 | Speech synthesis | |
| 说话人 | Speaker | |
| 章节 | Chapter | |
| 视频速览 | Video brief | 不写 Summary、Overview：总结是写作工具的产物 |
| 作品 | Artifact | 动作写 Make an artifact；不写 Work、Creation；作品类型沿用 Open Artifacts 的名字（Slides、Docs、Design……） |
| 时间线 / 检查器 / 编辑器 | Timeline / Inspector / Editor | |
| 审片视图 / 时间线视图 | Review view / Timeline view | 视频编辑器的两种视图，顶栏切换写「审片 / 时间线」；不写 Lite、Light、Simple，代码里的 `lite` 只是 id |
| 候选 / 检查点 | Candidate / Checkpoint | |
| 提交到 git / 自动提交 / 初始化 git / 允许本地过滤器 | Commit to git / Auto-commit / Initialize git / Allow local filters | 版本记录的 git 桥；git 小写；不写 Sync、Push、Save to git |
| 版本 / 版本记录 / 保存版本 / 回到版本 | Version / Version history / Save version / Restore version | 回到版本与回收站的「恢复」同一个动词，总带上 version；不写 Revert、Roll back、Snapshot |
| 外部变更 | External change | 从快照导入的 BaoCut 之外的改动；不写 Sync、Merge、Pull |
| 修订 | Revision | 每笔提交的编号，写在视频名菜单「版本记录」的说明与版本详情的修订范围里；与版本记录的「版本 N」分开，不写 Version |
| 任务 / 后台任务 | Task / Background tasks | |
| 工具 / 服务 / 模型 | Tools / Services / Models | |
| API 提供方 / 账号 / 用量 / 本机模型 | API provider / Account / Usage / Local models | 不写 Cloud models、Service provider |
| 技能 | Skill | |
| 设置 / 帮助 / 诊断 / 日志 | Settings / Help / Diagnostics / Logs | |
| 术语表 / 品牌库 | Glossary / Brand kit | |
| 虚拟主播 | Virtual host | 元素面板里 BaoCut 自带的原创卡通角色，放进视频是一层角色贴纸；与智能体工具 `hosts_*` 同一个词。不写 Avatar、VTuber、Presenter |
| 提词器 / 稿子 | Teleprompter / Script | 录制小窗之一；稿子不写 Transcript（那是文稿），不写 Prompter、Autocue |
| 匀速 / 有声才滚 / 跟随语音 | Steady / While speaking / Follow my voice | 提词器的三种滚动方式；不写 Auto-scroll、Voice tracking |
| 在文件夹中显示 | Show in Folder | 所有平台同一个说法，不写 Finder、Explorer |
| 用默认应用打开 | Open in default app | 交给系统里这类文件的默认应用；卡里已有播放器时不写「播放」，免得与卡里播放混淆 |
| 侧栏 | Sidebar | |
| 标签页 / 打开新标签页 | Tab / New tab | |
| 分屏 / 完整视图 | Split view / Full view | Home 工作区的视图，见产品设计 §3.3 |
| 显示标签页 / 隐藏标签页 / 进入分屏视图 | Show tabs / Hide tabs / Enter split view | 标签页按钮随状态换用 |
| 会话摘要 | Summary | |
| 新建网页 / 浏览项目文件 | New web page / Browse project files | 新标签页起始页的工具卡 |
| 内置浏览器 | Built-in browser | 智能体用的浏览器；不写 In-app browser、Embedded browser、Browser host |
| 交给智能体 / 收回 | Hand to the agent / Take back | 网页标签「···」里的一项，把用户自己的标签交给这条会话的智能体、再拿回来；不写 Share、Grant、Revoke |
| 停止 / 我来操作 / 交还给智能体 | Stop / Take over / Hand back to the agent | 网页标签地址栏下面提示条上的按钮：智能体正在操作时「停止」，没在操作时「我来操作」，两个都是接管这个标签；接管后提示条写「你在操作」（You’re in control），按「交还给智能体」交还。不写 Pause、Resume、Release |
| 访问模式：先给方案 / 监督 / 自动接受修改 / 自动 / 完全访问 | Plan first / Supervised / Auto-accept edits / Auto / Full access | |
| 外观：跟随系统 / 浅色 / 深色 | System / Light / Dark | |
| 取消 / 重试 / 撤销 / 恢复 / 删除 / 重命名 | Cancel / Try again / Undo / Restore / Delete / Rename | |
| 排队中 / 正在工作 / 已完成 / 失败 / 已取消 | Queued / Working / Done / Failed / Cancelled | |

## 视频与编辑

| 术语 | 定义 |
| --- | --- |
| 项目（Project） | 一个目录，也是智能体的工作目录。里面可以有一个或多个视频，以及它们的素材与产物。会话挂在项目下。标识保存在目录里的 `.bcut/project.json`，目录移动后仍是同一个项目。不另用「工程」 |
| 视频（Video） | 项目下的一个子目录：一个权威的、可以编辑和导出的编辑对象。包含序列、素材引用、文稿、代码包与语言版本。单说「视频」只指它。导出的文件叫成片；导入或生成的媒体文件叫视频文件或视频素材；时间线上的叫视频实例。代码里实体用 `Video` / `videoId`，媒体种类用枚举值 `'video'`。不另用「视频」「视频项目」「作品」 |
| 子视频、派生（Derived video） | 从另一部视频（父视频）的一段派生出来的普通视频，剪成短视频的结果：建在父视频旁边，复制它的时间线与文稿、引用同一份素材，区间之外记成可恢复的剪口，并带一份派生记录（`derivation` 文档）。Space 里的来源是「派生」，代码里是 `origin.source: 'derived'` 与 `videos.derive`。界面上称「短视频」。见产品设计 §2.3、§5.10 |
| Revision | 视频或实体的已提交版本号。非负十进制整数字符串。视频、序列、文档各有自己的版本轴 |
| 序列（Sequence） | 一条带编辑帧率与画布的时间线。一个视频有一个根序列，可有多个序列 |
| 轨道（Track） | 序列中承载实例的层 |
| 实例（Item） | 素材、文字、字幕、代码合成等在时间线上的一次使用。同一素材出现三次是三个实例 |
| 素材（Asset / AssetRevision） | 资源身份及其某一版确定的 bytes 与元数据 |
| 工作稿 | 视频当前已提交的状态 |
| 候选（Candidate） | 待选方案。未应用的候选不是工作稿 |
| 检查点（Checkpoint） | 命名的历史状态。保存版本在库里就是一个检查点 |
| 工作区快照（Workspace snapshot） | 项目里的视频在自己目录的 `.bcut-snapshot/` 下保存的当前状态：行稳定的文本，可以随 git 提交，可以从它重建视频。由 `video.db` 生成的派生物，不是第二个写入端。见视频格式规范 §9 |
| 版本（Version） | 版本记录里的一项：一段工作（安静 5 分钟或满 30 分钟切开），或一次保存版本、回到版本、重建、外部变更，存成从上一版到这一版的 diff，开头列出这一版的操作、执行者与会话。保留最近 10 个，加上全部保存的版本。不同于每笔提交的修订号（Revision）与逐笔的撤销历史；语言与画幅的叫语言版本、画幅版本（变体）。见视频格式规范 §9.3、§9.4 |
| 保存版本 | 把当前状态存成一个具名版本：库里建一个检查点，版本记录里钉住，不被保留规则清理。见视频格式规范 §9.6 |
| 回到版本 | 把视频的内容换成某个版本结束时或开始之前的状态，作为一笔可以撤销的修改，单独成一版。检查点与保护不变。见视频格式规范 §9.5 |
| 外部变更 | 工作区快照在 BaoCut 之外被改过（`git pull`、同步盘、手改），导入成的一笔可以撤销的修改，操作者是 `system:history`，单独成一个 `external` 版本。视频里也有没写进快照的修改时不导入，由用户选保留哪边。见视频格式规范 §9.8 |
| 转场（Transition） | 同一轨道上首尾相接的两个画面实例之间，或一个实例开头、结尾的过渡。见视频格式规范 §3.9 |
| handles | 实例用到的源区间之外还可以取的素材。两侧转场在剪切点两侧要用它 |
| 效果（Effect，`fx`） | 画面实例上的一组固定效果字段：滤镜与特效预设、调色、模糊、描边、投影。作用顺序固定，不是可以任意排序的栈。见视频格式规范 §3.9 |
| 章节（Chapter） | 序列上 `kind: 'chapter'` 的标记，固定在时间线的时刻上。见视频格式规范 §3.13 |
| 视频速览（Video brief） | 站在观众角度对一部视频的说明：出处、讲什么、出场的人与要点。智能体转录之后写，存在视频上（`brief`），不参与渲染。见视频格式规范 §3.1、产品设计 §3.2.2 |
| 闪避（Ducking） | 一组声音响起时自动压低另一组声音，例如人声压低配乐。按时间线上的区间展开成增益包络。见视频格式规范 §3.9 |
| 变体（Variant） | 明确的衍生输出配置，例如语言版本或画幅版本 |
| ChangeSet | 待提交的一组修改及其影响说明。可预览，不能独立演进 |
| 批量预检 | 先对一批修改做校验并返回影响，再决定是否提交。预检是提案，不预留成功 |
| 事务（Transaction） | 经校验后原子提交的一组编辑操作 |
| 回执（Receipt） | 事务持久化成功后返回的结果：新旧版本、变更对象、影响与可撤销范围 |
| lineage | 拆分、裁切后新旧实例之间的来源关系 |
| 录制清单（Recording manifest） | 一次录制产生了什么的记录（文档 `recording`）：分段、各路流的素材版本、各自落在录制时间的哪里、鼠标是否录进了画面。写好之后不改。见视频格式规范 §4.7 |
| 流（Stream） | 录制里一路输入在一段里录下的一个素材：屏幕、摄像头、麦克风、系统音频、指针轨或键盘轨 |
| 指针轨（Pointer track） | 一次录制里鼠标的位置、按键与光标外观的记录，存成 JSON 素材。「指针」指位置，「光标」指画出来的图形。见视频格式规范 §4.8 |
| 键盘轨（Key track） | 一次录制里按键的按下与抬起，存成 JSON 素材，与指针轨分开；缺省不录，可以单独删掉。见视频格式规范 §4.10 |
| 屏幕取景（Screen view） | 一段屏幕画面的缩放区间与另画的光标样式（文档 `screen-view`），时刻写在内容的时钟上；视频实例用 `screenView` 引用。与静态的取景点（`focalPoint`）是两层。见视频格式规范 §3.18、§4.9 |
| 联动组（Link group） | 登记在序列上的一组实例，时间编辑按组进行；一次录制放上时间线是一个组。没有登记的 `linkGroupId` 不联动。见视频格式规范 §3.18 |
| occurrence | 同一源词或源对象在时间线上的一次出现 |
| 保护范围 | 当前任务不得修改的对象、属性或区间 |
| pin | 用户手动固定的结果，例如断行、音效位置。自动流程不得覆盖 |
| stale / orphaned / needs-fit | 派生结果的三种待处理状态：输入已变、锚点已不存在、配音放不进目标时窗 |

## 时间

| 术语 | 定义 |
| --- | --- |
| MediaTime | 精确时间值，`ticks / timescale` 秒 |
| Rate | 约分的正有理数，用于帧率与速率 |
| TimeDomain | 时间值所属的坐标系：序列、源素材、录制、合成局部、音频 |
| FrameSpan | 视觉实例在序列帧网格上的位置与长度 |
| TimeMap | 实例时间到源时间的唯一映射 |
| 录制时间 | 一次录制的统一时钟：从 0 开始，不含暂停，由录制清单定义。各路流的源时间加上自己的 `start` 就是它 |
| 编辑帧率 | `Sequence.fps`，视觉编辑网格 |
| 输出帧率 | `ExportSettings.fps`，导出采样网格。与编辑帧率独立 |

## 语音、字幕与配音

| 术语 | 定义 |
| --- | --- |
| SpeechDocument | 语音文档：词级文本与源时间，是文本与时间的真源 |
| Sentence | 由词锚与结构规则派生的语义句，翻译的单元 |
| AlignmentBlock | 源词区间与目标文本区间的语义对应块 |
| Cue | 一次显示的字幕时间单元 |
| Line | 按字体、画幅与样式排出的行。渲染投影 |
| TranslationDocument | 某一目标语言的译文文档 |
| 换用文稿 | Switch transcript。转录结果取代视频当前文稿时的那一笔可撤销事务：同一份 SpeechDocument 写新版本、视频换用它，并结转译文、字幕与配音。界面上的落点叫「取代这部视频的文稿」，另一个落点是新建视频。见产品设计 §5.11 |
| 结转 | Carry。换用文稿时把旧译文、字幕 pin 与配音带到新文稿上；其中旧句与新句的对应叫配对（pair）。规则见视频格式规范 §5.3 |
| CaptionProgram | 字幕显示规则：指向哪份文档、作用于哪些实例、用什么时序与样式 |
| EditedSpeechView | 由当前时间线保留范围派生的有效词流 |
| EditorialProposal | 口播剪辑建议集合 |
| DubbingPlan | 配音计划：脚本、说话人、时序策略与结果 |
| LocalizationSet | 一个语言版本所选用的字幕、配音、文字覆盖与音频路由 |
| SoundCueSheet | 旁白、配乐、音效的事件计划，编译成普通音频实例 |
| NarrationCueSheet | 旁白时序表：用配音驱动画面时，记录句子、词锚、镜头意图与实际时间。受控的输入与派生物，不是独立的时钟 |
| CanvasVariant | 一个画幅版本：引用基础序列，加上画布、布局、裁切与参数的覆盖 |

## 代码合成与渲染

| 术语 | 定义 |
| --- | --- |
| CodeBundle | 不可变的代码合成包：源码、依赖锁、构建产物、清单 |
| 代码合成实例 | 引用某个 CodeBundle 版本并带参数的时间线实例 |
| Adapter | 把某类代码运行时接到 BaoCut 取帧与取音频合同上的适配器 |
| RenderGraph | 由冻结视频编译出的派生执行计划 |
| FrameTicket | 一次取帧请求的完整身份 |
| Bake | 把代码合成实例渲染为普通媒体，同时保留回到源码的引用 |
| 时间依赖（timeDependencies） | 代码包声明的、画面所依赖的外部时间：只依赖局部时间、依赖放置位置、依赖某条 cue 轨，或依赖序列时钟。未声明视为未知 |
| 三层编辑 | 对代码合成的三种修改：实例、参数、源码。在界面、命令与回执中始终分开 |
| EvidenceReceipt | 一次检查的可追溯记录：检查了哪个版本的哪些范围 |

## 智能体与执行

| 术语 | 定义 |
| --- | --- |
| 会话（Conversation） | 用户与智能体的协作记录。可以属于一个项目，也可以不属于任何项目；从会话可以打开该项目下的视频 |
| AgentSession | 某个 Driver 的原生会话 |
| AgentDriver | 连接一个完整智能体运行时的适配器 |
| Turn | 一次模型回合 |
| 任务（Task） | 一次结果委托 |
| TaskContract | 任务的结果约定：目标、范围、约束、保护、交付阶段、自主程度、预算 |
| Run | 任务的一次有预算的执行尝试 |
| Job | 一次计算：识别、生成、构建、渲染等。面向用户时称具体步骤 |
| 产物（Artifact） | Job 发布的不可变结果 |
| Application | 把某个产物应用到视频的动作，有独立的幂等键与回执 |
| ModelProvider | 执行一次结构化模型能力的适配器。与 AgentDriver 分别注册 |
| API 提供方 | 在线模型服务的一个接入：一家模型厂商、一个中转平台或一个自建的兼容端点，对应一个在线 Provider（`providerId`）。旧称「服务商」，设置里按旧称搜索仍能找到。它的账号（密钥）对它的全部能力共用。与设置里的「Agent 提供方」对仗而不同：Agent 提供方是智能体运行时（Codex、Claude 等），用它们自己的登录，没有账号与密钥列表，不算 API 提供方；本机模型与局域网节点也不算；Rail 的「服务」是 BaoCut 对外开放的入口，与它无关。见架构设计 §6.4 |
| 账号 | API 提供方下的一把密钥（或一次登录）。一家提供方可以有多个账号，有先后，调用用第一个启用且有密钥的。界面只显示掩码。见架构设计 §6.8 |
| 用量 | API 提供方与智能体每次调用的记录：次数、token、音频时长、字符、图片张数与费用（提供方报告、按标价估算、订阅内或未知）。不是预算。见架构设计 §6.10 |
| CapabilitySnapshot | 按主体与视频过滤的当前能力快照 |
| ContextBarrier | 提交请求前的读后写屏障：先结算本次引用的本地编辑，再冻结上下文 |
| Grant | 一次授权：数据种类、接收方、范围、目的、预算、有效期 |
| runGeneration | Run 的执行代。停止时提升，旧代的调用与自动应用被拒绝 |

## 运行时

| 术语 | 定义 |
| --- | --- |
| Runtime | Node 实现的产品运行时，唯一对外业务入口 |
| Runtime Home | Runtime 的数据根目录。一个 Home 一个 Supervisor |
| Supervisor | 启动并监管 Runtime Worker 的常驻进程 |
| Engine Host | Runtime 私有管理的 Rust 宿主进程，承载 VideoEngine 与 VideoStore |
| Model Worker | Runtime 按需启动的 Rust 推理进程，一个进程承载一个常驻模型包，一次只执行一个任务 |
| Recording Worker | 录屏时 Runtime 启动的 Rust 进程（`recording-worker`）：采集屏幕、窗口、摄像头与声音，记鼠标与键盘，把各路写成分段文件与一份录制日志；不碰视频，导入由 Runtime 做。macOS 以外回答不支持。见屏幕录制设计 §7 |
| 录制日志（journal） | Recording Worker 在录制目录里只追加写的 `journal.jsonl`：开始、每段的起止、每路流的文件与起止时刻、指针与键盘的事件文件、光标图片。Runtime 收尾与崩溃后恢复都只读它 |
| 段（Segment） | 一次录制里两次暂停之间连续录下的一截；每次恢复开始新的一段，每路流每段一个文件。暂停的时间不进录制时间 |
| 远端节点 | 开启了共享的另一台机器上的 Runtime；只接受能力任务，不接触视频 |
| 节点服务 | Runtime 内面向局域网的监听面，承载远端节点的配对与能力任务 |
| 对外服务 | Runtime 向其他程序或设备开放的受管入口：MCP 服务、模型接口服务、Web 服务与节点服务。各有自己的监听面、认证与访问策略，默认关闭 |
| 服务主体 | 经对外服务进入的外部连接的可信身份。没有会话与任务合同，权限由该服务的访问策略决定 |
| 工具目录（ToolCatalog） | Runtime 里唯一的一份工具清单：每一项写明说明、参数、效果（只读、写入、任务、删除）、示例与开放在哪些面。会话里的智能体（工具桥）、MCP 服务与 CLI 三个面都从它派生，不另抄清单；工具实现相同，区别只在调用的主体与范围。见架构设计 §3.5 |
| Agent 面 | 工具目录里对外部 Agent 开放的那部分：一级动词（转录、翻译、配音、下载、导出等固定流程与生成）、名词组（视频、文档、修改、字幕、素材、任务等对象的读写）与元命令（帮助、`spec`、`status`）。一级动词与名词组在三个面同名：MCP 工具 `a_b` 即 CLI 的 `baocut a b`。见 Agent 能力面设计 §4 |
| 管理桶 | 只在 CLI 里、给人用的本机管理命令：设置、模型服务与凭据、对外服务、skill 的添加与开关等。手写实现，不进工具目录，Agent 面里没有它们。见 Agent 能力面设计 §7 |
| Agent skill（craft） | 一种做法的说明：润色、翻译、分章、剪口播等怎么判断、按什么步骤做。内置的在仓库 `skills/baocut/built-in-skills/<id>/`，用户也可以自己添加；会话内智能体按需读取，外部 Agent 经 BaoCut skill 里的同步副本读。界面上叫「技能」。见架构设计 §3.8 |
| BaoCut skill | 「怎么用 BaoCut」的说明书：何时用、怎么启动、每类任务用哪个工具、硬规则与怎么交付。在仓库 `skills/baocut/`，一份文稿按面渲染：外部 Agent 装进自己宿主的 skills 目录，经 CLI 或 MCP 使用；会话内智能体拿到的是工具桥写法的同一份。它引用 Agent skill（craft），不复制。见 Agent 能力面设计 §8 |
| 用户库 | Runtime Home 里跨视频复用的用户数据：术语表、音色、品牌库。进入视频时拷贝 |
| 固定流程（Pipeline） | 步骤固定、不需要模型做规划的多步工作，由 Runtime 编排，不创建智能体会话。每一步是一个 Job |
| 生成记录 | 没有视频的生成 Job 留下的记录：产物、参数、seed、模型与来源 |
| 受管外部工具 | 不随应用发布、由 BaoCut 探测或下载隔离副本的外部程序，例如 ffmpeg 与视频下载工具 |
| VideoEngine | 视频领域校验、时间与编辑语义、事务与回执的唯一实现 |
| VideoStore | 视频的唯一持久化写入方 |
| ownerGeneration | 视频写入权的所有权代 |
