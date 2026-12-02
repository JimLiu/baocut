# docs/design/browser/ — 内置浏览器

功能区的网页标签让用户在应用里看网页；这里设计的是让智能体读网页、操作网页，以及用户与智能体怎样共用一个页面。建立在[产品设计 §3.3](../../product/product-design.md#33-功能区ux-07) 与架构设计 §12.10（应用内网页）之上，只写增加的部分。

| 文件 | 内容与状态 |
| --- | --- |
| [`browser-design.md`](browser-design.md) | **设计稿（2026-11-28），四个阶段都已实现**（宿主通道、`BrowserService`、七个 `browser_*` 工具、停放窗口、读页面、快照与截图、`browser_act` 的动作与风险分级、对话框，以及步骤行、交给智能体、提示条与接管这些界面；阶段三的 Markdown 正文、弹窗规则、上传、下载、CLI 与 MCP 服务上的匿名读、网页标注；阶段四的无窗口宿主。还没人在真的应用窗口里看过标注的界面，没试的列在 §13）：沿用网页标签的 `WebContentsView`，主进程经调试器驱动页面，Runtime 经浏览器宿主通道派发；`browser_*` 七个工具；正文文本与带指纹的元素快照；标签按会话归属与「交给智能体」；操作的风险分级与审批、登录与不可信内容；标签上的标记、接管与网页标注；错误码、代码落点、实测门与四个阶段、已定的裁决 |
| [`local-server-preview-proposal.md`](local-server-preview-proposal.md) | **已实现的提案（#146）**：单个标签页逐来源临时允许本机网页、撤销与保护来源；实现见架构设计 §12.10「本机网页」 |

现有的网页标签在 `apps/desktop/src/main/web-tabs.ts`、`web-policy.ts` 与 `packages/ui/src/components/workspace/web-tab.tsx`。
