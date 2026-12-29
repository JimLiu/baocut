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
- **以前的作品**（3.25 及更早）在共用的 home 里，不搬也不改写。按链接打开、修改一份作品时先查自己的 home，没有再查共用的（`OPEN_ARTIFACTS_HOME` 点名的那个，否则 `~/.agents/open-artifacts` 与改名前的 `~/.agents/open-artifact`），查到了才经第二条连接交给那边的 daemon：正在跑就原样用，没在跑时起那个 home 里已有的运行时（3.25 及更早装的那一份，或用户其他应用的）；随应用带的那份去掉了动画，不给共用的 home 用（§8）。那边的 daemon 太旧、不会给视图时退回普通页面地址：看、改、存、评论照常，明暗与语言不跟着 BaoCut，和 3.25 一样。`Artifact` 的 `list` 只列自己 home 里的作品。
- **什么时候连**：Runtime 启动后，BaoCut 自己的 daemon 已经在跑就在后台连上，页面上的评论能马上回到会话；没有在跑时等第一次用到（工具调用、打开作品）才连，用随应用带的运行时起一个。
- **什么时候停**：没有连接 30 分钟后 daemon 自己退出。Windows 上 daemon 跑在 BaoCut 的可执行文件里，留着它应用就更新不了，所以应用退出时一起停。
- **随应用带的运行时**：打包时用 `open-artifacts runtime pack --types` 从 `@openartifactsai/cli` 里只取 BaoCut 提供的 8 种类型（`apps/desktop/tools/open-artifacts-runtime.mjs`，类型名单直接读 `artifact-texts.ts` 的 `OFFERED_TYPES`），约 97 MB，整包约 114 MB；不需要别的 npm 依赖。开发时用 `node_modules` 里的整包。依次找 `BAOCUT_OPEN_ARTIFACT_DIR`（桌面端主进程传入，打包后是 `<resources>/open-artifact`）、Electron 的资源目录、`node_modules/@openartifactsai/cli`；都没有时由 harness-kit 找本机登记过的运行时。应用更新会原地替换这个目录，所以 daemon 从 `<home>/runtime/<版本>/` 的副本起，版本跟着应用走，不自己联网更新（`runtime.update: 'bundled'`）。
- **旧副本由 daemon 自己清理**：BaoCut 不动 home 里的文件，只读作品记录。
- **不发使用统计**：daemon 以 `OPEN_ARTIFACTS_STATISTICS=off` 启动。
- **连接状态**走 `artifacts` 主题：快照 `{ available, error, connections }`，变化时 `artifacts.state`。`connections` 是连上过的连接（自己的 home 与共用的 home 各至多一个），每项是 `{ id, connected }`：断开时 `connected` 变成 false，重新连上还是同一个 id，Runtime 重启才换新的，界面据此认出断着的和接不回来的页面（§5）。`available` 只说自己的 home，共用 home 连上或断开时也发一次事件。
- **连不上时说清是哪一种**：缺运行时、起不来、版本不对、断开了，各有一句本地化的说明和能做的事；认不出的才附 Open Artifacts 的英文原文。旧作品那边（共用 home）连不上另有一句，不说成 BaoCut 自己的作品服务坏了。
- 连上或重连后，Runtime 取一次 daemon 的工具定义（§3），按 daemon 重新渲染 skill（§6）。

## 3. 工具与审批

- 三个工具 `Artifact`、`ArtifactData`、`ArtifactComments`，名字、说明与参数的 JSON Schema 原样用 Open Artifacts 的；它只写 `host` 声明过的类型，所以里面没有 `motion`。没连上时用随包带的同一份（`BUNDLED_TOOLS`）。回执也原样交给智能体：没有窗口显示作品时，`open` 的回执说明这不算失败、用户从卡片打开，不带本机地址。参数的细查在 daemon，BaoCut 只要求是个带 `action` 的对象。
- 调用时以会话的身份交给 daemon：第一次以某个会话调用时 attach（session、workspace、会话标题与当前是否在跑），之后回合起止报 `running` / `idle`。
- **风险按动作分**，动作的种类来自工具定义的 `actions`：
  - `read`（读、列、选类型）与 `ui`（打开页面）：读，不审批。
  - `write`（发布、调用）：编辑，按会话的访问模式。
  - `remove`（删除、交出所有权）与 `person`（分享给人）：高风险，每次都问。
  - 装了远程类型时，daemon 的工具定义标 `annotations.openWorldHint`，这时 `remoteActions` 里的动作会把数据发出本机，也算高风险；没装时 `remoteActions` 不算数。
  - 定义里没有的动作按编辑处理，daemon 再拒绝不认识的。
- daemon 报的错误原样成为工具错误（`code`、`message`、`fix`、`next`）。连不上时是 `ARTIFACTS_UNAVAILABLE`。
- **用户自己装的 Open Artifacts 插件**：用户给 Claude Code、Codex 装了官方插件时，会话里会多出一套同样的工具，连的是共用的作品库：没有预装的播客模板，仍有动画类型，做出来的作品会话里没有卡片、评论也回不来。只写规则挡不住智能体去用它（2026-12-28 用 Codex 实测），所以 BaoCut 的会话里关掉它：工具授权带上插件名（`ToolGrant.disabledPlugins`），Claude Code 经 flag 层设置的 `enabledPlugins`、Codex 经 `thread/start` 的 `config.plugins` 关，只对这个会话生效，不改用户的配置，别的插件照旧。
  - 其余智能体没有按会话关插件的办法，用插件自己认的开关（0.40.4 起）：工具授权再带上环境变量 `OPEN_ARTIFACTS_PLUGIN=off`（`ToolGrant.env`），各 Driver 加进自己起的智能体进程。按 Open Artifacts 的说明，它对 Claude Code、Copilot、Cursor、Grok、Pi、OpenCode 有效；Antigravity 会不会把环境变量传给插件，它没有试过；Gemini、Qwen Code、Kimi 它没有提到；Codex 不把环境变量传给插件，所以按名字关的照旧。它不影响 BaoCut 自己的连接。
  - 仍然只靠 §6 的规则的：比 0.40.4 旧的插件（不认这个开关，Claude Code 与 Codex 按名字关，不受影响），用户没装插件、单独装的 Open Artifacts skill，以及手工配成 MCP 服务的旧版 Open Artifacts。

## 4. 回执与唤醒

- **作品回执**：daemon 报告某份作品新建或改动（`artifacts/changed`），且作品的所有者是 BaoCut 的某个会话时，那条会话的时间线上记一条 `artifact`（`url`、`title`、`type`、`taskId`，按模板做的另带 `template { slug, name?, names? }`）。同一份作品只有一条，之后改了标题、类型或换了任务时原地更新。删掉的作品与不属于现存会话的不记。界面把它画成产物卡，同一份作品的几次回执合成一张；用模板做的，卡上写模板的名字：名字和各种语言的译名由模板自己带着、记在回执里，界面按当前语言取（`templateNameIn`），没有这种语言的用它自己的名字（播客精华模板只有英文和中文，其余语言显示英文名）；模板卸掉之后报来的没有名字，留着以前记下的。没用模板或没有名字的写类型名，不显示模板 id。
- **唤醒**：用户在作品页面上把评论或请求发给智能体时，daemon 经 `wake` 交给拥有作品的会话：
  - 所有者本人发的，以及系统发的（后台动作结束）：按 `relay` 交给会话（`direction: 'artifact'`），没在跑时起一个新回合，在跑时插进当前回合或等它结束一起带进去。线程里显示用户自己写的话，交给智能体的是 daemon 给的完整请求；任务名由 Harness 取这些话的第一行，没有人写的话时用作品标题。Open Artifacts 给的摘要（`summary`）不用：后台动作结束的和旧 daemon 的是英文整句。
  - `relay` 带着来源 `artifact { url, title, reason }`。界面在消息上方写一行「对「标题」的评论」「来自「标题」的请求」或「「标题」有新进展」，点它打开作品；Bot 的频道里用同样的说法。后台动作结束时没有人写的话，只有这一行。
  - `reason` 按用户看到的分：文档一类的编辑器把评论当请求送来，带着评论的编号，仍算评论。
  - 协作者发的不起回合，留在 Open Artifacts 的收件箱，智能体下次用 `ArtifactComments` 读到；会话里记一条说明，用户要处理时自己跟智能体说一声。
  - 会话不存在时回答 `failed`，daemon 自己保留。

## 5. 打开与作品标签

- 作品在功能区的**作品标签**里打开：标签里是一个 iframe，载入 Shell 页面带一次性视图票据的地址（`embedUrl`）。标签按作品 id 区分，地址会随 daemon 的端口变，所以不存。
- **作品链接**是 `open-artifacts://artifact/<id>`。改名前的 `open-artifact://artifact/<id>` 仍然认：回执、标签与产物卡都按 id 比较（`artifactKey`），同一份作品两种写法算一份。
- **用户点开**（产物卡、标签恢复）：界面调 `artifacts.open { url, conversationId? }`。Runtime 请 daemon 开一个视图，等它回调 `open`（最多 10 秒）；等不到时退回普通页面地址，页面照样能看，只是没有宿主桥。
- **智能体打开**（`Artifact` 的 `open`，或新建后 daemon 要打开）：daemon 回调 `open`，Runtime 发 `artifacts.show`，正在看那条会话的界面在作品标签里打开，桌面窗口与 Web 客户端都算。视图票据只认一次，所以只有一个界面在看时事件才带着已经开好的视图，有几个时各自用 `artifacts.open` 要；作品的标签本来就开着时，这个视图留到标签下次打开再用，期间收到它的 `view_ended` 就扔掉；没有界面在看时回答没打开，daemon 按自己的设置处理。
- **宿主桥**：页面与宿主之间的消息经 Runtime 转发（Open Artifacts 的 view 模式），不靠 iframe 的来源。界面发的（`host_hello`、`goto`）用 `artifacts.shellCommand { view, command }`，页面说的经 `artifacts.shell` 事件回来。消息的标记键是 `openArtifacts`，改名前的 `openArtifact` 也收。界面用 `@openartifactsai/harness-kit/embed` 完成握手、明暗主题与语言，以及：
  - 「打开会话」：切到那条会话。
  - 「新会话」：页面上写的话放进新会话的输入框，由用户自己发。
  - 外部链接：桌面端交给系统浏览器（只收 http/https），浏览器里开新窗口。
- **页面来自本机回环地址的另一个端口**，端口由 daemon 定、会变，所以桌面渲染进程与 Web 页面的 CSP 都在 `frame-src` 里放行 `127.0.0.1` 的任意端口，别的地址（含 `localhost`）不放行。
- **页面放在沙箱里**：作品里可以有智能体写的任意网页，iframe 不给 `allow-top-navigation`，它换不掉整个 BaoCut；编辑、弹窗、打印、下载、全屏放映与在新窗口里打开链接照常。
- **作品页的语言**跟着打开它的那个界面：打开时写在地址上（`withLanguage`）并随握手说一次（`language`），第一屏就是对的；桌面窗口与各个 Web 客户端各用各的。页面只有英语、简体中文、巴西葡萄牙语、韩语，对应由 Open Artifacts 做：各种中文都用简体，其余用英语。界面换语言时整个界面重画，作品标签随之重新打开；没有重画的情形由 `setLanguage` 告诉页面，它等没有未保存的内容时在原来的位置重新载入。普通页面地址（共用 home 里旧 daemon 的）只把语言写在地址上，页面认多少由那个版本决定。
- **断开之后**：视图跟着 Runtime 到 daemon 的连接走。开着的页面在断开期间还能看，但和 BaoCut 之间的消息不通；重新连上后能接回的接着用，接不回的要换一份新的。界面看打开时的 `connection`：在 `connections` 里且连着是好的，在但断着是等它回来，不在了就是接不回来。
  - **daemon 重启过**：harness-kit 重新连上后把开着的视图接回来（0.40.4 起，daemon 也要是这个版本，并回到原来的端口），页面不换、不重载，写到一半的内容也由页面自己存上。
  - **daemon 重启过但接不回**（换了端口、共用 home 里的旧 daemon、页面还没握过手）：harness-kit 说这个视图断了（`onViewEnded`），带上有没有没存的；这句话可能比「重新连上」晚到。没有没存的就换一份新页面，回到原来的位置；自由网页也一样，那时它自己也会重新载入。
  - 要换的页面，断开之后用户碰过就不自己换（断开时焦点在页面里的也算：跨来源看不到用户在打字还是在看）。
  - **Runtime 重启过**：没有谁来说（kit 跟着 Runtime 一起重启了），也接不回来。页面说过都存好了、新地址的来源（端口）也没变才换；自由网页（`page`）从不报保存状态，不自己换。
  - 其余情况留着旧页面，上方说可能有改动没保存，由用户复制好要留的内容后点「重新载入」。重新载入后，断开期间的改动文档、幻灯片与设计系统的编辑器能找回来，表格、白板、设计稿、数据看板的草稿与自由网页找不回来。
  - 原来的位置（第几页幻灯片、哪个标题、哪张表）等新页面自己第一次说话时再发：外壳说就绪时里面的编辑器还没加载好，那时发的会丢（Open Artifacts 0.40.3 及更早；0.40.4 会留着等编辑器，但共用 home 里的 daemon 可能更旧）。只发一次，之后用户翻到别处不会被拉回来。
  - 能接回或能自己换的，断开满 4 秒还没好才显示说明，好了就收起。没在显示的标签等到切过来再换。
  - 之前打开失败的标签，重新连上时自动再试一次。
- **评论去了哪条会话**：作品属于另一条会话时（例如从分叉的会话里打开），标签上方写明评论会回到哪条，带「打开会话」。
- **Web 客户端里迟迟打不开**：8 秒没有握手就说明作品只能在运行 BaoCut 的那台电脑上打开（§8）。

## 6. skill 与 `/artifacts` 命令

- Runtime 把 Open Artifacts 的 skill 写进 skill 的集成目录，id 是 `artifacts`：连上时用 daemon 按 harness `baocut` 渲染的，没连上时用 harness-kit 自带的；按界面语言渲染，语言变了重写。界面名称与介绍另写一份 `SKILL_META_FILE`，每种出货语言一份。内容变了才重建会话的 skill 索引。
- **BaoCut 的规则**（`artifact-texts.ts`）：渲染时告诉 Open Artifacts 提供哪些类型（`builtins`）、作品在会话里有卡片（`cards`），正文就不提动画，也不让智能体给带端口的页面地址；写盘前只在最前面放一节 BaoCut 的规则（daemon 渲染的正文自己带这一节，kit 自带的不带，统一由这里写，连上前后一样）：视频、动画与 GIF 用 BaoCut 自己的工具与 skill；播客、访谈的精华与文稿用 `podcast-digest@open-artifacts`，以 BaoCut 的转写为来源；`/videos/…` 链接只在会话里有效，不写进作品；只用 BaoCut 给的作品工具，不用用户给自己的智能体装的 Open Artifacts 插件（那是另一个作品库，也还有动画类型）。上游又把动画写进正文时 `artifact-texts.test.ts` 会失败。
- **播客精华**：模板 `podcast-digest@open-artifacts` 写在 `host` 的 `preinstall` 里，第一次启动 daemon 时从它自带的目录装好，不联网。用户说要总结播客、访谈时由内置 skill `video-summary` 引到这里：导出带时间与说话人的文稿作来源，连同原始链接建作品，写法照模板的说明；用户直接给文稿或字幕、没有视频的也一样，来源就是给的那份。模板已经定了，直接用它的 `type_url` 建，不先调 `quickstart`。模板文末自带的来源说明照上游的写法保留，不改写、不去掉；没有作品工具、只要在对话里看或点名要 Markdown 时写文字版。编辑器里的「总结」工具仍写文字版。
- 输入框的斜杠菜单里有 `/artifacts`（「做一份作品」）。选上后消息以 `/artifacts ` 开头；Runtime 发送时认出开头的 `/artifacts`（后面是空白或结束，不分大小写），给这条消息点选 `artifacts` skill，和在输入框里点选它一样。界面、CLI 与 Bot 发来的都认；正文原样留着，智能体看得到命令后面写的要求。skill 还没写好时不点选，消息照常发。
- BaoCut 的说明书（`skills/baocut`）只写什么时候交给作品、工具名与连不上时怎么说，做法以 `artifacts` skill 为准。

## 7. 旧数据

- 原来内置的幻灯片、设计稿、设计系统与协作文档（`slides_*`、`design_*`、`design_system_*`、`docs_*` 工具与各自的编辑器）已经移除。
- 时间线上旧的 `slides-created`、`design-created`、`design-system-created`、`docs-created` 回执不再读；旧消息上的幻灯片、设计稿、设计系统与文档标注字段不再显示，排队中的旧消息发出前去掉这些字段。
- 工作目录里旧的 deck、设计稿与文档目录不迁移，在文件面板里是普通文件。

## 8. 已知限制

- Shell 页面的地址是 daemon 在本机回环地址上的端口。远程的 Web 客户端（别的设备上的浏览器）打不开作品标签，只能在运行 BaoCut 的那台电脑上看，标签上方会说明（§5）。
- 共用 home 里的旧作品要靠那边已有的运行时才能打开。用户把它删干净了（没有正在跑的 daemon，`runtime/` 里也没有能用的版本）时打不开，标签上说明原因；作品的文件不受影响，装回任意一个用 Open Artifacts 的应用就能再打开。
- Windows 上共用 home 的旧 daemon（0.14.2）不认「应用退出时一起停」，要等它自己空闲退出。
- 视图断了的消息每个界面只收一次。界面自己和 Runtime 断开很久、错过了这条，或者同时开着的视图超过 200 个、最早的被挤掉时，页面看起来正常，但发给它的命令（跳到评论等）没有反应；重新打开标签就好。
- daemon 卡住而没有断开时写的字，页面说不出「还没存」。它随后退出并回到原来的端口时照样接得回、存得上；换了端口回来时，页面会被当作没有改动换掉，这些字会丢。
- 作品不随便携包导出。会话分叉后，作品的所有者仍是原会话，页面上发给智能体的评论回到原会话，标签上方会说明（§5）。
