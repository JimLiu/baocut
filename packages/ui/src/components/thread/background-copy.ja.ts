import type { BackgroundMessages } from './background-copy.ts';

export const ja: BackgroundMessages = {
  dock: 'バックグラウンドコマンド',
  summary: (count, current) => (count > 1 ? `${count} · ${current}` : current),
  kind: { shell: 'コマンド', monitor: '監視', other: 'バックグラウンド処理' },
  stop: '停止',
  stopLabel: (title) => `停止：${title}`,
  stopFailed: (message) => `停止できませんでした：${message}`,
  stopUnknown: (title) => `停止を確認できませんでした。まだ実行中の可能性があります：${title}`,
  stopUnsupported: 'このエージェントでは、バックグラウンドコマンドを個別に停止できません。',
};
