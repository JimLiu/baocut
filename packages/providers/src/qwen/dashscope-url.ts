/**
 * 百炼的账号基址是 OpenAI 兼容的 `…/compatible-mode/v1`；DashScope 自己的接口在同一个源的 `/api/v1` 下。只换这段后缀，
 * 用户改写过的源（业务空间专属域名）与代理前缀原样保留。`path` 从 `/services/` 开始写。
 */
export function dashscopeUrl(baseUrl: string, path: string): string {
  const url = new URL(baseUrl);
  const prefix = url.pathname.replace(/\/+$/, '').replace(/\/(?:compatible-mode\/v1|api\/v1)$/, '');
  url.pathname = `${prefix}/api/v1${path}`;
  return url.href;
}
