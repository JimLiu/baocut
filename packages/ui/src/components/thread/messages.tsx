import {ImageLightbox} from '../media/image-lightbox.tsx';
import {useShell} from '../../state/shell-store.ts';
import {IMAGE as IMAGE_COPY} from '../image-preview-copy.ts';
import { memo, useEffect, useMemo, useState } from 'react';
import { localizeText, messageBrand, messageSkills, type AttachmentRef, type Id, type MediaHandle, type TimelineItem } from '@baocut/protocol';
import { UserMessage as UserBubble } from '@react-spectrum/ai';
import { ActionButton, Card, Content, Text } from '@react-spectrum/s2';
import AIMark from '@react-spectrum/s2/icons/AIMark';
import AlertTriangle from '@react-spectrum/s2/icons/AlertTriangle';
import Code from '@react-spectrum/s2/icons/Code';
import Brand from '@react-spectrum/s2/icons/Brand';
import Asset from '@react-spectrum/s2/icons/Asset';
import ImageIcon from '@react-spectrum/s2/icons/Image';
import InfoCircle from '@react-spectrum/s2/icons/InfoCircle';
import MovieCamera from '@react-spectrum/s2/icons/MovieCamera';
import ViewGrid from '@react-spectrum/s2/icons/ViewGrid';
import { style } from '@react-spectrum/s2/style' with { type: 'macro' };
import { T } from './thread-copy.ts';
import { HOME_COPY, sentAttachmentsLabel, SKILL_COPY } from '../../copy.ts';
import { formatClock } from '../../model/format.ts';
import { skillNameById } from '../../model/agent-skills.ts';
import { referenceDescription, referencesText } from '../../model/space-actions.ts';
import { useRuntime } from '../../runtime/context.tsx';
import { useSkills } from '../../state/skills-store.ts';
import { AgentMarkdown } from './agent-markdown.tsx';
import { useBotThreadExtras } from './bot-items.ts';
import { CopyButton } from './copy-button.tsx';
import { AnnotationsToken, videoTokenItems } from '../annotations-token.tsx';
import { SentWebNoteTokens, shotImg } from '../web-note-tokens.tsx';
import { M } from '../../model/browser-copy.ts';
import { parseWebNotesMessage } from '../../model/web-notes.ts';
import { BRAND_TOKEN_COPY } from '../skills/skills-copy.ts';

type Item<K extends TimelineItem['kind']> = Extract<TimelineItem, { kind: K }>;

const userRow = style({ display: 'flex', flexDirection: 'column', alignItems: 'end', gap: 4 });
/** 已发送的图片排在正文上方（原型 spectrum.css `.bc-ai-sent-attachments` :53-54）。 */
const sentAttachments = style({ display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 8 });
const sentPreview = style({ display: 'block', width: 80, height: 64, objectFit: 'cover' });
/**
 * 网页标注的截图（原型 web-notes.jsx `WebNoteShots`）：不进气泡，放在标签下面、气泡上面，一行右对齐；
 * 每张是整块元素（contain，不裁），文件名「网页标注 N.png」在右边。普通图片附件还是气泡里的上图下名、裁成 80 × 64。
 */
const sentWebShots = style({ display: 'flex', flexWrap: 'wrap', justifyContent: 'end', gap: 8, maxWidth: 'full' });
const sentWebPreview = style({ display: 'block', flexShrink: 0, width: 56, height: 32, objectFit: 'contain', borderRadius: 'sm', backgroundColor: 'gray-75' });
/** 网页标注的标签一行：和截图一样占满整行宽度、右对齐，不受别的标记行 75% 的限制。 */
const sentWebTags = style({ display: 'flex', justifyContent: 'end', maxWidth: 'full' });
const sentPlaceholder = style({
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  width: 80,
  height: 64,
  backgroundColor: 'gray-75',
  color: 'gray-600',
});
/** 用户消息的气泡是 S2 AI 的 UserMessage（原型 9bd7f6f）；正文保留换行，可以选中复制。 */
const userText = style({ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', userSelect: 'text' });
const contextLine = style({ display: 'flex', alignItems: 'center', gap: 4, font: 'ui-xs', color: 'gray-600', maxWidth: '[75%]' });
const agentRow = style({ display: 'flex', gap: 12, alignItems: 'start' });
const avatar = style({
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  flexShrink: 0,
  size: 24,
  borderRadius: 'full',
  backgroundColor: 'gray-100',
  color: 'gray-800',
  marginTop: 2,
});
const agentBody = style({ display: 'flex', flexDirection: 'column', gap: 4, flexGrow: 1, minWidth: 0 });
/** Bot 页的智能体消息（需求 §11.4，原型 page-bot.css `.bot-msg__bubble`）：不画头像，正文放进靠左的灰气泡。 */
const agentBubble = style({
  alignSelf: 'start',
  maxWidth: '[85%]',
  minWidth: 0,
  boxSizing: 'border-box',
  paddingX: 16,
  paddingY: 8,
  borderRadius: 'lg',
  backgroundColor: 'gray-100',
});
const actions = style({ display: 'flex', gap: 4, minHeight: 24 });
const notice = style({
  display: 'flex',
  alignItems: 'start',
  gap: 8,
  font: 'ui-sm',
  color: {
    default: 'gray-700',
    level: { error: 'negative', warning: 'gray-800' },
  },
  paddingX: 4,
});
const noticeIcon = style({ flexShrink: 0, marginTop: 2 });

/**
 * 已发送图片的只读句柄，按「会话:附件」记住（`media.resolve` 的附件定位），离过期不到一分钟就重新要。
 * 线程重画、来回切会话时不用每次都去要。
 */
const attachmentHandles = new Map<string, MediaHandle>();

function useAttachmentUrl(conversationId: Id, attachmentId: Id): { url: string | null; failed: boolean } {
  const runtime = useRuntime();
  const key = `${conversationId}:${attachmentId}`;
  const cached = attachmentHandles.get(key);
  const fresh = cached && Date.parse(cached.expiresAt) - Date.now() > 60_000 ? cached.url : null;
  const [state, setState] = useState<{ key: string; url: string | null; failed: boolean }>({ key, url: fresh, failed: false });
  const current = state.key === key ? state : { key, url: fresh, failed: false };

  useEffect(() => {
    if (current.url || current.failed) return;
    let cancelled = false;
    runtime
      .resolveMedia({ conversationId, attachmentId })
      .then((handle) => {
        attachmentHandles.set(key, handle);
        if (!cancelled) setState({ key, url: handle.url, failed: false });
      })
      .catch(() => {
        if (!cancelled) setState({ key, url: null, failed: true });
      });
    return () => {
      cancelled = true;
    };
  }, [runtime, conversationId, attachmentId, key, current.url, current.failed]);

  return { url: current.url, failed: current.failed };
}

/**
 * 已发送的一张图（原型 `UserMsg` :45-50）：上面是图，下面是文件名。图取不到时画图片图标。
 * `web` 是网页标注的截图：图在左、文件名在右，整块显示不裁（media.css `.bc-sent-web-shot`）。
 */
function SentAttachment({ conversationId, attachment, attachments, web = false }: { conversationId: Id; attachment: AttachmentRef; attachments: AttachmentRef[]; web?: boolean }) {
  const [preview,setPreview]=useState(false);
  const isImage=(a:AttachmentRef)=>a.kind==='image'||/\.(png|jpe?g|gif|webp|svg|avif)$/i.test(a.fileName);
  const candidate=(a:AttachmentRef)=>({target:{conversationId,attachmentId:a.id},name:a.fileName});
  const { url } = useAttachmentUrl(conversationId, attachment.id);
  return (
    <><ActionButton size={web ? 'S' : 'M'} UNSAFE_className={web ? 'bc-sent-web-shot' : 'bc-sent-attachment'} aria-label={`${IMAGE_COPY.openAttachment}: ${attachment.fileName}`} onPress={()=>{if(isImage(attachment))setPreview(true);else useShell.getState().openPane({kind:'file',target:{conversationId,attachmentId:attachment.id},name:attachment.fileName});}}>
      {url && isImage(attachment) ? (
        <img className={web ? sentWebPreview : sentPreview} src={url} alt={attachment.fileName} decoding="async" />
      ) : (
        <span className={sentPlaceholder} aria-hidden>
          <ImageIcon />
        </span>
      )}
      <Content>
        <Text slot="title">{attachment.fileName}</Text>
      </Content>
    </ActionButton>{preview&&<ImageLightbox files={attachments.filter(isImage).map(candidate)} initial={candidate(attachment)} conversationId={conversationId} onClose={()=>setPreview(false)}/>}</>
  );
}

/** 已发送标签点开后的截图：同一条消息里那张「网页标注 N.png」，整块显示。 */
function SentWebShotImage({ conversationId, attachment }: { conversationId: Id; attachment: AttachmentRef }) {
  const { url } = useAttachmentUrl(conversationId, attachment.id);
  return url ? <img className={shotImg} src={url} alt="" /> : null;
}

export const UserMessage = memo(function UserMessage({ item, conversationId }: { item: Item<'user-message'>; conversationId: Id }) {
  const context = item.context;
  const skillCatalog = useSkills((s) => s.skills);
  const attachments = item.attachments ?? [];
  const bot = useBotThreadExtras()?.userMessage ?? null;
  // 网页标注（产品设计 §3.2.3「网页标注」）：给智能体的那一段在正文末尾，气泡里只显示用户说的话，标注画成标签。
  const { body, notes: webNotes } = useMemo(() => parseWebNotesMessage(item.text), [item.text]);
  // 那一段里点了名的附件是标注的截图，单独排在气泡上面；别的附件照旧在气泡里。
  const [webShots, files] = useMemo(() => {
    const names = new Set(webNotes.flatMap((n) => (n.image ? [n.image] : [])));
    return [attachments.filter((a) => names.has(a.fileName)), attachments.filter((a) => !names.has(a.fileName))];
  }, [attachments, webNotes]);
  return (
    <div className={userRow} data-role="user" data-find-item={item.id}>
      {webNotes.length ? (
        // 网页标注（原型 agent-thread.jsx `UserMsg`）：标签一行在最上面，截图一行在下面，再是气泡。
        <div className={sentWebTags}>
          <SentWebNoteTokens
            notes={webNotes}
            shot={(note) => {
              const attachment = note.image ? webShots.find((a) => a.fileName === note.image) : undefined;
              return attachment ? <SentWebShotImage conversationId={conversationId} attachment={attachment} /> : null;
            }}
          />
        </div>
      ) : null}
      {webShots.length ? (
        <div className={sentWebShots} role="group" aria-label={M.annotate.sentShots}>
          {webShots.map((attachment) => (
            <SentAttachment key={attachment.id} conversationId={conversationId} attachment={attachment} attachments={webShots} web />
          ))}
        </div>
      ) : null}
      <UserBubble>
        {files.length ? (
          <div className={sentAttachments} role="group" aria-label={sentAttachmentsLabel()}>
            {files.map((attachment) => (
              <SentAttachment key={attachment.id} conversationId={conversationId} attachment={attachment} attachments={files} />
            ))}
          </div>
        ) : null}
        <div className={userText} data-find-body>{body}</div>
      </UserBubble>
      {context ? (
        <div className={contextLine} title={T.message.contextTitle}>
          <MovieCamera />
          <span>
            {T.message.context(context.videoName, context.revision, formatClock(context.playheadSeconds, { tenths: true }), context.selection.length)}
          </span>
        </div>
      ) : null}
      {item.references?.length ? (
        <div className={contextLine} title={item.references.map((ref) => T.withDetail(ref.name, referenceDescription(ref))).join('\n')}>
          <Asset />
          <span>{referencesText(item.references)}</span>
        </div>
      ) : null}
      {item.template ? (
        // 发送时挂着的场景模板（模板包规范 §5.2）：只是标记，模板正文与简报引导交给了智能体，不在正文里。
        <div className={contextLine}>
          <ViewGrid />
          <span>{HOME_COPY.templateToken(item.template.title)}</span>
        </div>
      ) : null}
      {messageSkills(item).map((skill) => (
        // 发送时点选的 skill（产品设计 §6.9），按挂上的顺序各一行：只是标记，SKILL.md 正文交给了智能体，不在正文里。
        <div key={skill.id} className={contextLine} title={skill.id}>
          <Code />
          <span>{SKILL_COPY.token(skillNameById(skillCatalog, skill.id, skill.name))}</span>
        </div>
      ))}
      {(() => {
        // 项目的与全局的 BRAND.md（产品设计 §6.9「项目品牌与全局品牌」）：带上了，或用户点掉了（只这一条）。
        const brand = messageBrand(item);
        return brand ? (
          <div className={contextLine} title={brand.paths.join('\n')}>
            <Brand />
            <span>{brand.state === 'applied' ? BRAND_TOKEN_COPY.chipApplied : BRAND_TOKEN_COPY.chipSkipped}</span>
          </div>
        ) : null;
      })()}
      {item.videoAnnotations?.length ? (
        // 随这条消息交出去的视频标注（产品设计 §3.2.3「视频标注」）：一帧一条，点一条打开那部视频，播放头放到那一帧。
        <div className={contextLine}>
          <AnnotationsToken items={videoTokenItems(item.videoAnnotations)} />
        </div>
      ) : null}
      <div className={actions}>
        <CopyButton text={body} />
        {bot ? bot(item, conversationId) : null}
      </div>
    </div>
  );
});

/**
 * 智能体回复：头像加 Markdown 正文。流式中没有光标，也没有「正在回复」：文字本身在往外走，这一轮在不在跑看回合页脚。
 * 复制在回合页脚（整轮正文一起复制），不再每条一个。
 */
export const AgentMessage = memo(function AgentMessage({
  item,
  conversationId,
  cwd,
}: {
  item: Item<'agent-message'>;
  conversationId: string;
  cwd?: string | null;
}) {
  const bot = useBotThreadExtras()?.agentMessage ?? null;
  const body = item.text ? <AgentMarkdown text={item.text} streaming={item.streaming} conversationId={conversationId} cwd={cwd} /> : null;
  if (bot) {
    return (
      <div className={agentRow} data-role="agent" data-find-item={item.id}>
        <div className={agentBody}>
          {body ? (
            <div className={agentBubble} data-find-body data-bubble="">
              {body}
            </div>
          ) : null}
          {bot(item, conversationId)}
        </div>
      </div>
    );
  }
  return (
    <div className={agentRow} data-role="agent" data-find-item={item.id}>
      <span className={avatar} aria-hidden>
        <AIMark />
      </span>
      <div className={agentBody} data-find-body>
        {body}
      </div>
    </div>
  );
});

export const NoticeLine = memo(function NoticeLine({ item }: { item: Item<'notice'> }) {
  const Icon = item.level === 'info' ? InfoCircle : AlertTriangle;
  return (
    <div className={notice({ level: item.level })} role={item.level === 'error' ? 'alert' : undefined}>
      <span className={noticeIcon}>
        <Icon />
      </span>
      <span>{localizeText(item.text, item.textRef)}</span>
    </div>
  );
});
