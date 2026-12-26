import type { BrowserWindow } from 'electron';
import type { RecordingPrompterState } from '@baocut/ui';
import { fitPrompter, placePrompter, withRoom, type Bounds } from './recording-rules.ts';

/*
 * 提词窗在主进程的部分（提词器设计 §2）：开没开、摆在哪、铺满与为菜单临时加高、什么时候建窗与关窗。
 * - 收起只是藏起来：页面留着念到哪，再打开时接着滚；启动器关了、录制也停了才真的关掉。
 * - 稿子、外观与「上次开没开」记在页面的本机存储里；这里只在启动后收一次（`seed`），之后以这里的为准。
 * 建窗与读屏幕由 recording-service.ts 给进来，所以能不带 Electron 单测。
 */

export interface PrompterWindowDeps {
  create(bounds: Bounds): BrowserWindow;
  /** 这块地方所在屏幕的工作区；null 时是鼠标所在的那块。 */
  areaOf(box: Bounds | null): Bounds;
  /** 页面备好了：不会被录进去了再显示（window-exclusion.ts）。 */
  whenKeptOut(show: () => void): void;
  /** 提词窗显示出来了、铺满变了：别的小窗该压在它上面的重新压上来。 */
  onRaise(): void;
}

export interface PrompterContext {
  /** 启动器开着，或在录制（含重新开始与丢弃后重开启动器之间的空当）。 */
  alive: boolean;
  /** 在选录制对象：铺满的先收回原来的大小，免得盖住要选的内容。 */
  picking: boolean;
}

export type PrompterCommand = NonNullable<RecordingPrompterState['command']>['key'];

export interface PrompterWindow {
  /** 此刻开着（占不占快捷键看它）。 */
  active(): boolean;
  seed(saved: { open: boolean; box: Bounds | null }): void;
  sync(context: PrompterContext): void;
  /** `focus`：用户在启动器里点开的，键盘给它；录制中打开的不抢焦点。 */
  setOpen(open: boolean, focus: boolean): void;
  /** 拖着走时原样跟着；松手（`final`）时收进屏幕，返回实际的位置。 */
  setBox(box: Bounds, final: boolean): Bounds;
  setFull(full: boolean): void;
  setRoom(height: number, up: boolean): void;
  command(key: PrompterCommand): void;
  view(): Pick<RecordingPrompterState, 'open' | 'full' | 'box' | 'command'>;
  window(): BrowserWindow | null;
}

export function createPrompterWindow(deps: PrompterWindowDeps): PrompterWindow {
  let win: BrowserWindow | null = null;
  let ready = false;
  let open = false;
  let box: Bounds | null = null;
  let full = false;
  let room: { height: number; up: boolean } | null = null;
  let command: RecordingPrompterState['command'] = null;
  let seq = 0;
  let focusNext = false;
  let context: PrompterContext = { alive: false, picking: false };

  const active = () => open && context.alive;
  /** 记着的位置收进它所在的屏幕；没记过时是缺省位置。 */
  const settle = (): Bounds => (box = placePrompter(box, deps.areaOf(box)));
  const target = (): Bounds => {
    const at = box ?? settle();
    return full && !context.picking ? deps.areaOf(at) : withRoom(at, room);
  };
  const apply = () => {
    if (!win) return;
    const next = target();
    const now = win.getBounds();
    if (now.x !== next.x || now.y !== next.y || now.width !== next.width || now.height !== next.height) win.setBounds(next);
  };
  const show = () => {
    if (!win || !ready || !active()) return;
    if (focusNext) {
      win.show();
      win.focus();
    } else if (!win.isVisible()) {
      win.showInactive();
    }
    focusNext = false;
    deps.onRaise();
  };
  const drop = () => {
    full = false;
    room = null;
    command = null;
    focusNext = false;
    const old = win;
    win = null;
    ready = false;
    if (old && !old.isDestroyed()) old.destroy();
  };

  const sync = (next: PrompterContext) => {
    context = next;
    if (!context.alive) return drop();
    if (!open) {
      if (win?.isVisible()) win.hide();
      return;
    }
    if (win) {
      if (!win.isVisible()) settle();
      apply();
      if (win.isVisible()) focusNext = false;
      else show();
      return;
    }
    settle();
    const made = deps.create(target());
    win = made;
    made.once('ready-to-show', () =>
      deps.whenKeptOut(() => {
        if (win !== made) return;
        ready = true;
        show();
      }),
    );
    made.once('closed', () => {
      if (win !== made) return;
      win = null;
      ready = false;
    });
  };

  return {
    active,
    seed(saved) {
      open = saved.open;
      box = saved.box;
    },
    sync,
    setOpen(next, focus) {
      open = next;
      room = null;
      focusNext = next && focus;
      sync(context);
    },
    setBox(next, final) {
      box = final ? fitPrompter(next, deps.areaOf(next)) : next;
      apply();
      return box;
    },
    setFull(next) {
      full = next;
      room = null;
      apply();
      deps.onRaise();
    },
    setRoom(height, up) {
      room = height > 0 ? { height, up } : null;
      apply();
    },
    command(key) {
      if (active()) command = { seq: ++seq, key };
    },
    view: () => ({ open, full, box: active() ? box : null, command }),
    window: () => win,
  };
}
