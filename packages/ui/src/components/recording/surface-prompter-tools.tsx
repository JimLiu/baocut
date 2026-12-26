import { useEffect, useRef, useState, type ReactElement } from 'react';
import {
  ActionButton,
  Button,
  DialogTrigger,
  Menu,
  MenuItem,
  MenuSection,
  MenuTrigger,
  Popover,
  Slider,
  SubmenuTrigger,
  Text,
  ToggleButton,
  Tooltip,
  TooltipTrigger,
} from '@react-spectrum/s2';
import Add from '@react-spectrum/s2/icons/Add';
import ChevronDown from '@react-spectrum/s2/icons/ChevronDown';
import Close from '@react-spectrum/s2/icons/Close';
import Delete from '@react-spectrum/s2/icons/Delete';
import Edit from '@react-spectrum/s2/icons/Edit';
import FileText from '@react-spectrum/s2/icons/FileText';
import FlipHorizontal from '@react-spectrum/s2/icons/FlipHorizontal';
import FullScreen from '@react-spectrum/s2/icons/FullScreen';
import FullScreenExit from '@react-spectrum/s2/icons/FullScreenExit';
import Pause from '@react-spectrum/s2/icons/Pause';
import Play from '@react-spectrum/s2/icons/Play';
import TextSize from '@react-spectrum/s2/icons/TextSize';
import Transcript from '@react-spectrum/s2/icons/Transcript';
import { intlLocale, localizeText } from '@baocut/protocol';
import type { RecordingPrompterScript } from '../../host.ts';
import {
  ALPHA,
  caretAt,
  MAX_UNITS,
  parseScript,
  PROMPTER_MODES,
  readingTime,
  SIZE,
  SPEED,
  speedInBar,
  speedOf,
  stripMarkdown,
  type PrompterMode,
} from '../../model/recording-prompter.ts';
import { decodeSubtitleText } from '../../model/subtitles.ts';
import { languageOptions } from '../../model/tools-models.ts';
import { setPrompterOpen, useRecordingPrompter } from '../../state/recording-prompter-store.ts';
import { MinusIcon } from '../minus-icon.tsx';
import { act, doneEdit, editScript, replaceScript, setScript, usePrompterRun } from './prompter-run.ts';
import { RP } from './recording-prompter-copy.ts';
import { useSurface } from './recording-surface.tsx';
import type { PrompterPopup } from './use-prompter-room.ts';

/*
 * 提词窗的工具条与编辑稿子（录制提词器设计 §2、§3）。
 *   · 工具条浮在稿子上面、不占地方，悬停或用键盘走到时出现：暂停 / 继续、滚动方式（带语言）、速度、外观（字号与不透明度）、镜像、
 *     编辑稿子、铺满这块屏幕、收起。窗窄于 420 时速度收进「外观」。
 *   · 编辑：一整块可以打字的地方，下面是带入、清空、字数与「完成」。
 */

const MODE_TEXT: Record<PrompterMode, { name(): string; hint(): string }> = {
  steady: { name: () => RP.steady, hint: () => RP.steadyHint },
  gated: { name: () => RP.gated, hint: () => RP.gatedHint },
  follow: { name: () => RP.follow, hint: () => RP.followHint },
};

const number = (n: number): string => new Intl.NumberFormat(intlLocale()).format(n);
const TIME_UNIT = { seconds: 'second', minutes: 'minute', hours: 'hour' } as const;

function Tip({ label, children }: { label: string; children: ReactElement }) {
  return (
    <TooltipTrigger placement="top">
      {children}
      <Tooltip>{label}</Tooltip>
    </TooltipTrigger>
  );
}

/** 收起提词窗：稿子和念到哪都留着。 */
function CloseButton() {
  const s = useSurface();
  const onPress = () => {
    setPrompterOpen(false);
    void s.act({ type: 'prompter-open', open: false });
  };
  return (
    <Tip label={RP.close}>
      <ActionButton isQuiet size="S" aria-label={RP.close} onPress={onPress}>
        <Close />
      </ActionButton>
    </Tip>
  );
}

/** 滚动方式：三档，加上跟随语音用的语言（缺省自动判断）。 */
function ModeMenu({ popup }: { popup: PrompterPopup }) {
  const s = useSurface();
  const mode = useRecordingPrompter((x) => x.mode);
  const language = useRecordingPrompter((x) => x.language);
  const patch = useRecordingPrompter((x) => x.patch);
  const languages = languageOptions(s.state.prompter.follow?.languages ?? [], RP.languageAuto).map((o) => ({ ...o, key: o.key || 'auto' }));
  // 选过的语言现在的模型不认得：仍列出来，看得见选的是什么。
  const current = languages.find((o) => o.key === language) ?? languageOptions([language])[1]!;
  const listed = languages.includes(current) ? languages : [...languages, current];
  return (
    <MenuTrigger direction={popup.side} isOpen={popup.id === 'mode'} onOpenChange={(open) => popup.toggle('mode', open)}>
      <ActionButton isQuiet size="S" aria-label={RP.modeNow(MODE_TEXT[mode].name())}>
        <Text>
          <span className="bc-rtp-pick">
            {MODE_TEXT[mode].name()}
            <ChevronDown />
          </span>
        </Text>
      </ActionButton>
      <Menu aria-label={RP.mode}>
        <MenuSection
          aria-label={RP.mode}
          selectionMode="single"
          disallowEmptySelection
          selectedKeys={[mode]}
          onSelectionChange={(keys) => {
            const next = PROMPTER_MODES.find((m) => keys !== 'all' && keys.has(m));
            if (next) patch({ mode: next });
          }}>
          {PROMPTER_MODES.map((m) => (
            <MenuItem key={m} id={m} textValue={MODE_TEXT[m].name()}>
              <Text slot="label">{MODE_TEXT[m].name()}</Text>
              <Text slot="description">{MODE_TEXT[m].hint()}</Text>
            </MenuItem>
          ))}
        </MenuSection>
        <MenuSection aria-label={RP.language}>
          <SubmenuTrigger>
            <MenuItem id="language" textValue={RP.scriptLanguage}>
              <Text slot="label">{RP.scriptLanguage}</Text>
              <Text slot="description">{current.label}</Text>
            </MenuItem>
            <Menu
              aria-label={RP.scriptLanguage}
              selectionMode="single"
              disallowEmptySelection
              selectedKeys={[current.key]}
              onSelectionChange={(keys) => {
                const next = keys === 'all' ? undefined : [...keys][0];
                if (next !== undefined) patch({ language: String(next) });
              }}>
              {listed.map((o) => (
                <MenuItem key={o.key} id={o.key} textValue={o.label}>
                  {o.label}
                </MenuItem>
              ))}
            </Menu>
          </SubmenuTrigger>
        </MenuSection>
      </Menu>
    </MenuTrigger>
  );
}

/** 外观：字号、背景不透明度；窗太窄时速度也在这里。 */
function LookPopover({ popup, withSpeed, speed }: { popup: PrompterPopup; withSpeed: boolean; speed: number }) {
  const size = useRecordingPrompter((x) => x.size);
  const alpha = useRecordingPrompter((x) => x.alpha);
  const patch = useRecordingPrompter((x) => x.patch);
  const words = usePrompterRun((x) => x.doc.words);
  return (
    <DialogTrigger isOpen={popup.id === 'look'} onOpenChange={(open) => popup.toggle('look', open)}>
      <Tip label={RP.look}>
        <ActionButton isQuiet size="S" aria-label={RP.look}>
          <TextSize />
        </ActionButton>
      </Tip>
      <Popover placement={popup.side} hideArrow padding="none" aria-label={RP.lookOf} UNSAFE_className="bc-rtp-look">
        <Slider size="S" label={RP.size} minValue={SIZE.min} maxValue={SIZE.max} step={SIZE.step} value={size} onChange={(v) => patch({ size: v })} />
        <Slider
          size="S"
          label={RP.alpha}
          minValue={ALPHA.min / 100}
          maxValue={ALPHA.max / 100}
          step={ALPHA.step / 100}
          formatOptions={{ style: 'percent' }}
          value={alpha / 100}
          onChange={(v) => patch({ alpha: Math.round(v * 100) })}
        />
        {withSpeed ? (
          <Slider
            size="S"
            label={words ? RP.speedWords : RP.speedChars}
            minValue={SPEED.min}
            maxValue={SPEED.max}
            step={SPEED.step}
            value={speed}
            onChange={(v) => patch({ speed: v })}
          />
        ) : null}
      </Popover>
    </DialogTrigger>
  );
}

export function PrompterTools({ width, full, mode, popup }: { width: number; full: boolean; mode: PrompterMode; popup: PrompterPopup }) {
  const s = useSurface();
  const { doc, run } = usePrompterRun();
  const mirror = useRecordingPrompter((x) => x.mirror);
  const saved = useRecordingPrompter((x) => x.speed);
  const patch = useRecordingPrompter((x) => x.patch);
  const speed = speedOf(doc, saved);
  const timed = mode !== 'follow';
  const inBar = speedInBar(width);
  const fullLabel = full ? RP.restore : RP.full;
  return (
    <div className="bc-rtp-tools" role="toolbar" aria-label={RP.title}>
      <Tip label={run.playing ? RP.pauseTip : RP.playTip}>
        <ActionButton isQuiet size="S" aria-label={run.playing ? RP.pause : RP.play} onPress={() => act('toggle')}>
          {run.playing ? <Pause /> : <Play />}
        </ActionButton>
      </Tip>
      <ModeMenu popup={popup} />
      {timed && inBar ? (
        <span className="bc-rtp-speed" role="group" aria-label={RP.speed}>
          <Tip label={RP.slowerTip}>
            <ActionButton isQuiet size="S" aria-label={RP.slower} isDisabled={speed <= SPEED.min} onPress={() => act('slower')}>
              <MinusIcon />
            </ActionButton>
          </Tip>
          <span className="bc-rtp-speed__v" role="status">
            {doc.words ? RP.perMinuteWords(number(speed)) : RP.perMinuteChars(number(speed))}
          </span>
          <Tip label={RP.fasterTip}>
            <ActionButton isQuiet size="S" aria-label={RP.faster} isDisabled={speed >= SPEED.max} onPress={() => act('faster')}>
              <Add />
            </ActionButton>
          </Tip>
        </span>
      ) : null}
      <span className="bc-rtp-tools__gap" />
      <LookPopover popup={popup} withSpeed={timed && !inBar} speed={speed} />
      <Tip label={RP.mirrorTip}>
        <ToggleButton isQuiet size="S" aria-label={RP.mirror} isSelected={mirror} onChange={(v) => patch({ mirror: v })}>
          <FlipHorizontal />
        </ToggleButton>
      </Tip>
      <Tip label={RP.edit}>
        <ActionButton isQuiet size="S" aria-label={RP.edit} onPress={editScript}>
          <Edit />
        </ActionButton>
      </Tip>
      <Tip label={fullLabel}>
        <ActionButton isQuiet size="S" aria-label={fullLabel} onPress={() => void s.act({ type: 'prompter-full', full: !full })}>
          {full ? <FullScreenExit /> : <FullScreen />}
        </ActionButton>
      </Tip>
      <CloseButton />
    </div>
  );
}

// ---- 编辑 ----

const textOf = (script: RecordingPrompterScript): string => {
  if (script.from === 'video') return script.text.trim();
  const raw = decodeSubtitleText(script.bytes).replace(/^\uFEFF/, '');
  return /\.(?:md|markdown)$/i.test(script.name) ? stripMarkdown(raw) : raw.replace(/\r\n?/g, '\n').trim();
};

/** 编辑稿子。带入的是拷贝：在这里改字不动原来的文稿与文件。 */
export function PrompterEditor({ popup }: { popup: PrompterPopup }) {
  const s = useSurface();
  const text = useRecordingPrompter((x) => x.text);
  const saved = useRecordingPrompter((x) => x.speed);
  const { doc, run } = usePrompterRun();
  const area = useRef<HTMLTextAreaElement>(null);
  // 带入或清空之后的一句话，可以撤销；接着改字就收起。
  const [done, setDone] = useState<{ text: string; undo: string | null } | null>(null);

  // 光标放在正念到的那一句：长稿子念到一半改字时不用从头找。
  useEffect(() => {
    const el = area.current;
    if (!el) return;
    const at = caretAt(text, doc, run.pos);
    el.focus();
    el.setSelectionRange(at, at);
    // 只在进来时放一次
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const replace = (next: string, said: string) => setDone({ text: said, undo: replaceScript(next) });
  const bring = async (from: 'video' | 'file') => {
    const reply = await s.act({ type: 'prompter-script', from });
    if (!reply.ok) return setDone({ text: RP.importFailed(localizeText(reply.message, reply.messageRef)), undo: null });
    if (!reply.script) return;
    const next = textOf(reply.script);
    if (!parseScript(next).total) return setDone({ text: RP.importFailed(RP.emptyScript), undo: null });
    replace(next, reply.script.from === 'video' ? RP.importedVideo : RP.importedFile(reply.script.name));
  };

  const over = doc.total > MAX_UNITS;
  const { unit, value } = readingTime(doc.total, speedOf(doc, saved));
  const time = new Intl.NumberFormat(intlLocale(), { style: 'unit', unit: TIME_UNIT[unit], unitDisplay: 'long' }).format(value);
  const count = number(doc.total);
  const size = over ? RP.tooLong(number(MAX_UNITS), count) : doc.total ? (doc.words ? RP.sizeWords : RP.sizeChars)(count, doc.total, time) : '';
  return (
    <div className="bc-rtp-edit">
      <textarea
        ref={area}
        className="bc-rtp-edit__text"
        dir="auto"
        aria-label={RP.script}
        value={text}
        spellCheck={false}
        placeholder={RP.placeholder}
        onChange={(e) => {
          setDone(null);
          setScript(e.target.value);
        }}
      />
      {done ? (
        <div className="bc-rtp-edit__said" role="status">
          <span>{done.text}</span>
          {done.undo !== null ? (
            <Button
              size="S"
              variant="secondary"
              onPress={() => {
                replaceScript(done.undo!);
                setDone(null);
              }}>
              {RP.undo}
            </Button>
          ) : null}
        </div>
      ) : null}
      <div className="bc-rtp-edit__bar">
        <MenuTrigger direction={popup.side} isOpen={popup.id === 'import'} onOpenChange={(open) => popup.toggle('import', open)}>
          <ActionButton size="S" aria-label={RP.importScript}>
            <Text>
              <span className="bc-rtp-pick">
                {RP.import}
                <ChevronDown />
              </span>
            </Text>
          </ActionButton>
          <Menu aria-label={RP.importScript} onAction={(key) => void bring(key === 'video' ? 'video' : 'file')}>
            {s.state.prompter.video ? (
              <MenuItem key="video" id="video" textValue={RP.fromVideo}>
                <Transcript />
                <Text slot="label">{RP.fromVideo}</Text>
              </MenuItem>
            ) : null}
            <MenuItem key="file" id="file" textValue={RP.fromFile}>
              <FileText />
              <Text slot="label">{RP.fromFile}</Text>
              <Text slot="description">{RP.fileHint}</Text>
            </MenuItem>
          </Menu>
        </MenuTrigger>
        <Tip label={RP.clear}>
          <ActionButton isQuiet size="S" aria-label={RP.clear} isDisabled={!text} onPress={() => replace('', RP.cleared)}>
            <Delete />
          </ActionButton>
        </Tip>
        <span className={`bc-rtp-edit__size${over ? ' is-over' : ''}`} role="status">
          {size}
        </span>
        <Button size="S" variant="accent" isDisabled={!doc.total || over} onPress={doneEdit}>
          {RP.done}
        </Button>
        <CloseButton />
      </div>
    </div>
  );
}
