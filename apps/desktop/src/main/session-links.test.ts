import { EventEmitter } from 'node:events';
import { beforeEach, expect, it, vi } from 'vitest';
import { app, ipcMain, type BrowserWindow } from 'electron';
import { installSessionLinks } from './session-links.ts';

vi.mock('electron', async () => {
  const { EventEmitter } = await import('node:events');
  return { app: Object.assign(new EventEmitter(), { isReady: vi.fn() }), ipcMain: { handle: vi.fn() } };
});

beforeEach(() => {
  vi.clearAllMocks();
  app.removeAllListeners();
  vi.mocked(app.isReady).mockReturnValue(true);
});

function setup(...argv: string[]) {
  const mainFrame = {};
  const sender = { id: 7, mainFrame, send: vi.fn() };
  const show = vi.fn(() => ({ webContents: sender }) as unknown as BrowserWindow);
  const pending = installSessionLinks(new Set([sender.id]), show, argv);
  const [name, handle] = vi.mocked(ipcMain.handle).mock.calls[0]!;
  expect(name).toBe('baocut:take-session-link');
  const take = (id = sender.id, frame = mainFrame) =>
    handle({ sender: { id, mainFrame }, senderFrame: frame } as Electron.IpcMainInvokeEvent);
  return { events: app as EventEmitter, pending, show, take, send: sender.send };
}

it('holds the Windows launch URL for the app main frame and consumes it only once', () => {
  const { pending, take, show } = setup('C:\\Program Files\\BaoCut.exe', '--', 'baocut://sessions/conv_A');
  expect(show).not.toHaveBeenCalled();
  expect(pending()).toBe(true);
  expect(take(12)).toBeNull();
  expect(take(7, {})).toBeNull();
  expect(take()).toBe('conv_A');
  expect(pending()).toBe(false);
  expect(take()).toBeNull();
});

it('retains a macOS open-url before ready, then focuses the window for later links', () => {
  vi.mocked(app.isReady).mockReturnValue(false);
  const { events, pending, show, take, send } = setup();
  const event = { preventDefault: vi.fn() };
  events.emit('open-url', event, 'baocut://sessions/conv_1');
  expect(event.preventDefault).toHaveBeenCalledOnce();
  expect(pending()).toBe(true);
  expect(show).not.toHaveBeenCalled();
  vi.mocked(app.isReady).mockReturnValue(true);
  expect(take()).toBe('conv_1');
  events.emit('open-url', event, 'baocut://sessions/conv_2');
  events.emit('open-url', event, 'baocut://sessions/conv_3');
  events.emit('open-url', event, 'baocut://sessions/conv_4?send=x');
  expect(show).toHaveBeenCalledTimes(2);
  expect(send).toHaveBeenCalledWith('baocut:session-link');
  expect(take()).toBe('conv_3');
  expect(take()).toBeNull();
});

it('handles reordered second-instance arguments and keeps ordinary launches working', () => {
  const { events, show, take, send } = setup('BaoCut', '--url=baocut://sessions/conv_a');
  expect(take()).toBeNull();
  events.emit('second-instance', {}, ['BaoCut', 'baocut://sessions/conv_b', '--original-process-start-time=1']);
  expect(take()).toBe('conv_b');
  events.emit('second-instance', {}, ['BaoCut']);
  expect(show).toHaveBeenCalledTimes(2);
  expect(send).toHaveBeenCalledOnce();
  expect(take()).toBeNull();
});
