import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ListenHeard, ListenModel, ListenState } from '@baocut/protocol';
import { createPrompterListening, type ListeningContext, type PrompterListening } from './prompter-listening.ts';

const BUNDLE = 'qwen3-asr-0.6b@mlx-4bit';
const READY: ListenModel = { bundleId: BUNDLE, state: 'ready', languages: ['zh', 'en'], bytes: null, progress: null };
const ON: ListeningContext = { connected: true, alive: true, recordingId: null, finishing: false };
const settled = () => new Promise((resolve) => setTimeout(resolve, 0));

/** Runtime 那边的回答都由测试给；`calls` 是发出去的请求。 */
function setup() {
  const world = {
    model: READY,
    state: 'loading' as ListenState,
    heard: null as ListenHeard | null,
    installs: null as Error | null,
    calls: [] as string[],
    bundle: null as ((bundle: { bundleId: string }) => void) | null,
  };
  const onChange = vi.fn();
  const x = createPrompterListening({
    model: async () => (world.calls.push('model'), world.model),
    start: async (language) => (world.calls.push(`start ${language}`), world.state),
    push: async (pcm, at) => (world.calls.push(`push ${pcm} ${at}`), { state: world.state, heard: world.heard }),
    stop: async () => void world.calls.push('stop'),
    install: async (bundleId, bytes) => {
      world.calls.push(`install ${bundleId} ${bytes}`);
      if (world.installs) throw world.installs;
    },
    watchModels: (onBundle) => {
      world.bundle = onBundle;
      return () => (world.bundle = null);
    },
    onChange,
    beatMs: 5,
  });
  running.push(x);
  /** 打开提词窗、说要听，等第一次回答。 */
  const open = async (state: ListenState = 'ready') => {
    world.state = state;
    x.sync(ON);
    await settled();
    x.listen(true, 'zh');
    await settled();
  };
  return { x, world, onChange, open };
}

const running: PrompterListening[] = [];
afterEach(() => running.splice(0).forEach((x) => x.dispose()));

describe('提词窗的跟随语音（主进程）', () => {
  it('提词窗开着才问模型；没连上说用不了，还没问到时不说', async () => {
    const { x, world } = setup();
    expect(x.view()).toMatchObject({ model: 'offline' });
    x.sync({ ...ON, alive: false });
    await settled();
    expect(x.view()).toBeNull();
    expect(world.calls).toEqual([]);
    x.sync(ON);
    await settled();
    expect(x.view()).toEqual({ model: 'ready', languages: ['zh', 'en'], bytes: null, progress: null });
    x.sync({ ...ON, alive: false });
    expect(world.bundle).toBeNull();
    x.sync({ ...ON, connected: false });
    expect(x.view()).toMatchObject({ model: 'offline' });
  });

  it('说要听才开始，一直说着还在听；不听了、收尾、关掉、断线都停下', async () => {
    const { x, world, open } = setup();
    await open();
    expect(world.calls).toEqual(['model', 'start zh']);
    await vi.waitFor(() => expect(world.calls.filter((c) => c === 'start zh').length).toBeGreaterThan(2));
    const stops = () => world.calls.filter((c) => c === 'stop').length;
    x.listen(false, null);
    expect(stops()).toBe(1);
    const sent = world.calls.length;
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(world.calls).toHaveLength(sent);
    x.listen(true, 'zh');
    x.sync({ ...ON, recordingId: 'rec_1', finishing: true });
    expect(stops()).toBe(2);
    x.sync(ON);
    x.sync({ ...ON, alive: false });
    expect(stops()).toBe(3);
    // 断线时对方已经停了，不用再说。
    x.sync(ON);
    await settled();
    x.listen(true, 'zh');
    x.sync({ ...ON, connected: false });
    expect(stops()).toBe(3);
    // 连回来：提词窗还在说要听，接着听。
    world.calls.length = 0;
    x.sync(ON);
    await settled();
    expect(world.calls).toEqual(['model', 'start zh']);
  });

  it('转交声音，带回听到的文字；没在听时不转', async () => {
    const { x, world, open } = setup();
    const pcm = new Uint8Array([9, 1, 0, 255, 255, 9]).subarray(1, 5);
    expect(await x.push(pcm, 100)).toBeNull();
    await open();
    world.heard = { text: 'hello', at: 100 };
    expect(await x.push(pcm, 100)).toEqual({ text: 'hello', at: 100 });
    expect(world.calls.at(-1)).toBe(`push ${Buffer.from([1, 0, 255, 255]).toString('base64')} 100`);
    // 停下之后才回来的不作数。
    const late = x.push(pcm, 200);
    x.listen(false, null);
    expect(await late).toBeNull();
  });

  it('换语言马上告诉对方，不用重来', async () => {
    const { x, world, open } = setup();
    await open();
    world.calls.length = 0;
    x.listen(true, 'en');
    x.listen(true, 'en');
    expect(world.calls).toEqual(['start en']);
  });

  it('模型正忙：说出来，空出来自动接上', async () => {
    const { x, world, open, onChange } = setup();
    await open('busy');
    expect(x.view()).toMatchObject({ model: 'busy' });
    onChange.mockClear();
    world.state = 'loading';
    await vi.waitFor(() => expect(x.view()).toMatchObject({ model: 'ready' }));
    expect(onChange).toHaveBeenCalled();
  });

  it('太慢与出错：这次录制不再试；录完或关掉提词窗才再来', async () => {
    const { x, world, open } = setup();
    await open();
    world.state = 'slow';
    await x.push(new Uint8Array(2), 1);
    expect(x.view()).toMatchObject({ model: 'slow' });
    expect(world.calls.at(-1)).toBe('stop');
    world.calls.length = 0;
    x.listen(false, null);
    // 试讲时就跟不上的，开始录也不再试。
    x.sync({ ...ON, recordingId: 'rec_1' });
    x.listen(true, 'zh');
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(world.calls).toEqual([]);
    expect(x.view()).toMatchObject({ model: 'slow' });
    world.state = 'failed';
    x.sync(ON);
    await vi.waitFor(() => expect(x.view()).toMatchObject({ model: 'failed' }));
    x.sync({ ...ON, alive: false });
    x.sync(ON);
    await settled();
    expect(x.view()).toMatchObject({ model: 'ready' });
  });

  it('没装：按写着的大小下载，下载中有进度，装好自动接上', async () => {
    const { x, world } = setup();
    world.model = { ...READY, state: 'missing', bytes: 700 };
    x.sync(ON);
    await settled();
    x.listen(true, null);
    expect(x.view()).toMatchObject({ model: 'missing', bytes: 700 });
    world.model = { ...READY, state: 'downloading', bytes: 700, progress: 0 };
    await x.download();
    expect(world.calls).toEqual(['model', `install ${BUNDLE} 700`, 'model']);
    world.model = { ...world.model, progress: 0.5 };
    world.bundle!({ bundleId: 'other' });
    world.bundle!({ bundleId: BUNDLE });
    world.bundle!({ bundleId: BUNDLE });
    await settled();
    expect(x.view()).toMatchObject({ model: 'downloading', progress: 0.5 });
    expect(world.calls.filter((c) => c === 'model')).toHaveLength(4);
    world.model = READY;
    world.bundle!({ bundleId: BUNDLE });
    await settled();
    expect(world.calls.at(-1)).toBe('start null');
    expect(x.view()).toMatchObject({ model: 'ready' });
  });

  it('下载不了：把原因抛出来，重新问一次大小', async () => {
    const { x, world } = setup();
    world.model = { ...READY, state: 'missing', bytes: null };
    x.sync(ON);
    await settled();
    world.installs = new Error('strictly offline');
    world.model = { ...READY, state: 'missing', bytes: 800 };
    await expect(x.download()).rejects.toThrow('strictly offline');
    expect(world.calls).toEqual(['model', `install ${BUNDLE} null`, 'model']);
    expect(x.view()).toMatchObject({ bytes: 800 });
  });
});
