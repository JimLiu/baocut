import { describe, expect, it } from 'vitest';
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

  it('caps the records and marks file choosers and downloads as blocked', () => {
    const { watch, emit } = setup();
    expect(watch.markDownload()).toBe(false);
    const scope = watch.begin({ accept: false, nativeDialogs: false, mainOrigin: null });
    for (let i = 0; i < 30; i++) emit('Page.javascriptDialogOpening', { type: 'alert', message: String(i) });
    expect(scope.dialogs).toHaveLength(20);
    emit('Page.fileChooserOpened', { mode: 'selectSingle' });
    expect(watch.markDownload()).toBe(true);
    expect(scope.blocked).toBe('file-chooser');
    watch.end(scope);
    expect(watch.markDownload()).toBe(false);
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
