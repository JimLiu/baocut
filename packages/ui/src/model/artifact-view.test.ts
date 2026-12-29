import { describe, expect, it } from 'vitest';
import { canSwap, connectedKey, placeResumer, sameOrigin, viewLink } from './artifact-view.ts';

describe('作品标签跟着连接走', () => {
  const connections = [
    { id: 'c1', connected: true },
    { id: 'c2', connected: false },
  ];
  const now = { known: true, connections };

  it('开它的那条连接断着时等它接回来，不在了才是回不来；没拿到快照、没有视图的页面不算', () => {
    expect(viewLink({ view: 'v', connection: 'c1' }, now)).toBe('live');
    expect(viewLink({ view: 'v', connection: 'c2' }, now)).toBe('down');
    expect(viewLink({ view: 'v', connection: 'c0' }, now)).toBe('gone');
    expect(viewLink({ view: 'v', connection: 'c1' }, { known: true, connections: [] })).toBe('gone');
    expect(viewLink({ view: 'v', connection: 'c1' }, { known: false, connections: [] })).toBe('live');
    expect(viewLink({ view: '', connection: 'c0' }, now)).toBe('live');
    expect(viewLink({ view: 'v', connection: '' }, now)).toBe('live');
  });

  it('又连上一条时看得出来：只算连着的', () => {
    expect(connectedKey([])).toBe('');
    expect(connectedKey([{ id: 'c1', connected: false }])).toBe('');
    expect(connectedKey(connections)).toBe('c1');
    expect(connectedKey(connections.map((link) => ({ ...link, connected: true })))).toBe('c1,c2');
  });

  it('Runtime 重启过：只有存好了、断开后没碰过的页面才自己换', () => {
    const saved = { state: 'saved', leaveLosesWork: false } as const;
    expect(canSwap(saved, false, null)).toBe(true);
    expect(canSwap({ state: 'readonly', leaveLosesWork: false }, false, null)).toBe(true);
    expect(canSwap(saved, true, null)).toBe(false);
    expect(canSwap({ ...saved, leaveLosesWork: true }, false, null)).toBe(false);
    for (const state of ['saving', 'unsaved', 'reconnecting', 'waiting', null] as const) expect(canSwap({ state, leaveLosesWork: false }, false, null)).toBe(false);
    expect(canSwap(null, false, null)).toBe(false);
  });

  it('daemon 重启过、没接回来（onViewEnded）：没有没存的就换，没报过保存状态的也换；断开后碰过的不换', () => {
    const ended = { artifact: 'open-artifacts://artifact/a1', place: null, unsaved: false };
    expect(canSwap(null, false, ended)).toBe(true);
    expect(canSwap(null, true, ended)).toBe(false);
    expect(canSwap(null, false, { ...ended, unsaved: true })).toBe(false);
  });

  it('来源按协议、主机与端口比', () => {
    expect(sameOrigin('http://a.localhost:4801/x?oa_view=1', 'http://a.localhost:4801/y')).toBe(true);
    expect(sameOrigin('http://a.localhost:4801/x', 'http://a.localhost:4802/x')).toBe(false);
    expect(sameOrigin('http://a.localhost:4801/x', 'not a url')).toBe(false);
  });

  it('回到原来的位置：外壳好了发一次，页面第一次说话再发一次，之后不再拉回来', () => {
    const sent: string[] = [];
    const slides = placeResumer('#slide-~b', (place) => sent.push(place));
    slides.onReady();
    slides.onSaved(null);
    expect(sent).toEqual(['#slide-~b']);
    slides.onPlace('#slide-~a');
    expect(sent).toEqual(['#slide-~b', '#slide-~b']);
    slides.onSaved('saved');
    slides.onPlace('#slide-~c');
    slides.onReady();
    expect(sent).toHaveLength(2);
  });

  it('回到原来的位置：只报保存状态的也发；已经在那里、没有位置的不发', () => {
    const sent: string[] = [];
    const goto = (place: string) => void sent.push(place);
    placeResumer('#h2', goto).onSaved('readonly');
    expect(sent).toEqual(['#h2']);
    placeResumer('#h2', goto).onPlace('#h2');
    const none = placeResumer('', goto);
    none.onReady();
    none.onPlace('#a');
    none.onSaved('saved');
    expect(sent).toHaveLength(1);
  });
});
