import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { ActionButton, Button, TextArea } from '@react-spectrum/s2';
import Close from '@react-spectrum/s2/icons/Close';
import Comment from '@react-spectrum/s2/icons/Comment';
import { iconStyle, style } from '@react-spectrum/s2/style' with { type: 'macro' };
import type { WebPick } from '../../host.ts';
import { M } from '../../model/browser-copy.ts';
import { webNoteName, type DraftWebNote } from '../../model/web-notes.ts';

/**
 * 网页标签里的网页标注（产品设计 §3.3、§3.2.3「网页标注」，内置浏览器设计 §9；原型 web-notes.jsx）。页面是宿主的原生视图：悬停高亮、
 * 编号徽标和外框由宿主画在页面上；这里只画界面这一侧——选取横条，和选中元素、点徽标之后的那张小卡片。卡片打开时原生视图先藏起来，
 * 在它的位置放那一刻的截图（同样大小），外框照元素的位置画，卡片贴着它；用户写的话从不进页面。
 */

const bar = style({
  display: 'flex',
  alignItems: 'center',
  gap: 8,
  paddingX: 12,
  paddingY: 4,
  font: 'ui-sm',
  flexShrink: 0,
  backgroundColor: 'blue-100',
  color: 'blue-1000',
  borderBottomWidth: 1,
  borderTopWidth: 0,
  borderStartWidth: 0,
  borderEndWidth: 0,
  borderStyle: 'solid',
  borderColor: 'gray-100',
});
const barIcon = iconStyle({ size: 'S', color: 'informative' });
const barText = style({ flexGrow: 1, minWidth: 0, overflowWrap: 'anywhere' });
/** 截图那一层盖满占位块：设备像素的图按占位块的 CSS 宽度缩放。 */
const stillLayer = style({ position: 'absolute', inset: 0, overflow: 'hidden', backgroundColor: 'gray-25' });
// 截图按原来的宽高比铺满宽度、贴着顶边，不拉伸：截图是点中那一刻的视图，之后视图的高度可能变了（选取模式结束、横条收起，
// 占位块高出一截），拉成占位块的高度外框就对不上元素。
const stillImage = style({ position: 'absolute', top: 0, left: 0, width: 'full', height: 'auto', userSelect: 'none' });
/** 选中的元素：一圈蓝框（原型 `.wnote-hover.is-chosen`）。 */
const outline = style({
  position: 'absolute',
  boxSizing: 'border-box',
  borderWidth: 2,
  borderStyle: 'solid',
  borderColor: 'blue-900',
  borderRadius: 'sm',
  pointerEvents: 'none',
});
/** 问一句话的小卡片（原型 `.wnote-card`）：落在元素下面，下面放不下就放上面。 */
const card = style({
  position: 'absolute',
  width: 320,
  maxWidth: '[calc(100% - 16px)]',
  boxSizing: 'border-box',
  display: 'flex',
  flexDirection: 'column',
  gap: 8,
  padding: 12,
  borderRadius: 'lg',
  backgroundColor: 'layer-2',
  boxShadow: 'elevated',
});
const cardName = style({ margin: 0, font: 'ui-xs', color: 'gray-700', overflowWrap: 'anywhere' });
const cardNote = style({ margin: 0, font: 'ui-sm', color: 'gray-900', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' });
const cardNone = style({ margin: 0, font: 'ui-xs', color: 'gray-600' });
const cardHead = style({ display: 'flex', alignItems: 'start', gap: 4 });
const grow = style({ flexGrow: 1, minWidth: 0 });
const cardActs = style({ display: 'flex', justifyContent: 'end', gap: 8 });
const fullWidth = style({ width: 'full' });

const CARD_WIDTH = 320;
/** 卡片大约多高：决定放在元素下面还是上面。 */
const CARD_HEIGHT = 176;

type Rect = { x: number; y: number; width: number; height: number };

/** 选取横条（原型 `.wnote-bar`）：在地址栏下面，说怎么用、这个页面已经有几条，「完成」退出。 */
export function WebPickBar({ here, onDone }: { here: number; onDone: () => void }) {
  return (
    <div className={bar} role="status">
      <Comment styles={barIcon} />
      <span className={barText}>
        {M.annotate.bar}
        {here ? ` · ${M.annotate.barCount(here)}` : ''}
      </span>
      <ActionButton size="S" onPress={onDone}>
        {M.annotate.done}
      </ActionButton>
    </div>
  );
}

/** 卡片的位置：元素下面 8 像素，放不下且上面放得下时放在元素上面；左右收在占位块里。 */
export function cardPlace(rect: Rect, frame: { width: number; height: number }): { left: number; top: number } {
  const left = Math.max(8, Math.min(rect.x, frame.width - CARD_WIDTH - 8));
  const below = rect.y + rect.height + 8;
  const top = below + CARD_HEIGHT > frame.height && rect.y > CARD_HEIGHT + 8 ? rect.y - CARD_HEIGHT : Math.min(below, Math.max(8, frame.height - CARD_HEIGHT));
  return { left, top };
}

/**
 * 原生视图藏起来时的那一层：那一刻的截图、元素的外框、贴着它的卡片。`rect` 是页面的 CSS 像素，`zoom` 是标签的缩放（页面的
 * 1 个 CSS 像素在界面上是 `zoom / 100` 个）。Esc 关掉卡片。
 */
function StillOverlay({
  still,
  rect,
  zoom,
  label,
  onEscape,
  children,
}: {
  still: string;
  rect: Rect;
  zoom: number;
  label: string;
  onEscape: () => void;
  children: React.ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  const [frame, setFrame] = useState({ width: 0, height: 0 });
  const placed = frame.width > 0;
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => setFrame({ width: el.clientWidth, height: el.clientHeight });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  // 卡片量好位置、画出来之后把焦点放进去（输入框，没有就是第一个按钮）：用户接着打字进卡片，Esc 关得掉。
  // 不靠 autoFocus：卡片要等量完占位块才画，焦点原先在输入区时 autoFocus 不生效。
  useEffect(() => {
    if (placed) cardRef.current?.querySelector<HTMLElement>('textarea, button')?.focus();
  }, [placed]);
  const k = zoom / 100;
  const box = { x: rect.x * k, y: rect.y * k, width: rect.width * k, height: rect.height * k };
  const place = cardPlace(box, frame);
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    event.stopPropagation();
    onEscape();
  };
  return (
    <div ref={ref} className={stillLayer} onKeyDown={onKeyDown}>
      {still ? <img className={stillImage} src={still} alt="" draggable={false} /> : null}
      <div className={outline} style={{ left: box.x, top: box.y, width: box.width, height: box.height }} />
      {placed ? (
        <div ref={cardRef} className={card} role="dialog" aria-label={label} style={place}>
          {children}
        </div>
      ) : null}
    </div>
  );
}

/** 选中一个元素后问一句话（原型 `.wnote-card`）：可以不写；⌘Enter（Windows 上 Ctrl+Enter）确定，Esc 取消。 */
export function WebPickCard({
  pick,
  zoom,
  onAdd,
  onCancel,
}: {
  pick: WebPick;
  zoom: number;
  onAdd: (note: string) => void;
  onCancel: () => void;
}) {
  const [text, setText] = useState('');
  const name = webNoteName(pick);
  return (
    <StillOverlay still={pick.still} rect={pick.rect} zoom={zoom} label={`${M.annotate.card} · ${name}`} onEscape={onCancel}>
      <p className={cardName}>{name}</p>
      <TextArea
        aria-label={M.annotate.placeholder}
        placeholder={M.annotate.placeholder}
        value={text}
        onChange={setText}
        styles={fullWidth}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
            event.preventDefault();
            onAdd(text);
          } else event.continuePropagation();
        }}
      />
      <div className={cardActs}>
        <Button variant="secondary" size="S" onPress={onCancel}>
          {M.annotate.cancel}
        </Button>
        <Button variant="accent" size="S" onPress={() => onAdd(text)}>
          {M.annotate.add}
        </Button>
      </div>
    </StillOverlay>
  );
}

/** 点了页面上的编号徽标（原型 `WebNoteBadge` 的弹出）：这一条的名字和话，可以从对话中移除。 */
export function WebNoteCard({
  note,
  number,
  still,
  rect,
  zoom,
  onRemove,
  onClose,
}: {
  note: DraftWebNote;
  number: number;
  still: string;
  rect: Rect;
  zoom: number;
  onRemove: () => void;
  onClose: () => void;
}) {
  const name = webNoteName(note);
  return (
    <StillOverlay still={still} rect={rect} zoom={zoom} label={M.annotate.tokenLabel(number, name)} onEscape={onClose}>
      <div className={cardHead}>
        <p className={`${cardName} ${grow}`}>{M.annotate.tokenLabel(number, name)}</p>
        <ActionButton isQuiet size="XS" aria-label={M.annotate.close} onPress={onClose}>
          <Close />
        </ActionButton>
      </div>
      {note.note ? <p className={cardNote}>{note.note}</p> : <p className={cardNone}>{M.annotate.noNote}</p>}
      <div className={cardActs}>
        <ActionButton size="S" onPress={onRemove}>
          {M.annotate.remove}
        </ActionButton>
      </div>
    </StillOverlay>
  );
}
