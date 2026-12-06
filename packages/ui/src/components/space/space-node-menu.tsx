import { useRef, useState, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react';
import { ActionMenu, Menu, MenuItem, MenuSection, MenuTrigger, Text } from '@react-spectrum/s2';
import { Pressable } from 'react-aria-components';
import Archive from '@react-spectrum/s2/icons/Archive';
import Chat from '@react-spectrum/s2/icons/Chat';
import Clock from '@react-spectrum/s2/icons/Clock';
import Delete from '@react-spectrum/s2/icons/Delete';
import Edit from '@react-spectrum/s2/icons/Edit';
import Folder from '@react-spectrum/s2/icons/Folder';
import FolderMoveTo from '@react-spectrum/s2/icons/FolderMoveTo';
import FolderOpen from '@react-spectrum/s2/icons/FolderOpen';
import InfoCircle from '@react-spectrum/s2/icons/InfoCircle';
import ListMultiSelect from '@react-spectrum/s2/icons/ListMultiSelect';
import OpenIn from '@react-spectrum/s2/icons/OpenIn';
import Preview from '@react-spectrum/s2/icons/Preview';
import Redo from '@react-spectrum/s2/icons/Redo';
import Refresh from '@react-spectrum/s2/icons/Refresh';
import Revert from '@react-spectrum/s2/icons/Revert';
import Star from '@react-spectrum/s2/icons/Star';
import StarFilled from '@react-spectrum/s2/icons/StarFilled';
import StopProcessing from '@react-spectrum/s2/icons/StopProcessing';
import { style } from '@react-spectrum/s2/style' with { type: 'macro' };
import { M as SEMANTIC } from '../../model/semantic-copy.ts';
import { continueBlock, entryJobId, inIndexFolder, isFailedPlaceholder, purgeBlock } from '../../model/space-actions.ts';
import { canAssign, countText, isGroupNode, nodeName, nodeStats, trashBlock, type SelectState, type SpaceNode } from '../../model/space-groups.ts';
import type { EntryIndexState } from '../../model/space-index.ts';
import type { SpaceRow } from '../../model/space.ts';
import type { SpaceTranscribeAction } from '../../model/tool-targets.ts';
import { SPACE_COPY as COPY } from './space-copy.ts';
import { ORGANIZE } from './space-organize-copy.ts';

/**
 * Space 列表区的菜单（产品设计 §4.3、§4.9；原型 space-list.jsx 的 menuItems / nodeMenuItems）：⋯ 与右键是同一份。
 * 条目：打开、查看、转录、索引、收藏、改名、在文件夹中显示，回收站里恢复与彻底删除，能归入视频的多一项「归入视频…」。
 * 组（有名下条目的视频组或一堆文件）：前面是视频自己的那份（一堆文件没有），后面是进这一组、清理、整组移入回收站
 * （回收站里是恢复整组与永久删除）；视频自己的移入回收站换成整组的。都带「选择 / 取消选择」，网格里右键也能勾。
 */

export type EntryAction =
  | 'open'
  | 'view'
  | 'info'
  | 'continue'
  | 'transcribe'
  | 'favorite'
  | 'rename'
  | 'reveal'
  | 'task'
  | 'trash'
  | 'restore'
  | 'purge'
  | 'clear'
  /** 按来源筛出从这部视频切出的短视频（卡片与行上的「N 支短视频」）。 */
  | 'shorts'
  /** 语义索引（检索规格 §9.1）：丢掉这一条的索引排到最前重建；设为不索引；把设了不索引的恢复。 */
  | 'reindex'
  | 'noindex'
  | 'include'
  /** 归入视频（§4.9）：只是 Space 的整理标记，文件不动。 */
  | 'assign';

/** 节点上的动作：条目自己的，加上组的（进这一组、清理、整组移入回收站与恢复、永久删除整组）、选择与默认动作。 */
export type NodeAction = EntryAction | 'primary' | 'group' | 'select' | 'cleanup' | 'trash-group' | 'restore-group' | 'purge-group';

/** 条目菜单要的、不在条目上的东西。 */
export interface MenuContext {
  canReveal: boolean;
  transcribe: SpaceTranscribeAction | null;
  /** 这一条的语义索引状态；不标时 null。 */
  index: EntryIndexState | null;
  /** 能不能在这里改索引（Electron；Web 只看标志，同设置页）。 */
  indexActions: boolean;
}

/** 节点菜单要的：条目那份（一堆文件为 null）、勾选状态、是不是在回收站里、是不是已经在这一组的页面里。 */
export interface NodeMenuContext {
  entry: MenuContext | null;
  select: SelectState;
  trash: boolean;
  here: boolean;
}

/**
 * 视频条目的「转录… / 重新转录… / 重试转录…」（产品设计 §4.4）：进转录工具页、预选这部视频。
 * 重试排在最前（打开视频之前），另外两种跟在查看信息之后。
 */
function transcribeItem(action: SpaceTranscribeAction) {
  const label = COPY.transcribe[action];
  return (
    <MenuItem id="transcribe" textValue={label.replace('…', '')}>
      <Redo />
      <Text>{label}</Text>
    </MenuItem>
  );
}

/** 语义索引的几项：能做哪项给哪项。 */
function indexItems(index: EntryIndexState | null) {
  const S = SEMANTIC.spaceIndex;
  if (!index) return [];
  const items: ReactNode[] = [];
  if (index.canReindex) {
    items.push(
      <MenuItem key="reindex" id="reindex" textValue={S.reindex}>
        <Refresh />
        <Text slot="label">{S.reindex}</Text>
        <Text slot="description">{index.key === 'failed' ? S.retryDesc : S.reindexDesc}</Text>
      </MenuItem>,
    );
  }
  if (index.canExclude) {
    items.push(
      <MenuItem key="noindex" id="noindex" textValue={S.noIndex}>
        <StopProcessing />
        <Text slot="label">{S.noIndex}</Text>
        <Text slot="description">{S.noIndexDesc}</Text>
      </MenuItem>,
    );
  }
  if (index.canInclude) {
    items.push(
      <MenuItem key="include" id="include" textValue={S.include}>
        <Refresh />
        <Text slot="label">{S.include}</Text>
        <Text slot="description">{S.includeDesc}</Text>
      </MenuItem>,
    );
  }
  return items;
}

/** 条目菜单的各节与置灰的项。`noTrash`：组的菜单另给整组的回收站动作，条目自己的那节不给。 */
function entryMenuParts(entry: SpaceRow, ctx: MenuContext, noTrash: boolean): { disabled: string[]; sections: ReactNode } {
  const trashed = entry.user.trashedAt !== null;
  const failed = isFailedPlaceholder(entry);
  const jobId = entryJobId(entry);
  // 索引文件夹里的只读（检索规格 §9.1）：BaoCut 视频不打开编辑，条目不进回收站。
  const readOnly = inIndexFolder(entry);
  const isVideo = entry.kind === 'video' && !trashed && !readOnly;
  const viewLabel = isVideo ? (entry.files?.length ? COPY.viewInfoFiles : COPY.viewInfo) : COPY.view;
  const transcribe = ctx.transcribe;
  const disabled: string[] = [];
  if (!ctx.canReveal) disabled.push('reveal');
  if (continueBlock(entry)) disabled.push('continue');
  if (trashed && purgeBlock(entry)) disabled.push('purge');
  const index = ctx.indexActions && !trashed ? indexItems(ctx.index) : [];
  const sections = (
    <>
      <MenuSection>
        {isVideo && transcribe === 'retry' ? transcribeItem(transcribe) : null}
        {isVideo ? (
          <MenuItem id="open" textValue={COPY.openVideo}>
            <OpenIn />
            <Text>{COPY.openVideo}</Text>
          </MenuItem>
        ) : null}
        <MenuItem id="view" textValue={viewLabel}>
          <Preview />
          <Text>{viewLabel}</Text>
        </MenuItem>
        {isVideo ? (
          <MenuItem id="info" textValue={COPY.info}>
            <InfoCircle />
            <Text>{COPY.info}</Text>
          </MenuItem>
        ) : null}
        {isVideo && transcribe && transcribe !== 'retry' ? transcribeItem(transcribe) : null}
        {trashed ? null : (
          <MenuItem id="continue" textValue={COPY.continue}>
            <Chat />
            <Text>{COPY.continue}</Text>
          </MenuItem>
        )}
      </MenuSection>
      {index.length ? <MenuSection>{index}</MenuSection> : null}
      <MenuSection>
        <MenuItem id="favorite" textValue={entry.user.favorite ? COPY.unfavorite : COPY.favorite}>
          {entry.user.favorite ? <StarFilled /> : <Star />}
          <Text>{entry.user.favorite ? COPY.unfavorite : COPY.favorite}</Text>
        </MenuItem>
        {failed ? null : (
          <MenuItem id="rename" textValue={COPY.rename}>
            <Edit />
            <Text>{COPY.rename}</Text>
          </MenuItem>
        )}
        <MenuItem id="reveal" textValue={COPY.reveal}>
          <Folder />
          <Text>{COPY.reveal}</Text>
        </MenuItem>
        {jobId ? (
          <MenuItem id="task" textValue={COPY.viewTask}>
            <Clock />
            <Text>{COPY.viewTask}</Text>
          </MenuItem>
        ) : null}
      </MenuSection>
      {noTrash ? null : trashed ? (
        <MenuSection>
          <MenuItem id="restore" textValue={COPY.restore}>
            <Revert />
            <Text>{COPY.restore}</Text>
          </MenuItem>
          <MenuItem id="purge" textValue={COPY.purge}>
            <Delete />
            <Text>{COPY.purge}</Text>
          </MenuItem>
        </MenuSection>
      ) : failed ? (
        <MenuSection>
          <MenuItem id="clear" textValue={COPY.clear}>
            <Delete />
            <Text>{COPY.clear}</Text>
          </MenuItem>
        </MenuSection>
      ) : readOnly ? null : (
        <MenuSection>
          <MenuItem id="trash" textValue={COPY.trash}>
            <Delete />
            <Text>{COPY.trash}</Text>
          </MenuItem>
        </MenuSection>
      )}
    </>
  );
  return { disabled, sections };
}

/** 节点菜单的各节与置灰的项（⋯ 与右键共用一份）。 */
function nodeMenuParts(node: SpaceNode, ctx: NodeMenuContext): { disabled: string[]; sections: ReactNode } {
  const O = ORGANIZE;
  const group = isGroupNode(node);
  const entry = node.entry as SpaceRow | null;
  const own = entry && ctx.entry ? entryMenuParts(entry, ctx.entry, group) : null;
  const items = nodeStats(node).entries;
  const organize: ReactNode[] = [];
  if (entry && !group && !ctx.trash && canAssign(entry)) {
    organize.push(
      <MenuItem key="assign" id="assign" textValue={O.assign}>
        <FolderMoveTo />
        <Text slot="label">{O.assign}</Text>
        <Text slot="description">{O.assignHint}</Text>
      </MenuItem>,
    );
  }
  if (group && !ctx.trash) {
    if (node.type === 'bucket' && items.some(canAssign)) {
      organize.push(
        <MenuItem key="assign" id="assign" textValue={O.assignAll}>
          <FolderMoveTo />
          <Text slot="label">{O.assignAll}</Text>
          <Text slot="description">{O.assignHint}</Text>
        </MenuItem>,
      );
    }
    organize.push(
      <MenuItem key="cleanup" id="cleanup" textValue={O.cleanup}>
        <Archive />
        <Text slot="label">{O.cleanup}</Text>
        <Text slot="description">{O.cleanupHint}</Text>
      </MenuItem>,
    );
    if (items.some((e) => !trashBlock(e))) {
      organize.push(
        <MenuItem key="trash-group" id="trash-group" textValue={O.trashGroup}>
          <Delete />
          <Text slot="label">{O.trashGroup}</Text>
          <Text slot="description">{node.type === 'video' ? O.trashGroupVideo(countText(node)) : countText(node)}</Text>
        </MenuItem>,
      );
    }
  }
  if (group && ctx.trash) {
    organize.push(
      <MenuItem key="restore-group" id="restore-group" textValue={O.restoreGroup}>
        <Revert />
        <Text>{O.restoreGroup}</Text>
      </MenuItem>,
      <MenuItem key="purge-group" id="purge-group" textValue={O.purgeMore}>
        <Delete />
        <Text>{O.purgeMore}</Text>
      </MenuItem>,
    );
  }
  organize.push(
    <MenuItem key="select" id="select" textValue={ctx.select === 'all' ? O.deselect : O.select}>
      <ListMultiSelect />
      <Text>{ctx.select === 'all' ? O.deselect : O.select}</Text>
    </MenuItem>,
  );
  const sections = (
    <>
      {group && !ctx.here ? (
        <MenuSection>
          <MenuItem id="group" textValue={O.viewGroup}>
            <FolderOpen />
            <Text slot="label">{O.viewGroup}</Text>
            <Text slot="description">{countText(node)}</Text>
          </MenuItem>
        </MenuSection>
      ) : null}
      {own?.sections}
      <MenuSection>{organize}</MenuSection>
    </>
  );
  return { disabled: own?.disabled ?? [], sections };
}

/** 节点的 ⋯ 菜单（卡片、行与一组的页头共用）。 */
export function NodeMenu({ node, ctx, onAction }: { node: SpaceNode; ctx: NodeMenuContext; onAction: (action: NodeAction, node: SpaceNode) => void }) {
  const { disabled, sections } = nodeMenuParts(node, ctx);
  return (
    <ActionMenu aria-label={COPY.entryActions(nodeName(node))} isQuiet size="S" disabledKeys={disabled} onAction={(key) => onAction(key as NodeAction, node)}>
      {sections}
    </ActionMenu>
  );
}

/** 右键菜单的锚点：指针那一点，0 尺寸，不挡点击（同时间轴的右键菜单）。 */
const contextAnchor = style({ position: 'fixed', width: 0, height: 0, pointerEvents: 'none', outlineStyle: 'none' });
const contextScope = style({ display: 'contents' });

interface ContextTarget {
  node: SpaceNode;
  x: number;
  y: number;
}

/**
 * 列表区上的右键与菜单键：找到指针或焦点所在的行（React Aria 在行与卡片上写 data-key），在指针那一点（菜单键与 ⇧F10 在
 * 那一行左上角）弹出和 ⋯ 同一份菜单。只认 `role="row"`：表格的单元格也带 data-key（「行键:列键」），直接找最近的 data-key
 * 会落在单元格上。弹出层里的右键经 React 冒泡上来时不在列表区的 DOM 里，不理。
 */
export function useNodeContextMenu(
  lookup: (key: string) => SpaceNode | null,
  ctxOf: (node: SpaceNode) => NodeMenuContext,
  act: (action: NodeAction, node: SpaceNode) => void,
) {
  const [target, setTarget] = useState<ContextTarget | null>(null);
  const find = (scope: Element, el: Element | null) => {
    const row = el?.closest('[role="row"][data-key]');
    if (!row || !scope.contains(row)) return null;
    const node = lookup(row.getAttribute('data-key') ?? '');
    return node ? { node, row } : null;
  };
  const scopeProps = {
    className: contextScope,
    onContextMenu: (event: MouseEvent<HTMLDivElement>) => {
      const hit = find(event.currentTarget, event.target as Element);
      if (!hit) return;
      event.preventDefault();
      setTarget({ node: hit.node, x: event.clientX, y: event.clientY });
    },
    onKeyDown: (event: KeyboardEvent<HTMLDivElement>) => {
      if (!(event.key === 'ContextMenu' || (event.key === 'F10' && event.shiftKey))) return;
      const hit = find(event.currentTarget, document.activeElement);
      if (!hit) return;
      event.preventDefault();
      const rect = hit.row.getBoundingClientRect();
      setTarget({ node: hit.node, x: rect.left + 16, y: rect.top + 16 });
    },
  };
  const menu = <NodeContextMenu target={target} ctxOf={ctxOf} onAction={act} onClose={() => setTarget(null)} />;
  return { scopeProps, menu };
}

function NodeContextMenu({
  target,
  ctxOf,
  onAction,
  onClose,
}: {
  target: ContextTarget | null;
  ctxOf: (node: SpaceNode) => NodeMenuContext;
  onAction: (action: NodeAction, node: SpaceNode) => void;
  onClose: () => void;
}) {
  // 关上时的淡出还要画上一次的内容。
  const last = useRef<ContextTarget | null>(null);
  if (target) last.current = target;
  const at = last.current;
  if (!at) return null;
  const { disabled, sections } = nodeMenuParts(at.node, ctxOf(at.node));
  const label = COPY.entryActions(nodeName(at.node));
  return (
    <MenuTrigger
      trigger="contextMenu"
      isOpen={!!target}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}>
      <Pressable>
        <span role="button" tabIndex={-1} aria-label={label} className={contextAnchor} style={{ left: at.x, top: at.y }} />
      </Pressable>
      <Menu
        aria-label={label}
        disabledKeys={disabled}
        onAction={(key) => {
          onClose();
          onAction(key as NodeAction, at.node);
        }}>
        {sections}
      </Menu>
    </MenuTrigger>
  );
}
