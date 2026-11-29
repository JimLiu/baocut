import { useRef, useState, type ReactNode } from 'react';
import { newId } from '@baocut/protocol';
import { ActionButton, Popover, ToastQueue } from '@react-spectrum/s2';
import Close from '@react-spectrum/s2/icons/Close';
import { iconStyle, style } from '@react-spectrum/s2/style' with { type: 'macro' };
import { Button as RACButton } from 'react-aria-components';
import { M } from '../model/browser-copy.ts';
import { displayUrl } from '../model/web-address.ts';
import { webNoteName, webNoteToken, type DraftWebNote, type SentWebNote } from '../model/web-notes.ts';
import { itemKey, workspaceKey, EMPTY_WORKSPACE } from '../model/workspace.ts';
import { useRuntime } from '../runtime/context.tsx';
import { useBrowser } from '../state/browser-store.ts';
import { useShell } from '../state/shell-store.ts';

/** composer 上方与已发送消息里的引用标签同一个样子（composer.tsx `tag`、annotations-token.tsx `token`）。 */
const token = style({
  display: 'flex',
  alignItems: 'center',
  gap: 2,
  maxWidth: 'full',
  minWidth: 0,
  height: 24,
  borderRadius: 'default',
  backgroundColor: { default: 'transparent', isDraft: 'gray-100' },
  font: 'ui-xs',
  color: { default: 'gray-600', isDraft: 'gray-800' },
  boxSizing: 'border-box',
});
const open = style({
  display: 'flex',
  alignItems: 'center',
  gap: 4,
  minWidth: 0,
  height: 24,
  paddingX: 4,
  borderRadius: 'default',
  borderWidth: 0,
  backgroundColor: { default: 'transparent', isHovered: 'gray-200', isPressed: 'gray-300' },
  color: 'inherit',
  font: 'ui-xs',
  cursor: 'default',
  outlineStyle: { default: 'none', isFocusVisible: 'solid' },
  outlineColor: 'focus-ring',
  outlineWidth: 2,
});
/** 和页面上的序号钮同一个样子（原型 web-notes.css `.wnote-token__n`）。 */
const badge = style({
  flexShrink: 0,
  size: 16,
  borderRadius: 'full',
  backgroundColor: 'blue-900',
  color: 'gray-25',
  fontSize: '[10px]',
  fontWeight: 'bold',
  lineHeight: '[16px]',
  textAlign: 'center',
});
const label = style({ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' });
const list = style({ display: 'flex', flexWrap: 'wrap', gap: 4, maxWidth: 'full', justifyContent: { default: 'start', isSent: 'end' } });
const panel = style({ display: 'flex', flexDirection: 'column', alignItems: 'start', gap: 8, width: 320, maxWidth: '[calc(100vw - 32px)]' });
export const shotImg = style({ display: 'block', maxWidth: 'full', maxHeight: 160, borderRadius: 'sm', backgroundColor: 'gray-100', objectFit: 'contain' });
const facts = style({ margin: 0, font: 'ui-xs', color: 'gray-700', overflowWrap: 'anywhere' });
const said = style({ margin: 0, font: 'ui-sm', color: 'gray-900', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' });
const none = style({ margin: 0, font: 'ui-xs', color: 'gray-600' });
const url = style({ margin: 0, font: 'ui-xs', color: 'gray-600', overflowWrap: 'anywhere' });
const acts = style({ display: 'flex', flexWrap: 'wrap', gap: 8 });
const closeIcon = iconStyle({ size: 'XS' });

type TokenNote = (DraftWebNote | SentWebNote) & { n: number };

/**
 * 已发送标签的「显示这个网页」：这个会话里已经有标签停在这一页就切过去，没有才开新标签。
 * 标签此刻的网址看 `browser` 主题；宿主还没报上来时退回标签打开时的网址。
 */
function showWebPage(url: string) {
  const shell = useShell.getState();
  const { route } = shell;
  const { views, tabs } = useBrowser.getState();
  const book = route.tab === 'home' ? workspaceKey(route.conversationId, route.projectId) : null;
  const same = book
    ? (shell.workspaces[book] ?? EMPTY_WORKSPACE).tabs.find((t) => t.kind === 'web' && !t.agentTab && (tabs.find((v) => v.tab === views[t.id])?.url ?? t.url) === url)
    : undefined;
  if (same) shell.selectPane(itemKey(same));
  else shell.openPane({ kind: 'web', id: newId('web'), url });
}

/** 草稿里「显示这个元素」：选中那个网页标签，再让宿主把元素滚进视野闪一下；标签已经关了就在新标签里打开那一页。 */
function useRevealNote() {
  const web = useRuntime().host.web;
  return (note: DraftWebNote) => {
    const shell = useShell.getState();
    const { route } = shell;
    const book = route.tab === 'home' ? workspaceKey(route.conversationId, route.projectId) : null;
    const key = itemKey({ kind: 'web', id: note.tabId, url: '' });
    const here = book ? (shell.workspaces[book] ?? EMPTY_WORKSPACE).tabs.some((t) => itemKey(t) === key) : false;
    if (!here) {
      shell.openPane({ kind: 'web', id: newId('web'), url: note.url });
      return;
    }
    shell.selectPane(key);
    // 标签切过来、视图显示出来以后再滚（同原型的 300 毫秒）。
    setTimeout(() => {
      const viewId = useBrowser.getState().views[note.tabId];
      if (!viewId || !web?.noteReveal) return;
      void web.noteReveal(viewId, note.id).then(
        (ok) => {
          if (!ok) ToastQueue.neutral(M.annotate.gone, { timeout: 4000 });
        },
        () => ToastQueue.neutral(M.annotate.gone, { timeout: 4000 }),
      );
    }, 300);
  };
}

/**
 * 一条网页标注的引用标签（产品设计 §3.2.3「网页标注」，原型 web-notes.jsx `WebNoteToken`）：前面是和页面上一样的序号，
 * 「网页标注 / 元素的名字」。点开看元素截图、尺寸、用户的话与网址。草稿（给了 `onRemove`）可以移除、「显示这个元素」回到那个标签；
 * 已发送的消息里只读，桌面端有「显示这个网页」（发出去后页面上的徽标已经去掉，只能回到那一页）。
 */
function WebNoteToken({ note, onRemove, sent, shot }: { note: TokenNote; onRemove?: () => void; sent: boolean; shot?: ReactNode }) {
  const embedded = !!useRuntime().host.web;
  const reveal = useRevealNote();
  const [isOpen, setOpen] = useState(false);
  const anchor = useRef<HTMLSpanElement>(null);
  const name = webNoteName(note);
  const text = webNoteToken(note);
  const crop = 'crop' in note ? note.crop : '';
  const draft = 'tabId' in note ? note : null;
  return (
    <span ref={anchor} className={token({ isDraft: !sent })}>
      <RACButton className={open} aria-expanded={isOpen} aria-haspopup="dialog" aria-label={M.annotate.tokenLabel(note.n, name)} onPress={() => setOpen((v) => !v)}>
        <span className={badge} aria-hidden="true">
          {note.n}
        </span>
        <span className={label}>{text}</span>
      </RACButton>
      {onRemove ? (
        <ActionButton isQuiet size="XS" aria-label={`${M.annotate.remove} · ${M.annotate.tokenLabel(note.n, name)}`} onPress={onRemove}>
          <Close styles={closeIcon} data-bc-icons="own" />
        </ActionButton>
      ) : null}
      <Popover triggerRef={anchor} isOpen={isOpen} onOpenChange={setOpen} placement={sent ? 'bottom end' : 'top start'} aria-label={M.annotate.tokenLabel(note.n, name)}>
        <div className={panel}>
          {/* 元素不在视口里时宿主没截到图：不画坏图。 */}
          {crop ? <img className={shotImg} src={crop} alt="" /> : (shot ?? null)}
          <p className={facts}>
            {name} · {M.annotate.size(note.width, note.height)}
          </p>
          {note.note ? <p className={said}>{note.note}</p> : <p className={none}>{M.annotate.noNote}</p>}
          <p className={url}>{displayUrl(note.url)}</p>
          <div className={acts}>
            {draft && embedded ? (
              <ActionButton
                size="S"
                onPress={() => {
                  setOpen(false);
                  reveal(draft);
                }}>
                {M.annotate.show}
              </ActionButton>
            ) : null}
            {!draft && embedded && /^https?:/i.test(note.url) ? (
              <ActionButton
                size="S"
                onPress={() => {
                  setOpen(false);
                  showWebPage(note.url);
                }}>
                {M.annotate.showPage}
              </ActionButton>
            ) : null}
            {onRemove ? (
              <ActionButton
                size="S"
                isQuiet
                onPress={() => {
                  setOpen(false);
                  onRemove();
                }}>
                {M.annotate.remove}
              </ActionButton>
            ) : null}
          </div>
        </div>
      </Popover>
    </span>
  );
}

/** 输入框上方的网页标注草稿：一条一个标签，编号按草稿里的顺序；移除一条后面的往前补号（页面上的徽标随之重画）。 */
export function DraftWebNoteTokens({ notes, onRemove }: { notes: readonly DraftWebNote[]; onRemove: (id: string) => void }) {
  if (!notes.length) return null;
  return (
    <>
      {notes.map((n, i) => (
        <WebNoteToken key={n.id} note={{ ...n, n: i + 1 }} sent={false} onRemove={() => onRemove(n.id)} />
      ))}
    </>
  );
}

/**
 * 已发送消息里的网页标注（从正文末尾那一段读回来的）：只读，和别的引用标签一起右对齐。
 * `shot` 画点开后的那张截图（同一条消息里的附件，由消息那边去要地址）；没有截图的那条不画。
 */
export function SentWebNoteTokens({ notes, shot }: { notes: readonly SentWebNote[]; shot?: (note: SentWebNote) => ReactNode }) {
  if (!notes.length) return null;
  return (
    <span className={list({ isSent: true })} role="group" aria-label={M.annotate.sent}>
      {notes.map((n) => (
        <WebNoteToken key={n.n} note={n} sent shot={shot?.(n)} />
      ))}
    </span>
  );
}
