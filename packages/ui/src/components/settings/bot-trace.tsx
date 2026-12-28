import { useEffect, useState, type ReactNode } from 'react';
import type { BotTrace, Id, RpcResult, WorkItem } from '@baocut/protocol';
import { ActionButton, Picker, PickerItem } from '@react-spectrum/s2';
import { style } from '@react-spectrum/s2/style' with { type: 'macro' };
import { useRuntime } from '../../runtime/context.tsx';
import { useChannels } from '../../state/channels-store.ts';
import { useConnection } from '../../state/connection-store.ts';
import { BOT_COPY } from '../bot/bot-copy.ts';
import { errorText } from '../bot/bot-actions.ts';
import { formatWhen } from '../bot/bot-format.ts';
import { stateName } from '../bot/task-detail.tsx';
import { copyText } from './agent-command-block.tsx';
import { BOT_TRACE_COPY as C } from './bot-trace-copy.ts';
import { Group } from './general-settings.tsx';

/*
 * 设置 → 诊断 →「Bot」（BOT-NF-09）：选一个 bot 与它的一件任务，按时间看状态变化（带机器可读的原因）、
 * 报告的送达、自动建议的运行与换上下文。只读；开着时选了哪件就取一次，不订阅。原因与错误是写给排查用的
 * 英文代码，照原样显示。
 */

type Detail = RpcResult<'workItems.get'>;

const pickers = style({ display: 'flex', flexWrap: 'wrap', alignItems: 'end', gap: 12, paddingY: 16 });
const picker = style({ width: 260 });
const blockBox = style({ display: 'flex', flexDirection: 'column', gap: 8, paddingBottom: 16 });
const blockTitle = style({ margin: 0, font: 'ui-sm', fontWeight: 'medium', color: 'gray-700' });
const list = style({ display: 'flex', flexDirection: 'column', gap: 4, margin: 0, padding: 0, listStyleType: 'none', font: 'ui-sm', color: 'gray-800' });
const entry = style({ display: 'flex', flexWrap: 'wrap', columnGap: 8, overflowWrap: 'anywhere', userSelect: 'text' });
const muted = style({ font: 'ui-sm', color: 'gray-600' });
const code = style({ font: 'code-sm', color: 'gray-700' });

function Block({ title, children }: { title: string; children: ReactNode[] }) {
  return (
    <div className={blockBox} role="group" aria-label={title}>
      <h3 className={blockTitle}>{title}</h3>
      {children.length ? <ul className={list}>{children}</ul> : <span className={muted}>{C.none}</span>}
    </div>
  );
}

function SessionRow({ label, id }: { label: string; id: Id }) {
  return (
    <li className={entry}>
      <span>{label}</span>
      <span className={code}>{id}</span>
      <ActionButton isQuiet size="XS" onPress={() => void copyText(id, label)}>
        {C.copy}
      </ActionButton>
    </li>
  );
}

/** 请求一份数据；`key` 变了就重取，慢的旧结果不盖新的。 */
function useFetched<T>(key: string | null, load: () => Promise<T>): { data: T | null; error: string | null } {
  const [state, setState] = useState<{ key: string | null; data: T | null; error: string | null }>({ key: null, data: null, error: null });
  useEffect(() => {
    if (!key) return;
    let live = true;
    load().then(
      (data) => live && setState({ key, data, error: null }),
      (error: unknown) => live && setState({ key, data: null, error: errorText(error) }),
    );
    return () => {
      live = false;
    };
    // `load` 只随 key 变。
  }, [key]);
  return state.key === key ? state : { data: null, error: null };
}

export function BotTracePanel() {
  const runtime = useRuntime();
  const connected = useConnection((s) => s.state.status === 'connected');
  const channels = useChannels((s) => s.channels).map((s) => s.channel);
  const [channelPick, setChannel] = useState<Id | null>(null);
  const [itemPick, setItem] = useState<Id | null>(null);
  const channelId = channels.some((c) => c.id === channelPick) ? channelPick : (channels[0]?.id ?? null);
  const live = connected && channelId ? channelId : null;
  const trace = useFetched<BotTrace>(live, () => runtime.client.request('bot.trace', { channelId: live! }));
  const tasks = useFetched<{ items: WorkItem[] }>(live, () => runtime.client.request('workItems.list', { channelId: live!, limit: 100 }));
  const itemId = tasks.data?.items.some((x) => x.id === itemPick) ? itemPick : null;
  const detail = useFetched<Detail>(connected ? itemId : null, () => runtime.client.request('workItems.get', { id: itemId! }));
  const at = (iso: string) => <span className={muted}>{formatWhen(iso, null)}</span>;
  const error = trace.error ?? tasks.error ?? detail.error;

  if (!channels.length) {
    return (
      <Group title={C.title} lead={C.hint}>
        <div className={pickers}>
          <span className={muted}>{C.noBots}</span>
        </div>
      </Group>
    );
  }
  const handoffs = trace.data?.handoffs.filter((h) => !itemId || h.workItemId === itemId || h.workItemId === null) ?? [];
  const threadId = detail.data?.item.threadId ?? null;
  return (
    <Group title={C.title} lead={C.hint}>
      <div className={pickers}>
        <Picker
          label={C.bot}
          size="S"
          styles={picker}
          selectedKey={channelId}
          onSelectionChange={(key) => {
            setChannel(String(key));
            setItem(null);
          }}>
          {channels.map((c) => (
            <PickerItem key={c.id} id={c.id}>
              {c.name}
            </PickerItem>
          ))}
        </Picker>
        <Picker
          label={C.task}
          size="S"
          styles={picker}
          placeholder={C.pickTask}
          isDisabled={!tasks.data?.items.length}
          selectedKey={itemId}
          onSelectionChange={(key) => setItem(String(key))}>
          {(tasks.data?.items ?? []).map((item) => (
            <PickerItem key={item.id} id={item.id}>
              {item.title}
            </PickerItem>
          ))}
        </Picker>
      </div>
      {error ? (
        <div className={blockBox} role="alert">
          <span className={muted}>{BOT_COPY.common.failed(error)}</span>
        </div>
      ) : null}
      {trace.data ? (
        <div className={blockBox}>
          <ul className={list}>
            <SessionRow label={C.botSession} id={trace.data.conversationId} />
            {threadId ? <SessionRow label={C.taskSession} id={threadId} /> : null}
          </ul>
        </div>
      ) : null}
      {detail.data ? (
        <>
          <Block title={C.changes}>
            {[...detail.data.transitions].reverse().map((t, index) => (
              <li key={`${t.at}:${index}`} className={entry}>
                {at(t.at)}
                <span>{BOT_COPY.detail.transition(stateName(t.from), stateName(t.to), BOT_COPY.detail.actor[t.actor])}</span>
                <span className={code}>{t.cause}</span>
                {t.note ? <span className={muted}>{t.note}</span> : null}
              </li>
            ))}
          </Block>
          <Block title={C.reports}>
            {[...detail.data.reports].reverse().map((r) => (
              <li key={r.id} className={entry}>
                {at(r.createdAt)}
                <span>{r.headline}</span>
                <span className={code}>{r.stop}</span>
                <span className={muted}>{[C.delivery[r.delivery], r.fallback ? C.fallback : null].filter(Boolean).join(' · ')}</span>
              </li>
            ))}
          </Block>
        </>
      ) : null}
      {trace.data ? (
        <>
          <Block title={C.runs}>
            {trace.data.makeRuns.map((run) => (
              <li key={run.id} className={entry}>
                {at(run.at)}
                <span>{C.trigger[run.trigger]}</span>
                <span className={muted}>{run.error ? C.failed(run.error) : run.reason ? C.skipped(run.reason) : C.run(run.candidates, run.shown)}</span>
              </li>
            ))}
          </Block>
          <Block title={C.restarts}>
            {handoffs.map((h) => (
              <li key={`${h.conversationId}:${h.generation}`} className={entry}>
                {at(h.at)}
                <span className={code}>{`#${h.generation}`}</span>
                <span>{h.workItemId ? C.taskSession : C.botSession}</span>
                <span className={muted}>{h.text.split('\n').find((x) => x.trim()) ?? ''}</span>
              </li>
            ))}
          </Block>
        </>
      ) : null}
    </Group>
  );
}
