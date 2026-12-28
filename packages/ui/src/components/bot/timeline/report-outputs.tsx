import { useMemo } from 'react';
import type { ArtifactRef, Id, WorkItem } from '@baocut/protocol';
import { style } from '@react-spectrum/s2/style' with { type: 'macro' };
import { opensAsTab, outputKey } from '../../../model/bot.ts';
import { reportOutputs } from '../../../model/bots.ts';
import { useShell } from '../../../state/shell-store.ts';
import { useChannelReports } from '../../../state/work-items-store.ts';
import { BotThreadExtrasContext, useBotThreadExtras } from '../../thread/bot-items.ts';
import { OutputCard } from '../../thread/output-card.tsx';
import { BotOutputLink } from '../bot-output-link.tsx';
import { useRefResolver } from '../task-refs.tsx';

const one = style({ minWidth: 0, maxWidth: 360, paddingY: 4 });
// 一次交出好几条（长视频切短片）：放得下两列就两列，全部列出来。
const stack = style({ display: 'flex', flexDirection: 'column', gap: 8, minWidth: 0, maxWidth: '[728px]', paddingY: 4 });
const grid = style({ display: 'grid', gridTemplateColumns: '[repeat(auto-fill, minmax(240px, 1fr))]', gap: 8, alignItems: 'start' });

/**
 * 主会话里一次汇报交出的产物（docs/design/bots §7.2）：与任务会话里同一种卡，视频卡带画面，能原地播放。
 * 每一份都画，不折叠也不限数。「打开编辑器」与文件卡在右栏开这件任务的产物页签；对不上 Space 条目的画成一行链接。
 */
export function ReportOutputs({ item, reportId }: { item: WorkItem; reportId: Id }) {
  const reports = useChannelReports(item.channelId);
  const refs = useMemo(() => reportOutputs(reportId, item, reports), [reportId, item, reports]);
  const { conversationId, resolve } = useRefResolver(item);
  const go = useShell((s) => s.go);
  const extras = useBotThreadExtras();
  if (!refs.length) return null;
  const card = (ref: ArtifactRef) => {
    const key = outputKey(ref);
    const output = resolve(ref);
    const open = opensAsTab(ref) ? () => go({ tab: 'bot', channelId: item.channelId, workItemId: item.id, view: 'channel', output: key }) : undefined;
    if (!output) return <BotOutputLink key={key} card output={ref} onOpen={open} />;
    const openOutput = () => {
      open?.();
      return !!open;
    };
    return (
      <BotThreadExtrasContext.Provider key={key} value={{ unread: null, userMessage: null, agentMessage: null, ...extras, openOutput }}>
        <OutputCard output={output} conversationId={conversationId ?? ''} />
      </BotThreadExtrasContext.Provider>
    );
  };
  if (refs.length === 1) return <div className={one}>{card(refs[0]!)}</div>;
  // 视频卡带画面、比文件卡高：各排各的，同一行里不留空档。
  const groups = [refs.filter((ref) => ref.kind === 'video'), refs.filter((ref) => ref.kind !== 'video')].filter((group) => group.length);
  return (
    <div className={stack}>
      {groups.map((group) => (
        <div key={outputKey(group[0]!)} className={grid}>
          {group.map(card)}
        </div>
      ))}
    </div>
  );
}
