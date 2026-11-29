import { describe, expect, it, vi } from 'vitest';
import { DialogWatch } from './dialogs.ts';
import { FakeDebugger } from './testing/fake-tabs.ts';

function setup() {
  const dbg = new FakeDebugger();
  dbg.attached = true;
  const watch = new DialogWatch(dbg);
  const emit = (method: string, params: Record<string, unknown>) => dbg.emit('message', {}, method, params);
  return { dbg, watch, emit };
}

describe('DialogWatch', () => {
  it('records dialogs only while an action runs, and answers native ones', () => {
    const { dbg, watch, emit } = setup();
    emit('Page.javascriptDialogOpening', { type: 'alert', message: 'before', url: 'https://a.example/' });
    const scope = watch.begin({ accept: false, nativeDialogs: true, mainOrigin: 'https://a.example' });
    emit('Page.javascriptDialogOpening', { type: 'alert', message: 'hi', url: 'https://a.example/' });
    emit('Page.javascriptDialogOpening', { type: 'confirm', message: 'sure?', url: 'https://a.example/' });
    emit('Page.javascriptDialogOpening', { type: 'beforeunload', message: '', url: 'https://a.example/' });
    emit('Page.javascriptDialogOpening', { type: 'bogus', message: 'x' });
    watch.end(scope);
    emit('Page.javascriptDialogOpening', { type: 'alert', message: 'after', url: 'https://a.example/' });
    expect(scope.dialogs).toEqual([
      { type: 'alert', message: 'hi', handled: 'accepted' },
      { type: 'confirm', message: 'sure?', handled: 'dismissed' },
      { type: 'beforeunload', message: '', handled: 'dismissed' },
    ]);
    // 原生对话框应答两次（alert、confirm）；离开页面的确认不经 CDP；动作之外的不碰。
    expect(dbg.commands).toEqual([
      { method: 'Page.handleJavaScriptDialog', params: { accept: true } },
      { method: 'Page.handleJavaScriptDialog', params: { accept: false } },
    ]);
  });

  it('does not answer dialogs Electron already closed (disableDialogs tabs)', () => {
    const { dbg, watch, emit } = setup();
    const scope = watch.begin({ accept: true, nativeDialogs: false, mainOrigin: 'https://a.example' });
    emit('Page.javascriptDialogOpening', { type: 'confirm', message: 'delete?', url: 'https://a.example/list' });
    emit('Page.javascriptDialogOpening', { type: 'confirm', message: 'ad', url: 'https://ads.example/' });
    expect(scope.dialogs.map((d) => d.handled)).toEqual(['accepted', 'dismissed']);
    expect(dbg.commands).toEqual([]);
  });

  it('caps the records, marks file choosers as blocked and claims downloads during an action', () => {
    const { watch, emit } = setup();
    const download = (name: string) => ({ filename: name, url: `https://a.example/${name}`, done: new Promise<never>(() => {}), cancel: vi.fn() });
    expect(watch.markDownload(download('before'))).toBe(false);
    const scope = watch.begin({ accept: false, nativeDialogs: false, mainOrigin: null });
    for (let i = 0; i < 30; i++) emit('Page.javascriptDialogOpening', { type: 'alert', message: String(i) });
    expect(scope.dialogs).toHaveLength(20);
    emit('Page.fileChooserOpened', { mode: 'selectSingle' });
    const four = ['a', 'b', 'c', 'd'].map(download);
    for (const d of four) expect(watch.markDownload(d)).toBe(true);
    expect(scope.blocked).toBe('file-chooser');
    // 至多三个；第四个认领了但当场取消。
    expect(scope.downloads.map((d) => d.filename)).toEqual(['a', 'b', 'c']);
    expect(four[3]!.cancel).toHaveBeenCalledWith('failed');
    expect(four[0]!.cancel).not.toHaveBeenCalled();
    watch.end(scope);
    expect(watch.markDownload(download('after'))).toBe(false);
  });

  it('records distinct popups during an action, at most five', () => {
    const { watch } = setup();
    expect(watch.markPopup('https://a.example/before')).toBe(false);
    const scope = watch.begin({ accept: false, nativeDialogs: false, mainOrigin: null });
    for (const n of [1, 1, 2, 3, 4, 5, 6]) expect(watch.markPopup(`https://a.example/${n}`)).toBe(true);
    watch.end(scope);
    expect(scope.popups).toEqual([1, 2, 3, 4, 5].map((n) => `https://a.example/${n}`));
    expect(watch.markPopup('https://a.example/after')).toBe(false);
  });

  it('stops listening when disposed', () => {
    const { dbg, watch } = setup();
    watch.dispose();
    expect(dbg.listenerCount('message')).toBe(0);
  });
});
