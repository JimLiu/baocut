import { memo } from 'react';
import type { Id, TimelineItem } from '@baocut/protocol';
import { UserMessage as UserBubble } from '@react-spectrum/ai';
import { Link } from '@react-spectrum/s2';
import Comment from '@react-spectrum/s2/icons/Comment';
import { style } from '@react-spectrum/s2/style' with { type: 'macro' };
import { artifactSourceLabel } from '../../model/artifacts-copy.ts';
import { useShell } from '../../state/shell-store.ts';

const row = style({ display: 'flex', flexDirection: 'column', alignItems: 'end', gap: 4, minWidth: 0 });
const from = style({ display: 'flex', alignItems: 'center', gap: 4, minWidth: 0, maxWidth: '[75%]', font: 'ui-xs', color: 'gray-600' });
const icon = style({ display: 'flex', flexShrink: 0, '--iconPrimary': { type: 'fill', value: 'currentColor' } });
const label = style({ minWidth: 0, overflowWrap: 'anywhere' });
const text = style({ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', userSelect: 'text' });

/**
 * 普通会话里由作品页面引起的一轮的开头（docs/design/artifacts §4，原型 agent-thread.jsx `ArtifactComment`）：上面一行写来自哪份作品，
 * 点标题打开它；下面是用户在页面上写的话，和自己打的消息一样靠右。页面上的后台动作做完也会叫醒智能体，那时没有人写的话，只有来由一行。
 * Bot 的频道与任务线程照旧用 `RelayRow`。
 */
export const ArtifactComment = memo(function ArtifactComment({
  item,
  conversationId,
}: {
  item: Extract<TimelineItem, { kind: 'relay' }>;
  conversationId: Id;
}) {
  const source = item.artifact;
  const line = artifactSourceLabel(source);
  const open = () => {
    if (source) useShell.getState().openPane({ kind: 'artifact', url: source.url, title: source.title, type: '', conversationId }, { conversationId });
  };
  return (
    <div className={row} data-role="user" data-find-item={item.id}>
      <div className={from}>
        <span className={icon} aria-hidden="true">
          <Comment />
        </span>
        <span className={label}>
          {source ? (
            <Link variant="secondary" isQuiet onPress={open}>
              {line}
            </Link>
          ) : (
            line
          )}
        </span>
      </div>
      {item.text ? (
        <UserBubble>
          <div className={text} data-find-body>
            {item.text}
          </div>
        </UserBubble>
      ) : null}
    </div>
  );
});
