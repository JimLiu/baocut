import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { definitionDraftKey, holdBotDraft, moveBotDraft } from './bot-draft.ts';
import { useDraftFiles } from './draft-files-store.ts';
import { useShell } from './shell-store.ts';

/** 没建出来的内置 bot 的草稿（docs/design/bots §11.3）：建出来以后搬到它的对话里。 */

const FROM = definitionDraftKey('subtitle-translation');
const file = (path: string) => ({ path, name: path.split('/').at(-1)! }) as never;

beforeEach(() => {
  vi.useFakeTimers();
  useShell.setState({ drafts: {} });
  useDraftFiles.setState({ files: {} });
});
afterEach(() => vi.useRealTimers());

describe('bot 的草稿', () => {
  it('没发出去的话与本机文件跟着搬，原来的清掉；对话里已有的话留着', () => {
    useShell.getState().setDraft(FROM, 'translate this');
    useShell.getState().setDraft('conv_1', 'already here');
    useDraftFiles.getState().add(FROM, [file('/clips/a.mp4')], 10);
    moveBotDraft('subtitle-translation', 'conv_1');
    const { drafts } = useShell.getState();
    expect(drafts.conv_1).toContain('translate this');
    expect(drafts.conv_1).toContain('already here');
    expect(drafts[FROM] ?? '').toBe('');
    expect(useDraftFiles.getState().files.conv_1?.map((f) => f.path)).toEqual(['/clips/a.mp4']);
    expect(useDraftFiles.getState().files[FROM] ?? []).toEqual([]);
  });

  it('正在发第一句时先不搬，等输入框收尾以后再搬；没建成就留在原处', () => {
    useShell.getState().setDraft(FROM, 'first message');
    const release = holdBotDraft('subtitle-translation');
    moveBotDraft('subtitle-translation', 'conv_1');
    expect(useShell.getState().drafts[FROM]).toBe('first message');
    // 发出去了，输入框清掉它
    release('conv_1');
    useShell.getState().setDraft(FROM, '');
    vi.runAllTimers();
    expect(useShell.getState().drafts.conv_1 ?? '').toBe('');

    useShell.getState().setDraft(FROM, 'not sent');
    holdBotDraft('subtitle-translation')(null);
    vi.runAllTimers();
    expect(useShell.getState().drafts[FROM]).toBe('not sent');
  });
});
