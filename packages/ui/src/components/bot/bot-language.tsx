import { ComboBox, ComboBoxItem } from '@react-spectrum/s2';
import { style } from '@react-spectrum/s2/style' with { type: 'macro' };
import { languageLabel, languageOptions } from '../../model/library-glossary.ts';
import { useLocale } from '../../state/locale.ts';
import { BOTS_COPY as B } from './bots-copy.ts';

/** 「跟随界面语言」的键：存下来是 null。 */
const FOLLOW = 'ui';

const wide = style({ width: 'full' });
const narrow = style({ width: 240 });

/** 产物语言（docs/design/bots §5.3）：第一项跟随界面语言，其余是常用的几门，可以输入来找。 */
export function BotLanguageField({
  label,
  value,
  compact = false,
  isDisabled,
  onChange,
}: {
  label: string;
  value: string | null;
  compact?: boolean;
  isDisabled?: boolean;
  onChange: (tag: string | null) => void;
}) {
  const ui = languageLabel(useLocale());
  const items = [{ id: FOLLOW, name: B.intro.followUi(ui) }, ...languageOptions([value]).map((tag) => ({ id: tag, name: languageLabel(tag) }))];
  return (
    <ComboBox
      label={label}
      size={compact ? 'S' : 'M'}
      styles={compact ? narrow : wide}
      menuTrigger="focus"
      defaultItems={items}
      isDisabled={isDisabled}
      selectedKey={value ?? FOLLOW}
      onSelectionChange={(key) => {
        // 清空输入框时 key 是 null：没有选别的就留着原来的
        if (key === null) return;
        const next = key === FOLLOW ? null : String(key);
        if (next !== value) onChange(next);
      }}>
      {(item) => <ComboBoxItem id={item.id}>{item.name}</ComboBoxItem>}
    </ComboBox>
  );
}
