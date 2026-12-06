import { defineMessages } from '@baocut/protocol';
import { zhHans } from './space-organize-copy.zh-Hans.ts';
import { zhHant } from './space-organize-copy.zh-Hant.ts';
import { ja } from './space-organize-copy.ja.ts';
import { ko } from './space-organize-copy.ko.ts';
import { es } from './space-organize-copy.es.ts';
import { fr } from './space-organize-copy.fr.ts';
import { de } from './space-organize-copy.de.ts';
import { nl } from './space-organize-copy.nl.ts';
import { ptBR } from './space-organize-copy.pt-BR.ts';
import { it } from './space-organize-copy.it.ts';
import { ru } from './space-organize-copy.ru.ts';
import { pl } from './space-organize-copy.pl.ts';
import { tr } from './space-organize-copy.tr.ts';
import { vi } from './space-organize-copy.vi.ts';

/**
 * Space 按视频整理的界面文案（产品设计 §4.3、§4.9）：分组、选择条与操作条、组的菜单与页面、清理、归入视频、永久删除、占用空间。
 * `count` 一类的参数是 model/space-groups.ts 已经按语言写好的「2 部视频、14 个文件」。
 */
const en = {
  // 工具条
  groupPicker: 'Grouping',
  groupByVideo: 'Group by video',
  groupNone: "Don't group",
  emptyTrash: 'Empty Trash…',

  // 列表上方的选择条
  selectAll: 'Select all',
  selected: (count: string) => `Selected ${count}`,
  total: (size: string) => `${size} in total`,
  expandAll: 'Expand all',
  collapseAll: 'Collapse all',
  /** 每一行、每张卡片的勾选框与展开箭头（读屏）。 */
  selectItem: (name: string) => `Select “${name}”`,
  expand: (name: string) => `Expand “${name}”`,
  collapse: (name: string) => `Collapse “${name}”`,

  // 组的菜单（⋯ 与右键）
  viewGroup: 'View this group',
  assign: 'Put in a video…',
  assignHint: 'Keep it with a video in Space. The file stays where it is.',
  assignAll: 'Put all in a video…',
  cleanup: 'Clean up…',
  cleanupHint: 'Choose what to move to the Trash',
  trashGroup: 'Move group to Trash',
  /** 视频组：「The video and its 6 files」。 */
  trashGroupVideo: (count: string) => `The video and its ${count}`,
  restoreGroup: 'Restore group',
  purgeMore: 'Delete permanently…',
  select: 'Select',
  deselect: 'Deselect',

  // 网格卡片上进一组的按钮
  itemsButton: (n: number) => (n === 1 ? '1 item' : `${n} items`),
  groupButtonLabel: (count: string, summary: string) => (summary ? `View this group: ${count}, ${summary}` : `View this group: ${count}`),
  /** 卡片说明里整组的大小。 */
  groupSize: (size: string) => `${size} in total`,
  /** 列表「大小」一列在组上的悬停说明。 */
  groupSizeTitle: (size: string) => `This group uses ${size}`,
  columnSize: 'Size',

  // 选中后的操作条
  favorite: 'Favorite',
  unfavorite: 'Unfavorite',
  trash: 'Move to Trash',
  restore: 'Restore',

  // 一组的页面
  location: 'Location',
  searchGroup: 'Search this group',
  openVideo: 'Open video',
  emptyGroup: 'No files in this group',
  emptyGroupBody: 'Files exported or generated from the video are kept here.',
  emptyLoose: 'Every file is in a video',
  emptyLooseBody: 'Tool results and loose project files show up here, and you can put them in a video.',

  // 提示
  trashedMany: (count: string) => `Moved ${count} to the Trash`,
  trashedGroup: (name: string) => `Moved “${name}” to the Trash`,
  /** 接在上面一句后面：有几项没有移（第一项的原因）。 */
  notMoved: (text: string, n: number, reason: string) => `${text}. ${n === 1 ? '1 item was' : `${n} items were`} not moved: ${reason}`,
  cannotTrash: (name: string, reason: string) => `Can't move “${name}” to the Trash: ${reason}`,
  restoredMany: (count: string) => `Restored ${count}`,
  restoredGroup: (name: string) => `Restored “${name}”`,
  favoritedMany: (count: string) => `Added ${count} to Favorites`,
  unfavoritedMany: (count: string) => `Removed ${count} from Favorites`,
  assigned: (count: string, name: string) => `Put ${count} in “${name}”`,
  purgedMany: (count: string, size: string | null) => (size ? `Permanently deleted ${count} and freed ${size}` : `Permanently deleted ${count}`),
  /** 永久删除时仍被引用、留在回收站里的。 */
  keptInTrash: (n: number) => (n === 1 ? '1 item is still in use and stayed in the Trash' : `${n} items are still in use and stayed in the Trash`),
  /** 一批里有几项失败：第一个失败的原因原样带上。 */
  someFailed: (n: number, reason: string) => (n === 1 ? `1 item couldn't be changed: ${reason}` : `${n} items couldn't be changed: ${reason}`),

  // 清理一组
  cleanupTitle: (name: string) => `Clean up “${name}”`,
  cleanupBody: 'Choose what to move to the Trash. You can restore it from the Trash until it is deleted permanently.',
  cleanupSelf: 'The video itself',
  cleanupSelfDesc: 'Timeline, transcript and versions',
  cleanupShorts: (n: number) => `Shorts made from it (${n})`,
  cleanupShortsFiles: (count: string) => `With their ${count}`,
  cleanupShortsAlone: 'Each is a video of its own',
  /** 一类文件那一行：「Exports (2)」。 */
  cleanupKind: (kind: string, n: number) => `${kind} (${n})`,
  cleanupLinked: 'Linked source files stay where they are.',
  cleanupBlocked: (n: number) => (n === 1 ? "1 item can't be moved to the Trash" : `${n} items can't be moved to the Trash`),
  cleanupSum: (count: string, size: string | null) => (size ? `To move to the Trash: ${count} · ${size}` : `To move to the Trash: ${count}`),
  cleanupNone: 'Nothing selected',
  /** 挡住的一项：「名字（原因）」。 */
  blockedItem: (name: string, reason: string) => `${name} (${reason})`,

  // 归入视频
  assignTitle: 'Put in a video',
  assignLabel: (count: string) => `Put ${count} in`,
  assignSame: 'Same project',
  assignOther: 'Other projects',
  assignVideos: 'Videos',
  assignCurrent: 'Already in this video',
  assignNoProject: 'Not in a project',
  assignNone: 'There is no video to put them in yet. Create a video first.',
  assignNote: 'The files stay where they are. Space keeps them with this video from now on, and you can put them in another video at any time.',
  assignConfirm: 'Put in video',

  // 永久删除与清空回收站
  purgeTitle: 'Delete permanently',
  emptyTrashTitle: 'Empty Trash',
  purgeBody: (count: string, size: string | null) =>
    size ? `Permanently delete ${count} and free ${size}. This can't be undone.` : `Permanently delete ${count}. This can't be undone.`,
  purgeNote: 'Files still used by another video, a template or a running task stay in the Trash. Linked source files stay where they are.',
  purgeConfirm: 'Delete permanently',

  // 侧栏底部的占用空间
  storage: 'Storage',
  storageBiggest: (name: string, size: string) => `Largest: ${name} · ${size}`,
  storageTrash: (size: string) => `Trash uses ${size}`,
  sortBySize: 'Sort by size',

  // 扫描只列出一部分时的一行提示
  issuesMore: (first: string, more: number) => `${first} and ${more} more`,
};
export type SpaceOrganizeMessages = typeof en;
export const ORGANIZE = defineMessages(en, { 'zh-Hans': zhHans, 'zh-Hant': zhHant, ja, ko, es, fr, de, nl, 'pt-BR': ptBR, it, ru, pl, tr, vi });
