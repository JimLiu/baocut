import { useCallback, useEffect, useState } from 'react';
import type { Id, RpcResult } from '@baocut/protocol';
import { useRuntime } from '../../runtime/context.tsx';
import { errorText } from './bot-actions.ts';

export type BotReadinessState = RpcResult<'channels.readiness'>;

/**
 * 开始前看缺什么（docs/design/bots §10.3）。Runtime 不推送变化：打开时、窗口重新拿到焦点时（用户多半刚从设置或系统设置回来）
 * 与 `key` 变了时各问一次；再问期间旧的结果照常显示。没问到时 `error` 说明原因，不挡着发消息。
 */
export function useBotReadiness(
  target: { channelId: Id } | { definitionId: string } | null,
  key = '',
): { readiness: BotReadinessState | null; error: string | null; refresh: () => void } {
  const { client } = useRuntime();
  const kind = target && ('channelId' in target ? 'channelId' : 'definitionId');
  const id = target && ('channelId' in target ? target.channelId : target.definitionId);
  const owner = `${kind}:${id}`;
  const [state, setState] = useState<{ owner: string; readiness: BotReadinessState | null; error: string | null } | null>(null);
  const [turn, setTurn] = useState(0);
  const refresh = useCallback(() => setTurn((n) => n + 1), []);

  useEffect(() => {
    if (!id) return;
    let live = true;
    client.request('channels.readiness', kind === 'channelId' ? { channelId: id } : { definitionId: id }).then(
      (readiness) => live && setState({ owner, readiness, error: null }),
      (error: unknown) => live && setState((old) => ({ owner, readiness: old?.owner === owner ? old.readiness : null, error: errorText(error) })),
    );
    return () => {
      live = false;
    };
  }, [client, kind, id, owner, key, turn]);

  useEffect(() => {
    if (!id) return;
    window.addEventListener('focus', refresh);
    return () => window.removeEventListener('focus', refresh);
  }, [id, refresh]);

  const mine = state?.owner === owner ? state : null;
  return { readiness: mine?.readiness ?? null, error: mine?.error ?? null, refresh };
}
