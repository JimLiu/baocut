/**
 * 网页地址的规则（架构设计 §12.10；内置浏览器设计 §8「地址与请求」）：网页标签与智能体的 `browser_*` 工具共用同一份。
 * 纯逻辑，不引 electron 与 Node：桌面主进程（`web-policy.ts`）与 Runtime（`BrowserService`）都从这里取。
 */

/** 被拒绝的原因：不是网址、不是 http/https、本机回环地址、应用自己的页面。 */
export type WebBlockReason = 'invalid' | 'scheme' | 'loopback' | 'app-origin';

export const WEB_BLOCK_REASONS: readonly WebBlockReason[] = ['invalid', 'scheme', 'loopback', 'app-origin'];

export type WebUrlCheck = { ok: true; url: string } | { ok: false; reason: WebBlockReason };

export interface WebUrlOptions {
  /** 应用自己的来源（开发时的渲染服务器）。 */
  appOrigins?: readonly string[];
  /** 允许回环地址：只给界面主动「在浏览器中打开」用，网页里发起的与智能体打开的一律不允许。 */
  allowLoopback?: boolean;
}

/**
 * 本机回环地址：localhost（含 `*.localhost`）、127.0.0.0/8、0.0.0.0、[::1]、[::]，以及映射到它们的 IPv6 写法。
 * 传入的是 `URL.hostname`：URL 解析已经把 `127.1`、`0x7f.0.0.1`、`2130706433` 这类写法规范成 `127.0.0.1`。
 */
export function isLoopbackHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/\.$/, '');
  if (host === 'localhost' || host.endsWith('.localhost')) return true;
  if (/^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(host) || host === '0.0.0.0') return true;
  if (!host.startsWith('[')) return false;
  const v6 = host.slice(1, -1);
  // `::ffff:127.0.0.1` 规范化之后是 `::ffff:7f00:1`；`::127.0.0.1`（已废弃的兼容写法）是 `::7f00:1`。
  return v6 === '::1' || v6 === '::' || v6 === '::ffff:0:0' || /^::(ffff:)?7f[0-9a-f]{2}:[0-9a-f]{1,4}$/.test(v6);
}

/** 去掉账号密码之后的网址。 */
export function withoutCredentials(url: URL): string {
  url.username = '';
  url.password = '';
  return url.href;
}

/** 能不能打开这个地址：只允许 http/https，拒绝回环地址与应用自己的页面，去掉账号密码。 */
export function checkWebUrl(raw: unknown, options: WebUrlOptions = {}): WebUrlCheck {
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > 8192) return { ok: false, reason: 'invalid' };
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return { ok: false, reason: 'invalid' };
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return { ok: false, reason: 'scheme' };
  if (!url.hostname) return { ok: false, reason: 'invalid' };
  if (options.appOrigins?.includes(url.origin)) return { ok: false, reason: 'app-origin' };
  if (!options.allowLoopback && isLoopbackHost(url.hostname)) return { ok: false, reason: 'loopback' };
  return { ok: true, url: withoutCredentials(url) };
}
