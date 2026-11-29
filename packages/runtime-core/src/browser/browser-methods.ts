import { RpcError, type BrowserEvent, type BrowserHostEvent, type BrowserHostSnapshot, type BrowserSnapshot, type Seq, type SequencedEvent } from '@baocut/protocol';
import type { TopicSubscription } from '@baocut/harness';
import type { TrustedPrincipal } from '../gateway.ts';
import type { RpcHandlers } from '../handlers.ts';
import type { BrowserService } from './browser-service.ts';

type BrowserMethod = 'browserHost.attach' | 'browserHost.respond' | 'browserHost.report' | 'browser.tabs' | 'browser.share' | 'browser.revoke';

/**
 * `browserHost.*` 与 `browser.*` 的处理函数（内置浏览器设计 §3、§4）。
 * - 宿主只能是本机的桌面主进程：连接种类 `desktop`，经网关（不是 Web 服务、对外服务或目录调用的 `local`）。
 * - `browser.*` 给桌面界面与本机的 CLI；浏览器（Web 服务）与对外服务一律拒绝。
 * 没有浏览器服务（嵌入式的 Runtime）时回 `unsupported`。
 */
export function browserMethods(browser: () => BrowserService | null): Pick<RpcHandlers['methods'], BrowserMethod> {
  const service = (): BrowserService => {
    const found = browser();
    if (!found) throw new RpcError('unsupported', 'The built-in browser is not available in this Runtime', { code: 'BROWSER_NO_HOST' });
    return found;
  };
  const host = (principal: TrustedPrincipal): BrowserService => {
    if (principal.kind !== 'desktop') throw new RpcError('forbidden', 'Only the BaoCut desktop app can host the built-in browser');
    return service();
  };
  const user = (principal: TrustedPrincipal): BrowserService => {
    if (principal.kind !== 'desktop' && principal.kind !== 'cli') {
      throw new RpcError('forbidden', 'The built-in browser is only available on the computer that runs BaoCut');
    }
    return service();
  };
  return {
    'browserHost.attach': (p, principal) => host(principal).attach(principal.connectionId, p),
    'browserHost.respond': (p, principal) => host(principal).respond(principal.connectionId, p),
    'browserHost.report': (p, principal) => host(principal).report(principal.connectionId, p.events),
    'browser.tabs': (_p, principal) => user(principal).snapshot(),
    'browser.share': (p, principal) => user(principal).share(p.tab, p.conversationId),
    'browser.revoke': (p, principal) => user(principal).revoke(p.tab, p.conversationId),
  };
}

/** `browser` 与 `browser-host` 两个主题的订阅。`browser-host` 按连接给：只有登记过的宿主自己订得到。 */
export function subscribeBrowser(
  browser: BrowserService | null,
  topic: 'browser' | 'browser-host',
  afterSeq: Seq | undefined,
  listener: (event: SequencedEvent<unknown>) => void,
  principal: TrustedPrincipal | undefined,
): TopicSubscription<unknown, unknown> {
  if (!browser) throw new RpcError('unsupported', 'The built-in browser is not available in this Runtime', { code: 'BROWSER_NO_HOST' });
  if (topic === 'browser-host') {
    if (!principal || principal.kind !== 'desktop') throw new RpcError('forbidden', 'Only the BaoCut desktop app can host the built-in browser');
    return browser.subscribeHost(principal.connectionId, afterSeq, listener as (event: SequencedEvent<BrowserHostEvent>) => void) as TopicSubscription<
      BrowserHostSnapshot,
      BrowserHostEvent
    > as TopicSubscription<unknown, unknown>;
  }
  if (principal && principal.kind !== 'desktop' && principal.kind !== 'cli') {
    throw new RpcError('forbidden', 'The built-in browser is only available on the computer that runs BaoCut');
  }
  return browser.topic.subscribe(afterSeq, listener as (event: SequencedEvent<BrowserEvent>) => void) as TopicSubscription<
    BrowserSnapshot,
    BrowserEvent
  > as TopicSubscription<unknown, unknown>;
}
