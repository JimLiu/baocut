import { RpcError } from '@baocut/protocol';
import { RcRecordings } from '@baocut/protocol/messages/runtime-core';
import { connectionSubmitter, type TrustedPrincipal } from '../gateway.ts';
import type { RpcHandlers } from '../handlers.ts';
import { decodePcm, type RecordingListener } from './listening.ts';
import { unavailable, type RecordingService } from './recording-service.ts';

type RecordingMethod =
  | 'recordings.sources'
  | 'recordings.list'
  | 'recordings.status'
  | 'recordings.start'
  | 'recordings.cancel'
  | 'recordings.pause'
  | 'recordings.resume'
  | 'recordings.stop'
  | 'recordings.discard'
  | 'recordings.recover'
  | 'recordings.excludeWindows'
  | 'recordings.listenModel'
  | 'recordings.listenStart'
  | 'recordings.listenPush'
  | 'recordings.listenStop';

/**
 * `recordings.*` 的处理函数（屏幕录制设计 §7、§12）。只录 Runtime 所在的这台电脑：桌面端与本机的 CLI 可以调，浏览器（Web 服务）与
 * 对外服务一律拒绝（`RECORDING_UNAVAILABLE`），远程会话不能把服务器的桌面当成用户的桌面。`excludeWindows` 说的是桌面端自己的窗口，
 * `listen*` 送来的是提词窗的麦克风声音，都只有桌面端可以调。
 */
export function recordingMethods(recordings: () => RecordingService | null): Pick<RpcHandlers['methods'], RecordingMethod> {
  const own = (principal: TrustedPrincipal): RecordingService => {
    if (principal.kind === 'web' || principal.kind === 'service') {
      throw unavailable('remote', RcRecordings.remote());
    }
    const service = recordings();
    if (!service) throw unavailable('unsupported', RcRecordings.unsupportedPlatform());
    return service;
  };
  const desktop = (principal: TrustedPrincipal, what: string): RecordingService => {
    const service = own(principal);
    if (principal.kind !== 'desktop') throw new RpcError('forbidden', `Only the BaoCut desktop app can ${what}`);
    return service;
  };
  const listener = (principal: TrustedPrincipal): RecordingListener => desktop(principal, 'listen for the teleprompter').listener;
  return {
    'recordings.sources': (_p, principal) => own(principal).sources(),
    'recordings.list': (_p, principal) => ({ recordings: own(principal).list() }),
    'recordings.status': (p, principal) => ({ recording: own(principal).status(p.recordingId) }),
    'recordings.start': async (p, principal) => ({ recording: await own(principal).start(p, connectionSubmitter(principal)) }),
    'recordings.cancel': async (p, principal) => ({ recording: await own(principal).cancel(p.recordingId) }),
    'recordings.pause': async (p, principal) => ({ recording: await own(principal).pause(p.recordingId) }),
    'recordings.resume': async (p, principal) => ({ recording: await own(principal).resume(p.recordingId) }),
    'recordings.stop': async (p, principal) => ({ recording: await own(principal).stop(p.recordingId) }),
    'recordings.discard': (p, principal) => own(principal).discard(p.recordingId),
    'recordings.recover': async (p, principal) => ({ recording: await own(principal).recover(p.recordingId, connectionSubmitter(principal)) }),
    'recordings.excludeWindows': async (p, principal) => ({
      applied: await desktop(principal, 'keep its windows out of a recording').excludeWindows(principal.connectionId, p.windowIds),
    }),
    'recordings.listenModel': async (_p, principal) => ({ model: await listener(principal).model() }),
    'recordings.listenStart': (p, principal) => ({ state: listener(principal).start(principal.connectionId, p.language) }),
    'recordings.listenPush': (p, principal) => listener(principal).push(principal.connectionId, decodePcm(p.pcm), p.at),
    'recordings.listenStop': (_p, principal) => {
      listener(principal).stop(principal.connectionId);
      return { state: 'idle' };
    },
  };
}
