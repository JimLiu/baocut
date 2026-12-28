import type { ComponentType } from 'react';
import { ActionMenu, MenuItem, MenuSection, Text, ToastQueue } from '@react-spectrum/s2';
import Archive from '@react-spectrum/s2/icons/Archive';
import Bookmark from '@react-spectrum/s2/icons/Bookmark';
import CalendarAdd from '@react-spectrum/s2/icons/CalendarAdd';
import Delete from '@react-spectrum/s2/icons/Delete';
import FolderOpen from '@react-spectrum/s2/icons/FolderOpen';
import OpenIn from '@react-spectrum/s2/icons/OpenIn';
import PinOff from '@react-spectrum/s2/icons/PinOff';
import PinOn from '@react-spectrum/s2/icons/PinOn';
import Rename from '@react-spectrum/s2/icons/Rename';
import Settings from '@react-spectrum/s2/icons/Settings';
import Undo from '@react-spectrum/s2/icons/Undo';
import type { BotAction, BotRow } from '../../model/bots.ts';
import { useBotLayout } from '../../state/bot-layout-store.ts';
import { useDirectory } from '../../state/directory-store.ts';
import { BOT_HOME, botRoute, definitionRoute, useShell, type Route } from '../../state/shell-store.ts';
import { useBotCall } from './bot-actions.ts';
import { BOTS_COPY as B } from './bots-copy.ts';

export const rowRoute = (row: Pick<BotRow, 'channel' | 'definition'>): Route => (row.channel ? botRoute(row.channel.id) : definitionRoute(row.definition!.id));

function look(row: BotRow, action: BotAction): { Icon: ComponentType; label: string } {
  switch (action) {
    case 'open':
      return { Icon: OpenIn, label: B.action.open };
    case 'pin':
      return row.pinned ? { Icon: PinOff, label: B.action.unpin } : { Icon: PinOn, label: B.action.pin };
    case 'rename':
      return { Icon: Rename, label: B.action.rename };
    case 'project':
      return { Icon: FolderOpen, label: B.action.project };
    case 'settings':
      return { Icon: Settings, label: B.action.settings };
    case 'memory':
      return { Icon: Bookmark, label: B.action.memory };
    case 'schedule':
      return { Icon: CalendarAdd, label: B.action.schedule };
    case 'archive':
      return { Icon: Archive, label: B.action.archive };
    case 'restore':
      return { Icon: Undo, label: B.action.restore };
    case 'delete':
      // 没用过的直接去掉、可以撤销，不带省略号
      return { Icon: Delete, label: row.channel ? B.action.delete : B.action.remove };
  }
}

/** 一个 bot 的菜单：侧栏行尾、对话头的「更多」。作品项目已经移除的不给「打开作品项目」。 */
export function BotMenu({ row, sections, go, size = 'S' }: { row: BotRow; sections: BotAction[][]; go: (route: Route) => void; size?: 'S' | 'M' }) {
  const run = useBotAction(go);
  const project = useDirectory((s) => s.projects.some((p) => p.id === row.channel?.projectId));
  const shown = sections.map((actions) => actions.filter((a) => a !== 'project' || project)).filter((actions) => actions.length);
  if (!shown.length) return null;
  return (
    <ActionMenu aria-label={B.nav.actions(row.name)} isQuiet size={size} onAction={(key) => run(row, key as BotAction)}>
      {shown.map((actions) => (
        <MenuSection key={actions[0]}>
          {actions.map((action) => {
            const { Icon, label } = look(row, action);
            return (
              <MenuItem key={action} id={action} textValue={label}>
                <Icon />
                <Text>{label}</Text>
              </MenuItem>
            );
          })}
        </MenuSection>
      ))}
    </ActionMenu>
  );
}

/** 菜单里的动作（§11.1）：能直接做的直接做，改名、设置、归档与删除开对话框。 */
export function useBotAction(go: (route: Route) => void): (row: BotRow, action: BotAction) => void {
  const call = useBotCall();
  const { setDialog } = useBotLayout.getState();
  const pin = async (row: BotRow) => {
    // 没用过的内置 bot 先建出来，固定记在它的记录上
    const channel = row.channel ?? (await call('channels.startDefinition', { definitionId: row.definition!.id }))?.channel;
    if (channel) await call('channels.update', { id: channel.id, patch: { pinned: !row.pinned } });
  };
  const restore = async (id: string, name: string) => {
    if (await call('channels.unarchive', { id })) ToastQueue.positive(B.toast.restored(name), { timeout: 5000 });
  };
  const remove = async (definitionId: string, name: string) => {
    if (!(await call('channels.setDefinitionEnabled', { definitionId, enabled: false }))) return;
    const { route } = useShell.getState();
    if (route.tab === 'bot' && route.definitionId === definitionId) go(BOT_HOME);
    ToastQueue.neutral(B.toast.removed(name), {
      timeout: 5000,
      actionLabel: B.action.undo,
      onAction: () => void call('channels.setDefinitionEnabled', { definitionId, enabled: true }),
      shouldCloseOnAction: true,
    });
  };
  return (row, action) => {
    const { channel, definition } = row;
    if (action === 'open') go(rowRoute(row));
    else if (action === 'pin') void pin(row);
    else if (action === 'settings') setDialog(channel ? { kind: 'settings', channelId: channel.id } : { kind: 'settings', definitionId: definition!.id });
    else if (!channel) {
      if (action === 'delete') void remove(definition!.id, row.name);
    } else if (action === 'memory') go({ tab: 'bot', channelId: channel.id, workItemId: null, view: 'memory' });
    else if (action === 'project') go({ tab: 'home', conversationId: null, projectId: channel.projectId });
    else if (action === 'restore') void restore(channel.id, channel.name);
    else setDialog({ kind: action, channelId: channel.id });
  };
}
