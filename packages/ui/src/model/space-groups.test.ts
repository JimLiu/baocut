import { describe, expect, it } from 'vitest';
import type { SpaceEntry } from '@baocut/protocol';
import {
  assignTargets,
  buildTree,
  canAssign,
  cleanupOptions,
  cleanupPlan,
  countText,
  filterTree,
  findNode,
  flattenTree,
  groupKeys,
  memberCount,
  nodeStats,
  partitionTrash,
  selectState,
  selectStateAll,
  selectionOf,
  sortTree,
  spaceStorage,
  summaryText,
  toggleSelect,
  toggleSelectAll,
  trashBlock,
  videoContext,
  type GroupContext,
  type SpaceNode,
} from './space-groups.ts';
import { countByCategory, fromVideoId, looseEntries, viewEntries } from './space.ts';

const entry = (id: string, patch: Partial<SpaceEntry> = {}, user: Partial<SpaceEntry['user']> = {}): SpaceEntry => ({
  id,
  kind: 'export',
  name: id,
  fileName: `${id}.mp4`,
  source: { projectId: 'p1', conversationId: null },
  relPath: `${id}.mp4`,
  size: 100,
  lastActivityAt: '2026-12-01T00:00:00.000Z',
  status: null,
  ...patch,
  user: { favorite: false, displayName: null, trashedAt: null, ...user },
});
const video = (id: string, videoId: string, patch: Partial<SpaceEntry> = {}, user: Partial<SpaceEntry['user']> = {}) =>
  entry(id, { kind: 'video', ref: { videoId }, fileName: id, relPath: id, ...patch }, user);
const TRASHED = { trashedAt: '2026-12-02T00:00:00.000Z' };

const ctxOf = (entries: SpaceEntry[], patch: Partial<GroupContext> = {}): GroupContext => ({
  projects: [
    { id: 'p1', name: 'Promo' },
    { id: 'p2', name: 'Vlog' },
  ],
  conversations: [{ id: 'c1', title: 'Draft' }],
  folders: [{ id: 'f1', name: 'Archive' }],
  untitled: 'Untitled',
  ...videoContext(entries),
  ...patch,
});
const keys = (nodes: SpaceNode[]) => nodes.map((n) => n.key);

/** 一部视频（v1）带两个文件与一支短视频（v2，带一个文件）；项目里两个散文件；会话里一个文件；索引文件夹里两个文件。 */
function fixture() {
  return [
    video('interview', 'v1', { size: 1000, lastActivityAt: '2026-12-01T00:00:00.000Z' }),
    entry('final', { origin: { source: 'generated', videoId: 'v1' }, size: 300, lastActivityAt: '2026-12-03T00:00:00.000Z' }),
    entry('subs', { kind: 'subtitle', origin: { source: 'generated', videoId: 'v1' }, size: 10 }),
    video('short', 'v2', { origin: { source: 'derived', videoId: 'v1' }, size: 200 }),
    entry('short-final', { origin: { source: 'generated', videoId: 'v2' }, size: 50 }),
    entry('logo', { kind: 'image', size: 20 }),
    entry('music', { kind: 'audio', size: 40 }),
    entry('chat-img', { kind: 'image', source: { projectId: null, conversationId: 'c1' }, size: 5 }),
    entry('scan-a', { kind: 'document', source: { projectId: null, conversationId: null, folderId: 'f1' }, size: 9000 }),
    entry('scan-b', { kind: 'document', source: { projectId: null, conversationId: null, folderId: 'f1' }, size: 9000 }),
  ] as SpaceEntry[];
}

describe('分组成树', () => {
  it('视频收进它的文件与短视频；散文件按项目成堆；只有一个文件的不成堆；索引文件夹自成一堆', () => {
    const all = fixture();
    const tree = buildTree(all, ctxOf(all));
    expect(keys(tree)).toEqual(['interview', 'g:project:p1', 'chat-img', 'g:folder:f1']);
    const v1 = tree[0]!;
    expect(keys(v1.children)).toEqual(['final', 'subs', 'short']);
    expect(keys(findNode(tree, 'short')!.children)).toEqual(['short-final']);
    expect(tree[1]!.bucket).toMatchObject({ kind: 'project', id: 'p1', name: 'Promo' });
    expect(tree[3]!.bucket!.name).toContain('Archive');
    expect(countText(v1)).toBe('1 支短视频、3 个文件');
    expect(memberCount(v1)).toBe(4);
    expect(summaryText(v1)).toBe('短视频 1 · 成片 2 · 字幕 1');
    expect(nodeStats(v1)).toMatchObject({ videos: 2, files: 3, bytes: 1560, activity: '2026-12-03T00:00:00.000Z' });
  });

  it('归入视频的标记优先于 origin；模板不收；`shorts: false` 时短视频各占一行；`buckets: false` 时不成堆', () => {
    const all = [
      video('a', 'va'),
      video('b', 'vb'),
      entry('made-for-a', { origin: { source: 'generated', videoId: 'va' } }, { videoId: 'vb' }),
      entry('tpl', { kind: 'template', origin: { source: 'generated', videoId: 'va' } }),
      video('cut', 'vc', { origin: { source: 'derived', videoId: 'va' } }),
      entry('x', { kind: 'image' }),
      entry('y', { kind: 'image' }),
    ];
    const ctx = ctxOf(all);
    const tree = buildTree(all, ctx);
    expect(keys(findNode(tree, 'b')!.children)).toEqual(['made-for-a']);
    expect(keys(findNode(tree, 'a')!.children)).toEqual(['cut']);
    expect(keys(tree)).toContain('g:project:p1');
    expect(keys(buildTree(all, { ...ctx, shorts: false }))).toEqual(['a', 'b', 'cut', 'g:project:p1']);
    expect(keys(buildTree(all, { ...ctx, buckets: false }))).toEqual(['a', 'b', 'tpl', 'x', 'y']);
  });

  it('视频进了回收站：它的文件堆成「X 的文件」；视频还在、只是不在列表里时按项目成堆', () => {
    const all = [
      video('gone', 'vg', {}, TRASHED),
      entry('e1', { origin: { source: 'generated', videoId: 'vg' } }),
      entry('e2', { origin: { source: 'generated', videoId: 'vg' } }),
      video('other', 'vo', { source: { projectId: 'p2', conversationId: null } }),
      entry('e3', { origin: { source: 'generated', videoId: 'vo' } }),
      entry('e4', { kind: 'image' }),
    ];
    const ctx = ctxOf(all);
    const live = all.filter((e) => !e.user.trashedAt && e.source.projectId === 'p1');
    const tree = buildTree(live, ctx);
    expect(keys(tree)).toEqual(['g:video:vg', 'g:project:p1']);
    expect(tree[0]!.bucket).toMatchObject({ name: '「gone」的文件', desc: '视频在回收站里' });
    expect(keys(tree[1]!.children)).toEqual(['e3', 'e4']);
  });

  it('短视频的来源成环时都不挂，各占一行', () => {
    const all = [video('a', 'va', { origin: { source: 'derived', videoId: 'vb' } }), video('b', 'vb', { origin: { source: 'derived', videoId: 'va' } })];
    const tree = buildTree(all, ctxOf(all));
    expect(keys(tree)).toEqual(['a', 'b']);
    expect(tree.every((n) => n.children.length === 0)).toBe(true);
  });
});

describe('筛选、排序与摊平', () => {
  const all = fixture();
  const tree = buildTree(all, ctxOf(all));

  it('只靠组里的条目对上的组记 via、自动展开；视频组自己对上整组留下', () => {
    const hit = filterTree(tree, (e) => e.name === 'subs');
    expect(keys(hit)).toEqual(['interview']);
    expect(hit[0]!.via).toBe(true);
    expect(keys(hit[0]!.children)).toEqual(['subs']);
    expect(flattenTree(hit, new Set()).map((r) => [r.node.key, r.depth])).toEqual([
      ['interview', 0],
      ['subs', 1],
    ]);
    expect(filterTree(tree, (e) => e.name === 'interview')[0]!.children).toHaveLength(3);
  });

  it('按大小整组算、大的在前；组里短视频在前，「最近活动」时文件按成片、字幕的次序', () => {
    const sorted = sortTree(tree, 'size');
    expect(keys(sorted)).toEqual(['g:folder:f1', 'interview', 'g:project:p1', 'chat-img']);
    expect(keys(findNode(sortTree(tree, 'recent'), 'interview')!.children)).toEqual(['short', 'final', 'subs']);
  });

  it('展开状态：只摊开展开着的组；全部展开拿到所有有子节点的 key', () => {
    expect(flattenTree(tree, new Set()).map((r) => r.node.key)).toEqual(['interview', 'g:project:p1', 'chat-img', 'g:folder:f1']);
    expect(flattenTree(tree, new Set(['interview'])).map((r) => r.node.key)).toEqual([
      'interview',
      'final',
      'subs',
      'short',
      'g:project:p1',
      'chat-img',
      'g:folder:f1',
    ]);
    expect(groupKeys(tree)).toEqual(['interview', 'short', 'g:project:p1', 'g:folder:f1']);
  });
});

describe('选择', () => {
  const all = fixture();
  const tree = buildTree(all, ctxOf(all));
  const v1 = tree[0]!;

  it('勾一组就是勾它里面的全部；部分勾选是半选；再点一下全部取消', () => {
    let sel = toggleSelect(new Set(), v1);
    expect([...sel].sort()).toEqual(['final', 'interview', 'short', 'short-final', 'subs']);
    expect(selectState(v1, sel)).toBe('all');
    sel.delete('subs');
    expect(selectState(v1, sel)).toBe('some');
    expect(selectStateAll(tree, sel)).toBe('some');
    sel = toggleSelect(toggleSelect(sel, v1), v1);
    expect(selectState(v1, sel)).toBe('none');
    expect(selectStateAll(tree, toggleSelectAll(new Set(), tree))).toBe('all');
    expect(toggleSelectAll(toggleSelectAll(new Set(), tree), tree).size).toBe(0);
  });

  it('汇总：几部视频、几个文件、多大、只读几个、是不是都收藏了', () => {
    const s = selectionOf(new Set(['interview', 'final', 'scan-a', 'gone']), all);
    expect(s).toMatchObject({ videos: 1, files: 2, bytes: 10300, readOnly: 1, allFavorite: false });
  });
});

describe('移入回收站、清理与归入视频', () => {
  it('挡住的：索引文件夹只读、还在生成、失败的占位；回收站里的两边都不放', () => {
    const items = [
      entry('ok'),
      entry('ro', { source: { projectId: null, conversationId: null, folderId: 'f1' } }),
      entry('gen', { status: 'generating' }),
      entry('ph', { status: 'failed', ref: { jobId: 'j1' } }),
      entry('in-trash', {}, TRASHED),
    ];
    expect(items.map(trashBlock)).toEqual([null, 'read-only', 'generating', 'placeholder', null]);
    const { ok, blocked } = partitionTrash(items);
    expect(ok.map((e) => e.id)).toEqual(['ok']);
    expect(blocked.map((b) => b.entry.id)).toEqual(['ro', 'gen', 'ph']);
  });

  it('清理：文件按类型一行，短视频单独一行；只勾文件时留下视频', () => {
    const all = [...fixture(), entry('rendering', { origin: { source: 'generated', videoId: 'v1' }, status: 'generating' })];
    const v1 = buildTree(all, ctxOf(all))[0]!;
    const options = cleanupOptions(v1);
    expect(options.self?.id).toBe('interview');
    expect(options.kinds.map((k) => [k.kind, k.n])).toEqual([
      ['export', 2],
      ['subtitle', 1],
    ]);
    expect(options.shorts).toMatchObject({ n: 1, files: 1, bytes: 250 });
    const plan = cleanupPlan(v1, { self: false, kinds: new Set(['export', 'subtitle']), shorts: false });
    expect(plan).toMatchObject({ ids: ['final', 'subs'], videos: 0, files: 2, bytes: 310 });
    expect(plan.blocked.map((b) => b.entry.id)).toEqual(['rendering']);
    expect(cleanupPlan(v1, { self: true, kinds: new Set(), shorts: true }).ids).toEqual(['interview', 'short', 'short-final']);
  });

  it('归入视频：视频、模板、只读、回收站里、还在生成的不行；同一个项目的视频在前，现在所在的那部标出来', () => {
    expect(canAssign(entry('f'))).toBe(true);
    expect(canAssign(video('v', 'v'))).toBe(false);
    expect(canAssign(entry('t', { kind: 'template' }))).toBe(false);
    expect(canAssign(entry('g', { status: 'generating' }))).toBe(false);
    expect(canAssign(entry('r', {}, TRASHED))).toBe(false);
    const all = [
      video('far', 'vf', { source: { projectId: 'p2', conversationId: null }, lastActivityAt: '2026-12-05T00:00:00.000Z' }),
      video('near', 'vn'),
      video('binned', 'vx', {}, TRASHED),
      entry('file', {}, { videoId: 'vn' }),
    ];
    expect(assignTargets(all, ['file']).map((t) => [t.videoId, t.same, t.current])).toEqual([
      ['vn', true, true],
      ['vf', false, false],
    ]);
  });
});

describe('占用空间与未归入视频', () => {
  it('占用空间不算索引文件夹里的；回收站单算；最大的一组', () => {
    const all = [...fixture(), entry('old', {}, TRASHED)];
    expect(spaceStorage(all, ctxOf(all))).toEqual({ bytes: 1625, trashBytes: 100, biggest: { key: 'interview', name: 'interview', bytes: 1560 } });
  });

  it('归入视频的文件收进那部视频，不再算「未归入视频」；视频进了回收站，它的文件回到未归入', () => {
    const all = [video('a', 'va'), entry('f1', { kind: 'image' }), entry('f2', { kind: 'image' }, { videoId: 'va' }), entry('tpl', { kind: 'template' })];
    expect(fromVideoId(all[2]!)).toBe('va');
    expect(looseEntries(all).map((e) => e.id)).toEqual(['f1']);
    expect(countByCategory(all).loose).toBe(1);
    expect(viewEntries(all, { category: 'loose', projectId: null, search: '', sort: 'name' }).map((e) => e.id)).toEqual(['f1']);
    const binned = [video('a', 'va', {}, TRASHED), ...all.slice(1)];
    expect(looseEntries(binned).map((e) => e.id)).toEqual(['f1', 'f2']);
  });

  it('「不分组」时「全部」逐个列出；按大小排时大的在前、不知道大小的在后', () => {
    const all = [video('a', 'va', { size: 0 }), entry('big', { size: 900, origin: { source: 'generated', videoId: 'va' } }), entry('small', { size: 5 })];
    expect(viewEntries(all, { category: 'all', projectId: null, search: '', sort: 'size', fold: false }).map((e) => e.id)).toEqual(['big', 'small', 'a']);
  });
});
