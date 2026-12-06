import { useEffect, useMemo, useRef, useState, type ComponentType, type KeyboardEvent } from 'react';
import type { FileTarget, Id, SpaceEntry, SpaceEntryKind } from '@baocut/protocol';
import {
  ActionButton,
  Breadcrumb,
  Breadcrumbs,
  Button,
  Content,
  Heading,
  IllustratedMessage,
  Menu,
  MenuItem,
  MenuTrigger,
  Picker,
  PickerItem,
  ProgressCircle,
  SearchField,
  SegmentedControl,
  SegmentedControlItem,
  SideNav,
  SideNavHeader,
  SideNavItem,
  SideNavItemContent,
  SideNavItemLink,
  SideNavSection,
  Text,
  ToastQueue,
  Tooltip,
  TooltipTrigger,
} from '@react-spectrum/s2';
import AppsAll from '@react-spectrum/s2/icons/AppsAll';
import Delete from '@react-spectrum/s2/icons/Delete';
import FolderMoveTo from '@react-spectrum/s2/icons/FolderMoveTo';
import Refresh from '@react-spectrum/s2/icons/Refresh';
import Star from '@react-spectrum/s2/icons/Star';
import ViewGrid from '@react-spectrum/s2/icons/ViewGrid';
import ViewList from '@react-spectrum/s2/icons/ViewList';
import { style } from '@react-spectrum/s2/style' with { type: 'macro' };
import { untitled } from '../../copy.ts';
import { mediaKindOf } from '../../model/new-flow.ts';
import { madeShorts } from '../../model/shorts-result.ts';
import {
  editBlock,
  entryConversationId,
  entryJobId,
  inIndexFolder,
  isFailedPlaceholder,
  packageScope,
  placeKindOf,
  relatedEntries,
  videoIdOf,
  videoNameOf,
} from '../../model/space-actions.ts';
import {
  buildTree,
  canAssign,
  countsText,
  filterTree,
  findNode,
  flattenTree,
  groupKeys,
  nodeName,
  nodeStats,
  selectionOf,
  selectState,
  sortTree,
  toggleSelect,
  toggleSelectAll,
  videoContext,
  type CleanupPlan,
  type GroupContext,
  type SpaceNode,
  type SpaceTreeRow,
} from '../../model/space-groups.ts';
import {
  countByCategory,
  derivedCount,
  derivedFrom,
  entryPath,
  entryProjectId,
  filesOf,
  formatBytes,
  hostIds,
  hostVideoOf,
  inCategory,
  looseEntries,
  ownerVideoId,
  parentVideoOf,
  videoTargetOf,
  projectOptions,
  SPACE_CATEGORIES,
  SPACE_SORTS,
  SPACE_STATUS_FILTERS,
  sourceLabel,
  videoNamesOf,
  viewEntries,
  visibleCategories,
  type SpaceCategory,
  type SpaceSort,
  type SpaceStatusFilter,
} from '../../model/space.ts';
import { useRuntime } from '../../runtime/context.tsx';
import { useEntryIndex } from '../../state/space-index-store.ts';
import { useSettings } from '../../state/settings-store.ts';
import { useSaveSettings } from '../settings/save-settings.ts';
import { M as SEMANTIC } from '../../model/semantic-copy.ts';
import { useConnection } from '../../state/connection-store.ts';
import { useDirectory } from '../../state/directory-store.ts';
import { hrefFor, useShell } from '../../state/shell-store.ts';
import { useSpace } from '../../state/space-store.ts';
import { takeSpaceFocus, useSpaceFocus } from '../../state/space-focus-store.ts';
import { EditorWorkspace } from '../editor/editor-workspace.tsx';
import { VideoQuickChat } from '../editor/video-quick-chat.tsx';
import { openHome } from '../start/open-home.ts';
import { PageSidebar, SidebarNote, SidebarTitle, sidebarBody } from '../page-sidebar.tsx';
import { useNarrow } from '../use-narrow.ts';
import { useNow } from '../use-now.ts';
import { SpaceVideoInfo } from '../video-info-dialog.tsx';
import { SPACE_COPY as COPY } from './space-copy.ts';
import { SpaceDialogs, type SpaceDialogState } from './space-dialogs.tsx';
import { BUCKET_ICON, KIND_ICON, primaryAction, SpaceGrid, SpaceTable, type EntryAction, type NodeAction } from './space-list.tsx';
import { failed, NewMenu, openPackageAs } from './space-new-menu.tsx';
import { NodeMenu } from './space-node-menu.tsx';
import { SpaceActionBar, SpaceGroupHeader, SpaceScanNotice, SpaceSelectBar, SpaceStorageBlock, type BulkAction } from './space-organize.tsx';
import { AssignDialog, CleanupDialog, PurgeManyDialog } from './space-organize-dialogs.tsx';
import { ORGANIZE as O } from './space-organize-copy.ts';
import { SpaceSearchHits } from './space-search-hits.tsx';
import { useSpaceBulk } from './use-space-bulk.ts';
import { useEntryTools } from '../tools/use-entry-tools.ts';
import { useTranscribedEntries } from '../tools/use-candidates.ts';
import { useVideoTools } from '../tools/use-video-tools.ts';
import { failedTranscribeJob, spaceTranscribeAction, transcribeState, type SpaceTranscribeAction } from '../../model/tool-targets.ts';
import { useJobs } from '../../state/jobs-store.ts';
import { useIndexFolders } from '../../state/semantic-store.ts';
import { SpaceViewer, type ViewerActions } from './space-viewer.tsx';
import { useRelatedVideos } from './use-related-videos.ts';

const page = style({ display: 'flex', flexGrow: 1, minHeight: 0, minWidth: 0 });
const navRow = style({ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, width: 'full' });
const navCount = style({ font: 'ui-xs', color: 'gray-600' });

/** Space 的内容区（产品设计 §4 用户修订）：两边留 40，内容区窄于 440 时收到 24。 */
const main = style({ display: 'flex', flexDirection: 'column', flexGrow: 1, minWidth: 0, minHeight: 0 });
const bar = style({
  display: 'grid',
  gridTemplateColumns: { default: ['minmax(0, 1fr)', 'auto'], isStacked: ['minmax(0, 1fr)'] },
  alignItems: 'center',
  gap: 24,
  flexShrink: 0,
  paddingTop: { default: 32, isTight: 24 },
  paddingX: { default: 40, isTight: 24 },
  paddingBottom: 24,
});
const title = style({
  display: 'flex',
  alignItems: 'baseline',
  gap: 8,
  minWidth: 0,
  margin: 0,
  fontSize: '[22px]',
  fontWeight: 'bold',
  color: 'gray-900',
});
const titleCount = style({ font: 'ui', color: 'gray-600', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' });
const barActions = style({ display: 'flex', alignItems: 'center', gap: 12, minWidth: 0 });
const search = style({ width: { default: 280, isStacked: 'auto' }, flexGrow: { default: 0, isStacked: 1 }, minWidth: 0 });
const tools = style({
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'space-between',
  flexWrap: 'wrap',
  gap: 16,
  flexShrink: 0,
  paddingX: { default: 40, isTight: 24 },
  paddingBottom: 16,
});
const filters = style({ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, flexGrow: 1, minWidth: 0 });
const picker = style({ width: 140, maxWidth: 'full' });
const viewTools = style({ display: 'flex', alignItems: 'center', gap: 8 });
/** 按来源筛选时的那一条：「从「X」切出的短视频」加清除。 */
const fromChip = style({ display: 'flex', alignItems: 'center', gap: 8, font: 'ui', color: 'gray-800' });
const notes = style({ display: 'flex', flexDirection: 'column', gap: 8, paddingX: { default: 40, isTight: 24 }, paddingBottom: 16 });
/** 内容命中下面那一块的小标题「名称与文件」（同原型 `space__sub`）。 */
const namesHead = style({ font: 'title-sm', marginY: 0, paddingX: { default: 40, isTight: 24 } });
/** 名称与文件没对上时那一行：上面已有内容命中，不用大号空态。空态容器是居中的竖排 flex，用 `marginBottom: auto` 顶到上面；网格两边少留了卡片间距，这里补上才和小标题对齐。 */
const namesNone = style({
  font: 'body-sm',
  color: 'gray-700',
  marginTop: 0,
  marginBottom: 'auto',
  paddingY: 4,
  paddingX: { isGrid: 12 },
  alignSelf: 'start',
});
/** CardView 在两端也留一份卡片间距（约 12）：网格少留这么多，卡片才和标题对齐。操作条压在它的底部（`position: relative`）。 */
const list = style({
  position: 'relative',
  display: 'flex',
  flexDirection: 'column',
  flexGrow: 1,
  minHeight: 0,
  paddingTop: 8,
  paddingX: { default: 40, isGrid: 28, isTight: { default: 24, isGrid: 12 } },
  paddingBottom: 24,
});

const MINE_ICON: Partial<Record<SpaceCategory, ComponentType>> = { all: AppsAll, favorite: Star, loose: FolderMoveTo, trash: Delete };

/** 分组要的上下文（项目、会话、索引文件夹的名字，视频的名字与在不在）：页面与侧栏的「占用空间」共用。 */
function useGroupContext(entries: readonly SpaceEntry[]): GroupContext {
  const projects = useDirectory((s) => s.projects);
  const conversations = useDirectory((s) => s.conversations);
  const folders = useIndexFolders(entries.some(inIndexFolder));
  return useMemo(
    () => ({ projects, conversations, folders, untitled: untitled(), ...videoContext(entries) }),
    [projects, conversations, folders, entries],
  );
}

/**
 * Space（产品设计 §4）：所有项目里的视频、素材与产物的视图。0.2 列出项目目录与临时会话目录里的文件；
 * 文件仍在各自的目录里，这里只加收藏、回收站、归入视频这类标记。缺省按视频分组（§4.3）：一部视频连同它的文件与短视频是一组。
 */
export function SpacePage({
  category,
  projectId,
  video,
  from = null,
  group = null,
}: {
  category: SpaceCategory;
  projectId: Id | null;
  video: FileTarget | null;
  /** 只看从这部视频派生的视频（`viewEntries` 的 `from`）。 */
  from?: Id | null;
  /** 进了某一组（`SpaceNode.key`）：页头换成这一组，列表是组里的条目。 */
  group?: string | null;
}) {
  return (
    <div className={page}>
      <SpaceSidebar category={category} projectId={projectId} group={group} />
      {video ? <SpaceVideo video={video} /> : <SpaceMain category={category} projectId={projectId} from={from} group={group} />}
    </div>
  );
}

/** Space 的页面侧栏；侧栏浮出（shell-peek.tsx）时按浮出区域的路由传 category 与 projectId。底部是占用空间（§4.3）。 */
export function SpaceSidebar({ category, projectId, group = null }: { category: SpaceCategory; projectId: Id | null; group?: string | null }) {
  const entries = useSpace((s) => s.entries);
  const counts = useMemo(() => countByCategory(entries), [entries]);
  const ctx = useGroupContext(entries);
  const { go, setSpaceSort } = useShell.getState();
  const categories = visibleCategories(counts);
  const item = (key: SpaceCategory, label: string) => {
    const Icon = MINE_ICON[key] ?? KIND_ICON[key as SpaceEntryKind];
    const href = hrefFor({ tab: 'space', category: key, projectId });
    return (
      <SideNavItem key={key} id={key} textValue={label} href={href} data-bc-row="">
        <SideNavItemContent>
          <SideNavItemLink>
            <Icon />
            <Text>
              <span className={navRow}>
                <span>{label}</span>
                <span className={navCount}>{counts[key]}</span>
              </span>
            </Text>
          </SideNavItemLink>
        </SideNavItemContent>
      </SideNavItem>
    );
  };
  return (
    <PageSidebar label={COPY.sidebarLabel}>
      <SidebarTitle>Space</SidebarTitle>
      <div className={`${sidebarBody} bc-scroll`}>
        <SideNav aria-label={COPY.sidebarLabel} selectedRoute={hrefFor({ tab: 'space', category, projectId })}>
          <SideNavSection id="kinds">
            <SideNavHeader>{COPY.kindsHeader}</SideNavHeader>
            {categories.filter((c) => c.group === 'kinds').map((c) => item(c.key, c.label))}
          </SideNavSection>
          <SideNavSection id="mine">
            <SideNavHeader>{COPY.mineHeader}</SideNavHeader>
            {categories.filter((c) => c.group === 'mine').map((c) => item(c.key, c.label))}
          </SideNavSection>
        </SideNav>
      </div>
      <SpaceStorageBlock
        entries={entries}
        ctx={ctx}
        onGroup={(key) => go({ tab: 'space', category: 'all', projectId: null, group: key })}
        onTrash={() => go({ tab: 'space', category: 'trash', projectId: null })}
        onSortSize={() => {
          setSpaceSort('size');
          if (category === 'trash' || group) go({ tab: 'space', category: category === 'trash' ? 'all' : category, projectId });
        }}
      />
      <SidebarNote>{COPY.sidebarNote}</SidebarNote>
    </PageSidebar>
  );
}

/** 列表里逐个列出（不分组、按来源筛选、文件类型分类）时，每一条是一个节点。 */
const entryNode = (entry: SpaceEntry): SpaceNode => ({ key: entry.id, type: entry.kind === 'video' ? 'video' : 'entry', entry, bucket: null, children: [] });

const NO_SELECTION: ReadonlySet<Id> = new Set();

function SpaceMain({ category, projectId, from, group }: { category: SpaceCategory; projectId: Id | null; from: Id | null; group: string | null }) {
  const runtime = useRuntime();
  const { ready, scanning, entries, issues } = useSpace();
  const projects = useDirectory((s) => s.projects);
  const conversations = useDirectory((s) => s.conversations);
  const connected = useConnection((s) => s.state.status === 'connected');
  const view = useShell((s) => s.spaceView);
  const sort = useShell((s) => s.spaceSort);
  const grouping = useShell((s) => s.spaceGroup);
  const { replace, go, setSpaceView, setSpaceSort, setSpaceGroup, openVideo } = useShell.getState();
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState<SpaceStatusFilter>('any');
  const [viewingId, setViewingId] = useState<Id | null>(null);
  const [infoId, setInfoId] = useState<Id | null>(null);
  const [dialog, setDialog] = useState<SpaceDialogState | null>(null);
  const [rebuilding, setRebuilding] = useState(false);
  // 选择存条目 id（组不进集合，勾选状态由组里的条目算）；列表里展开的组；整理的三个对话框。
  const [selected, setSelected] = useState<ReadonlySet<Id>>(NO_SELECTION);
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set());
  const [cleanup, setCleanup] = useState<SpaceNode | null>(null);
  const [assignIds, setAssignIds] = useState<Id[] | null>(null);
  const [purgeAsk, setPurgeAsk] = useState<{ ids: Id[]; all?: boolean } | null>(null);
  const bulk = useSpaceBulk();
  // 从工具结果、任务详情的「在 Space 中查看」来：条目到了就打开它的查看器。
  const focus = useSpaceFocus((s) => s.focus);
  useEffect(() => {
    const id = takeSpaceFocus((id) => entries.some((e) => e.id === id));
    if (id) setViewingId(id);
  }, [focus, entries]);
  const now = useNow(60_000);
  const ref = useRef<HTMLDivElement>(null);
  // 窄于 900 时标题与搜索上下排；窄于 600 时一组的页头封面在上、文字在下（同原型 space.css）；窄于 440 时两边的留白收到 24。
  const isStacked = useNarrow(ref, 900);
  const isNarrow = useNarrow(ref, 600);
  const isTight = useNarrow(ref, 440);

  const ctx = useGroupContext(entries);
  const folders = useIndexFolders(entries.some(inIndexFolder));
  const dirs = { projects, conversations, folders };

  /*
   * 三种列法（§4.3）：一组的页面（组里的条目）；分组的树（「全部」「未归入视频」「回收站」按视频分组时，「视频」分类总是——
   * 每部视频一行，文件收在下面）；逐个列出（不分组、按来源筛选、其余分类）。
   */
  const trash = category === 'trash';
  const groupable = (category === 'all' || category === 'loose' || trash) && !from && !group;
  const grouped = groupable && grouping !== 'none';
  const treeMode = !from && (!!group || category === 'video' || grouped);

  /** 这一类、这个项目里的条目（还没搜索、没按状态筛），分组成树。 */
  const fullTree = useMemo(() => {
    if (!treeMode) return null;
    let list: SpaceEntry[];
    if (category === 'loose') list = looseEntries(entries);
    else if (category === 'video') {
      const hosts = hostIds(entries);
      list = entries.filter((e) => {
        if (e.user.trashedAt) return false;
        if (e.kind === 'video') return true;
        const owner = e.kind === 'template' ? null : ownerVideoId(e);
        return !!owner && hosts.has(owner);
      });
    } else list = entries.filter((e) => inCategory(e, category));
    if (projectId !== null) {
      list = list.filter((e) => {
        const project = entryProjectId(e);
        return projectId === 'none' ? project === null : project === projectId;
      });
    }
    return buildTree(list, category === 'video' ? { ...ctx, shorts: false } : ctx);
  }, [treeMode, entries, category, projectId, ctx]);
  const groupNode = group && fullTree ? findNode(fullTree, group) : null;
  // 进的这一组不在了（整组移入回收站、全部归入了别的视频）：回到分类。
  useEffect(() => {
    if (ready && group && fullTree && !groupNode) replace({ tab: 'space', category, projectId });
  }, [ready, group, fullTree, groupNode, category, projectId, replace]);

  const pred = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q && status === 'any') return null;
    return (entry: SpaceEntry) =>
      (!q || entry.name.toLowerCase().includes(q) || entry.relPath.toLowerCase().includes(q)) &&
      (status === 'any' || (status === 'none' ? entry.status === null : entry.status === status));
  }, [query, status]);
  const nodes = useMemo((): SpaceNode[] => {
    if (group) return groupNode ? sortTree(pred ? filterTree(groupNode.children, pred) : groupNode.children, sort, true) : [];
    if (fullTree) return sortTree(pred ? filterTree(fullTree, pred) : fullTree, sort);
    // 「全部」不分组时逐个列出；按来源筛选时短视频照旧带着自己的文件。
    const fold = category === 'all' && !from ? false : undefined;
    return viewEntries(entries, { category, projectId, search: query, sort, status, from, fold }).map(entryNode);
  }, [group, groupNode, fullTree, pred, sort, entries, category, projectId, query, status, from]);
  const nested = treeMode && view === 'list';
  const rows = useMemo(
    (): SpaceTreeRow[] => (nested ? flattenTree(nodes, expanded) : nodes.map((node) => ({ node, depth: 0, open: false, has: false }))),
    [nested, nodes, expanded],
  );
  const visible = useMemo(() => rows.flatMap((r) => (r.node.entry ? [r.node.entry] : [])), [rows]);

  // 换分类、筛选、进出一组时清掉选择：操作条只对看得见的条目生效。
  useEffect(() => setSelected(NO_SELECTION), [category, projectId, query, status, from, group, grouped]);
  const clearSelection = () => setSelected(NO_SELECTION);

  /**
   * 标题后面的计数：分组时「N 部视频、M 个文件 · 大小」，逐个列时条数与大小。大小不算索引文件夹里的文件（那是用户自己的文件，
   * 不占 BaoCut 的空间），和侧栏「占用空间」对得上；进了一组时照实写这一组。
   */
  const meta = useMemo(() => {
    let videos = 0;
    let files = 0;
    let bytes = 0;
    for (const node of nodes) {
      const stats = nodeStats(node);
      videos += stats.videos;
      files += stats.files;
      for (const entry of stats.entries) if (entry.size > 0 && (group || !entry.source.folderId)) bytes += entry.size;
    }
    const size = bytes > 0 ? formatBytes(bytes) : '';
    if (!treeMode) return [String(nodes.length), size].filter(Boolean).join(' · ');
    return [countsText({ videos, files }), size].filter(Boolean).join(' · ') || '0';
  }, [nodes, treeMode, group]);
  const expandable = nested ? groupKeys(nodes) : [];
  const allOpen = expandable.length > 0 && expandable.every((key) => expanded.has(key));

  // 父视频卡片 / 行上的「N 支短视频」。
  const shorts = useMemo(() => {
    const counts = new Map<Id, number>();
    for (const entry of entries) {
      const parent = entry.user.trashedAt ? null : derivedFrom(entry);
      if (parent) counts.set(parent, (counts.get(parent) ?? 0) + 1);
    }
    return counts;
  }, [entries]);
  const showShorts = (entry: SpaceEntry) => {
    const videoId = videoIdOf(entry);
    if (!videoId) return;
    setViewingId(null);
    go({ tab: 'space', category: 'all', projectId: null, from: videoId });
  };
  const options = useMemo(() => projectOptions(entries, projects), [entries, projects]);
  const videoNames = useMemo(() => videoNamesOf(entries), [entries]);
  const importable = useMemo(() => projects.filter((p) => !p.archived), [projects]);
  const label = SPACE_CATEGORIES.find((c) => c.key === category)?.label ?? COPY.all;
  const viewing = viewingId ? (entries.find((e) => e.id === viewingId) ?? null) : null;
  // 语义索引的标志与动作（检索规格 §9.1）：Web 只看标志，改索引在桌面端（同设置 › 语义索引）。
  const index = useEntryIndex(visible, entries, viewing);
  const indexActions = runtime.host.platform !== 'web';
  const saveSettings = useSaveSettings();
  const info = infoId ? (entries.find((e) => e.id === infoId) ?? null) : null;
  // 视频的查看框列出名下的文件，文件的查看框能回到所属的视频（§4.3）：从哪个分类、哪里打开都一样，所以按全部条目算。
  const viewingFiles = useMemo(() => (viewing?.kind === 'video' ? filesOf(entries, viewing.id) : []), [entries, viewing]);
  const viewingHost = useMemo(() => (viewing ? hostVideoOf(entries, viewing) : null), [entries, viewing]);
  // 视频的查看框列出它切出的短视频，短视频的查看框能回到父视频（§4.5）。
  const viewingShorts = useMemo(() => {
    const videoId = viewing?.kind === 'video' ? videoIdOf(viewing) : null;
    return videoId ? madeShorts(entries, videoId) : [];
  }, [entries, viewing]);
  const viewingParent = useMemo(() => (viewing ? parentVideoOf(entries, viewing) : null), [entries, viewing]);
  const viewingTools = useEntryTools(viewing);
  // 讲相近内容的视频（创作辅助集成设计 §2.4）：打开视频的查看框时才算。
  const viewingRelated = useRelatedVideos(viewing, entries);
  const viewingConversationId = viewing ? entryConversationId(viewing) : null;
  const viewingConversation = viewingConversationId ? conversations.find((c) => c.id === viewingConversationId) : undefined;
  const filtered = query.trim() !== '' || projectId !== null || status !== 'any' || !!from;
  const fromName = from ? (videoNames.get(from) ?? untitled()) : null;
  // 内容命中只在视频与「全部」里找（架构设计 §5.11：内容索引只建在视频上）；一组的页面里不找。
  const searchContent = query.trim() !== '' && (category === 'all' || category === 'video') && !group;

  const sourceOf = (entry: SpaceEntry) => sourceLabel(entry, dirs, untitled(), videoNames);
  const canReveal = (entry: SpaceEntry) => entryPath(entry, dirs) !== null;

  const reveal = (entry: SpaceEntry) => {
    const path = entryPath(entry, dirs);
    if (path) void runtime.host.revealPath(path);
    else ToastQueue.neutral(COPY.revealUnavailable, { timeout: 4000 });
  };

  const setTrashed = (entry: SpaceEntry, trashed: boolean) => runtime.updateSpaceEntry(entry.id, { trashed });

  // 带「撤销」的提示不会自己消失（S2 有动作的 Toast 不计时）；条目从回收站恢复后收起它，免得留一个过时的撤销。
  const undoToasts = useRef(new Map<Id, () => void>());
  const closeUndo = (id: Id) => {
    undoToasts.current.get(id)?.();
    undoToasts.current.delete(id);
  };

  const trashNow = (entry: SpaceEntry) =>
    setTrashed(entry, true)
      .then(() => {
        closeUndo(entry.id);
        const close = ToastQueue.neutral(COPY.trashed(entry.name), {
          timeout: 5000,
          actionLabel: COPY.undo,
          onAction: () => void setTrashed(entry, false).catch(failed(COPY.undo)),
          onClose: () => undoToasts.current.delete(entry.id),
          shouldCloseOnAction: true,
        });
        undoToasts.current.set(entry.id, close);
      })
      .catch(failed(COPY.trash));

  /** 删除视频（产品设计 §4.9）：由它导出、生成的条目不随视频删除；有这样的条目时先列出来确认。 */
  const trash1 = (entry: SpaceEntry) => {
    const videoId = entry.kind === 'video' ? videoIdOf(entry) : null;
    const related = videoId ? relatedEntries(entries, videoId) : [];
    const kids = videoId ? derivedCount(entries, videoId) : 0;
    if (related.length || kids) {
      setViewingId(null);
      setDialog({ kind: 'trash-video', entry, related, shorts: kids });
    } else void trashNow(entry);
  };

  const restore = (entry: SpaceEntry) =>
    setTrashed(entry, false)
      .then(() => {
        closeUndo(entry.id);
        ToastQueue.positive(COPY.restored(entry.name), { timeout: 4000 });
      })
      .catch(failed(COPY.restore));

  /** 彻底删除与清除失败的占位（架构设计 §5.5）：仍被引用时 Runtime 什么也不删，列出谁在用。 */
  const purgeNow = (entry: SpaceEntry) => {
    const clearing = isFailedPlaceholder(entry);
    runtime
      .purgeSpaceEntry(entry.id)
      .then((result) => {
        if (result.status === 'blocked') {
          setViewingId(null);
          setDialog({ kind: 'blocked', entry, references: result.references });
          return;
        }
        setViewingId((id) => (id === entry.id ? null : id));
        closeUndo(entry.id);
        ToastQueue.positive(clearing ? COPY.cleared(entry.name) : COPY.purged(entry.name), { timeout: 4000 });
      })
      .catch(failed(clearing ? COPY.clear : COPY.purge));
  };

  /**
   * 在会话中继续（架构设计 §5.7）：Runtime 只建会话（或回到条目原来的会话）并附上引用，不启动任务；
   * 引用随用户下一次发送一起交给智能体。
   */
  const continueIn = (entry: SpaceEntry) => {
    runtime
      .continueSpaceEntry(entry.id)
      .then(({ conversation, created }) => {
        setViewingId(null);
        go({ tab: 'home', conversationId: conversation.id, projectId: null });
        ToastQueue.positive(COPY.continued(created, entry.name, conversation.title || untitled()), { timeout: 6000 });
      })
      .catch(failed(COPY.continue));
  };

  /** 打开 `space.openForEdit` 给的视频条目：Space 里有它时按来源目录打开（与列表一致），否则按条目 id。 */
  const openEntry = (target: { entryId: Id }) => {
    const known = entries.find((e) => e.id === target.entryId);
    setViewingId(null);
    openVideo(known && known.kind === 'video' ? videoTargetOf(known) : target);
  };

  /**
   * 二次编辑（产品设计 §4.6；架构设计 §5.7「从成片回到视频」）：去哪里由 `space.openForEdit` 回答。
   * 回到来源视频：来源已经改过时先说明差异；以它为素材新建视频：新建空视频再导入这个文件放上主序列。
   */
  const edit = async (entry: SpaceEntry) => {
    let result;
    try {
      result = await runtime.openSpaceEntryForEdit(entry.id);
    } catch (error) {
      failed(COPY.openForEdit)(error as Error);
      return;
    }
    if (result.mode === 'video') return openEntry(result.target);
    if (result.mode === 'source-video') {
      const target = result.target;
      if (!target) return void ToastQueue.neutral(COPY.sourceGone, { timeout: 5000 });
      if (result.changed) {
        setViewingId(null);
        setDialog({ kind: 'source-changed', entry, result: { ...result, target } });
        return;
      }
      return openEntry(target);
    }
    const path = entryPath(entry, dirs);
    const conversationId = entry.source.conversationId;
    const scope = result.projectId ? { projectId: result.projectId } : conversationId ? { conversationId } : null;
    if (!path || !scope) {
      ToastQueue.neutral(editBlock(entry, null) ?? COPY.sourceGone, { timeout: 5000 });
      return;
    }
    // 视频与音频（有项目时）到那个项目的起始页，挂成交给 Agent 的素材，在输入框里说怎么处理（原型 space-viewer.jsx `newProject({entry: 'media', file})`）。
    if (result.projectId && mediaKindOf(path) !== 'other') {
      setViewingId(null);
      openHome(result.projectId, { materials: [path] });
      return;
    }
    const name = videoNameOf(path);
    try {
      const { target, importError } = await runtime.createVideoFromFile(scope, path, placeKindOf(entry.fileName) ?? 'video', name);
      setViewingId(null);
      openVideo(target);
      if (importError) ToastQueue.negative(COPY.createdEmpty(importError), { timeout: 8000 });
      else ToastQueue.positive(COPY.createdFromFile(name), { timeout: 4000 });
    } catch (error) {
      failed(COPY.newVideo)(error as Error);
    }
  };

  const rename = async (entry: SpaceEntry, name: string | null) => {
    await runtime.renameSpaceEntry(entry.id, name);
    ToastQueue.positive(COPY.renamed, { timeout: 3000 });
  };

  // 视频条目的转录动作（§4.4）：有没有文稿读候选，转录中 / 排队 / 上次失败从 `jobs` 推。
  const transcribed = useTranscribedEntries();
  const jobs = useJobs((s) => s.jobs);
  const transcribeAction = (entry: SpaceEntry): SpaceTranscribeAction | null => {
    if (entry.kind !== 'video' || entry.user.trashedAt || entry.status === 'generating' || entry.status === 'failed') return null;
    return spaceTranscribeAction(transcribeState(videoIdOf(entry), jobs), transcribed(entry.id), entry.status === 'missing');
  };
  /** 进转录工具页、预选这部视频；「重试转录…」带上失败的那次（预填参数、说明原因）。 */
  const openTranscribe = (entry: SpaceEntry) => {
    const failedJob = transcribeAction(entry) === 'retry' ? failedTranscribeJob(videoIdOf(entry), jobs) : null;
    const tools = useVideoTools.getState();
    tools.setPreset({ tool: 'transcribe', entryId: entry.id, ...(failedJob ? { retryJobId: failedJob.jobId } : {}) });
    tools.setView('transcribe', null);
    go({ tab: 'tools', tool: 'transcribe' });
  };

  /** 重新索引：丢掉这部视频的索引，排到队首重建；画面开着就两路一起（检索规格 §9.1、§13.2）。 */
  const reindex = (entry: SpaceEntry) => {
    const videoId = videoIdOf(entry);
    if (!videoId) return;
    const status = index.status;
    const visual = status?.channels.visual.enabled === true && status.channels.visual.available;
    runtime.client
      .request('space.indexBuild', { videoIds: [videoId], rebuild: true, channels: visual ? ['text', 'visual'] : ['text'] })
      .then(() => {
        ToastQueue.neutral(status?.paused ? SEMANTIC.spaceIndex.reindexedPaused(entry.name) : SEMANTIC.spaceIndex.reindexed(entry.name), {
          timeout: 5000,
        });
        index.refresh();
      })
      .catch((error: Error) => ToastQueue.negative(SEMANTIC.spaceIndex.actionFailed(error.message), { timeout: 6000 }));
  };
  /** 单个视频设为不索引或恢复（`semantic.excludedVideos`）：不索引带撤销；在写时读最新的设置，免得盖掉别处的改动。 */
  const setExcluded = async (entry: SpaceEntry, excluded: boolean): Promise<void> => {
    const videoId = videoIdOf(entry);
    if (!videoId) return;
    const current = useSettings.getState().snapshot?.settings['semantic.excludedVideos'] ?? [];
    const next = excluded ? [...new Set([...current, videoId])] : current.filter((id) => id !== videoId);
    if (!(await saveSettings({ 'semantic.excludedVideos': next }))) return;
    index.refresh();
    if (!excluded) return void ToastQueue.positive(SEMANTIC.spaceIndex.includedToast(entry.name), { timeout: 4000 });
    ToastQueue.neutral(SEMANTIC.spaceIndex.excludedToast(entry.name), {
      timeout: 6000,
      actionLabel: SEMANTIC.spaceIndex.undo,
      onAction: () => void setExcluded(entry, false),
      shouldCloseOnAction: true,
    });
  };

  const onAction = (action: EntryAction, entry: SpaceEntry) => {
    if (action === 'open') {
      openVideo(videoTargetOf(entry));
    } else if (action === 'transcribe') openTranscribe(entry);
    else if (action === 'view') setViewingId(entry.id);
    else if (action === 'info') setInfoId(entry.id);
    else if (action === 'continue') continueIn(entry);
    else if (action === 'favorite') runtime.updateSpaceEntry(entry.id, { favorite: !entry.user.favorite }).catch(failed(COPY.favorite));
    else if (action === 'rename') setDialog({ kind: 'rename', entry });
    else if (action === 'reveal') reveal(entry);
    else if (action === 'task') {
      const jobId = entryJobId(entry);
      if (jobId) go({ tab: 'tasks', taskId: jobId });
    } else if (action === 'trash') trash1(entry);
    else if (action === 'restore') void restore(entry);
    else if (action === 'purge') setDialog({ kind: 'purge', entry });
    else if (action === 'clear') purgeNow(entry);
    else if (action === 'shorts') showShorts(entry);
    else if (action === 'reindex') reindex(entry);
    else if (action === 'noindex') void setExcluded(entry, true);
    else if (action === 'include') void setExcluded(entry, false);
    else if (action === 'assign') setAssignIds([entry.id]);
  };

  const openGroup = (node: SpaceNode) => go({ tab: 'space', category, projectId, group: node.key });
  const toggleExpand = (key: string) =>
    setExpanded((cur) => {
      const next = new Set(cur);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });

  /** 节点上的动作：组的（进这一组、清理、整组移入回收站 / 恢复 / 永久删除、归入视频、选择）在这里，条目自己的交给 onAction。 */
  const onNode = (action: NodeAction, node: SpaceNode) => {
    const items = nodeStats(node).entries;
    const name = nodeName(node);
    if (action === 'primary') {
      if (node.entry) onAction(primaryAction(node.entry), node.entry);
      else if (nested) toggleExpand(node.key);
      else openGroup(node);
    } else if (action === 'group') openGroup(node);
    else if (action === 'select') setSelected((cur) => toggleSelect(cur, node));
    else if (action === 'cleanup') setCleanup(node);
    else if (action === 'trash-group') void bulk.trash(items, name);
    else if (action === 'restore-group') void bulk.restore(items, name);
    else if (action === 'purge-group') setPurgeAsk({ ids: items.filter((e) => !e.source.folderId).map((e) => e.id) });
    else if (action === 'assign') setAssignIds(items.filter(canAssign).map((e) => e.id));
    else if (node.entry) onAction(action, node.entry);
  };

  /** 操作条上的动作，对选中的条目。归入视频与永久删除先开对话框，其余做完就清掉选择。 */
  const onBulk = (action: BulkAction) => {
    const picked = selectionOf(selected, entries);
    const list = picked.entries;
    if (action === 'assign') return setAssignIds(list.map((e) => e.id));
    if (action === 'purge') return setPurgeAsk({ ids: list.filter((e) => !e.source.folderId).map((e) => e.id) });
    if (action === 'favorite') void bulk.favorite(list, !picked.allFavorite);
    else if (action === 'trash') void bulk.trash(list);
    else if (action === 'restore') void bulk.restore(list);
    clearSelection();
  };
  const doCleanup = (plan: CleanupPlan) => {
    const pick = new Set(plan.ids);
    void bulk.trash(entries.filter((e) => pick.has(e.id)));
  };
  const trashIds = trash ? entries.filter((e) => e.user.trashedAt && !e.source.folderId).map((e) => e.id) : [];

  const viewerActions: ViewerActions = {
    onFavorite: (entry) => onAction('favorite', entry),
    onReveal: reveal,
    onContinue: continueIn,
    onOpenVideo: (entry) => {
      setViewingId(null);
      openVideo(videoTargetOf(entry));
    },
    onEdit: (entry) => void edit(entry),
    onOpenPackage: (entry) => {
      const path = entryPath(entry, dirs);
      const scope = packageScope(entry);
      if (!path || !scope) return;
      void openPackageAs(runtime, scope, path).then((ok) => ok && setViewingId(null));
    },
    onRename: (entry) => {
      setViewingId(null);
      setDialog({ kind: 'rename', entry });
    },
    onRestore: (entry) => void restore(entry),
    onPurge: (entry) => {
      setViewingId(null);
      setDialog({ kind: 'purge', entry });
    },
    onClear: purgeNow,
    onTask: (jobId) => go({ tab: 'tasks', taskId: jobId }),
    onConversation: (conversationId) => go({ tab: 'home', conversationId, projectId: null }),
    onSwitch: (entryId) => setViewingId(entryId),
    onShorts: showShorts,
    ...(indexActions ? { onIndex: (action: 'reindex' | 'noindex' | 'include', entry: SpaceEntry) => onAction(action, entry) } : {}),
    onClose: () => setViewingId(null),
  };

  const rebuild = () => {
    setRebuilding(true);
    runtime
      .rebuildSpaceIndex()
      .then((result) => ToastQueue.positive(COPY.rebuilt(result.entries, result.pendingVideos), { timeout: 5000 }))
      .catch(failed(COPY.rebuild))
      .finally(() => setRebuilding(false));
  };

  // 上面已有「讲话内容里」时，名称没对上只写一行；用大号的「没有符合条件的条目」会像是整个搜索都没结果。
  const named = searchContent && connected;
  const otherFilters = projectId !== null || status !== 'any' || !!from;
  const empty = () =>
    named ? (
      <p className={namesNone({ isGrid: view === 'grid' })}>{COPY.emptyNames(query.trim(), otherFilters)}</p>
    ) : (
      <IllustratedMessage size="S">
        <Heading>
          {filtered
            ? COPY.emptyFiltered
            : group
              ? O.emptyGroup
              : trash
                ? COPY.emptyTrash
                : category === 'favorite'
                  ? COPY.emptyFavorite
                  : category === 'loose'
                    ? O.emptyLoose
                    : category === 'all'
                      ? COPY.emptyAll
                      : COPY.emptyCategory(label)}
        </Heading>
        <Content>
          {filtered
            ? COPY.emptyFilteredBody
            : group
              ? O.emptyGroupBody
              : trash
                ? COPY.emptyTrashBody
                : category === 'loose'
                  ? O.emptyLooseBody
                  : COPY.emptyBody}
        </Content>
      </IllustratedMessage>
    );

  const busy = scanning || rebuilding;
  const listProps = {
    rows,
    nested,
    now,
    sourceOf,
    canReveal,
    onAction: onNode,
    transcribeAction,
    empty,
    shorts,
    indexOf: index.of,
    indexKey: index.key,
    indexActions,
    selected,
    onToggle: (node: SpaceNode) => setSelected((cur) => toggleSelect(cur, node)),
    onExpand: toggleExpand,
    trash,
    here: group,
  };
  const BucketIcon = groupNode?.bucket ? BUCKET_ICON[groupNode.bucket.kind] : null;

  return (
    <div
      ref={ref}
      className={main}
      onKeyDown={(event: KeyboardEvent) => {
        if (event.key === 'Escape' && selected.size && !event.defaultPrevented) clearSelection();
      }}>
      <header className={bar({ isStacked, isTight })}>
        {group ? (
          <Breadcrumbs aria-label={O.location} size="L" onAction={(key) => key === 'category' && go({ tab: 'space', category, projectId })}>
            <Breadcrumb id="category">{label}</Breadcrumb>
            <Breadcrumb id="group">{groupNode ? nodeName(groupNode) : ''}</Breadcrumb>
          </Breadcrumbs>
        ) : (
          <h1 className={title}>
            {label}
            <span className={titleCount}>{meta}</span>
          </h1>
        )}
        <div className={barActions}>
          <SearchField
            aria-label={COPY.searchLabel}
            placeholder={group ? O.searchGroup : COPY.searchPlaceholder}
            size="M"
            styles={search({ isStacked })}
            value={query}
            onChange={setQuery}
          />
          <NewMenu projectId={projectId} onImport={() => setDialog({ kind: 'import' })} />
        </div>
      </header>
      {groupNode ? (
        <SpaceGroupHeader
          node={groupNode}
          source={groupNode.entry ? sourceOf(groupNode.entry) : (groupNode.bucket?.desc ?? '')}
          now={now}
          trash={trash}
          isStacked={isNarrow}
          isTight={isTight}
          bucketIcon={BucketIcon ? <BucketIcon /> : null}
          onOpen={() => groupNode.entry && onAction('open', groupNode.entry)}
          onCleanup={() => setCleanup(groupNode)}
          menu={
            <NodeMenu
              node={groupNode}
              ctx={{
                entry: groupNode.entry
                  ? {
                      canReveal: canReveal(groupNode.entry),
                      transcribe: transcribeAction(groupNode.entry),
                      index: index.of(groupNode.entry),
                      indexActions,
                    }
                  : null,
                select: selectState(groupNode, selected),
                trash,
                here: true,
              }}
              onAction={onNode}
            />
          }
        />
      ) : null}
      <div className={tools({ isTight })}>
        <div className={filters}>
          {group ? null : (
            <Picker
              aria-label={COPY.projectPicker}
              size="M"
              styles={picker}
              menuWidth={240}
              value={projectId ?? 'any'}
              onChange={(key) => replace({ tab: 'space', category, projectId: key === 'any' || key === null ? null : String(key), ...(from ? { from } : {}) })}>
              <PickerItem id="any" textValue={COPY.allProjects}>
                {COPY.allProjects}
              </PickerItem>
              {options.map((o) => (
                <PickerItem key={o.key} id={o.key} textValue={o.label}>
                  {o.label}
                </PickerItem>
              ))}
            </Picker>
          )}
          <Picker
            aria-label={COPY.statusPicker}
            size="M"
            styles={picker}
            menuWidth={180}
            value={status}
            onChange={(key) => key && setStatus(key as SpaceStatusFilter)}>
            {SPACE_STATUS_FILTERS.map((s) => (
              <PickerItem key={s.key} id={s.key} textValue={s.label}>
                {s.label}
              </PickerItem>
            ))}
          </Picker>
          <Picker
            aria-label={COPY.sortPicker}
            size="M"
            styles={picker}
            menuWidth={180}
            value={sort}
            onChange={(key) => key && setSpaceSort(key as SpaceSort)}>
            {SPACE_SORTS.map((s) => (
              <PickerItem key={s.key} id={s.key} textValue={s.label}>
                {s.label}
              </PickerItem>
            ))}
          </Picker>
          {groupable ? (
            <Picker
              aria-label={O.groupPicker}
              size="M"
              styles={picker}
              menuWidth={180}
              value={grouped ? 'video' : 'none'}
              onChange={(key) => key && setSpaceGroup(key === 'none' ? 'none' : 'video')}>
              <PickerItem id="video" textValue={O.groupByVideo}>
                {O.groupByVideo}
              </PickerItem>
              <PickerItem id="none" textValue={O.groupNone}>
                {O.groupNone}
              </PickerItem>
            </Picker>
          ) : null}
          {trash && !group && trashIds.length ? (
            <Button variant="secondary" size="M" onPress={() => setPurgeAsk({ ids: trashIds, all: true })}>
              {O.emptyTrash}
            </Button>
          ) : null}
        </div>
        <div className={viewTools}>
          <MenuTrigger>
            <TooltipTrigger>
              <ActionButton aria-label={COPY.refreshMenu} isQuiet isDisabled={!connected || busy}>
                {busy ? <ProgressCircle isIndeterminate size="S" aria-label={scanning ? COPY.scanning : COPY.rebuild} /> : <Refresh />}
              </ActionButton>
              <Tooltip>{scanning ? COPY.scanning : rebuilding ? COPY.rebuild : COPY.refreshMenu}</Tooltip>
            </TooltipTrigger>
            <Menu
              aria-label={COPY.refreshMenu}
              onAction={(key) => {
                if (key === 'rescan') void runtime.rescanSpace().catch(failed(COPY.rescan));
                else if (key === 'rebuild') rebuild();
              }}>
              <MenuItem id="rescan" textValue={COPY.rescan}>
                <Text slot="label">{COPY.rescan}</Text>
                <Text slot="description">{COPY.rescanHint}</Text>
              </MenuItem>
              <MenuItem id="rebuild" textValue={COPY.rebuild}>
                <Text slot="label">{COPY.rebuild}</Text>
                <Text slot="description">{COPY.rebuildHint}</Text>
              </MenuItem>
            </Menu>
          </MenuTrigger>
          <SegmentedControl aria-label={COPY.viewPicker} selectedKey={view} onSelectionChange={(key) => setSpaceView(key as 'grid' | 'list')}>
            <SegmentedControlItem id="grid" aria-label={COPY.viewGrid}>
              <ViewGrid />
            </SegmentedControlItem>
            <SegmentedControlItem id="list" aria-label={COPY.viewList}>
              <ViewList />
            </SegmentedControlItem>
          </SegmentedControl>
        </div>
      </div>

      {fromName ? (
        <div className={notes({ isTight })}>
          <span className={fromChip}>
            <Text>{COPY.shortsFilter(fromName)}</Text>
            <ActionButton size="S" isQuiet onPress={() => replace({ tab: 'space', category, projectId })}>
              {COPY.shortsFilterClear}
            </ActionButton>
          </span>
        </div>
      ) : null}

      <SpaceScanNotice issues={issues} isTight={isTight} />

      {named ? (
        <div className={notes({ isTight })}>
          <SpaceSearchHits query={query} projectId={projectId} entries={entries} onView={setViewingId} />
        </div>
      ) : null}
      {named ? <h2 className={namesHead({ isTight })}>{COPY.namesTitle}</h2> : null}

      {ready && nodes.length ? (
        <SpaceSelectBar
          nodes={nodes}
          selected={selected}
          entries={entries}
          onToggleAll={() => setSelected((cur) => toggleSelectAll(cur, nodes))}
          meta={group ? meta : ''}
          expand={expandable.length ? { open: allOpen, onPress: () => setExpanded(allOpen ? new Set() : new Set(expandable)) } : null}
          isTight={isTight}
        />
      ) : null}

      <div className={list({ isTight, isGrid: view === 'grid' })}>
        {!ready ? (
          <IllustratedMessage size="S">
            <Heading>{COPY.preparing}</Heading>
            <Content>{COPY.preparingBody}</Content>
          </IllustratedMessage>
        ) : view === 'list' ? (
          <SpaceTable {...listProps} />
        ) : (
          <SpaceGrid {...listProps} />
        )}
        <SpaceActionBar selected={selected} entries={entries} trash={trash} isTight={isTight} onClear={clearSelection} onAction={onBulk} />
      </div>

      <SpaceViewer
        entry={viewing}
        source={viewing ? sourceOf(viewing) : ''}
        path={viewing ? entryPath(viewing, dirs) : null}
        conversation={viewingConversation ? { id: viewingConversation.id, title: viewingConversation.title || untitled() } : null}
        now={now}
        actions={viewerActions}
        tools={viewingTools}
        files={viewingFiles}
        host={viewingHost}
        shorts={viewingShorts}
        parent={viewingParent}
        related={viewingRelated}
        index={viewing ? index.of(viewing) : null}
      />
      <SpaceDialogs
        dialog={dialog}
        projects={importable}
        defaultProjectId={projectId}
        onClose={() => setDialog(null)}
        onRename={rename}
        onPurge={purgeNow}
        onTrashVideo={(entry) => void trashNow(entry)}
        onOpenSource={openEntry}
      />
      <CleanupDialog node={cleanup} onClose={() => setCleanup(null)} onConfirm={doCleanup} />
      <AssignDialog
        ids={assignIds}
        entries={entries}
        projects={projects}
        onClose={() => setAssignIds(null)}
        onConfirm={(list, target) => {
          void bulk.assign(list, target);
          clearSelection();
        }}
      />
      <PurgeManyDialog
        ask={purgeAsk}
        entries={entries}
        onClose={() => setPurgeAsk(null)}
        onConfirm={(list) => {
          void bulk.purge(list).then(clearSelection);
        }}
      />
      {info ? <SpaceVideoInfo entry={info} dirs={dirs} onClose={() => setInfoId(null)} /> : null}
    </div>
  );
}

/** 在 Space 里打开的视频：侧栏照旧，右边只有编辑器，右下角浮着悬浮会话（产品设计 §2.2 用户修订）。 */
function SpaceVideo({ video }: { video: FileTarget }) {
  // 换一个视频就是一段新的悬浮会话，没发出的草稿不跟过去。
  return <EditorWorkspace overlay={<VideoQuickChat key={JSON.stringify(video)} />} />;
}
