import { useMemo, useState } from 'react';
import { intlLocale, type LibraryEntrySummary } from '@baocut/protocol';
import { ActionButton, Button, Checkbox, Picker, PickerItem, Text, TextField, ToastQueue } from '@react-spectrum/s2';
import ChevronLeftIcon from '@react-spectrum/s2/icons/ChevronLeft';
import { style } from '@react-spectrum/s2/style' with { type: 'macro' };
import { primaryLanguage } from '../../model/tools-models.ts';
import { defaultVoiceName } from '../../model/voice-capture.ts';
import {
  cleanVoiceId,
  initialTarget,
  linkLanguage,
  linkLanguages,
  linkProblem,
  linkTargets,
  type LinkProvider,
} from '../../model/voice-link.ts';
import { VOICE_LINK_COPY as M } from '../../model/voice-link-copy.ts';
import { rpcErrorText, voiceConsentStatement, VOICE_NAME_MAX, type VoiceEntry } from '../../model/voices-library.ts';
import { useRuntime } from '../../runtime/context.tsx';
import { linkVoice } from './voice-actions.ts';
import { CAPTURE_COPY as CC, MY_VOICES_COPY as COPY } from './voices-copy.ts';

/**
 * 我的声音 › 填已有的 Voice ID（设计稿 settings-voice-link.jsx，架构设计 §5.9）：已经在服务商那边有了自己的声音，把 ID 填进来就能用，
 * 不用录、也不上传。一页到底：哪家、ID、名字与语言（新建时才问）、本人声明（没说过时才问）。`voice` 给了就是往已有音色上填；
 * 那家已经填过就是改 ID，服务商锁定。不试探 ID 对不对：第一次合成时对方会说。判断与文案在 model/voice-link.ts。
 */

const wrap = style({ display: 'flex', flexDirection: 'column', gap: 16, minWidth: 0 });
const title = style({ margin: 0, font: 'title', color: 'gray-900', overflowWrap: 'anywhere' });
const lede = style({ margin: 0, font: 'ui-sm', color: 'gray-800', overflowWrap: 'anywhere' });
const row = style({ display: 'flex', alignItems: 'start', gap: 12, minWidth: 0 });
const lab = style({ flexShrink: 0, width: 112, paddingTop: 4, font: 'ui-sm', color: 'gray-700' });
const stack = style({ display: 'flex', flexDirection: 'column', gap: 4, flexGrow: 1, minWidth: 0 });
const detail = style({ margin: 0, font: 'ui-xs', color: 'gray-600', overflowWrap: 'anywhere' });
const warn = style({ margin: 0, font: 'ui-xs', color: 'notice-900', overflowWrap: 'anywhere' });
const field = style({ width: 'full', maxWidth: 400 });
const acts = style({ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, paddingTop: 12 });
const footText = style({ flexGrow: 1, flexBasis: 0, minWidth: 200, font: 'ui-xs', color: 'gray-600', overflowWrap: 'anywhere' });

export function VoiceLinkForm({
  voice,
  entry,
  entries,
  providers,
  preselect,
  onCancel,
  onSaved,
}: {
  /** 往哪只已有的音色上填；新建时 null。 */
  voice: LibraryEntrySummary | null;
  /** `voice` 的完整条目（摘要里没有 ID）。 */
  entry: VoiceEntry | null;
  /** 我的声音已经读到的条目：同一家填过同一个 ID 时提醒。 */
  entries: readonly VoiceEntry[];
  providers: readonly LinkProvider[];
  /** 从哪家来：预选它；`voice` 已经填过这家时就是改 ID。 */
  preselect: string | null;
  onCancel: () => void;
  onSaved: (saved: VoiceEntry, provider: Pick<LinkProvider, 'providerId' | 'label'>) => void;
}) {
  const runtime = useRuntime();
  const current = (preselect && entry?.links?.[preselect]) || null;
  const targets = useMemo(
    () => (current ? providers.filter((p) => p.providerId === preselect).map((p) => ({ ...p, why: null })) : linkTargets(providers, voice)),
    [current, preselect, providers, voice],
  );
  const [providerId, setProviderId] = useState(() => (current ? preselect : initialTarget(targets, preselect)));
  const [voiceId, setVoiceId] = useState(current?.voiceId ?? '');
  const [name, setName] = useState(() =>
    defaultVoiceName(
      CC.namePlaceholder,
      entries.map((e) => e.content.name),
    ),
  );
  const [picked, setPicked] = useState(() => primaryLanguage(intlLocale()));
  const [consent, setConsent] = useState(false);
  const [saving, setSaving] = useState(false);

  const target = targets.find((t) => t.providerId === providerId) ?? null;
  const declared = !!voice?.consentDeclared;
  const languages = linkLanguages(target);
  const language = linkLanguage(target, picked);
  const problem = target ? linkProblem(voiceId, target.providerId, entries, voice?.id ?? null) : null;
  const canSave = !!target && !problem && (!!voice || !!name.trim()) && (declared || consent);
  const heading = voice ? (current ? M.titleChange(voice.name) : M.titleFor(voice.name)) : M.title;

  const save = async () => {
    if (!target || !canSave || saving) return;
    setSaving(true);
    try {
      const saved = await linkVoice(runtime, {
        providerId: target.providerId,
        voiceId: cleanVoiceId(voiceId),
        ...(voice ? { id: voice.id } : { name: name.trim(), language: languages.length ? language : null }),
        ...(declared ? {} : { consent: { declared: true, statement: voiceConsentStatement() } }),
      });
      onSaved(saved, target);
    } catch (error) {
      ToastQueue.negative(CC.saveFailed(rpcErrorText(error)), { timeout: 8000 });
      setSaving(false);
    }
  };

  return (
    <section className={wrap} aria-label={heading}>
      <div>
        <ActionButton isQuiet size="S" onPress={onCancel}>
          <ChevronLeftIcon />
          <Text>{CC.back}</Text>
        </ActionButton>
      </div>
      <h2 className={title}>{heading}</h2>
      <p className={lede}>{M.lede}</p>
      <div className={row}>
        <span className={lab}>{M.provider}</span>
        <div className={stack}>
          <Picker
            aria-label={M.provider}
            placeholder={M.pick}
            menuWidth={320}
            selectedKey={providerId}
            isDisabled={!!current}
            disabledKeys={targets.filter((t) => t.why).map((t) => t.providerId)}
            onSelectionChange={(key) => key !== null && setProviderId(String(key))}
            styles={field}>
            {targets.map((t) => (
              <PickerItem key={t.providerId} id={t.providerId} textValue={t.label}>
                <Text slot="label">{t.label}</Text>
                <Text slot="description">{t.why ?? (t.connected ? t.where : M.offline(t.where))}</Text>
              </PickerItem>
            ))}
          </Picker>
          {target && !target.connected ? <p className={detail}>{M.offlinePicked}</p> : null}
        </div>
      </div>
      <div className={row}>
        <span className={lab}>{M.voiceId}</span>
        <div className={stack}>
          <TextField
            aria-label={M.voiceId}
            placeholder={target?.sample ?? M.voiceIdPlaceholder}
            value={voiceId}
            onChange={setVoiceId}
            autoFocus
            autoComplete="off"
            spellCheck="false"
            styles={field}
          />
          {target ? (
            <p className={detail}>
              {target.where}
              {target.models ? ` · ${M.modelsOnly(target.models)}` : null}
            </p>
          ) : null}
          <p className={detail}>{M.scopeNote}</p>
          {problem?.kind === 'duplicate' ? (
            <p className={warn} role="status">
              {problem.line}
            </p>
          ) : null}
        </div>
      </div>
      {voice ? null : (
        <div className={row}>
          <span className={lab}>{M.name}</span>
          <TextField
            aria-label={M.name}
            placeholder={CC.namePlaceholder}
            value={name}
            maxLength={VOICE_NAME_MAX}
            onChange={setName}
            styles={field}
          />
        </div>
      )}
      {!voice && languages.length ? (
        <div className={row}>
          <span className={lab}>{M.language}</span>
          <div className={stack}>
            <Picker
              aria-label={M.language}
              items={languages}
              selectedKey={language}
              onSelectionChange={(key) => key !== null && setPicked(String(key))}
              styles={field}>
              {(l) => <PickerItem id={l.key}>{l.label}</PickerItem>}
            </Picker>
            <p className={detail}>{M.languageHint}</p>
          </div>
        </div>
      ) : null}
      {declared ? null : (
        <Checkbox isSelected={consent} onChange={setConsent}>
          {voiceConsentStatement()}
        </Checkbox>
      )}
      <div className={acts}>
        <Button variant="accent" size="S" isPending={saving} isDisabled={!canSave} onPress={() => void save()}>
          {voice ? COPY.saveEdit : COPY.save}
        </Button>
        <Button variant="secondary" size="S" isDisabled={saving} onPress={onCancel}>
          {COPY.cancel}
        </Button>
        <span className={footText}>{target ? M.sideFor(target.label) : M.sideOther}</span>
      </div>
    </section>
  );
}
