import { useMemo } from 'react';
import type { Conversation } from '@baocut/protocol';
import { ToastQueue } from '@react-spectrum/s2';
import { botRows } from '../../model/bots.ts';
import { useChannels } from '../../state/channels-store.ts';
import { useShell } from '../../state/shell-store.ts';
import { useBotCall } from './bot-actions.ts';
import { BOT_COPY as C } from './bot-copy.ts';
import { BotPickDialog } from './bot-pick-dialog.tsx';

/** 会话还在跑、在等你时 Runtime 不收（`busy`）：菜单里先不让点。 */
export function canAddToBot(conversation: Pick<Conversation, 'activeTaskId' | 'activity'>): boolean {
  return !conversation.activeTaskId && conversation.activity !== 'running' && conversation.activity !== 'stopping' && !conversation.activity.startsWith('awaiting');
}

/** 把一条普通会话收进 bot（BOT-TK-10）：选一个 bot，收完打开那边的任务；会话本身留在原处。 */
export function SessionToBotDialog({ conversation, onClose }: { conversation: Conversation; onClose: () => void }) {
  const call = useBotCall();
  const go = useShell((s) => s.go);
  const channels = useChannels((s) => s.channels);
  const definitions = useChannels((s) => s.definitions);
  const rows = useMemo(() => botRows({ channels, definitions }), [channels, definitions]);
  return (
    <BotPickDialog
      title={C.detail.addTitle}
      text={C.detail.addBody}
      confirm={C.detail.add}
      rows={rows}
      onClose={onClose}
      onPick={async (channel, name) => {
        const added = await call('workItems.import', { channelId: channel.id, conversationId: conversation.id });
        if (!added) return false;
        go({ tab: 'bot', channelId: channel.id, workItemId: added.item.id, view: 'channel' });
        if (added.existing) ToastQueue.neutral(C.detail.alreadyIn(name), { timeout: 5000 });
        else ToastQueue.positive(C.detail.addedTo(name), { timeout: 5000 });
        return true;
      }}
    />
  );
}
