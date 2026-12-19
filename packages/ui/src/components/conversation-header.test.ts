// @vitest-environment happy-dom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { Provider, ToastQueue } from '@react-spectrum/s2';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { Conversation } from '@baocut/protocol';
import { RuntimeContext } from '../runtime/context.tsx';
import type { RuntimeSession } from '../runtime/session.ts';
import { ConversationHeader, DraftConversationHeader } from './conversation-header.tsx';
import { S } from './shell-copy.ts';

const conversation: Conversation = {
  id: 'conv_42', projectId: null, title: 'First cut', cwd: '/work', archived: false, pinned: false, unread: false,
  driverId: 'codex', model: null, effort: null, accessMode: 'ask', activity: 'idle', activeTaskId: null,
  createdAt: '2026-10-01T00:00:00.000Z', updatedAt: '2026-10-01T00:00:00.000Z',
};
let container: HTMLDivElement;
let root: Root;
const actions = () => container.querySelector<HTMLButtonElement>(`button[aria-label="${S.conversationHeader.actions}"]`);

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  vi.spyOn(ToastQueue, 'positive').mockImplementation(() => () => {});
  vi.spyOn(ToastQueue, 'negative').mockImplementation(() => () => {});
});

afterEach(async () => {
  await act(() => root.unmount());
  container.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function copyLink(platform: string, archived = false) {
  const runtime = { host: { platform } } as RuntimeSession;
  const header = createElement(ConversationHeader, { conversation: { ...conversation, archived } });
  const children = createElement(RuntimeContext.Provider, { value: runtime }, header);
  await act(() => root.render(createElement(Provider, { children })));
  await act(async () => actions()!.click());
  const item = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((el) => el.textContent === S.conversationHeader.copyLink);
  expect(item).toBeDefined();
  await act(async () => item!.click());
}

it.each([
  { platform: 'darwin', archived: false },
  { platform: 'win32', archived: true },
  { platform: 'web', archived: false },
  { platform: 'web', archived: true },
])('copies the current session link on $platform (archived: $archived)', async ({ platform, archived }) => {
  const write = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue();
  await copyLink(platform, archived);
  expect(write).toHaveBeenCalledExactlyOnceWith(platform === 'web' ? location.origin + '/c/conv_42' : 'baocut://sessions/conv_42');
  expect(ToastQueue.positive).toHaveBeenCalledWith(S.conversationHeader.linkCopied, expect.anything());
});

it('reports a denied clipboard write without announcing success', async () => {
  vi.spyOn(navigator.clipboard, 'writeText').mockRejectedValue(new Error('Denied'));
  await copyLink('web');
  expect(ToastQueue.negative).toHaveBeenCalledWith(S.conversationHeader.copyLinkFailed, expect.anything());
  expect(ToastQueue.positive).not.toHaveBeenCalled();
});

it('does not offer a link before a session exists', async () => {
  await act(() => root.render(createElement(DraftConversationHeader, {})));
  expect(actions()).toBeNull();
});
