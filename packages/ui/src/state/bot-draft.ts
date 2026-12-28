import { restoreDraft } from '../model/composer-draft.ts';
import { useDraftFiles } from './draft-files-store.ts';
import { useDraftImages } from './draft-images-store.ts';
import { useDraftSkills } from './draft-skills-store.ts';
import { useShell } from './shell-store.ts';

/** 还没建出来的内置 bot 没有会话：草稿先按它的定义记。 */
export const definitionDraftKey = (definitionId: string): string => `def:${definitionId}`;

/** 正在发第一句的：输入框还要用原来的键收尾，等它发完再搬。 */
const held = new Set<string>();

/** 发第一句之前占住草稿；返回的函数在发完（或没发成）以后调，把剩下的搬到新的对话里。 */
export function holdBotDraft(definitionId: string): (conversationId: string | null) => void {
  held.add(definitionId);
  // 输入框在 `onSend` 返回以后才放回没发出去的话、清掉发出去的附件：排在它后面。
  return (conversationId) =>
    void setTimeout(() => {
      held.delete(definitionId);
      if (conversationId) moveBotDraft(definitionId, conversationId);
    });
}

/** bot 建出来了：没发出去的话、图片、本机文件和 skill 跟着搬到它的对话里。 */
export function moveBotDraft(definitionId: string, conversationId: string): void {
  if (held.has(definitionId)) return;
  const from = definitionDraftKey(definitionId);
  const shell = useShell.getState();
  const text = shell.drafts[from];
  if (text) {
    shell.setDraft(conversationId, restoreDraft(text, shell.drafts[conversationId] ?? ''));
    shell.setDraft(from, '');
  }
  useDraftImages.getState().move(from, conversationId);
  useDraftSkills.getState().move(from, conversationId);
  const files = useDraftFiles.getState();
  const kept = files.files[from];
  if (kept?.length) {
    files.add(conversationId, kept, Infinity);
    files.sent(from, kept.map((file) => file.path));
  }
}
