import { useState } from 'react';
import type { BackgroundWorkItem, Id } from '@baocut/protocol';
import { ActionButton, Disclosure, DisclosurePanel, DisclosureTitle, ToastQueue } from '@react-spectrum/s2';
import { style } from '@react-spectrum/s2/style' with { type: 'macro' };
import { elapsedLabel } from '../../model/agent-turn.ts';
import { backgroundTitle, latestBackground } from '../../model/background-work.ts';
import { useRuntime } from '../../runtime/context.tsx';
import { useNow } from '../use-now.ts';
import { BACKGROUND_COPY as C } from './background-copy.ts';

const box = style({
  marginBottom: 8,
  paddingX: 4,
  borderRadius: 'lg',
  backgroundColor: 'gray-50',
  borderWidth: 1,
  borderStyle: 'solid',
  borderColor: 'gray-200',
});
const head = style({ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0, font: 'ui-sm' });
const headKey = style({ flexShrink: 0, fontWeight: 'bold', color: 'gray-800' });
const headSum = style({ minWidth: 0, color: 'gray-700', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' });
const list = style({
  display: 'flex',
  flexDirection: 'column',
  gap: 2,
  maxHeight: 240,
  margin: 0,
  padding: 0,
  overflow: 'auto',
  listStyleType: 'none',
});
const row = style({
  display: 'flex',
  alignItems: 'center',
  gap: 8,
  boxSizing: 'border-box',
  width: 'full',
  minHeight: 36,
  paddingX: 8,
  paddingY: 4,
  font: 'ui-sm',
  color: 'gray-800',
});
const main = style({ display: 'flex', flexDirection: 'column', gap: 2, flexGrow: 1, flexShrink: 1, minWidth: 0 });
const ellipsis = { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } as const;
const what = style({ ...ellipsis, fontWeight: 'medium' });
const code = style({ ...ellipsis, font: 'code-xs', color: 'gray-600' });
const time = style({ flexShrink: 0, font: 'ui-xs', color: 'gray-500', whiteSpace: 'nowrap' });
const action = style({ flexShrink: 0 });

/**
 * 输入框上方的后台命令（产品设计 §3.2.3「后台命令」，原型 agent-background.jsx `AgentBackgroundDock`）：智能体放在后台、还在跑的命令，
 * 例如一个本地服务；有才出现，在待办上面。收起时「后台命令 · 2 · npm run dev」，点开一行一个：说明、命令原文、跑了多久与「停止」。
 * 停止只停这一项，不影响正在跑的回合；停好了它自己从清单里消失。默认收起；换会话时由调用方换 key 收起。
 */
export function BackgroundDock({ items, conversationId }: { items: readonly BackgroundWorkItem[] | undefined; conversationId: Id }) {
  const latest = items?.length ? latestBackground(items) : null;
  if (!items || !latest) return null;
  return (
    <section className={box} aria-label={C.dock}>
      <Disclosure isQuiet size="S">
        <DisclosureTitle>
          <span className={head}>
            <span className={headKey}>{C.dock}</span>
            <span className={headSum}>{C.summary(items.length, backgroundTitle(latest))}</span>
          </span>
        </DisclosureTitle>
        <DisclosurePanel>
          <ul className={list}>
            {items.map((item) => (
              <BackgroundRow key={item.id} item={item} conversationId={conversationId} />
            ))}
          </ul>
        </DisclosurePanel>
      </Disclosure>
    </section>
  );
}

function BackgroundRow({ item, conversationId }: { item: BackgroundWorkItem; conversationId: Id }) {
  const runtime = useRuntime();
  const [stopping, setStopping] = useState(false);
  const title = backgroundTitle(item);
  const stop = async () => {
    setStopping(true);
    try {
      const status = await runtime.stopBackgroundWork(conversationId, item.id);
      if (status === 'unknown') ToastQueue.negative(C.stopUnknown(title), { timeout: 5000 });
      else if (status === 'unsupported') ToastQueue.negative(C.stopUnsupported, { timeout: 5000 });
    } catch (error) {
      ToastQueue.negative(C.stopFailed((error as Error).message), { timeout: 5000 });
    } finally {
      setStopping(false);
    }
  };
  return (
    <li className={row}>
      <span className={main}>
        <span className={what} title={title}>
          {title}
        </span>
        {item.command && item.command !== title ? (
          <span className={code} title={item.command}>
            {item.command}
          </span>
        ) : null}
      </span>
      <BackgroundClock startedAt={item.startedAt} />
      {item.canStop ? (
        <ActionButton isQuiet size="S" styles={action} aria-label={C.stopLabel(title)} isPending={stopping} onPress={() => void stop()}>
          {C.stop}
        </ActionButton>
      ) : null}
    </li>
  );
}

/** 跑了多久：只有它自己每秒重渲。 */
function BackgroundClock({ startedAt }: { startedAt: string }) {
  const now = useNow(1000);
  const started = Date.parse(startedAt);
  return Number.isFinite(started) ? (
    <span className={time} style={{ fontVariantNumeric: 'tabular-nums' }}>
      {elapsedLabel(now - started)}
    </span>
  ) : null;
}
