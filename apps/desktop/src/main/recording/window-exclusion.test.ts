import { describe, expect, it, vi } from 'vitest';
import { createWindowExclusion, windowIdOf } from './window-exclusion.ts';

/** 每次交名单都停着，由测试决定回什么。 */
function setup() {
  const sends: { ids: string[]; answer(applied: boolean): Promise<void>; fail(): Promise<void> }[] = [];
  const onChange = vi.fn();
  const x = createWindowExclusion({
    send: (ids) =>
      new Promise((resolve, reject) => {
        const settled = async (fn: () => void) => {
          fn();
          await new Promise((r) => setTimeout(r, 0));
        };
        sends.push({ ids, answer: (applied) => settled(() => resolve(applied)), fail: () => settled(() => reject(new Error('gone'))) });
      }),
    onChange,
    timeoutMs: 30,
  });
  return { x, sends, onChange };
}

const ON = { id: 'rec_1', on: true };

describe('按窗口排除的名单', () => {
  it('名单或录制的状态变了才交，窗口的次序不算', () => {
    const { x, sends } = setup();
    x.sync({ windowIds: ['7', '3'], recording: null });
    x.sync({ windowIds: ['3', '7'], recording: null });
    expect(sends.map((s) => s.ids)).toEqual([['3', '7']]);
    x.sync({ windowIds: ['3', '7'], recording: { id: 'rec_1', on: false } });
    x.sync({ windowIds: ['3', '7'], recording: ON });
    x.sync({ windowIds: ['3'], recording: ON });
    expect(sends).toHaveLength(4);
  });

  it('采集开始之后没有全部排除掉，才说会被录进去；录完就收回', async () => {
    const { x, sends, onChange } = setup();
    x.sync({ windowIds: ['3'], recording: { id: 'rec_1', on: false } });
    await sends[0]!.answer(false);
    expect(x.captured()).toBe(false);
    x.sync({ windowIds: ['3'], recording: ON });
    await sends[1]!.answer(false);
    expect(x.captured()).toBe(true);
    x.sync({ windowIds: ['3'], recording: null });
    expect(x.captured()).toBe(false);
    expect(onChange).toHaveBeenCalledTimes(2);
  });

  it('交不过去当作没有排除；晚到的旧回答不算', async () => {
    const { x, sends } = setup();
    x.sync({ windowIds: ['3'], recording: ON });
    x.sync({ windowIds: ['3', '7'], recording: ON });
    await sends[1]!.answer(true);
    await sends[0]!.answer(false);
    expect(x.captured()).toBe(false);
    x.sync({ windowIds: ['7'], recording: ON });
    await sends[2]!.fail();
    expect(x.captured()).toBe(true);
  });

  it('录制中登记好才显示，等不到也照样显示；没在录时马上显示', async () => {
    const { x, sends } = setup();
    const show = vi.fn();
    x.sync({ windowIds: ['3'], recording: null });
    x.whenKeptOut(show);
    expect(show).toHaveBeenCalledTimes(1);

    x.sync({ windowIds: ['3', '7'], recording: ON });
    x.whenKeptOut(show);
    expect(show).toHaveBeenCalledTimes(1);
    await sends[1]!.answer(true);
    expect(show).toHaveBeenCalledTimes(2);

    x.sync({ windowIds: ['3', '7', '9'], recording: ON });
    x.whenKeptOut(show);
    await new Promise((r) => setTimeout(r, 50));
    expect(show).toHaveBeenCalledTimes(3);
    await sends[2]!.answer(true);
    expect(show).toHaveBeenCalledTimes(3);
  });

  it('断线重连之后重新交一次', () => {
    const { x, sends } = setup();
    x.sync({ windowIds: ['3'], recording: null });
    x.reset();
    x.sync({ windowIds: ['3'], recording: null });
    expect(sends).toHaveLength(2);
  });
});

it('从 Electron 的来源 ID 里取窗口 ID', () => {
  expect(windowIdOf('window:4250:0')).toBe('4250');
  expect(windowIdOf('window:0:0')).toBeNull();
  expect(windowIdOf('screen:1:0')).toBeNull();
});
