import { startDesktopApp } from './app-main.ts';
import { isBrowserHost, runBrowserHost } from './browser-host-entry.ts';
import { compositionHostScript, runCompositionHost } from './composition-host-entry.ts';

/**
 * 主进程入口。先判断这次是不是 Runtime 拉起的宿主：代码包的离屏宿主（`--composition-host <脚本>`，见 `composition-host-entry.ts`）
 * 只跑宿主脚本；无窗口浏览器宿主（`--browser-host`，见 `browser-host-entry.ts`）只读不带登录状态的网页。都不是才走桌面应用
 * （`app-main.ts`）。各个模块在导入时都没有副作用，判断之前不会起 Runtime、注册 IPC 或开窗口。
 */
// The Windows protocol handler puts external input after "--". Only process switches select a host.
const separator = process.argv.indexOf('--');
const switches = separator < 0 ? process.argv : process.argv.slice(0, separator);
const hostScript = compositionHostScript(switches);
if (hostScript !== null) runCompositionHost(hostScript);
else if (isBrowserHost(switches)) runBrowserHost();
else startDesktopApp();
