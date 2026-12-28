import { describe, expect, it } from 'vitest';
import { canSwap, isStale, sameOrigin } from './artifact-view.ts';

describe('作品标签跟着连接走', () => {
  const live = { known: true, connections: ['c1', 'c2'] };

  it('开它的那次连接不在了就是断了；没拿到快照、没有视图的页面不算', () => {
    expect(isStale({ view: 'v', connection: 'c1' }, live)).toBe(false);
    expect(isStale({ view: 'v', connection: 'c2' }, live)).toBe(false);
    expect(isStale({ view: 'v', connection: 'c0' }, live)).toBe(true);
    expect(isStale({ view: 'v', connection: 'c1' }, { known: true, connections: [] })).toBe(true);
    expect(isStale({ view: 'v', connection: 'c1' }, { known: false, connections: [] })).toBe(false);
    expect(isStale({ view: '', connection: 'c0' }, live)).toBe(false);
    expect(isStale({ view: 'v', connection: '' }, live)).toBe(false);
  });

  it('只有存好了、断开后没碰过的页面才自己换', () => {
    const saved = { state: 'saved', leaveLosesWork: false };
    expect(canSwap(saved, false)).toBe(true);
    expect(canSwap({ state: 'readonly', leaveLosesWork: false }, false)).toBe(true);
    expect(canSwap(saved, true)).toBe(false);
    expect(canSwap({ ...saved, leaveLosesWork: true }, false)).toBe(false);
    for (const state of ['saving', 'unsaved', 'reconnecting', 'waiting', null]) expect(canSwap({ state, leaveLosesWork: false }, false)).toBe(false);
    expect(canSwap(null, false)).toBe(false);
  });

  it('来源按协议、主机与端口比', () => {
    expect(sameOrigin('http://a.localhost:4801/x?oa_view=1', 'http://a.localhost:4801/y')).toBe(true);
    expect(sameOrigin('http://a.localhost:4801/x', 'http://a.localhost:4802/x')).toBe(false);
    expect(sameOrigin('http://a.localhost:4801/x', 'not a url')).toBe(false);
  });
});
