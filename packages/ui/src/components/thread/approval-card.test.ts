// @vitest-environment happy-dom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import type { ApprovalRequest, TimelineItem } from '@baocut/protocol';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { APPROVAL_COPY } from '../../copy.ts';
import { M as BROWSER } from '../../model/browser-copy.ts';
import { RuntimeContext } from '../../runtime/context.tsx';
import type { RuntimeSession } from '../../runtime/session.ts';
import { useBrowser } from '../../state/browser-store.ts';
import { useTimeline } from '../../state/timeline-store.ts';
import { ApprovalCard } from './approval-card.tsx';

type Approval = Extract<TimelineItem, { kind: 'approval' }>;
type ToolCall = Extract<TimelineItem, { kind: 'tool-call' }>;

const upload = {
  kind: 'browser-upload',
  site: 'members.example',
  field: 'Profile photo',
  files: [{ name: 'avatar.png', path: 'out/avatar.png', bytes: 2048 }],
} as const;

const approval = (request: ApprovalRequest, over: Partial<Approval> = {}): Approval => ({
  kind: 'approval',
  id: 'item_ap',
  createdAt: '2026-11-29T10:00:00.000Z',
  taskId: 'task_1',
  approvalId: 'ap_1',
  request,
  status: 'pending',
  decidedAt: null,
  risk: 'high',
  ...over,
});

const tool = (details?: unknown): ApprovalRequest =>
  ({ kind: 'tool', tool: 'browser_act', reason: 'Upload the avatar', files: [], ...(details ? { details } : {}) }) as ApprovalRequest;

const step: ToolCall = {
  kind: 'tool-call',
  id: 'item_step',
  createdAt: '2026-11-29T10:00:00.000Z',
  taskId: 'task_1',
  tool: 'mcp',
  title: 'browser_act',
  detail: null,
  output: '',
  status: 'running',
  exitCode: null,
  durationMs: null,
  info: { type: 'browser', op: 'act', kind: 'upload', tab: 'web_7', url: 'https://members.example/profile', target: 'Profile photo' },
} as ToolCall;

const desktop = { host: { platform: 'darwin', web: {} } } as unknown as RuntimeSession;
/** 客户端渲染：zustand 的 setState 在服务端渲染里看不到。 */
function render(item: Approval, runtime: RuntimeSession = desktop): string {
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  act(() => root.render(createElement(RuntimeContext.Provider, { value: runtime }, createElement(ApprovalCard, { item, conversationId: 'conv_1' }))));
  const html = container.innerHTML;
  act(() => root.unmount());
  container.remove();
  return html;
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  useTimeline.setState({ byConversationId: {} });
  useBrowser.setState({ views: {}, tabs: [] } as never);
});

afterEach(() => vi.unstubAllGlobals());

describe('上传文件的批准卡', () => {
  it('带 browser-upload 的内容：写网站、文件框和每个文件，只有允许与拒绝，没有「总是允许」', () => {
    const html = render(approval({ ...tool(upload), rule: 'browser_act' } as ApprovalRequest));
    expect(html).toContain(BROWSER.upload.title);
    expect(html).toContain('members.example');
    expect(html).toContain(BROWSER.quote('Profile photo'));
    expect(html).toContain('avatar.png · 2.0 KB');
    expect(html).toContain('out/avatar.png');
    expect(html).toContain(APPROVAL_COPY.allow);
    expect(html).toContain(APPROVAL_COPY.decline);
    expect(html).not.toContain(APPROVAL_COPY.allowAlways('browser_act'));
  });

  it('同一个任务里有正在跑的那一步上传：带「显示这个标签」；没有时不出', () => {
    expect(render(approval(tool(upload)))).not.toContain(BROWSER.showTab);
    useTimeline.setState({ byConversationId: { conv_1: { items: [step], offset: 0 } as never } });
    expect(render(approval(tool(upload)))).toContain(BROWSER.showTab);
  });

  it('决定过的收成一行「已允许 · 上传文件」，展开是一句摘要', () => {
    const html = render(approval(tool(upload), { status: 'accepted', decidedAt: '2026-11-29T10:01:00.000Z', decidedBy: 'user', decision: 'accept' }));
    expect(html).toContain(`· ${BROWSER.upload.kind}`);
    expect(html).not.toContain(BROWSER.upload.title);
  });

  it('没有内容、或认不出的内容：照常是通用的工具卡', () => {
    for (const details of [undefined, { kind: 'something-else' }, { ...upload, files: [{ name: 'a' }] }]) {
      const html = render(approval(tool(details)));
      expect(html).not.toContain(BROWSER.upload.title);
      expect(html).toContain('Upload the avatar');
      expect(html).toContain(APPROVAL_COPY.allow);
    }
  });
});
