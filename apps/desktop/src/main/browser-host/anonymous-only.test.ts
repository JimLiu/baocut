import { describe, expect, it, vi } from 'vitest';
import type { BrowserHostRequest } from '@baocut/protocol';
import { anonymousOnly } from './anonymous-only.ts';
import type { HostAutomation } from './host-channel.ts';

const owner = { agent: 'cli_1' };

function request(op: string, args: Record<string, unknown>): BrowserHostRequest {
  return { id: `breq_${op}`, op, args, timeoutMs: 5_000 } as unknown as BrowserHostRequest;
}

describe('anonymousOnly（无窗口宿主的第二道关）', () => {
  function setup() {
    const removed: Array<(id: string) => void> = [];
    const handle = vi.fn<HostAutomation['handle']>(async (req, _signal, hooks) => {
      if (req.op === 'open') {
        hooks?.onCreated?.('web_1');
        return { result: { tab: { tab: 'web_1' } } };
      }
      return { result: {} };
    });
    const guarded = anonymousOnly({ handle }, (listener) => removed.push(listener));
    return { guarded, handle, removed };
  }

  it('只开不显示的、不带登录状态的临时标签；别的 open 一律拒绝，不交给自动化', async () => {
    const { guarded, handle } = setup();
    const signal = new AbortController().signal;
    for (const args of [
      { url: 'https://example.com/', owner, ephemeral: false, show: false, anonymous: true },
      { url: 'https://example.com/', owner, ephemeral: true, show: false },
      { url: 'https://example.com/', owner, ephemeral: true, show: true, anonymous: true },
    ]) {
      expect(await guarded.handle(request('open', args), signal)).toMatchObject({ error: { code: 'BROWSER_FAILED' } });
    }
    expect(handle).not.toHaveBeenCalled();
    const onCreated = vi.fn();
    expect(await guarded.handle(request('open', { url: 'https://example.com/', owner, ephemeral: true, show: false, anonymous: true }), signal, { onCreated })).toMatchObject({
      result: { tab: { tab: 'web_1' } },
    });
    expect(onCreated).toHaveBeenCalledWith('web_1');
  });

  it('快照、截图、操作、元素事实一律拒绝；读与关只对自己开的标签', async () => {
    const { guarded, handle, removed } = setup();
    const signal = new AbortController().signal;
    for (const op of ['snapshot', 'screenshot', 'act', 'facts']) {
      expect(await guarded.handle(request(op, { tab: 'web_1' }), signal)).toMatchObject({ error: { code: 'BROWSER_FAILED' } });
    }
    expect(await guarded.handle(request('read', { tab: 'web_user' }), signal)).toMatchObject({ error: { code: 'BROWSER_TAB_NOT_FOUND' } });
    expect(handle).not.toHaveBeenCalled();
    await guarded.handle(request('open', { url: 'https://example.com/', owner, ephemeral: true, show: false, anonymous: true }), signal);
    expect(await guarded.handle(request('read', { tab: 'web_1' }), signal)).toEqual({ result: {} });
    // 标签没了（兜底清扫）之后也不再认它。
    for (const listener of removed) listener('web_1');
    expect(await guarded.handle(request('close', { tab: 'web_1' }), signal)).toMatchObject({ error: { code: 'BROWSER_TAB_NOT_FOUND' } });
  });
});
