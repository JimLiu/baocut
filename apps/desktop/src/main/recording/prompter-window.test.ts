import type { BrowserWindow } from 'electron';
import { describe, expect, it, vi } from 'vitest';
import { createPrompterWindow } from './prompter-window.ts';
import type { Bounds } from './recording-rules.ts';

const AREA: Bounds = { x: 0, y: 25, width: 1440, height: 875 };
const HOME: Bounds = { x: 400, y: 25, width: 640, height: 240 };

/** 假窗口：只有控制器用得到的那几样。 */
function fakeWindow(bounds: Bounds) {
  const once = new Map<string, () => void>();
  const win = {
    bounds: { ...bounds },
    visible: false,
    focused: false,
    destroyed: false,
    fire: (name: string) => once.get(name)?.(),
    once: (name: string, fn: () => void) => once.set(name, fn),
    getBounds: () => win.bounds,
    setBounds: (b: Bounds) => void (win.bounds = { ...b }),
    isVisible: () => win.visible,
    isDestroyed: () => win.destroyed,
    show: () => void (win.visible = true),
    showInactive: () => void (win.visible = true),
    focus: () => void (win.focused = true),
    hide: () => void (win.visible = false),
    destroy: () => {
      win.destroyed = true;
      win.visible = false;
      win.fire('closed');
    },
  };
  return win;
}

function setup(saved: { open: boolean; box: Bounds | null } = { open: false, box: null }) {
  const made: ReturnType<typeof fakeWindow>[] = [];
  const onRaise = vi.fn();
  const p = createPrompterWindow({
    create: (bounds) => {
      const win = fakeWindow(bounds);
      made.push(win);
      return win as unknown as BrowserWindow;
    },
    areaOf: () => AREA,
    whenKeptOut: (show) => show(),
    onRaise,
  });
  p.seed(saved);
  return { p, made, onRaise };
}
const LAUNCHER = { alive: true, picking: false };

describe('提词窗的开关', () => {
  it('上次开着时随启动器打开、不抢焦点；页面备好才显示', () => {
    const { p, made } = setup({ open: true, box: null });
    p.sync(LAUNCHER);
    expect(made).toHaveLength(1);
    expect(made[0]!.bounds).toEqual(HOME);
    expect(made[0]!.visible).toBe(false);
    made[0]!.fire('ready-to-show');
    expect(made[0]).toMatchObject({ visible: true, focused: false });
  });

  it('从启动器点开时键盘给它；没有启动器也没在录时只记住开着', () => {
    const { p, made } = setup();
    p.setOpen(true, true);
    expect(made).toHaveLength(0);
    expect(p.active()).toBe(false);
    p.setOpen(false, false);
    p.sync(LAUNCHER);
    expect(made).toHaveLength(0);
    p.setOpen(true, true);
    made[0]!.fire('ready-to-show');
    expect(made[0]).toMatchObject({ visible: true, focused: true });
  });

  it('收起只是藏起来，再打开还是那扇窗；录制结束才关掉，开没开留着', () => {
    const { p, made } = setup({ open: true, box: null });
    p.sync(LAUNCHER);
    made[0]!.fire('ready-to-show');
    p.setOpen(false, false);
    expect(made[0]).toMatchObject({ visible: false, destroyed: false });
    expect(p.view()).toMatchObject({ open: false, box: null });
    p.setOpen(true, false);
    expect(made).toHaveLength(1);
    expect(made[0]!.visible).toBe(true);
    p.setFull(true);
    p.sync({ alive: false, picking: false });
    expect(made[0]!.destroyed).toBe(true);
    expect(p.active()).toBe(false);
    expect(p.view()).toMatchObject({ open: true, full: false, box: null });
    p.sync(LAUNCHER);
    expect(made).toHaveLength(2);
  });

  it('页面还没备好就收起：备好后也不显示', () => {
    const { p, made } = setup({ open: true, box: null });
    p.sync(LAUNCHER);
    p.setOpen(false, false);
    made[0]!.fire('ready-to-show');
    expect(made[0]!.visible).toBe(false);
    p.setOpen(true, false);
    expect(made[0]!.visible).toBe(true);
  });

  it('窗自己没了（页面崩溃）时下次同步再建一扇', () => {
    const { p, made } = setup({ open: true, box: null });
    p.sync(LAUNCHER);
    made[0]!.fire('closed');
    p.sync(LAUNCHER);
    expect(made).toHaveLength(2);
  });
});

describe('提词窗的位置', () => {
  it('拖着走时原样跟着，松手时收进屏幕并回实际位置', () => {
    const { p, made } = setup({ open: true, box: null });
    p.sync(LAUNCHER);
    const away = { x: 1300, y: 700, width: 640, height: 240 };
    expect(p.setBox(away, false)).toEqual(away);
    expect(made[0]!.bounds).toEqual(away);
    expect(p.setBox(away, true)).toEqual({ x: 800, y: 660, width: 640, height: 240 });
    expect(made[0]!.bounds).toEqual({ x: 800, y: 660, width: 640, height: 240 });
    // 只剩一条边在屏幕上时也是推回来，不跳回缺省位置。
    expect(p.setBox({ x: 1430, y: 300, width: 640, height: 240 }, true)).toEqual({ x: 800, y: 300, width: 640, height: 240 });
  });

  it('铺满占整个工作区；选录制对象时先收回原来的大小', () => {
    const { p, made, onRaise } = setup({ open: true, box: null });
    p.sync(LAUNCHER);
    p.setFull(true);
    expect(onRaise).toHaveBeenCalled();
    expect(made[0]!.bounds).toEqual(AREA);
    expect(p.view()).toMatchObject({ full: true, box: HOME });
    p.sync({ alive: true, picking: true });
    expect(made[0]!.bounds).toEqual(HOME);
    p.sync({ alive: true, picking: false });
    expect(made[0]!.bounds).toEqual(AREA);
  });

  it('为菜单加高不改记住的位置，收回时回到原样', () => {
    const { p, made } = setup({ open: true, box: null });
    p.sync(LAUNCHER);
    p.setRoom(120, false);
    expect(made[0]!.bounds).toEqual({ ...HOME, height: 360 });
    expect(p.view().box).toEqual(HOME);
    p.setRoom(0, false);
    expect(made[0]!.bounds).toEqual(HOME);
  });
});

it('快捷键只在开着时送给它，每按一次换一个序号', () => {
  const { p } = setup({ open: true, box: null });
  p.command('toggle');
  expect(p.view().command).toBeNull();
  p.sync(LAUNCHER);
  p.command('next');
  p.command('next');
  expect(p.view().command).toEqual({ seq: 2, key: 'next' });
  p.setOpen(false, false);
  p.command('prev');
  expect(p.view().command).toEqual({ seq: 2, key: 'next' });
});
