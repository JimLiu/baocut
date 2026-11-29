import type { BrowserHostOp, BrowserHostRequest } from '@baocut/protocol';
import type { HostOutcome } from './automation.ts';
import type { HostAutomation } from './host-channel.ts';

/** 无窗口宿主认得的请求种类：只读不带登录状态的临时标签。 */
export const WINDOWLESS_HOST_OPS: BrowserHostOp[] = ['open', 'read', 'close'];

/**
 * 无窗口宿主（`browser-host-entry.ts`）的第二道关：Runtime 本来就不会派别的请求（`BrowserService` 按 `windowless` 拦下），
 * 这里再拒一次。只放行 `open`（必须是不显示的、不带登录状态的临时标签）、`read` 与 `close`；`read`、`close` 只对这里开出的标签。
 */
export function anonymousOnly(automation: HostAutomation, onRemoved?: (listener: (id: string) => void) => unknown): HostAutomation {
  const opened = new Set<string>();
  onRemoved?.((id) => opened.delete(id));
  const refuse = (message: string): HostOutcome => ({ error: { code: 'BROWSER_FAILED', message } });
  return {
    async handle(request: BrowserHostRequest, signal, hooks = {}) {
      switch (request.op) {
        case 'open': {
          const { ephemeral, anonymous, show } = request.args;
          if (ephemeral !== true || anonymous !== true || show) {
            return refuse('The windowless browser only opens temporary tabs without sign-ins');
          }
          return automation.handle(request, signal, {
            ...hooks,
            onCreated: (tab) => {
              opened.add(tab);
              hooks.onCreated?.(tab);
            },
          });
        }
        case 'read':
          if (!opened.has(request.args.tab)) return { error: { code: 'BROWSER_TAB_NOT_FOUND', message: `No browser tab ${request.args.tab}` } };
          return automation.handle(request, signal, hooks);
        case 'close': {
          if (!opened.has(request.args.tab)) return { error: { code: 'BROWSER_TAB_NOT_FOUND', message: `No browser tab ${request.args.tab}` } };
          const outcome = await automation.handle(request, signal, hooks);
          opened.delete(request.args.tab);
          return outcome;
        }
        default:
          return refuse(`The windowless browser does not do ${request.op}; it only reads pages without sign-ins`);
      }
    },
  };
}
