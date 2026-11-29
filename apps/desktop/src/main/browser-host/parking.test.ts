import { describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({ BaseWindow: class {} }));

const { ParkingLot, PARKING_SIZE, parkingWindowOptions } = await import('./parking.ts');

function fakeWindow() {
  const children = new Set<unknown>();
  let destroyed = false;
  return {
    children,
    contentView: { addChildView: (v: unknown) => children.add(v), removeChildView: (v: unknown) => children.delete(v) },
    isDestroyed: () => destroyed,
    destroy: () => {
      destroyed = true;
    },
  };
}

function fakeView() {
  return { bounds: null as unknown, visible: false, setBounds(b: unknown) { this.bounds = b; }, setVisible(v: boolean) { this.visible = v; } };
}

describe('ParkingLot', () => {
  it('without a window factory (the windowless browser host) never creates a window and only sizes the views', () => {
    const lot = new ParkingLot(null);
    const a = fakeView();
    expect(lot.park(a as never)).toBe(true);
    expect(a.bounds).toEqual({ x: 0, y: 0, ...PARKING_SIZE });
    expect(a.visible).toBe(true);
    expect(lot.alive).toBe(false);
    expect(lot.has(a as never)).toBe(true);
    lot.release(a as never);
    expect(lot.size).toBe(0);
    lot.dispose();
    expect(lot.park(a as never)).toBe(false);
  });

  it('creates the window on first use, stacks views in it, and destroys it when empty', () => {
    const windows: ReturnType<typeof fakeWindow>[] = [];
    const lot = new ParkingLot(() => {
      const w = fakeWindow();
      windows.push(w);
      return w;
    });
    expect(lot.alive).toBe(false);
    const a = fakeView();
    const b = fakeView();
    expect(lot.park(a as never)).toBe(true);
    expect(lot.park(b as never)).toBe(true);
    expect(windows).toHaveLength(1);
    expect(windows[0]!.children.size).toBe(2);
    expect(a.bounds).toEqual({ x: 0, y: 0, ...PARKING_SIZE });
    expect(a.visible).toBe(true);
    expect(lot.isParkingWindow(windows[0])).toBe(true);
    lot.release(a as never);
    expect(lot.alive).toBe(true);
    lot.release(b as never);
    expect(lot.alive).toBe(false);
    expect(windows[0]!.isDestroyed()).toBe(true);
    lot.park(a as never);
    expect(windows).toHaveLength(2);
  });

  it('stops creating windows once disposed', () => {
    const lot = new ParkingLot(fakeWindow);
    lot.park(fakeView() as never);
    lot.dispose();
    expect(lot.alive).toBe(false);
    expect(lot.park(fakeView() as never)).toBe(false);
    expect(lot.alive).toBe(false);
  });

  it('uses a non-activating panel on macOS only', () => {
    expect(parkingWindowOptions('darwin')).toMatchObject({ type: 'panel', focusable: false, transparent: true, skipTaskbar: true, show: false });
    expect(parkingWindowOptions('win32').type).toBeUndefined();
    expect(parkingWindowOptions('linux')).toMatchObject({ focusable: false, skipTaskbar: true });
  });
});
