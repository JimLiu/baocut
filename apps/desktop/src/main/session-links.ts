import { app, ipcMain, type BrowserWindow } from 'electron';
import { parseSessionDeepLink } from '@baocut/protocol';

function sessionFromArgs(argv: readonly string[]): string | null {
  for (const arg of argv) {
    const id = parseSessionDeepLink(arg);
    if (id) return id;
  }
  return null;
}

/** Keep the latest request until the main UI subscribes, even if macOS delivers it before ready. */
export function installSessionLinks(appContents: ReadonlySet<number>, showWindow: () => BrowserWindow, argv = process.argv) {
  let pending = sessionFromArgs(argv);
  function open(id: string) {
    pending = id;
    if (app.isReady()) showWindow().webContents.send('baocut:session-link');
  }

  app.on('open-url', (event, url) => {
    const id = parseSessionDeepLink(url);
    if (!id) return;
    event.preventDefault();
    open(id);
  });
  app.on('second-instance', (_event, args) => {
    const id = sessionFromArgs(args);
    if (id) open(id);
    else showWindow();
  });

  ipcMain.handle('baocut:take-session-link', (event) => {
    if (!appContents.has(event.sender.id) || event.senderFrame !== event.sender.mainFrame) return null;
    const id = pending;
    pending = null;
    return id;
  });
  return () => pending !== null;
}
