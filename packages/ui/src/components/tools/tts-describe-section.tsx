import type { ReactNode } from 'react';
import type { SpeechVoiceDescription } from '@baocut/protocol';
import { SegmentedControl, SegmentedControlItem, Text, ToggleButton } from '@react-spectrum/s2';
import { style } from '@react-spectrum/s2/style' with { type: 'macro' };
import { describeCategories, pickedTerms, toggleTerm, vocabularyNote, vocabularyPresets } from '../../model/tts-describe.ts';
import { M } from '../../model/tools-tts-copy.ts';
import type { TtsDraft } from '../../model/tools-tts.ts';
import { DESCRIBE_VOICES } from '../../model/tts-quick-test.ts';
import { TTS_LOCAL_COPY } from '../models/tts-local-copy.ts';
import { detail, Row, ToolTextArea } from './tool-parts.tsx';

/* 生成语音页「声音」一节的「描述一个声音」（设计稿 tool-tts-form.jsx `VoiceSection` 的 describe 与 panel-tts-local.jsx `OmniDescribe`）。 */

const chips = style({ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 4, flexGrow: 1, flexBasis: 0, minWidth: 0 });

type Patch = (patch: Partial<TtsDraft>) => void;

/** 节头右边的切换：选一个音色，或描述一个声音。 */
export function VoiceBySwitch({ value, onChange }: { value: TtsDraft['voiceBy']; onChange: (value: TtsDraft['voiceBy']) => void }) {
  return (
    <SegmentedControl aria-label={M.describe.mode} selectedKey={value} onSelectionChange={(key) => onChange(key as TtsDraft['voiceBy'])}>
      <SegmentedControlItem id="pick">{M.describe.pick}</SegmentedControlItem>
      <SegmentedControlItem id="describe">{M.describe.describe}</SegmentedControlItem>
    </SegmentedControl>
  );
}

function Chips({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className={chips} role="group" aria-label={label}>
      {children}
    </div>
  );
}

function Chip({ label, isSelected, onPress }: { label: string; isSelected: boolean; onPress: () => void }) {
  return (
    <ToggleButton size="S" isSelected={isSelected} onChange={onPress}>
      <Text>{label}</Text>
    </ToggleButton>
  );
}

/** 描述声音的那几个控件：自由描述是三句现成的加一个输入框；按词表描述的是每类一行芯片，每类至多一项。 */
export function DescribeVoice({ draft, spec, patch }: { draft: TtsDraft; spec: SpeechVoiceDescription; patch: Patch }) {
  if (spec.kind === 'free') {
    return (
      <>
        <Chips label={M.describe.examples}>
          {DESCRIBE_VOICES.map((v) => (
            <Chip key={v.k} label={v.label} isSelected={draft.description.trim() === v.text} onPress={() => patch({ description: v.text })} />
          ))}
        </Chips>
        <ToolTextArea
          compact
          label={TTS_LOCAL_COPY.describeLabel}
          placeholder={TTS_LOCAL_COPY.describePlaceholder}
          value={draft.description}
          onChange={(description) => patch({ description })}
        />
        <span className={detail}>{M.describe.hint}</span>
      </>
    );
  }
  const presets = vocabularyPresets(draft.describeTerms, spec, draft.language);
  const picked = pickedTerms(draft.describeTerms, spec, draft.language);
  return (
    <>
      {presets.length ? (
        <Row label={M.describe.examples}>
          <Chips label={M.describe.examples}>
            {presets.map((p) => (
              <Chip key={p.key} label={p.label} isSelected={p.selected} onPress={() => patch({ describeTerms: { ...p.terms } })} />
            ))}
          </Chips>
        </Row>
      ) : null}
      {describeCategories(spec, draft.language).map((c) => (
        <Row key={c.id} label={c.label}>
          <Chips label={c.label}>
            {c.options.map((o) => (
              <Chip
                key={o.term}
                label={o.label}
                isSelected={picked.some((p) => p.category === c.id && p.term === o.term)}
                onPress={() => patch({ describeTerms: toggleTerm(draft.describeTerms, c.id, o.term) })}
              />
            ))}
          </Chips>
        </Row>
      ))}
      <span className={detail}>{vocabularyNote(draft, spec)}</span>
    </>
  );
}
