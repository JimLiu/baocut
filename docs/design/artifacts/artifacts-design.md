# 作品：接入 Open Artifacts

幻灯片、文档、设计稿、设计系统、表格、白板、数据看板这类给人看、可以评论与协作的成品，BaoCut 不自己实现，交给 [Open Artifacts](https://github.com/openartifactsai/open-artifacts) 做成「作品」。BaoCut 的 Runtime 是 Open Artifacts daemon 的一个适配器（harness `baocut`）：把三个作品工具给会话里的智能体，把页面上的评论交回拥有作品的会话，把作品页面放进功能区的标签。

## 目录

1. 范围
2. 运行时
3. 工具与审批
4. 回执与唤醒
5. 打开与作品标签
6. skill 与 `/artifacts` 命令
7. 旧数据
8. 已知限制

## 1. 范围

- 作品的格式、编辑器、存储、版本与评论都在 Open Artifacts 里，以它的文档为准；本文只写 BaoCut 这一侧怎么接。
- 作品属于会话：Open Artifacts 的 session 就是 BaoCut 的会话 id，workspace 是会话的工作目录。
- 作品不是 Space 条目，也不进视频的版本记录。工作目录里旧的 deck、设计稿、文档目录只是普通文件夹。
- 只给会话里的智能体：BaoCut 的 MCP 服务与 CLI 不带作品工具，外部 Agent 直接用 Open Artifacts 自己的 CLI 与 MCP。
- **提供的类型**：Open Artifacts 自带类型里除 `motion`（动画）外的全部：`slides`、`design`、`design-system`、`whiteboard`、`sheets`、`data`、`docs`、`page`。动画、视频、动态图形与 GIF 是 BaoCut 自己的功能，两套并存智能体会选错，所以不提供；以动画为底的模板也一并没有。以前做的动画作品照样能打开和修改。
- **播客精华**：播客、访谈、讲座、圆桌的总结与整理用官方模板 `podcast-digest@open-artifacts`（§6）。

## 2. 运行时

- **BaoCut 有自己的 home**：`<BaoCut 数据目录>/open-artifacts`，daemon、作品库与设置都和别的应用分开。提供哪些类型、预装哪些模板写在 home 的 `host` 声明里，daemon 据此拒绝没提供的类型；共用的 home（`~/.agents/open-artifacts`）不接受 `host` 声明，也不该由一个应用替别的应用关掉类型。
- **新作品放在会话的工作目录里**（`policy.artifacts: 'workspace'`）：`<工作目录>/artifacts/<名字>/`。有的智能体（Codex）只能写工作目录。作品库里记着它在哪儿。
- **以前的作品**（3.25 及更早）在共用的 home 里，不搬也不改写。按链接打开、修改一份作品时先查自己的 home，没有再查共用的（`OPEN_ARTIFACTS_HOME` 点名的那个，否则 `~/.agents/open-artifacts` 与改名前的 `~/.agents/open-artifact`），查到了才经第二条连接交给那边的 daemon：正在跑就原样用，没在跑才用随应用带的运行时起一个。`Artifact` 的 `list` 只列自己 home 里的作品。
- **什么时候连**：Runtime 启动后，BaoCut 自己的 daemon 已经在跑就在后台连上，页面上的评论能马上回到会话；没有在跑时等第一次用到（工具调用、打开作品）才连，用随应用带的运行时起一个。
- **什么时候停**：没有连接 30 分钟后 daemon 自己退出。Windows 上 daemon 跑在 BaoCut 的可执行文件里，留着它应用就更新不了，所以应用退出时一起停。
- **随应用带的运行时**：`@openartifactsai/cli` 的包目录（`scripts/open-artifacts.mjs` 与 `vendor/`），不需要别的 npm 依赖。依次找 `BAOCUT_OPEN_ARTIFACT_DIR`（桌面端主进程传入，打包后是 `<resources>/open-artifact`）、Electron 的资源目录、`node_modules/@openartifactsai/cli`；都没有时由 harness-kit 找本机登记过的运行时。应用更新会原地替换这个目录，所以 daemon 从 `<home>/runtime/<版本>/` 的副本起，版本跟着应用走，不自己联网更新（`runtime.update: 'bundled'`）。
- **旧副本由 BaoCut 清理**：一份副本约 150 MB，Open Artifacts 只在它自己换到更新的运行时后清理，`bundled` 走不到。每次连上后，BaoCut 在后台删掉自己 home 里比随应用带的更旧、daemon 也没在用的版本；更新的留着（daemon 从最新的一份起），用户给运行时定了版本（`runtime.pin`）时不清理。先改名再删，删到一半退出也不会留下一份看着完整的副本；改不了名（Windows 上还有进程在用）就留到下次。共用的 home 归用户的其他应用，不清理。
- **不发使用统计**：daemon 以 `OPEN_ARTIFACTS_STATISTICS=off` 启动。
- **连接状态**走 `artifacts` 主题：快照 `{ available, error, connections }`，变化时 `artifacts.state`。`connections` 是此刻连着的那几次连接（自己的 home 与共用的 home 各至多一个），每次重新连上换一个新的 id，界面据此认出断过的页面（§5）。`available` 只说自己的 home，共用 home 连上或断开时也发一次事件。
- **连不上时说清是哪一种**：缺运行时、起不来、版本不对、断开了，各有一句本地化的说明和能做的事；认不出的才附 Open Artifacts 的英文原文。旧作品那边（共用 home）连不上另有一句，不说成 BaoCut 自己的作品服务坏了。
- 连上或重连后，Runtime 取一次 daemon 的工具定义（§3），按 daemon 重新渲染 skill（§6）。

## 3. 工具与审批

- 三个工具 `Artifact`、`ArtifactData`、`ArtifactComments`，名字、说明与参数的 JSON Schema 用 Open Artifacts 的，只从可选类型里去掉 `motion`（`artifact-texts.ts`）。参数的细查在 daemon，BaoCut 只要求是个带 `action` 的对象。
- 调用时以会话的身份交给 daemon：第一次以某个会话调用时 attach（session、workspace、会话标题与当前是否在跑），之后回合起止报 `running` / `idle`。
- **风险按动作分**，动作的种类来自工具定义的 `actions`：
  - `read`（读、列、选类型）与 `ui`（打开页面）：读，不审批。
  - `write`（发布、调用）：编辑，按会话的访问模式。
  - `remove`（删除、交出所有权）与 `person`（分享给人）：高风险，每次都问。
  - 装了远程类型时，daemon 的工具定义标 `annotations.openWorldHint`，这时 `remoteActions` 里的动作会把数据发出本机，也算高风险；没装时 `remoteActions` 不算数。
  - 定义里没有的动作按编辑处理，daemon 再拒绝不认识的。
- daemon 报的错误原样成为工具错误（`code`、`message`、`fix`、`next`）。连不上时是 `ARTIFACTS_UNAVAILABLE`。
- **用户自己装的 Open Artifacts 插件**：用户给 Claude Code、Codex 装了官方插件时，会话里会多出一套同样的工具，连的是共用的作品库：没有预装的播客模板，仍有动画类型，做出来的作品会话里没有卡片、评论也回不来。只写规则挡不住智能体去用它（2026-12-28 用 Codex 实测），所以 BaoCut 的会话里关掉它：工具授权带上插件名（`ToolGrant.disabledPlugins`），Claude Code 经 flag 层设置的 `enabledPlugins`、Codex 经 `thread/start` 的 `config.plugins` 关，只对这个会话生效，不改用户的配置，别的插件照旧。其余 Driver 没有干净的开关，不做：Pi 只能按工具名排除，会连 BaoCut 给的同名工具一起去掉；Gemini 只能反过来列出允许的扩展，会关掉用户别的扩展；OpenCode 与 Copilot 没有按会话关插件的办法。手工配成 MCP 服务的 Open Artifacts 也不在此列。这两种只靠 §6 的规则。

## 4. 回执与唤醒

- **作品回执**：daemon 报告某份作品新建或改动（`artifacts/changed`），且作品的所有者是 BaoCut 的某个会话时，那条会话的时间线上记一条 `artifact`（`url`、`title`、`type`、`taskId`，按模板做的另带 `template`）。同一份作品只有一条，之后改了标题、类型或换了任务时原地更新。删掉的作品与不属于现存会话的不记。界面把它画成产物卡，同一份作品的几次回执合成一张；卡上写类型名，用播客精华模板做的写「播客精华」。
- **唤醒**：用户在作品页面上把评论或请求发给智能体时，daemon 经 `wake` 交给拥有作品的会话：
  - 所有者本人发的，以及系统发的（后台动作结束）：按 `relay` 交给会话（`direction: 'artifact'`），没在跑时起一个新回合，在跑时插进当前回合或等它结束一起带进去。线程里显示用户自己写的话，交给智能体的是 daemon 给的完整请求；任务名取这些话的第一行。
  - `relay` 带着来源 `artifact { url, title, reason }`。界面在消息上方写一行「对「标题」的评论」「来自「标题」的请求」或「「标题」有新进展」，点它打开作品；Bot 的频道里用同样的说法。后台动作结束时没有人写的话，只有这一行。
  - `reason` 按用户看到的分：文档一类的编辑器把评论当请求送来，带着评论的编号，仍算评论。
  - 协作者发的不起回合，留在 Open Artifacts 的收件箱，智能体下次用 `ArtifactComments` 读到；会话里记一条说明，用户要处理时自己跟智能体说一声。
  - 会话不存在时回答 `failed`，daemon 自己保留。

## 5. 打开与作品标签

- 作品在功能区的**作品标签**里打开：标签里是一个 iframe，载入 Shell 页面带一次性视图票据的地址（`embedUrl`）。标签按作品 id 区分，地址会随 daemon 的端口变，所以不存。
- **作品链接**是 `open-artifacts://artifact/<id>`。改名前的 `open-artifact://artifact/<id>` 仍然认：回执、标签与产物卡都按 id 比较（`artifactKey`），同一份作品两种写法算一份。
- **用户点开**（产物卡、标签恢复）：界面调 `artifacts.open { url, conversationId? }`。Runtime 请 daemon 开一个视图，等它回调 `open`（最多 10 秒）；等不到时退回普通页面地址，页面照样能看，只是没有宿主桥。
- **智能体打开**（`Artifact` 的 `open`，或新建后 daemon 要打开）：daemon 回调 `open`，Runtime 发 `artifacts.show`，正在看那条会话的界面在作品标签里打开，桌面窗口与 Web 客户端都算。视图票据只认一次，所以只有一个界面在看时事件才带着已经开好的视图，有几个时各自用 `artifacts.open` 要；没有界面在看时回答没打开，daemon 按自己的设置处理。没打开的回执原文是把本机地址交给用户；交给智能体之前去掉地址，改成「不算失败，用户从会话的作品卡片打开」（`adaptOpenResult`），否则智能体会把它当成没做完，任务记成失败。
- **宿主桥**：页面与宿主之间的消息经 Runtime 转发（Open Artifacts 的 view 模式），不靠 iframe 的来源。界面发的（`host_hello`、`goto`）用 `artifacts.shellCommand { view, command }`，页面说的经 `artifacts.shell` 事件回来。消息的标记键是 `openArtifacts`，改名前的 `openArtifact` 也收。界面用 `@openartifactsai/harness-kit/embed` 完成握手、明暗主题，以及：
  - 「打开会话」：切到那条会话。
  - 「新会话」：页面上写的话放进新会话的输入框，由用户自己发。
  - 外部链接：桌面端交给系统浏览器（只收 http/https），浏览器里开新窗口。
- **页面来自本机回环地址的另一个端口**，端口由 daemon 定、会变，所以桌面渲染进程与 Web 页面的 CSP 都在 `frame-src` 里放行 `127.0.0.1` 的任意端口，别的地址（含 `localhost`）不放行。
- **页面放在沙箱里**：作品里可以有智能体写的任意网页，iframe 不给 `allow-top-navigation`，它换不掉整个 BaoCut；编辑、弹窗、打印、下载、全屏放映与在新窗口里打开链接照常。
- **作品页的语言**跟着 Runtime 的界面语言（`ui.language`，跟随系统时是解析出来的那种）。Open Artifacts 没有设置语言的接口，每次给出页面时现读 home 里 `settings.json` 的 `language`，所以 Runtime 在起 daemon 之前和界面换语言时写这一个键，别的键不动，文件读不懂时不写。页面只有英语、简体中文、巴西葡萄牙语、韩语：繁体中文用简体，其余用英语（`PAGE_LANGUAGE`）。界面换语言时作品标签会重新打开，页面随之换过来；共用 home 里的旧作品用那边自己的设置。
- **断开之后**：视图跟着 Runtime 到 daemon 的连接走，daemon 或 Runtime 重启后，开着的页面还能看，但保存与评论都到不了，也不会自己接回来。界面凭打开时的 `connection` 是否还在 `connections` 里认出它：
  - 页面说过都存好了、断开之后用户没碰过它、新地址的来源（端口）也没变：重新连上就自己换一份新页面，回到原来的位置。
  - 其余情况留着旧页面，上方说可能有改动没保存，由用户复制好要留的内容后点「重新载入」。自由网页（`page`）从不报保存状态，总是走这一条。重新载入后，断开期间的改动文档、幻灯片与设计系统的编辑器能找回来，表格、白板、设计稿、数据看板的草稿与自由网页找不回来。
  - 能自己换的，断开满 4 秒还没接上才显示说明，换好就收起。没在显示的标签等到切过来再换。
  - 之前打开失败的标签，重新连上时自动再试一次。
- **评论去了哪条会话**：作品属于另一条会话时（例如从分叉的会话里打开），标签上方写明评论会回到哪条，带「打开会话」。
- **Web 客户端里迟迟打不开**：8 秒没有握手就说明作品只能在运行 BaoCut 的那台电脑上打开（§8）。

## 6. skill 与 `/artifacts` 命令

- Runtime 把 Open Artifacts 的 skill 写进 skill 的集成目录，id 是 `artifacts`：连上时用 daemon 按 harness `baocut` 渲染的，没连上时用 harness-kit 自带的；按界面语言渲染，语言变了重写。界面名称与介绍另写一份 `SKILL_META_FILE`，每种出货语言一份。内容变了才重建会话的 skill 索引。
- **改写**（`artifact-texts.ts`）：Open Artifacts 的说明是所有应用共用的，仍写着「动画用 motion」，写盘前去掉这几处，并在最前面放一节 BaoCut 的规则：视频、动画与 GIF 用 BaoCut 自己的工具与 skill；播客、访谈的精华与文稿用 `podcast-digest@open-artifacts`，以 BaoCut 的转写为来源；`/videos/…` 链接只在会话里有效，不写进作品；回复里用标题指作品（会话里有它的卡片），不给带端口的页面地址；只用 BaoCut 给的作品工具，不用用户给自己的智能体装的 Open Artifacts 插件（那是另一个作品库，也还有动画类型）。上游改了措辞、去不干净时 `artifact-texts.test.ts` 会失败。
- **播客精华**：模板 `podcast-digest@open-artifacts` 写在 `host` 的 `preinstall` 里，第一次启动 daemon 时从它自带的目录装好，不联网。用户说要总结播客、访谈时由内置 skill `video-summary` 引到这里：导出带时间与说话人的文稿作来源，连同原始链接建作品，写法照模板的说明；用户直接给文稿或字幕、没有视频的也一样，来源就是给的那份。模板已经定了，直接用它的 `type_url` 建，不先调 `quickstart`。模板文末自带的来源说明照上游的写法保留，不改写、不去掉；没有作品工具、只要在对话里看或点名要 Markdown 时写文字版。编辑器里的「总结」工具仍写文字版。
- 输入框的斜杠菜单里有 `/artifacts`（「做一份作品」）。选上后消息以 `/artifacts ` 开头；Runtime 发送时认出开头的 `/artifacts`（后面是空白或结束，不分大小写），给这条消息点选 `artifacts` skill，和在输入框里点选它一样。界面、CLI 与 Bot 发来的都认；正文原样留着，智能体看得到命令后面写的要求。skill 还没写好时不点选，消息照常发。
- BaoCut 的说明书（`skills/baocut`）只写什么时候交给作品、工具名与连不上时怎么说，做法以 `artifacts` skill 为准。

## 7. 旧数据

- 原来内置的幻灯片、设计稿、设计系统与协作文档（`slides_*`、`design_*`、`design_system_*`、`docs_*` 工具与各自的编辑器）已经移除。
- 时间线上旧的 `slides-created`、`design-created`、`design-system-created`、`docs-created` 回执不再读；旧消息上的幻灯片、设计稿、设计系统与文档标注字段不再显示，排队中的旧消息发出前去掉这些字段。
- 工作目录里旧的 deck、设计稿与文档目录不迁移，在文件面板里是普通文件。

## 8. 已知限制

- Shell 页面的地址是 daemon 在本机回环地址上的端口。远程的 Web 客户端（别的设备上的浏览器）打不开作品标签，只能在运行 BaoCut 的那台电脑上看，标签上方会说明（§5）。
- 作品页的语言一个 daemon 只有一种，跟 Runtime 走。只在 Web 界面里换的语言存在那个浏览器里，Runtime 不知道，作品页不跟着变。
- 作品不随便携包导出。会话分叉后，作品的所有者仍是原会话，页面上发给智能体的评论回到原会话，标签上方会说明（§5）。
