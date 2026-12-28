import type { ArtifactRef } from '@baocut/protocol';
import ChevronRight from '@react-spectrum/s2/icons/ChevronRight';
import CloseCaptions from '@react-spectrum/s2/icons/CloseCaptions';
import FileText from '@react-spectrum/s2/icons/FileText';
import Image from '@react-spectrum/s2/icons/Image';
import Video from '@react-spectrum/s2/icons/Video';
import { iconStyle, style } from '@react-spectrum/s2/style' with { type: 'macro' };
import { entryOutputKind, outputKind, type OutputKind } from '../../model/bot.ts';
import type { ConversationOutput } from '../../model/conversation-outputs.ts';
import { BOT_COPY as C } from './bot-copy.ts';

/** 产物种类的图标（原型 model-bot.js `OUTPUT_KIND`）：Make 面板的产物卡、任务详情的产物行、产物页签与产物页共用。 */
export const OUTPUT_ICON: Record<OutputKind, typeof Video> = { video: Video, image: Image, subtitle: CloseCaptions, doc: FileText };

/** 产物的名字：写了名字用名字，没写的文件用文件名，都没有用种类。 */
export function outputLabel(ref: ArtifactRef): string {
  if (ref.label) return ref.label;
  if (ref.kind === 'file') return ref.path.split(/[\\/]/).pop() || ref.path;
  return C.make.outputKind[outputKind(ref) ?? 'doc'];
}

/**
 * 产物页签与产物页头部的名字与种类：引用写了名字用它；没写的文件用文件名，其余用对上的视频或 Space 条目的名字
 * （线程里不是任务产物的卡，键里只有 id），对不上才用种类。`space` 引用的种类看对上的条目。
 */
export function outputLook(ref: ArtifactRef, resolved: ConversationOutput | null): { label: string; kind: OutputKind } {
  return {
    label: !ref.label && ref.kind !== 'file' && resolved?.name ? resolved.name : outputLabel(ref),
    kind: ref.kind === 'space' && resolved && resolved.kind !== 'artifact' ? entryOutputKind(resolved.kind) : (outputKind(ref) ?? 'doc'),
  };
}

const link = style({
  display: 'flex',
  alignItems: 'center',
  gap: 8,
  width: 'full',
  minWidth: 0,
  boxSizing: 'border-box',
  paddingX: 8,
  paddingY: { default: 4, isCard: 8 },
  borderWidth: { default: 0, isCard: 1 },
  borderStyle: 'solid',
  borderColor: 'gray-200',
  borderRadius: 'default',
  backgroundColor: { default: 'transparent', ':hover': 'gray-100' },
  font: 'ui-sm',
  color: 'gray-800',
  textAlign: 'start',
  cursor: 'default',
  outlineStyle: { default: 'none', ':focus-visible': 'solid' },
  outlineColor: 'focus-ring',
  outlineWidth: 2,
  outlineOffset: 2,
});
/** 开不了页签的产物（幻灯片、设计稿）：同一行的样子，不能按。 */
const still = style({
  display: 'flex',
  alignItems: 'center',
  gap: 8,
  minWidth: 0,
  paddingX: 8,
  paddingY: { default: 4, isCard: 8 },
  borderWidth: { default: 0, isCard: 1 },
  borderStyle: 'solid',
  borderColor: 'gray-200',
  borderRadius: 'default',
  font: 'ui-sm',
  color: 'gray-800',
});
/** 卡片里的种类图标：放在 32px 的底块里。 */
const mark = style({
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  flexShrink: 0,
  size: { default: 16, isCard: 32 },
  borderRadius: 'default',
  backgroundColor: { default: 'transparent', isCard: 'gray-100' },
});
const texts = style({ display: 'flex', flexDirection: 'column', flexGrow: 1, minWidth: 0 });
const meta = style({ font: 'ui-xs', color: 'gray-600' });
const name = style({ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' });

/**
 * 任务详情「产物」里的一行（原型 page-bot-side.jsx `BotOutputLink`）：种类图标、名字、右箭头，按下在右栏推开它的产物页签。
 * 没有 `onOpen`（开不了页签的产物）时只画图标与名字。`card` 是任务卡里的样子：带边框，名字下面写种类。
 */
export function BotOutputLink({ output, onOpen, card = false }: { output: ArtifactRef; onOpen?: () => void; card?: boolean }) {
  const kind = outputKind(output) ?? 'doc';
  const Icon = OUTPUT_ICON[kind];
  const label = outputLabel(output);
  const content = (
    <>
      <span className={mark({ isCard: card })}>
        <Icon styles={iconStyle({ color: 'gray', size: 'S' })} />
      </span>
      <span className={texts}>
        <span className={name}>{label}</span>
        {card && label !== C.make.outputKind[kind] ? <span className={meta}>{C.make.outputKind[kind]}</span> : null}
      </span>
    </>
  );
  if (!onOpen) {
    return (
      <span className={still({ isCard: card })} title={label}>
        {content}
      </span>
    );
  }
  return (
    <button
      type="button"
      className={link({ isCard: card })}
      onClick={onOpen}
      aria-label={C.output.open(label, C.make.outputKind[kind])}
      title={output.kind === 'file' ? output.path : label}
    >
      {content}
      <ChevronRight styles={iconStyle({ color: 'gray', size: 'S' })} />
    </button>
  );
}
