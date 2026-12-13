# docs/design/custom-elements/ — 自定义元素

**方案稿（2026-12-13）：只有设计，没有实现。** 用户描述一个画面部件（演唱会视频里的「正在播放」卡片：歌名、歌手、专辑、封面），智能体把它写成带参数的代码包；用户在检查器里改这几个变量，存进品牌库，在别的视频里再用。它不新增实例类型：部件就是一个代码合成实例，本稿补齐的是参数、弹性时长、叠放预览与复用四段缺口。它牵涉代码包清单、视频格式、帧计划、编辑引擎与品牌库，动手之前要用户先裁决 [§16](#16-待用户裁决) 的问题。

来源：[JimLiu/baocut#157](https://github.com/JimLiu/baocut/issues/157)；产品设计 §5.9 的 AST-04（模板保存代码包及其公开参数）。

相关：代码包规范 §2、§3、§4.1、§6、§7；视频格式规范 §2.5、§3.7、§4.1、§4.3；架构设计 §5.9、§8.7、§9.4、§12.4；命令与协议规范 §4.2、§12.3、§12.6；[章节化代码动画片](../motion-video/README.md) §4、§5.2；开发流程 §3。

## 目录

1. [结论](#1-结论)
2. [现状](#2-现状)
3. [参数声明](#3-参数声明)
4. [参数的写入与校验](#4-参数的写入与校验)
5. [参数进运行时](#5-参数进运行时)
6. [素材参数](#6-素材参数)
7. [弹性时长](#7-弹性时长)
8. [预览：叠在画面上的实时层](#8-预览叠在画面上的实时层)
9. [烘焙与替身](#9-烘焙与替身)
10. [存进品牌库与复用](#10-存进品牌库与复用)
11. [界面](#11-界面)
12. [智能体与工具](#12-智能体与工具)
13. [接线清单](#13-接线清单)
14. [分期](#14-分期)
15. [要修订的规范](#15-要修订的规范)
16. [待用户裁决](#16-待用户裁决)

## 1. 结论

| 问题 | 方案 | 详见 |
| --- | --- | --- |
| 用什么承载部件 | 代码合成实例（`type: 'composition'`），不新增实例类型，不做原生元素编组 | §2 |
| 参数怎么声明 | 作者写 `parameters.schema.json`（JSON Schema 的一个封闭子集）；导入时规范化成清单里的 `parameters`，引擎从素材版本的清单读它 | §3 |
| 参数怎么改 | 放开 `setCodeParameters`：引擎按清单的 `parameters` 逐项校验；实例只存改过的值，没写的取默认 | §4 |
| 代码怎么拿到参数 | `baocut/1` 的 `renderAt(time, params)` 收到补齐默认值后的参数；画面必须只由时间与参数决定 | §5 |
| 图片这类变量 | 参数值是视频里一个图片素材的版本引用；解析范围是清单列出的加上本实例参数引用的 | §6 |
| 部件要盖多长 | 清单声明入场、中段、退场；实例记一个拉伸后的全长，中段停住或循环；烘焙长度不变 | §7 |
| 预览怎么叠 | 实时层从「只在最底」扩成「下层画布 → 实时层 → 上层画布」；切不开时照旧退回替身 | §8 |
| 替身何时过期 | 烘焙记下参数摘要，过期原因加 `params-changed` | §9 |
| 怎么复用 | 品牌库新增条目种类 `codeElement`：打包的代码包、预设参数与封面；单文件交换格式 `.bcelement` | §10 |
| 谁来做部件 | 智能体。BaoCut 不提供部件的可视化搭建器；用户能改的是公开参数，其余交给智能体改源码 | §12 |

## 2. 现状

代码合成的实例字段与三层编辑（实例、参数、源码）已经在规范里（代码包规范 §3），参数这一层没有接通：

- **实例**。`CompositionItem.parameterValues` 已有（`crates/video-model/src/lib.rs`）；`compositions.import` 放实例时恒写 `{}`（`packages/runtime-core/src/compositions/composition-service.ts`）。
- **引擎**。`setCodeParameters` 一律以 `engine.codeParametersUnsupported` 拒绝（`crates/video-engine/src/ops.rs`）。`replaceCodeBundle` 的参数闸门比的是清单里 `parametersSchemaRef` 这个路径字符串：两个版本的 Schema 文件同名、内容不同时照样放行。
- **清单**。打包器（`packages/code-runtime/src/bundle-inspect.ts`）放行 `parameters.schema.json` 这个文件名，但合成清单时不写 `parametersSchemaRef`，也不读文件内容。清单随素材版本存在 `AssetRevision.bundle` 里，引擎读得到。
- **运行时**。`renderAt` 收到的参数恒为 `{}`，`ctx.assets.resolve` 直接抛错（`packages/code-runtime/src/composition-adapter.ts`）。
- **烘焙**。`BakeRecord.parameterValuesHash` 恒为 `sha256('{}')`；`prerenderStaleness` 不看参数（代码包规范 §7.4）。
- **预览**。帧计划只在「这一帧只有一个候选、铺满画幅、是最底下的画面层、不在转场里」时把合成切成实时层（`crates/render-graph/src/lib.rs`）；叠在视频上的小部件走替身，替身是浏览器放不了的 `.mov`，要先转播放副本。
- **时长**。实例长度取清单的 `intrinsic.durationFrames` 或替身的长度。`TimeMap` 只有 `linear` 与 `hold` 两种，表达不了「入场 + 任意长的中段 + 退场」。
- **检查器**。合成页只读（`inspector-elements.tsx` 的 `compositionReadOnly`）。
- **品牌库**。带文件的条目各带一个文件（图片、视频、贴纸、字体），没有代码包这一种（架构设计 §5.9）。元素面板里「我的贴纸」取自品牌库。
- **智能体**。会话里的库工具只有 `library_list` 与 `library_show`。

没有选原生元素编组（文字、图片、图形编成一组，存成带变量槽的模板）：它要先把嵌套序列纳入视频的实例类型（视频格式规范 §3.4 尚未纳入），再为变量绑定另立一套机制；毛玻璃、跑马灯、均衡器这类表现也做不了。代码合成这条路已有导入、验证、实时层与烘焙，缺的四段都在本稿范围内。

## 3. 参数声明

### 3.1 作者写什么

包的根目录放 `parameters.schema.json`，是 JSON Schema 的一个封闭子集：

- 根是 `{ "type": "object", "properties": { … }, "additionalProperties": false }`。`properties` 的书写顺序就是界面的显示顺序，至多 32 项。
- 键名匹配 `^[A-Za-z][A-Za-z0-9_]{0,39}$`。
- 每个属性可带 `title`（显示名，缺省用键名）、`description`（控件下的一句说明）与 `x-baocut.group`（分组名）。显示名、说明与分组是作者写的内容，按原样显示，不进 i18n 目录。
- 属性只有下表五种，不嵌套、没有数组、没有 `$ref` 与组合关键字。

| 种类 | Schema 写法 | 值 | 控件 |
| --- | --- | --- | --- |
| 文字 | `type: 'string'`，可带 `maxLength`（缺省 200，上限 2000）、`enum`、`x-baocut.multiline` | 字符串 | 单行或多行输入；有 `enum` 时是下拉 |
| 数字 | `type: 'number'` 或 `'integer'`，可带 `minimum`、`maximum`、`multipleOf`（步长） | 有限数 | 两端都给时是滑杆加输入，否则只有输入 |
| 开关 | `type: 'boolean'` | 布尔 | 开关 |
| 颜色 | `type: 'string'`，`format: 'color'` | `#RRGGBB` 或 `#RRGGBBAA` | 取色器，带品牌色 |
| 素材 | `type: 'object'`，`x-baocut.asset: { accept: ['image'] }` | `VersionRef`（§6） | 缩略图、更换、清除 |

- 文字、数字、开关与颜色必须带 `default`，默认值要通过自己的约束。素材参数没有默认值：没给时代码画包里自带的占位图。
- 出现子集之外的关键字、种类或取值时导入拒绝（`BUNDLE_PARAMETERS_INVALID`，`details.pointer` 指到 Schema 里的位置），不忽略后继续。

### 3.2 清单里存什么

导入时打包器校验这份文件，并把规范化的结果写进清单，同时写上 `parametersSchemaRef: 'parameters.schema.json'`：

```ts
interface CodeBundleManifest {
  // …代码包规范 §2.1 的字段
  parameters?: ParameterDef[];         // 顺序即显示顺序；省略表示没有公开参数
  stretch?: StretchSpec;               // §7
}

type ParameterDef = { key: string; title?: string; description?: string; group?: string } & (
  | { type: 'string'; default: string; maxLength: number; multiline?: boolean; enum?: string[] }
  | { type: 'number'; default: number; integer?: boolean; minimum?: number; maximum?: number; step?: number }
  | { type: 'boolean'; default: boolean }
  | { type: 'color'; default: string }
  | { type: 'asset'; accept: Array<'image'> }
);
```

- 引擎、界面与工具都读清单的 `parameters`，不再各自解析 Schema 文件。Schema 文件是作者的输入，`parameters` 是它唯一的规范化结果。
- `parameters.schema.json` 计入 `contentHash`（代码包规范 §2.2）：改参数声明就是新的代码包版本。
- 两个字段是可选的新增，`schemaVersion` 仍是 1。旧版本的应用打开含这两个字段的视频不受影响（清单在素材版本里按 `JsonValue` 保存）；旧版本导入这样的包会因清单校验是严格对象而拒绝。

## 4. 参数的写入与校验

### 4.1 实例里存什么

`parameterValues` 只存改过的键，没写的键取清单里的默认值。求值用的**生效参数**是「默认值，再盖上实例的值」。只存改过的键，替换代码包版本时才分得清哪些是用户的决定（§4.3）。

### 4.2 `setCodeParameters`

```ts
{ type: 'setCodeParameters'; sequenceId?: Id; itemId: Id; values: Record<string, JsonValue>; expectedBundleRef?: VersionRef }
```

- `values` 整个替换 `parameterValues`（命令与协议规范 §4.2 的现有语义）。`expectedBundleRef` 给了而实例指的不是这个版本时拒绝：`INVALID_OPERATION`，`details.rule: 'bundle-ref-mismatch'`。命令与协议规范 §12.3 例子里的 `scope` 不实现，批量改多个实例是多条操作。
- 引擎按实例所指代码包版本的 `parameters` 逐键校验；任何一项不过整条拒绝，不写入：`INVALID_OPERATION`，`details.rule: 'parameter-invalid'`，`details.key`，`details.reason` 取 `unknown-key`、`type`、`range`、`enum`、`length`、`format`、`asset-missing`、`asset-kind`。清单没有 `parameters` 时，非空的 `values` 都是 `unknown-key`。
- `insertItems` 放合成实例时带的 `parameterValues` 走同一份校验（今天只查它是对象）。
- 回执的 `impact.codeEdits` 写 `layer: 'parameters'`（代码包规范 §3.4），带改动前后的键。撤销与普通编辑相同。
- 实例或轨道锁定时拒绝，错误与 `setProps` 相同。

### 4.3 替换代码包时

`replaceCodeBundle` 的参数闸门改成按 `parameters` 的内容判断，不再比 `parametersSchemaRef` 的字符串：

- 实例的每个值在新版本里**带得过去**，是指同名的键还在、种类相同、值通过新的约束。全部带得过去时保留原值。
- 有带不过去的键，又没有同时给出新的 `parameterValues` 时拒绝（`details.rule: 'parameters-incompatible'`，现有规则），`details.dropped` 列出这些键与原因。不把它们默默退回默认值（代码包规范 §3.3）。
- 新版本新增的参数取它的默认值，不需要确认。

## 5. 参数进运行时

- **`baocut/1`**。`renderAt(time, params)` 的 `params` 是生效参数：键齐全，素材参数已换成 `{ assetId, url, mime }`（§6），没给的素材参数是 `null`。离屏宿主（烘焙、验证）与编辑器的实时层给的是同一份。
- **只由时间与参数决定**。同一组 `(time, params)` 必须画出同一帧，不得依赖上一次收到的参数。参数变化后实时层不重载页面，下一次 `renderAt` 直接带新值；图片的解码在 `renderAt` 里等完再 resolve（代码包规范 §4.1 对 `renderAt` 的要求不变）。
- **验证**。清单有 `parameters` 时，验证（代码包规范 §6.2）多一项：在一个取样时刻依次用默认参数、一组扰动过的参数、再用默认参数各取一帧，第一帧与第三帧不同时报告 `COMPOSITION_PARAMS_NOT_PURE`，验证不通过。扰动由宿主按种类生成（文字换成等长的别的字、数字取范围内的另一个值、开关取反、颜色取补色）；素材参数不扰动。
- **`hyperframes/1`**。这个合同以上游为准，没有 BaoCut 定义的参数通道。第一期带 `parameters.schema.json` 的 `hyperframes/1` 包在导入时拒绝（`BUNDLE_PARAMETERS_UNSUPPORTED_CONTRACT`）；是否给它加通道见 §16。
- **文字与字体**。参数里的文字由包自带的字体画。可变文字不能配子集化的字体（代码包规范 §4.1 建议的做法只对固定文字成立）：包要带整份字体，包里没有的字会落到页面的回退字体上，那在不同机器上不保证一致。作者指南写明这一条；从视频的字体登记（视频格式规范 §3.14）给代码包供字是后续事项（§16）。
- **隔离不变**。参数值只进沙箱里的页面，页面照旧没有网络与文件访问（代码包规范 §2.6）；作者把文字参数当 HTML 插入也出不了沙箱。

## 6. 素材参数

- **值**。视频里一个素材的 `VersionRef`。引擎校验它在视频里、种类在 `accept` 之内（第一期只有 `image`）。
- **解析范围**。受控解析器放行的素材是清单 `permissions.assetIds` 列出的，加上这个实例的生效参数引用的；别的照旧拒绝并记为验证失败。代码拿到的是只读的受控句柄，不是机器路径。
- **算作在用**。被参数引用的素材算被实例用着：`removeAssets` 与 `assets_prune` 不删它，便携包带上它。
- **界面的一步**。检查器里「更换」选的是磁盘上的文件时，`importAsset` 与 `setCodeParameters` 在同一笔事务里，一次撤销。
- **进品牌库时不带**。素材属于视频，存成库条目时素材参数不进预设（§10.2）。

## 7. 弹性时长

部件要盖住一整首歌，长度由用户在时间线上拖出来，不能写死在包里。

### 7.1 声明

```ts
interface StretchSpec {
  introFrames: number;                 // 入场，按 intrinsic.fps 计，≥ 0
  outroFrames: number;                 // 退场，≥ 0
  body: 'hold' | 'loop';               // 中段：停在入场结束的那一帧，或循环播放中段
}
```

`introFrames + outroFrames < intrinsic.durationFrames`：中段至少一帧。作者把这三个数写在根元素上（`data-intro`、`data-outro`，秒；`data-body`），导入时写进清单，与 `data-duration` 同一条路。不声明的包长度固定，与今天相同。

### 7.2 映射

实例多一个字段：

```ts
interface CompositionItem {
  // …
  stretch?: { duration: MediaTime };   // 拉伸后的全长；只有清单声明了 stretch 的包能写，不小于入场加退场
}
```

记 `D` 为包的固有时长，`a`、`b` 为入场与退场的时长，`L` 为 `stretch.duration`（没写时 `L = D`），`s` 为 `timeMap` 求出的时刻（它现在落在 `[0, L)` 这条拉伸后的时间轴上）。交给代码与替身的包内时刻是：

```text
s < a            → s
s ≥ L − b        → D − (L − s)
其余，hold        → a
其余，loop        → a + ((s − a) mod (D − a − b))
```

- 这是有理数运算，只在一处实现：`render-graph` 求帧计划时算出包内时刻，实时层的 `renderAt` 与替身取样都用帧计划给的值，界面不另算一遍。
- 替身照旧是包 `[0, D)` 的渲染结果（§9）：停住是反复取同一帧，循环是周期性地往回取。拉多长都不用重烘。
- `loop` 的退场从循环的任意相位切入。作者要让退场不依赖中段的相位（整体淡出、位移这一类）；验证查不了这一条，写进作者指南。

### 7.3 编辑语义

- **放上去**。新实例不写 `stretch`，长度是 `D`。
- **拉伸**。新的编辑操作 `stretchComposition { sequenceId?, itemId, durationFrames }`：同时改实例长度与 `stretch.duration`。要求清单声明了 `stretch`、实例的 `timeMap` 从 0 起并覆盖整条拉伸后的时间轴（没被拆过、没被裁过）；否则 `INVALID_OPERATION`（`details.rule` 取 `stretch-unsupported`、`stretch-partial`）。短于入场加退场时 `details.rule: 'stretch-too-short'`。变长撞上同轨后面的实例以 `TIMELINE_OVERLAP` 拒绝，与 `replaceCodeBundle` 相同。
- **拖边缘**。时间线上拖右边缘：实例的终点正好是拉伸时间轴的终点（`s = L`）且起点是 `s = 0` 时发 `stretchComposition`，退场跟着走；否则是普通裁切。左边缘对称。
- **拆分**。两半各带同一个 `stretch.duration` 与各自的 `timeMap`：左半没有退场，右半没有入场。拆过的两半不能再拉伸，只能裁切。
- **变速**。照旧只改 `timeMap`，作用在拉伸后的时间轴上。
- **替换代码包**。新版本没有 `stretch` 时去掉实例的 `stretch`，长度按代码包规范 §3.3 的现有规则；有 `stretch` 时保留 `L`，`L` 小于新版本的入场加退场时退回新的 `D`。两种情况都写进回执的 `impact.codeEdits`。

### 7.4 不在范围内

画面要读自己被拉了多长的部件（进度条、倒计时）不在这一期：那需要一种新的时间依赖把 `L` 交给代码，替身也要按全长烘。原生的进度条与计时文字（视频格式规范 §3.7）已能覆盖其中常见的形状。

## 8. 预览：叠在画面上的实时层

舞台从「实时层在最底 → 一张画布」扩成三层：**下层画布 → 实时层 → 上层画布**。

- 帧计划给出一个切点与一组实时层：切点以下的层画在下层画布，以上的画在上层画布。没有实时层的帧只用一张画布，与今天相同。
- **切得开的条件**。这一帧的全部候选在叠放顺序上相邻（中间没有原生层），都不在转场里，都没有 `mask` 与 `fx`（iframe 上做不了这两样）。不满足时全部退回替身，与今天「夹在两段视频之间」的处理相同（动效视频设计 §4.3）。
- 「铺满画幅」不再是条件：层的几何照旧按实例的 `place` 与固有尺寸算（`item_box.rs`），小部件就是一个小 iframe。带透明的包（`output.alpha`）页面底色透明，露出下层画布。
- 同时挂载的 iframe 上限、预载与就绪期限沿用动效视频设计 §4.1、§4.3。
- 舞台的点选与拖动仍按实例的几何盒算，iframe 上盖透明的拾取面。
- 上层画布只在有实时层的帧出现，多一次绘制的开销要实测（§14 的门槛）；实测不过关时的退路是部件一律走替身，并给替身配一份浏览器能放的预览副本。

## 9. 烘焙与替身

- **按生效参数烘**。烘焙把实例的生效参数交给 `renderAt`。`BakeRecord.parameterValuesHash` 是生效参数规范化 JSON（键排序、紧凑）的 sha256；素材参数以 `<assetId>@<revision>` 加素材的 `contentHash` 参与。
- **过期**。`prerenderStaleness` 多一种原因 `params-changed`：记录里的摘要与实例现在的不同。导出预检照旧以 `EXPORT_PRERENDER_STALE` 报出，界面给「烘焙这些画面」（代码包规范 §7.4）。`stretch.duration` 不参与：拉伸不改变替身的内容（§7.2）。
- **改完自动补烘**。参数停改 5 秒（默认值）后 Runtime 为这个实例排一条后台烘焙（代码包规范 §7.5 的同一条路径）；排队或在跑的旧任务因参数又变了而作废（`COMPOSITION_BAKE_SUPERSEDED` 的核对加上参数摘要）。没有离屏宿主的 Runtime（Web）不排，预览照旧走实时层。
- **复用**。同一部视频里代码包版本、参数摘要与帧率都相同的实例共用一个替身素材，不重烘。
- 部件通常尺寸小、固有时长一两秒，带透明的替身是无损 PNG 的 `.mov`（代码包规范 §9）；实际大小与用时列入实测。

## 10. 存进品牌库与复用

### 10.1 条目

品牌库新增种类 `codeElement`：

```ts
interface CodeElementContent {
  name: string;
  kind: 'codeElement';
  bundle: { bundleId: Id; revision: Revision; contentHash: string };   // 清单的身份
  intrinsic: { width: number; height: number; fps: Rate; durationFrames: number };
  parameters: ParameterDef[];          // 清单的拷贝，供面板不解包就能显示
  stretch?: StretchSpec;
  preset: Record<string, JsonValue>;   // 存入时的参数值，去掉素材参数
}
```

带两个文件：代码包打成的一个归档（zip，文件按路径排序，不压缩已压缩的格式；≤ 50 MiB）与一张封面图（png）。条目的版本、内容摘要与「进入视频时拷贝」沿用用户库的通用规则（架构设计 §5.9）。

### 10.2 存入

`library.put` 接受 `source: { videoId, itemId }`：取这个合成实例所指的代码包素材版本打包，`preset` 取实例的 `parameterValues` 去掉素材参数，封面取包内时刻 `a`（入场结束）的一帧。代码包素材读不到（`linked` 的目录不在了）时以素材的现有错误拒绝。同一个 `bundleId` 再存一次是给已有条目加版本，由界面询问「更新」还是「另存」。

### 10.3 取用

`library.applyToVideo` 对 `codeElement`：解包、按代码包规范 §2.3 重算 `contentHash`、以 `managed` 登记成代码包素材，`provenance` 记库条目（与图片相同的字段）。视频里已有相同内容的代码包时复用，不重复导入。放到时间线上是随后的 `insertItems`，带上条目的 `preset`；导入与放置眼下是两笔事务（代码包规范 §9「导入的原子性」）。验证报告随包走；Runtime 的合同版本与报告里的不同时重新验证，再开放实时层与烘焙。替身不进库，放上去之后后台烘焙（§9）。

之后修改或删除库条目不改变任何已有的视频；「用库里的新版本更新这个实例」是一次显式的 `replaceCodeBundle`（§4.3 的闸门照常生效）。

### 10.4 交换格式

单文件 `.bcelement`：一个 zip，顶层有 `element.json`（`format: 'baocut.element-package'`、`version: 1`、`name`、`preset`）、`bundle/`（代码包的目录）与 `cover.png`。导入按内容认（zip 的中央目录里有 `element.json`），不信任扩展名；校验走代码包导入的同一套静态检查与摘要核对。

导入别人的 `.bcelement` 等于运行别人的代码。它只在不可信的执行面里跑（架构设计 §12.4）：没有网络，读不到视频目录之外的文件。导入对话框用一句话说明这一点。

### 10.5 不对外部程序开放

沿用用户库的规则：MCP 服务没有库工具。CLI 的 `baocut library import` / `export` / `apply` 随种类扩展。

## 11. 界面

按开发流程 §3，这是复杂档的界面改动：先改原型（`designs/baocut/`），用户确认后再改实现。Electron 与 Web 共用 `packages/ui`，三个表面的差异只有一条：Web 没有离屏宿主，不烘焙，检查器的替身状态行写明「在桌面端导出前烘焙」。

- **检查器的合成页**（`CompositionPage`）。只读提示换成参数区：按 `group` 分组，控件按 §3.1 的表。文字在失焦、回车或停止输入 400 毫秒后提交；滑杆与取色器拖动时只改预览，松手提交一次。每项有「恢复默认」。参数区下面是替身状态（可用、正在烘焙、要烘焙）、「存到品牌库」与「交给智能体修改」（代码包规范 §3.4）。清单没有 `parameters` 的合成只显示后三样。
- **元素面板**。「我的贴纸」旁边加「我的元素」分区，条目显示封面与名字；点一下放到播放头处最上面的视觉轨，拖动放到落点。默认摆位是左下角、离边 4%，不铺满；宽度取包的固有宽度占 1920×1080 参考画布短边的比例，换到当前画布的短边上。面板的「导入」收 `.bcelement`。
- **时间线**。声明了 `stretch` 的合成右边缘拖动是拉伸（§7.3）；条上用两段浅色标出入场与退场。
- **品牌库管理**。条目的重命名、导出与删除沿用现有的行（`brand-rows.tsx`）。
- 新增的界面文字走 i18n 目录（仓库约定 §5）；参数的显示名来自包，不翻译。

## 12. 智能体与工具

- **`compositions_import`**。读包里的 `parameters.schema.json` 与根元素的拉伸声明；新增可选的 `parameterValues`（放实例时写入，走 §4.2 的校验）与 `place` 里的位置和宽度（今天只能铺满）。结果带回清单的 `parameters` 与 `stretch`。
- **`videos_inspect`**。合成实例多报 `parameters`（声明与生效值）与 `stretch`。
- **编辑操作**。`setCodeParameters` 与 `stretchComposition` 进编辑工具的操作说明（`agent-tools/edit-ops.ts`），CLI 与 MCP 的编辑入口随之可用。
- **库**。会话里的智能体新增 `library_save_element { video, itemId, name }` 与 `library_apply { entryId, video }`，风险等级同 `compositions_import`；不进 MCP。
- **skill**。`skills/baocut/references/` 加一页「写带参数的元素」：什么时候读、Schema 子集、`renderAt` 的纯函数要求、整份字体、拉伸声明。配一个真实的样例包（「正在播放」卡片：歌名、歌手、专辑、封面、主色），放成文件，不包在代码块里（文档约定「写作规则」）。
- **批量**。一场十几首歌的演唱会是十几条 `insertItems`（同一个代码包版本、各自的参数），不需要新动词。

## 13. 接线清单

| 位置 | 改什么 |
| --- | --- |
| `packages/protocol/src/code-bundle.ts`、`video.ts` | `ParameterDef`、`StretchSpec`、`CompositionItem.stretch`、`stretchComposition`、`prerenderStaleness` 的 `params-changed` |
| `packages/code-runtime/src/bundle-inspect.ts` | 校验并规范化 `parameters.schema.json`；读拉伸声明；清单写 `parameters`、`stretch`、`parametersSchemaRef` |
| `packages/code-runtime/src/composition-adapter.ts`、`composition-bake.ts` | `renderAt` 传生效参数；素材参数解析；参数纯度检查；真实的 `parameterValuesHash` |
| `crates/video-model`、`crates/video-engine/src/ops.rs`、`elements.rs` | `stretch` 字段；`setCodeParameters` 的校验；`insertItems` 的校验；`replaceCodeBundle` 闸门；`stretchComposition`；素材引用计数 |
| `crates/render-graph/src/lib.rs` | 包内时刻的分段映射；三层切点；多个实时层 |
| `packages/ui/src/components/editor/preview.tsx`、`preview-engine.ts`、`live-composition.ts` | 上层画布；实时层带参数；参数变化时重画 |
| `packages/ui/src/components/editor/inspector-elements.tsx` | 参数区、替身状态、存到品牌库 |
| `packages/ui/src/components/editor/` 的元素面板与时间线 | 「我的元素」；拉伸的拖动与标记 |
| `packages/runtime-storage/src/library/`、`packages/runtime-core/src/library/library-service.ts` | `codeElement` 种类、打包与解包、`.bcelement` 的导入导出、`applyToVideo` |
| `packages/runtime-core/src/compositions/composition-service.ts` | 按参数烘焙；改完自动补烘；替身复用 |
| `packages/runtime-core/src/agent-tools/` | `compositions_import` 的新参数、`videos_inspect` 的输出、两个库工具 |
| `apps/cli` | `library` 子命令随种类扩展 |
| `designs/baocut/` | 检查器参数区、「我的元素」、时间线拉伸的原型 |
| `skills/baocut/references/` | 作者指南与样例包 |

## 14. 分期

| 期 | 内容 | 看得见的结果 | 进入下一期的门槛 |
| --- | --- | --- | --- |
| 1 | §3–§6、§9（不含自动补烘）、§11 的检查器参数区、§12 的 `compositions_import` 与 `setCodeParameters` | 智能体做的部件能在检查器里改字、换封面；导出与预览一致 | 参数纯度检查在样例包上通过；引擎与界面对同一组非法值给出同样的拒绝 |
| 2 | §7、§8、§9 的自动补烘 | 部件能拉到一首歌的长度，叠在视频上实时预览，层级正确 | 实测：有实时层的帧里上层画布的开销；导出时替身停住与循环取帧的速度；带透明替身的大小与烘焙用时 |
| 3 | §10、§11 的元素面板、§12 的库工具与 skill | 存进品牌库，在别的视频里取用，文件可以发给别人 | 一个样例从制作、存库到在另一部视频里取用走通 |

每一期的规范修订与实现同一任务完成（开发流程 §1）。

## 15. 要修订的规范

| 文档 | 章节 | 改什么 |
| --- | --- | --- |
| 代码包规范 | §2.1、§2.2 | 清单的 `parameters` 与 `stretch` |
| 代码包规范 | §2.6 | 解析范围加上实例参数引用的素材 |
| 代码包规范 | §3.1–§3.3 | `stretch` 字段；参数只存改过的键；闸门按内容判断 |
| 代码包规范 | §4.1 | `params` 的内容与纯函数要求；拉伸声明的根元素属性；可变文字的字体 |
| 代码包规范 | §6.2、§6.3 | 参数纯度检查与新的错误码 |
| 代码包规范 | §7.4、§7.5 | `params-changed`；自动补烘与作废 |
| 代码包规范 | §9 | 「参数 Schema 的约定」一行从未定改为已定 |
| 视频格式规范 | §2.5、§3.7 | 包内时刻的分段映射；`CompositionItem.stretch` |
| 命令与协议规范 | §4.2、§12.3 | `setCodeParameters` 的字段与错误、`stretchComposition`；例子去掉 `scope` |
| 架构设计 | §5.9 | 品牌库的 `codeElement` 种类、存入来源与交换格式 |
| 架构设计 | §9.4 | 三层预览与切点 |
| 产品设计 | §5.6、§5.9 | 合成的参数可调；「我的元素」；AST-04 的范围 |
| 术语表 | 代码合成与渲染 | 自定义元素、生效参数、拉伸 |
| 验收与测试 | §6.3、§6.5 | 参数编辑、拉伸、预览与导出一致的条目 |
| [动效视频设计](../motion-video/motion-video-design.md) | §4.2、§5.2 | 叠放的一般形状与检查器参数改为引用本稿 |

## 16. 待用户裁决

| 事项 | 建议 | 需要决定什么 |
| --- | --- | --- |
| 承载方式 | 代码合成（本稿） | 是否接受不做原生元素编组 |
| 弹性时长的起点 | 只有 `hold` 与 `loop` | 进度条、倒计时这类读自身长度的部件是否可以留到以后（§7.4） |
| 复用放在哪 | 品牌库的新种类 | 还是单开一个库；条目种类的标识是否就叫 `codeElement` |
| 界面叫什么 | 中文「自定义元素」，面板分区「我的元素」；英文 Custom element | 是否与「元素面板」里已有的原生元素区分得开 |
| `hyperframes/1` 的参数 | 第一期不支持，导入拒绝 | 是否由 BaoCut 给这个合同加一条参数通道（上游是否已有变量机制尚未核实） |
| 文字的字体 | 包自带整份字体 | 是否排期从视频的字体登记给代码包供字 |
| `loop` 的退场衔接 | 交给作者保证 | 是否要让拉伸的长度吸附到整数轮 |
| 参数的多语言 | 显示名按作者原样显示 | 内置样例的参数名是否需要随界面语言 |
| 自动补烘 | 停改 5 秒后排队 | 默认值；是否提供关闭的偏好 |
| 回复 issue | 方案确认后回复提出者 | 由谁回复、说到哪一期 |
