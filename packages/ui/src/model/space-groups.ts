import { intlLocale, type Id, type SpaceEntry, type SpaceEntryKind } from '@baocut/protocol';
import { entryConversationId, isFailedPlaceholder, videoIdOf } from './space-actions.ts';
import { M as SPACE } from './space-copy.ts';
import { M } from './space-groups-copy.ts';
import { derivedFrom, entryProjectId, FILE_ORDER, KIND_LABEL, KIND_ORDER, ownerVideoId, type SpaceSort } from './space.ts';

/**
 * Space 按视频整理（产品设计 §4.3、§4.9；原型 model-space-groups.js）：纯函数，不碰界面。
 *
 * 一部视频是一组：视频本身、收进它的文件（它导出、生成的，与用户归入的）、从它切出的短视频（短视频也是一组，带着自己的文件）。
 * 没有收进视频的文件按来处成堆：视频进了回收站或不在了的那部视频的、某个索引文件夹里的、某个项目里的、某个会话里的、哪儿都不属于的。
 * 只有一个文件的堆不成堆，文件直接放在顶层。
 *
 * 这里算：分组成树、组的大小与最近活动、筛选（组或组里的条目对上都留下）、排序、按展开状态摊平成行、选择（勾一组就是勾它里面的
 * 全部条目，部分勾选是半选）、选择的汇总、能不能移入回收站、清理一组的计划、归入视频的候选、占用空间。
 */

export type SpaceBucketKind = 'folder' | 'video' | 'project' | 'conversation' | 'none';

/** 一堆没有收进视频的文件。名字、类型与说明按当前语言现取。 */
export interface SpaceBucket {
  kind: SpaceBucketKind;
  /** 索引文件夹、视频、项目或会话的 id；「未归类」为 null。 */
  id: string | null;
  readonly name: string;
  /** 「类型」一列写的。 */
  readonly type: string;
  /** 「来源」一列与一组的页头写的。 */
  readonly desc: string;
}

export interface SpaceNode {
  /** 视频组与单个条目是条目 id，一堆文件是 `g:` 加堆的键（`g:project:<id>`）。也是列表与网格里那一行的 key。 */
  key: string;
  type: 'video' | 'bucket' | 'entry';
  /** 视频组与单个条目的条目；一堆文件为 null。 */
  entry: SpaceEntry | null;
  bucket: SpaceBucket | null;
  /** 视频组里是短视频（视频组）与收进来的文件；一堆文件里是那些文件；单个条目为空。 */
  children: SpaceNode[];
  /** 只靠组里的条目对上筛选时为 true：列表据此自动展开，让人看见对上的是哪个。 */
  via?: boolean;
}

export interface GroupContext {
  projects: readonly { id: Id; name: string }[];
  conversations: readonly { id: Id; title: string }[];
  folders?: readonly { id: string; name: string }[];
  /** 全部条目里视频的名字（按 videoId，含回收站里的）：视频不在列表里时，一堆文件写是谁的。 */
  videoNames?: ReadonlyMap<Id, string>;
  /** 不在回收站里的视频（videoId）：文件的视频还在、只是不在这份列表里（筛了项目、在回收站里看）时不堆成「X 的文件」。 */
  liveVideos?: ReadonlySet<Id>;
  /** 回收站里的视频（videoId）。 */
  trashedVideos?: ReadonlySet<Id>;
  /** 会话没有标题、视频没有名字时写的。 */
  untitled: string;
  /** false：不成堆，散文件直接在顶层。 */
  buckets?: boolean;
  /** false：短视频不挂在父视频下（「视频」分类：每部视频一行）。 */
  shorts?: boolean;
}

/** 分组上下文里与视频有关的几项：按全部条目算（分组的列表往往只是其中一部分）。 */
export function videoContext(entries: readonly SpaceEntry[]): Pick<GroupContext, 'videoNames' | 'liveVideos' | 'trashedVideos'> {
  const videoNames = new Map<Id, string>();
  const liveVideos = new Set<Id>();
  const trashedVideos = new Set<Id>();
  for (const entry of entries) {
    const videoId = entry.kind === 'video' ? videoIdOf(entry) : null;
    if (!videoId) continue;
    if (entry.user.trashedAt) trashedVideos.add(videoId);
    else liveVideos.add(videoId);
    if (!entry.user.trashedAt || !videoNames.has(videoId)) videoNames.set(videoId, entry.name);
  }
  return { videoNames, liveVideos, trashedVideos };
}

const sizeOf = (entry: SpaceEntry) => (entry.size > 0 ? entry.size : 0);

/** 文件收进哪部视频（模板不收：它是拿去套别的视频的）。 */
const foldVideoId = (entry: SpaceEntry) => (entry.kind === 'template' ? null : ownerVideoId(entry));

/** 不在任何视频组里的文件归哪一堆。 */
function bucketKey(entry: SpaceEntry, hosts: ReadonlyMap<Id, SpaceNode>, ctx: GroupContext): string {
  if (entry.source.folderId) return `folder:${entry.source.folderId}`;
  // 视频进了回收站或不在了：它的文件还认这部视频，堆在一起（§4.9：删除视频不带走它导出的条目）
  const videoId = foldVideoId(entry);
  if (videoId && !hosts.has(videoId) && !ctx.liveVideos?.has(videoId)) return `video:${videoId}`;
  const projectId = entryProjectId(entry);
  if (projectId) return `project:${projectId}`;
  const conversationId = entryConversationId(entry);
  if (conversationId) return `conversation:${conversationId}`;
  return 'none';
}

function bucketOf(key: string, ctx: GroupContext): SpaceBucket {
  const colon = key.indexOf(':');
  const kind = (colon < 0 ? key : key.slice(0, colon)) as SpaceBucketKind;
  const id = colon < 0 ? null : key.slice(colon + 1);
  const B = () => M.bucket;
  const text = (name: () => string, type: () => string, desc: () => string): SpaceBucket => ({
    kind,
    id,
    get name() {
      return name();
    },
    get type() {
      return type();
    },
    get desc() {
      return desc();
    },
  });
  if (kind === 'folder') return text(() => SPACE.indexFolder(ctx.folders?.find((f) => f.id === id)?.name ?? null), () => B().folderType, () => B().folderDesc);
  if (kind === 'video') {
    return text(
      () => B().videoName(ctx.videoNames?.get(id!) ?? ctx.untitled),
      () => B().videoType,
      () => (ctx.trashedVideos?.has(id!) ? B().videoTrashed : B().videoGone),
    );
  }
  if (kind === 'project') return text(() => ctx.projects.find((p) => p.id === id)?.name ?? SPACE.removedProject, () => B().projectType, () => B().projectDesc);
  if (kind === 'conversation') {
    return text(() => SPACE.conversation(ctx.conversations.find((c) => c.id === id)?.title || ctx.untitled), () => B().conversationType, () => B().conversationDesc);
  }
  return text(() => B().noneName, () => B().noneType, () => B().noneDesc);
}

/**
 * 分组成树。`list`：同一层的条目（都在回收站里，或都不在；分类与项目筛选已经做过）。返回顶层节点：视频组、一堆文件、单个条目。
 * 同一个 videoId 有两处时（复制了视频目录）收进先列出的那个。
 */
export function buildTree(list: readonly SpaceEntry[], ctx: GroupContext): SpaceNode[] {
  const hosts = new Map<Id, SpaceNode>();
  for (const entry of list) {
    const videoId = entry.kind === 'video' ? videoIdOf(entry) : null;
    if (videoId && !hosts.has(videoId)) hosts.set(videoId, { key: entry.id, type: 'video', entry, bucket: null, children: [] });
  }
  /** 沿着父视频往上找，看会不会绕回 `self`（防短视频的来源成环）。 */
  const loops = (from: Id, self: Id | null) => {
    const seen = new Set<Id>();
    let cur: Id | null = from;
    while (cur && !seen.has(cur)) {
      if (cur === self) return true;
      seen.add(cur);
      const host: SpaceEntry | null | undefined = hosts.get(cur)?.entry;
      cur = host ? derivedFrom(host) : null;
    }
    return false;
  };
  const parentOf = (entry: SpaceEntry): Id | null => {
    if (entry.kind === 'video') {
      if (ctx.shorts === false) return null;
      const parent = derivedFrom(entry);
      const self = videoIdOf(entry);
      return parent && parent !== self && hosts.has(parent) && !loops(parent, self) ? parent : null;
    }
    const videoId = foldVideoId(entry);
    return videoId && hosts.has(videoId) ? videoId : null;
  };
  const top: SpaceNode[] = [];
  const buckets = new Map<string, SpaceNode[]>();
  for (const entry of list) {
    const videoId = entry.kind === 'video' ? videoIdOf(entry) : null;
    const host = videoId ? hosts.get(videoId) : undefined;
    const node: SpaceNode =
      host?.entry === entry ? host : { key: entry.id, type: entry.kind === 'video' ? 'video' : 'entry', entry, bucket: null, children: [] };
    const parent = parentOf(entry);
    if (parent) hosts.get(parent)!.children.push(node);
    else if (entry.kind === 'video' || ctx.buckets === false) top.push(node);
    else {
      const key = bucketKey(entry, hosts, ctx);
      buckets.set(key, [...(buckets.get(key) ?? []), node]);
    }
  }
  for (const [key, nodes] of buckets) {
    top.push(nodes.length === 1 ? nodes[0]! : { key: `g:${key}`, type: 'bucket', entry: null, bucket: bucketOf(key, ctx), children: nodes });
  }
  return top;
}

/** 有名下条目的视频组或一堆文件：菜单、勾选与清理按整组算。 */
export const isGroupNode = (node: SpaceNode) => node.type !== 'entry' && node.children.length > 0;

export const nodeName = (node: SpaceNode) => node.entry?.name ?? node.bucket?.name ?? '';

export interface NodeStats {
  /** 组里全部条目的 id（视频组含视频本身）。 */
  ids: Id[];
  entries: SpaceEntry[];
  videos: number;
  files: number;
  /** 占用空间：视频按 video.db 与托管素材算（`SpaceEntry.size`），链接在外的原始素材不算。 */
  bytes: number;
  /** 组里最近的一次活动、最新的创建与更新时间（ISO）；都不知道时 null。 */
  activity: string | null;
  created: string | null;
  updated: string | null;
  kinds: Partial<Record<SpaceEntryKind, number>>;
}

const later = (a: string | null, b: string | null | undefined) => (b && (!a || b > a) ? b : a);
const memo = new WeakMap<SpaceNode, NodeStats>();

/** 组的统计（按节点缓存）。 */
export function nodeStats(node: SpaceNode): NodeStats {
  const hit = memo.get(node);
  if (hit) return hit;
  const out: NodeStats = { ids: [], entries: [], videos: 0, files: 0, bytes: 0, activity: null, created: null, updated: null, kinds: {} };
  const walk = (n: SpaceNode) => {
    const entry = n.entry;
    if (entry) {
      out.ids.push(entry.id);
      out.entries.push(entry);
      if (entry.kind === 'video') out.videos++;
      else {
        out.files++;
        out.kinds[entry.kind] = (out.kinds[entry.kind] ?? 0) + 1;
      }
      out.bytes += sizeOf(entry);
      out.activity = later(out.activity, entry.lastActivityAt);
      out.created = later(out.created, entry.createdAt);
      out.updated = later(out.updated, entry.updatedAt);
    }
    n.children.forEach(walk);
  };
  walk(node);
  memo.set(node, out);
  return out;
}

/** 组里的短视频数（视频组不数自己）。 */
const shortsIn = (node: SpaceNode) => nodeStats(node).videos - (node.type === 'video' && node.entry ? 1 : 0);

/** 组里有几样（视频组不数视频本身），网格卡片上的按钮与菜单的说明用：「2 支短视频、6 个文件」。 */
export function countText(node: SpaceNode): string {
  const shorts = shortsIn(node);
  const files = nodeStats(node).files;
  return M.list([...(shorts > 0 ? [M.shorts(shorts)] : []), ...(files > 0 ? [M.files(files)] : [])]) || M.noFiles;
}

/** 组的明细（「短视频 2 · 成片 2 · 字幕 1」）：短视频单列在前，文件按分类侧栏的次序。 */
export function summaryText(node: SpaceNode): string {
  const shorts = shortsIn(node);
  const kinds = nodeStats(node).kinds;
  return [
    ...(shorts > 0 ? [M.shortsKind(shorts)] : []),
    ...KIND_ORDER.filter((kind) => kind !== 'video' && kinds[kind]).map((kind) => SPACE.kindCount(KIND_LABEL[kind], kinds[kind]!)),
  ].join(' · ');
}

/** 组里有几项（含短视频，视频组不数自己）。 */
export const memberCount = (node: SpaceNode) => nodeStats(node).ids.length - (node.type === 'video' && node.entry ? 1 : 0);

/** 组里有没有短视频（网格卡片据此写「N 项」而不是「N 个文件」）。 */
export const hasShorts = (node: SpaceNode) => shortsIn(node) > 0;

/**
 * 按条目筛树：`pred` 为真的留下。视频组自己对上就整组留下；只靠组里的条目对上的，留下对上的那几个并记 `via`。
 * 一堆文件里没有剩下的就去掉。
 */
export function filterTree(nodes: readonly SpaceNode[], pred: (entry: SpaceEntry) => boolean): SpaceNode[] {
  const out: SpaceNode[] = [];
  for (const node of nodes) {
    if (node.type === 'entry') {
      if (pred(node.entry!)) out.push(node);
      continue;
    }
    if (node.type === 'video' && pred(node.entry!)) {
      out.push(node);
      continue;
    }
    const children = filterTree(node.children, pred);
    if (children.length) out.push({ ...node, children, via: true });
  }
  return out;
}

const time = (iso: string | null | undefined) => {
  const t = iso ? Date.parse(iso) : NaN;
  return Number.isFinite(t) ? t : -Infinity;
};
const recentFirst = (a: SpaceNode, b: SpaceNode) => time(nodeStats(b).activity) - time(nodeStats(a).activity);
/** 「创建时间」「更新时间」：条目看自己的（视频组看视频本身），一堆文件看最新的那个。 */
const timeOf = (node: SpaceNode, sort: 'created' | 'updated') =>
  time(node.entry ? (sort === 'created' ? node.entry.createdAt : node.entry.updatedAt) : sort === 'created' ? nodeStats(node).created : nodeStats(node).updated);
const orderIn = (order: readonly SpaceEntryKind[], node: SpaceNode) => {
  const i = node.entry ? order.indexOf(node.entry.kind) : -1;
  return i < 0 ? order.length : i;
};

/**
 * 递归排序。顶层按所选的键；组里短视频在前、文件在后，「最近活动」时文件按成片 · 视频素材 · 字幕 … 的次序。同键保留原次序。
 * 「大小」按整组算，大的在前，不知道大小的放最后。
 */
export function sortTree(nodes: readonly SpaceNode[], sort: SpaceSort, nested = false): SpaceNode[] {
  const cmp = (a: SpaceNode, b: SpaceNode): number => {
    if (nested && (a.type === 'video') !== (b.type === 'video')) return a.type === 'video' ? -1 : 1;
    if (sort === 'name') return nodeName(a).localeCompare(nodeName(b), intlLocale()) || recentFirst(a, b);
    if (sort === 'kind') return orderIn(KIND_ORDER, a) - orderIn(KIND_ORDER, b) || recentFirst(a, b);
    if (sort === 'size') {
      const size = (n: SpaceNode) => nodeStats(n).bytes || -1;
      return size(b) - size(a) || recentFirst(a, b);
    }
    if (sort === 'created' || sort === 'updated') return timeOf(b, sort) - timeOf(a, sort) || 0;
    if (nested && a.type === 'entry' && b.type === 'entry') return orderIn(FILE_ORDER, a) - orderIn(FILE_ORDER, b) || recentFirst(a, b);
    return recentFirst(a, b);
  };
  return nodes
    .map((node, i) => ({ node, i }))
    .sort((a, b) => cmp(a.node, b.node) || a.i - b.i)
    .map(({ node }) => (node.children.length ? { ...node, children: sortTree(node.children, sort, true) } : node));
}

export interface SpaceTreeRow {
  node: SpaceNode;
  depth: number;
  /** 展开着（列表里画子行）。 */
  open: boolean;
  /** 有子节点（名称前有展开箭头）。 */
  has: boolean;
}

/** 按展开状态摊平成表格行。筛选只靠组里的条目对上的组（`via`）自动展开。 */
export function flattenTree(nodes: readonly SpaceNode[], expanded: ReadonlySet<string>, depth = 0): SpaceTreeRow[] {
  const out: SpaceTreeRow[] = [];
  for (const node of nodes) {
    const has = node.children.length > 0;
    const open = has && (!!node.via || expanded.has(node.key));
    out.push({ node, depth, open, has });
    if (open) out.push(...flattenTree(node.children, expanded, depth + 1));
  }
  return out;
}

/** 树里所有有子节点的 key（「全部展开」用）。 */
export function groupKeys(nodes: readonly SpaceNode[]): string[] {
  return nodes.flatMap((node) => (node.children.length ? [node.key, ...groupKeys(node.children)] : []));
}

/** 按 key 找节点（进入一组的页面、右键菜单用）。 */
export function findNode(nodes: readonly SpaceNode[], key: string): SpaceNode | null {
  for (const node of nodes) {
    if (node.key === key) return node;
    const hit = findNode(node.children, key);
    if (hit) return hit;
  }
  return null;
}

/*
 * 选择：存的是条目 id 的集合，组本身不进集合；组的勾选状态由它里面的条目算出来——全选中是勾、部分是半选、都没有是空。
 * 勾一组 = 选中它里面全部条目（视频组连同视频本身）；再点一下全部取消。
 */
export type SelectState = 'all' | 'some' | 'none';

export function selectState(node: SpaceNode, selected: ReadonlySet<Id>): SelectState {
  const ids = nodeStats(node).ids;
  const n = ids.filter((id) => selected.has(id)).length;
  return n === 0 ? 'none' : n === ids.length ? 'all' : 'some';
}

export function toggleSelect(selected: ReadonlySet<Id>, node: SpaceNode): Set<Id> {
  const next = new Set(selected);
  const all = selectState(node, selected) === 'all';
  for (const id of nodeStats(node).ids) {
    if (all) next.delete(id);
    else next.add(id);
  }
  return next;
}

/** 一列节点（当前列表的顶层）合起来的勾选状态，「全选」那一格用。 */
export function selectStateAll(nodes: readonly SpaceNode[], selected: ReadonlySet<Id>): SelectState {
  const states = nodes.map((node) => selectState(node, selected));
  if (!states.length || states.every((s) => s === 'none')) return 'none';
  return states.every((s) => s === 'all') ? 'all' : 'some';
}

export function toggleSelectAll(selected: ReadonlySet<Id>, nodes: readonly SpaceNode[]): Set<Id> {
  const next = new Set(selected);
  const all = selectStateAll(nodes, selected) === 'all';
  for (const node of nodes) {
    for (const id of nodeStats(node).ids) {
      if (all) next.delete(id);
      else next.add(id);
    }
  }
  return next;
}

export interface SpaceSelection {
  entries: SpaceEntry[];
  videos: number;
  files: number;
  bytes: number;
  /** 索引文件夹里的（只读）有几个。 */
  readOnly: number;
  /** 都收藏了（操作条写「取消收藏」）。 */
  allFavorite: boolean;
}

/** 选中的条目汇总；不在 `entries` 里的 id（已经不在 Space 里）不算。 */
export function selectionOf(selected: ReadonlySet<Id>, entries: readonly SpaceEntry[]): SpaceSelection {
  const picked = entries.filter((entry) => selected.has(entry.id));
  const videos = picked.filter((entry) => entry.kind === 'video').length;
  return {
    entries: picked,
    videos,
    files: picked.length - videos,
    bytes: picked.reduce((n, entry) => n + sizeOf(entry), 0),
    readOnly: picked.filter((entry) => !!entry.source.folderId).length,
    allFavorite: picked.length > 0 && picked.every((entry) => entry.user.favorite),
  };
}

/** 「2 部视频、14 个文件」。 */
export function countsText(counts: { videos: number; files: number }): string {
  return M.list([...(counts.videos ? [M.videos(counts.videos)] : []), ...(counts.files ? [M.files(counts.files)] : [])]);
}

/** 不能移入回收站的原因（§4.9）：索引文件夹里的只读；还在生成的等它完成；失败的占位只能清除。 */
export type TrashBlock = 'read-only' | 'generating' | 'placeholder';

export function trashBlock(entry: SpaceEntry): TrashBlock | null {
  if (entry.user.trashedAt) return null;
  if (entry.source.folderId) return 'read-only';
  if (entry.status === 'generating') return 'generating';
  if (isFailedPlaceholder(entry)) return 'placeholder';
  return null;
}

export function trashBlockText(block: TrashBlock): string {
  return block === 'read-only' ? M.block.readOnly : block === 'generating' ? M.block.generating : M.block.placeholder;
}

/** 能移入回收站的与不能的；已经在回收站里的两边都不放。 */
export function partitionTrash(entries: readonly SpaceEntry[]): { ok: SpaceEntry[]; blocked: { entry: SpaceEntry; block: TrashBlock }[] } {
  const ok: SpaceEntry[] = [];
  const blocked: { entry: SpaceEntry; block: TrashBlock }[] = [];
  for (const entry of entries) {
    const block = trashBlock(entry);
    if (block) blocked.push({ entry, block });
    else if (!entry.user.trashedAt) ok.push(entry);
  }
  return { ok, blocked };
}

export interface CleanupKind {
  kind: SpaceEntryKind;
  n: number;
  bytes: number;
  ids: Id[];
}

export interface CleanupOptions {
  /** 视频组的视频本身；一堆文件为 null。 */
  self: SpaceEntry | null;
  /** 组里直接的文件，按类型一行（不含短视频里的）。 */
  kinds: CleanupKind[];
  /** 切出的短视频连同它们的文件；没有时 null。 */
  shorts: { n: number; files: number; bytes: number; ids: Id[] } | null;
}

/** 清理一组的选项：文件按类型一行，短视频单独一行，视频本身另算。 */
export function cleanupOptions(node: SpaceNode): CleanupOptions {
  const direct = node.children.filter((c) => c.type === 'entry').map((c) => c.entry!);
  const order = [...FILE_ORDER, ...KIND_ORDER.filter((kind) => kind !== 'video' && !FILE_ORDER.includes(kind))];
  const kinds = order.flatMap((kind): CleanupKind[] => {
    const of = direct.filter((entry) => entry.kind === kind);
    return of.length ? [{ kind, n: of.length, bytes: of.reduce((n, e) => n + sizeOf(e), 0), ids: of.map((e) => e.id) }] : [];
  });
  const shortNodes = node.children.filter((c) => c.type !== 'entry');
  const shorts = shortNodes.length
    ? shortNodes.reduce(
        (acc, child) => {
          const s = nodeStats(child);
          return { n: acc.n + s.videos, files: acc.files + s.files, bytes: acc.bytes + s.bytes, ids: [...acc.ids, ...s.ids] };
        },
        { n: 0, files: 0, bytes: 0, ids: [] as Id[] },
      )
    : null;
  return { self: node.type === 'video' ? node.entry : null, kinds, shorts };
}

export interface CleanupChoice {
  self: boolean;
  kinds: ReadonlySet<SpaceEntryKind>;
  shorts: boolean;
}

export interface CleanupPlan {
  /** 要移入回收站的；挡住的不在里面。 */
  ids: Id[];
  blocked: { entry: SpaceEntry; block: TrashBlock }[];
  videos: number;
  files: number;
  bytes: number;
}

export function cleanupPlan(node: SpaceNode, choice: CleanupChoice): CleanupPlan {
  const options = cleanupOptions(node);
  const byId = new Map(nodeStats(node).entries.map((entry) => [entry.id, entry]));
  const ids = [
    ...(options.self && choice.self ? [options.self.id] : []),
    ...options.kinds.flatMap((k) => (choice.kinds.has(k.kind) ? k.ids : [])),
    ...(options.shorts && choice.shorts ? options.shorts.ids : []),
  ];
  const { ok, blocked } = partitionTrash(ids.flatMap((id) => byId.get(id) ?? []));
  const videos = ok.filter((entry) => entry.kind === 'video').length;
  return { ids: ok.map((entry) => entry.id), blocked, videos, files: ok.length - videos, bytes: ok.reduce((n, e) => n + sizeOf(e), 0) };
}

/**
 * 能不能归入视频（§4.9「归入视频」：只是 Space 的整理标记，文件不动）：视频本身、模板、索引文件夹里的、回收站里的、
 * 还在生成的与失败的占位都不行。
 */
export function canAssign(entry: SpaceEntry): boolean {
  return (
    entry.kind !== 'video' &&
    entry.kind !== 'template' &&
    !entry.source.folderId &&
    !entry.user.trashedAt &&
    entry.status !== 'generating' &&
    !isFailedPlaceholder(entry)
  );
}

export interface AssignTarget {
  entry: SpaceEntry;
  videoId: Id;
  /** 和选中的文件在同一个项目里。 */
  same: boolean;
  /** 选中的文件现在都收在这部视频里。 */
  current: boolean;
}

/** 归入视频的候选：不在回收站、不在索引文件夹里、知道 videoId 的视频；选中文件所在项目里的在前，其余按最近活动。 */
export function assignTargets(entries: readonly SpaceEntry[], ids: readonly Id[]): AssignTarget[] {
  const pick = new Set(ids);
  const picked = entries.filter((entry) => pick.has(entry.id));
  const projects = new Set(picked.map(entryProjectId).filter((id): id is Id => !!id));
  const owners = new Set(picked.map(ownerVideoId));
  const seen = new Set<Id>();
  return entries
    .flatMap((entry, i): (AssignTarget & { i: number })[] => {
      const videoId = entry.kind === 'video' && !entry.user.trashedAt && !entry.source.folderId ? videoIdOf(entry) : null;
      if (!videoId || seen.has(videoId)) return [];
      seen.add(videoId);
      const projectId = entryProjectId(entry);
      return [{ entry, videoId, i, same: !!projectId && projects.has(projectId), current: owners.size === 1 && owners.has(videoId) }];
    })
    .sort((a, b) => Number(b.same) - Number(a.same) || b.entry.lastActivityAt.localeCompare(a.entry.lastActivityAt) || a.i - b.i)
    .map(({ i: _i, ...target }) => target);
}

export interface SpaceStorage {
  /** 不在回收站里的条目占的空间。 */
  bytes: number;
  /** 回收站里的占的（永久删除后释放）。 */
  trashBytes: number;
  /** 最大的一组（视频组或一堆文件）；没有占空间的组时 null。 */
  biggest: { key: string; name: string; bytes: number } | null;
}

/** 侧栏底部的占用概况。索引文件夹里的不算：那些文件不归 BaoCut 管，这里也删不了。 */
export function spaceStorage(entries: readonly SpaceEntry[], ctx: GroupContext): SpaceStorage {
  const live = entries.filter((entry) => !entry.user.trashedAt && !entry.source.folderId);
  let biggest: SpaceStorage['biggest'] = null;
  for (const node of buildTree(live, ctx)) {
    const bytes = nodeStats(node).bytes;
    if (bytes > 0 && (!biggest || bytes > biggest.bytes)) biggest = { key: node.key, name: nodeName(node), bytes };
  }
  return {
    bytes: live.reduce((n, entry) => n + sizeOf(entry), 0),
    trashBytes: entries.filter((entry) => entry.user.trashedAt && !entry.source.folderId).reduce((n, entry) => n + sizeOf(entry), 0),
    biggest,
  };
}
