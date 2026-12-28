import { splitBatchTitle, type WorkItem } from '@baocut/protocol';
import { style } from '@react-spectrum/s2/style' with { type: 'macro' };

const line = style({ display: 'flex', minWidth: 0 });
const head = style({ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' });
const language = style({ flexShrink: 0, whiteSpace: 'pre' });

/** 一行里的任务标题。同一批的几件只有结尾的语言名不同，地方不够时截前半，语言名一直看得到。 */
export function TaskTitle({ item }: { item: WorkItem }) {
  const { head: text, tail } = splitBatchTitle(item);
  if (!tail) return text;
  return (
    <span className={line}>
      <span className={head}>{text}</span>
      <span className={language}>{tail}</span>
    </span>
  );
}
