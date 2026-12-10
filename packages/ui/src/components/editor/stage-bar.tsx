import { useEffect, useMemo, useState, type ReactElement, type RefObject } from 'react';
import type { AssetRecord, Id, Localized, Sequence } from '@baocut/protocol';
import { EditLabel } from '@baocut/protocol/messages/ui';
import {
  ActionButton,
  Button,
  ButtonGroup,
  Content,
  Dialog,
  DialogContainer,
  DialogTrigger,
  Form,
  Heading,
  Menu,
  MenuItem,
  MenuSection,
  MenuTrigger,
  NumberField,
  Popover,
  Switch,
  Text,
  ToastQueue,
  ToggleButton,
  Tooltip,
  TooltipTrigger,
} from '@react-spectrum/s2';
import AspectRatio from '@react-spectrum/s2/icons/AspectRatio';
import CloseCaptions from '@react-spectrum/s2/icons/CloseCaptions';
import Comment from '@react-spectrum/s2/icons/Comment';
import FullScreen from '@react-spectrum/s2/icons/FullScreen';
import Layers from '@react-spectrum/s2/icons/Layers';
import Lock from '@react-spectrum/s2/icons/Lock';
import SpeedFast from '@react-spectrum/s2/icons/SpeedFast';
import TemplateIcon from '@react-spectrum/s2/icons/Template';
import TranscriptIcon from '@react-spectrum/s2/icons/Transcript';
import VolumeOff from '@react-spectrum/s2/icons/VolumeOff';
import VolumeOne from '@react-spectrum/s2/icons/VolumeOne';
import VolumeTwo from '@react-spectrum/s2/icons/VolumeTwo';
import { style } from '@react-spectrum/s2/style' with { type: 'macro' };
import { captionKindLabel } from '../../model/caption-tracks.ts';
import { captionLayerShown, hasLayerToggles, layersPartlyHidden, type CaptionLayer, type LayerToggles } from '../../model/stage-layers.ts';
import { monitorGain, monitorLevel, toggleMute, type MonitorLevel } from '../../model/preview-volume.ts';
import { canvasAllowed, ratioLockOf } from '../../model/template-layers.ts';
import {
  CANVAS_SIDE_MAX,
  ORIGINAL_RATIO,
  STAGE_RATIOS,
  customRatio,
  isPortrait,
  ratioText,
  safeBox,
  safeZones,
  sourceSize,
  stageRatioCanvas,
  stageRatioOf,
} from '../../model/stage-bar.ts';
import { useEditor } from '../../state/editor-store.ts';
import { useMarkup } from '../../state/markup-store.ts';
import { PLAYBACK_RATES } from '../../state/player-store.ts';
import { canEdit, useVideo } from '../../state/video-store.ts';
import { P } from '../player/player-copy.ts';
import { S as SHELL } from '../shell-copy.ts';
import { useEditorActions } from './editor-context.tsx';
import { FULLSCREEN_PLAYER_COPY as F } from './fullscreen-player-copy.ts';
import { enterPreviewFullscreen } from './fullscreen-player.tsx';
import { LITE_COPY as L } from './lite-copy.ts';
import { MARKUP_COPY as LM } from './markup-copy.ts';
import { STAGE_BAR_COPY as S } from './stage-bar-copy.ts';
import { TEMPLATE_COPY as TC } from './template-copy.ts';
import { VolumeSlider } from './volume-slider.tsx';
import { ratioLabel } from './use-template-actions.ts';
import './editor.css';

/**
 * 舞台下沿的工具条（原型 stage.jsx 的 `StageBar`、ui.css 的 `.stagebar`）：42px 高、上边一道线，紧贴舞台、在走带之上。
 * 左边是带字的两件：画幅、倍速（图标加当前值）；右边是纯图标的几件：标注（Web 没有）、字幕显隐、音量、全屏。与原型不同（用户定的）：
 * 原型的倍速在右边、只有字，画幅只有字加箭头。
 *
 * - 画幅：换的是视频的画布（`updateSequence`，短边不变，一步撤销，与检查器的画幅同一种换法）；只读视频灰着。表下面是「自定义…」
 *   与竖幅才能开的「平台安全区」。安全区、倍速、字幕显隐都是这个窗口的观看态（editor-store），不进视频、不进撤销、不影响导出。
 * - 音量：只是监听音量（与 ↑/↓、M、全屏播放器同一份）。不管音源（用户定的，原型同步）：
 *   切音源在配音行头的 ⋯ 里。弹层里的杆不写数字，悬停或拖动时由提示说当前音量（也是用户定的）。
 * - 倍速与全屏播放器共用一份。
 * - 全屏钮要在这一下点击里向浏览器要全屏（只认瞬时的用户激活），不能挪进状态或副作用。
 */
export function StageBar({
  stageRef,
  sequence,
  assets,
  lite = false,
  toggles,
}: {
  stageRef: RefObject<HTMLElement | null>;
  sequence: Sequence;
  assets: Record<Id, AssetRecord>;
  /**
   * 轻量视图（轻量编辑器设计 §3「舞台条」）：右端只留标记、音量、全屏，末尾多一枚侧栏开关；左端是图层开关（§3.4），
   * 画幅、倍速、字幕显隐是时间线视图的。
   */
  lite?: boolean;
  /** 这部视频的图层开关（model/stage-layers 的 `layerToggles`），只在轻量视图用。 */
  toggles?: LayerToggles;
}) {
  return (
    <div className={bar} aria-label={S.bar} role="group">
      {lite && toggles ? <LayersControl toggles={toggles} /> : null}
      {lite ? null : (
        <>
          <RatioPicker sequence={sequence} assets={assets} />
          <RatePicker />
        </>
      )}
      <div className={spacer} />
      <div className={icons}>
        <AnnotateToggle />
        {lite ? null : <CaptionsToggle />}
        <VolumeControl />
        <Tip label={F.enterTip}>
          <ActionButton size="S" isQuiet aria-label={F.enter} onPress={() => enterPreviewFullscreen(stageRef.current)}>
            <FullScreen />
          </ActionButton>
        </Tip>
        {lite ? <LiteSideToggle /> : null}
      </div>
    </div>
  );
}

/** 轻量视图侧栏（台词）的显隐：这个窗口的观看态，持久化（editor-store 的 `liteSideHidden`）。 */
function LiteSideToggle() {
  const hidden = useEditor((s) => s.liteSideHidden);
  const setHidden = useEditor((s) => s.setLiteSideHidden);
  return (
    <Tip label={hidden ? L.showSide : L.hideSide}>
      <ToggleButton size="S" isQuiet aria-label={L.side} isSelected={!hidden} onChange={(shown) => setHidden(!shown)}>
        <TranscriptIcon />
      </ToggleButton>
    </Tip>
  );
}

/**
 * 竖幅画布上的平台安全区（原型 stage.jsx 的 `SafeAreaOverlay`）：三块斜纹遮挡区各带一枚标签，中间一道虚线框。
 * 盖在画面上、不接指针，只在舞台上画（全屏是干净的成片样子）。
 */
export function SafeAreaOverlay() {
  const pct = (r: { x: number; y: number; w: number; h: number }) => ({ left: `${r.x}%`, top: `${r.y}%`, width: `${r.w}%`, height: `${r.h}%` });
  return (
    <div className="bc-safearea" aria-hidden>
      {safeZones().map((zone) => (
        <div key={zone.key} className={`bc-safearea-zone bc-safearea-zone--${zone.key}`} style={pct(zone)}>
          <span className="bc-safearea-tag">{S.safeZones[zone.key]}</span>
        </div>
      ))}
      <div className="bc-safearea-box" style={pct(safeBox())} />
    </div>
  );
}

const bar = style({
  display: 'flex',
  alignItems: 'center',
  gap: 4,
  boxSizing: 'border-box',
  height: 42,
  flexShrink: 0,
  paddingX: 12,
  backgroundColor: 'gray-100',
  borderTopWidth: 1,
  borderBottomWidth: 0,
  borderStartWidth: 0,
  borderEndWidth: 0,
  borderStyle: 'solid',
  borderColor: 'gray-200',
});
const spacer = style({ flexGrow: 1 });
// 纯图标的小号按钮框只比图标宽 4px，间距照 4 排会挤在一起；拉开到跟左边「文字到下一个图标」差不多。
const icons = style({ display: 'flex', alignItems: 'center', gap: 12 });
const chipText = style({ font: 'ui-sm', whiteSpace: 'nowrap' });
const volumeRow = style({ display: 'flex', alignItems: 'center', gap: 8, width: 240 });
const layerList = style({ display: 'flex', flexDirection: 'column', gap: 8, minWidth: 160 });
const customRow = style({ display: 'flex', alignItems: 'end', gap: 8 });
const customField = style({ width: 112 });
const colon = style({ font: 'ui', color: 'gray-700', paddingBottom: 8 });
const customNote = style({ font: 'ui-sm', color: { default: 'gray-700', isInvalid: 'negative' }, marginTop: 12, marginBottom: 0 });

// ---- 画幅 ----

function RatioPicker({ sequence, assets }: { sequence: Sequence; assets: Record<Id, AssetRecord> }) {
  const { apply } = useEditorActions();
  const editable = useVideo((s) => canEdit(s.video));
  const safeArea = useEditor((s) => s.safeArea);
  const setSafeArea = useEditor((s) => s.setSafeArea);
  const [custom, setCustom] = useState(false);
  const canvas = sequence.canvas;
  const original = useMemo(() => sourceSize(sequence, assets), [sequence, assets]);
  const current = stageRatioOf(canvas, original);
  const text = ratioText(canvas);
  const portrait = isPortrait(canvas);

  // 模板锁着画幅时（原型第 218 轮）：只有锁定的那一档能点，自定义灰掉；表头一项说明是哪套模板锁的、点它去模板设置解锁。
  const lock = ratioLockOf(sequence.template);
  const lockedOut = (key: string) => {
    const next = stageRatioCanvas(canvas, key, original);
    return !!lock && (!next || !canvasAllowed(sequence.template, next, original));
  };

  const change = (next: { width: number; height: number }, ratio: string | Localized) =>
    apply([{ type: 'updateSequence', sequenceId: sequence.id, canvas: next }], EditLabel.aspectRatio({ ratio }));
  const run = (key: string) => {
    if (key === 'template') return useEditor.getState().focusTemplate(true);
    if (key === 'custom') return setCustom(true);
    if (key === 'safe') return setSafeArea(!safeArea);
    const next = stageRatioCanvas(canvas, key, original);
    if (!next || (next.width === canvas.width && next.height === canvas.height)) return;
    void change(next, key === ORIGINAL_RATIO ? EditLabel.originalRatio() : key);
  };
  const ratioKeys = [ORIGINAL_RATIO, ...STAGE_RATIOS.map((r) => r.key)];
  const disabled = [
    ...(editable ? [] : [...ratioKeys, 'custom']),
    ...(original ? [] : [ORIGINAL_RATIO]),
    ...(portrait ? [] : ['safe']),
    ...(lock ? [...ratioKeys.filter(lockedOut), 'custom'] : []),
  ];
  const tip = lock ? TC.lockTip(lock.name, ratioLabel(lock.ratio)) : editable ? S.ratio : S.ratioReadOnly;
  const lockedHere = (key: string) => (lock && !lockedOut(key) ? <Text slot="description">{TC.lockedByTemplate}</Text> : null);

  return (
    <>
      <MenuTrigger align="start" direction="top">
        <Tip label={tip}>
          <ActionButton size="S" isQuiet aria-label={`${S.ratio} ${text}`}>
            {lock ? <Lock /> : <AspectRatio />}
            <Text UNSAFE_className="bc-tabular" styles={chipText}>
              {text}
            </Text>
          </ActionButton>
        </Tip>
        <Menu aria-label={S.ratio} disabledKeys={disabled} onAction={(key) => run(String(key))}>
          {lock ? (
            <MenuSection aria-label={TC.lockNoteTitle}>
              <MenuItem id="template" textValue={TC.goToTemplate}>
                <TemplateIcon />
                <Text slot="label">{TC.goToTemplate}</Text>
                <Text slot="description">{TC.lockNoteBody(lock.name, ratioLabel(lock.ratio))}</Text>
              </MenuItem>
            </MenuSection>
          ) : null}
          <MenuSection aria-label={S.ratio} selectionMode="single" selectedKeys={current ? [current] : []}>
            <MenuItem id={ORIGINAL_RATIO} textValue={S.original}>
              <Text slot="label">{S.original}</Text>
              {lockedHere(ORIGINAL_RATIO) ?? (
                <Text slot="description">{original ? S.originalHint(ratioText(original)) : S.originalNone}</Text>
              )}
            </MenuItem>
            {STAGE_RATIOS.map((r) => (
              <MenuItem key={r.key} id={r.key} textValue={r.key}>
                <Text slot="label" UNSAFE_className="bc-tabular">
                  {r.key}
                </Text>
                {lockedHere(r.key)}
              </MenuItem>
            ))}
          </MenuSection>
          <MenuSection aria-label={S.custom}>
            <MenuItem id="custom" textValue={S.custom}>
              {S.custom}
            </MenuItem>
          </MenuSection>
          {/* 平台安全区：竖幅才可点；开关不进文档、不进撤销。 */}
          <MenuSection aria-label={S.safeArea} selectionMode="multiple" selectedKeys={portrait && safeArea ? ['safe'] : []}>
            <MenuItem id="safe" textValue={S.safeArea}>
              <Text slot="label">{S.safeArea}</Text>
              <Text slot="description">{portrait ? S.safeAreaHint : S.safeAreaPortraitOnly}</Text>
            </MenuItem>
          </MenuSection>
        </Menu>
      </MenuTrigger>
      {custom ? (
        <CustomRatioDialog
          canvas={canvas}
          onApply={async (next, label) => {
            if (!(await change(next, label))) return false;
            ToastQueue.neutral(S.ratioApplied(label), { timeout: 3000 });
            return true;
          }}
          onClose={() => setCustom(false)}
        />
      ) : null}
    </>
  );
}

/** 自定义画幅比（原型「自定义…」）：两个数，短边不变，换出来的尺寸先写在下面；长边超过引擎上限时不让应用。 */
function CustomRatioDialog({
  canvas,
  onApply,
  onClose,
}: {
  canvas: { width: number; height: number };
  onApply(next: { width: number; height: number }, label: string): Promise<boolean>;
  onClose(): void;
}) {
  // 状态放在对话框外层：S2 的 Dialog 会把 children 在几个 slot 里各渲染一遍。
  const [w, setW] = useState(21);
  const [h, setH] = useState(9);
  const [busy, setBusy] = useState(false);
  const result = customRatio(canvas, w, h);
  const label = result.ok ? ratioText(result.canvas) : '';
  const submit = async () => {
    if (!result.ok || busy) return;
    setBusy(true);
    try {
      if (await onApply(result.canvas, label)) onClose();
    } finally {
      setBusy(false);
    }
  };
  return (
    <DialogContainer onDismiss={onClose}>
      <Dialog size="S">
        {({ close }) => (
          <>
            <Heading slot="title">{S.customTitle}</Heading>
            <Content>
              <Form
                onSubmit={(event) => {
                  event.preventDefault();
                  void submit();
                }}>
                <div className={customRow}>
                  <NumberField label={S.customWidth} value={w} onChange={setW} minValue={0} styles={customField} autoFocus />
                  <span className={colon}>:</span>
                  <NumberField label={S.customHeight} value={h} onChange={setH} minValue={0} styles={customField} />
                </div>
              </Form>
              <p className={customNote({ isInvalid: !result.ok })} role="status">
                {result.ok
                  ? S.customSize(result.canvas.width, result.canvas.height)
                  : result.reason === 'tooLong'
                    ? S.customTooLong(CANVAS_SIDE_MAX)
                    : S.customInvalid}
              </p>
            </Content>
            <ButtonGroup>
              <Button variant="secondary" onPress={close}>
                {SHELL.common.cancel}
              </Button>
              <Button variant="accent" isDisabled={!result.ok} isPending={busy} onPress={() => void submit()}>
                {S.apply}
              </Button>
            </ButtonGroup>
          </>
        )}
      </Dialog>
    </DialogContainer>
  );
}

// ---- 标注 ----

/**
 * 标记（产品设计 §3.2.3「视频标注」、§5.3；lite-editor §4.1）：打开标记层与标记工具条，在画面上画、选元素或写评论，加进输入框的
 * 「视频标注」。两种视图同一枚钮、同一套工具。Web 没有会话，同一枚钮进截图模式（lite-editor §8；markup.tsx）：画完复制或下载这一帧的图。
 * 进标注模式先停播——标注绑的是此刻的播放头。关掉时还有没发出去的标记先问（markup-store `close`）。
 */
function AnnotateToggle() {
  const { pause } = useEditorActions();
  const on = useEditor((s) => s.annotating);
  const setAnnotating = useEditor((s) => s.setAnnotating);
  return (
    <Tip label={on ? LM.exitMarkup : LM.markup}>
      <ToggleButton
        size="S"
        isQuiet
        aria-label={LM.markup}
        isSelected={on}
        onChange={(next) => {
          if (!next) {
            useMarkup.getState().close();
            return;
          }
          pause();
          setAnnotating(true);
        }}>
        <Comment />
      </ToggleButton>
    </Tip>
  );
}

// ---- 图层开关（轻量视图） ----

/**
 * 轻量视图的图层开关（轻量编辑器设计 §3.4、§11 第 11 条）：舞台条左端一枚钮，弹出一组开关——画面上有的字幕按原文 / 译文各一个、
 * 有配乐时一个配乐。只列预览今天能开关的；一个都没有时不摆这枚钮。有关着的开关时钮是选中的样子。
 * 都是这个窗口的观看态（editor-store），不进视频、不进撤销、不影响导出；字幕的与时间线视图的字幕显隐是同一份。
 */
function LayersControl({ toggles }: { toggles: LayerToggles }) {
  const captionsHidden = useEditor((s) => s.captionsHidden);
  const captionLayersHidden = useEditor((s) => s.captionLayersHidden);
  const musicHidden = useEditor((s) => s.musicHidden);
  const setCaptionLayerHidden = useEditor((s) => s.setCaptionLayerHidden);
  const setMusicHidden = useEditor((s) => s.setMusicHidden);
  if (!hasLayerToggles(toggles)) return null;
  const partly = layersPartlyHidden(toggles, { captionsHidden, captionLayersHidden, musicHidden });
  const shown = (kind: CaptionLayer) => captionLayerShown(captionsHidden, captionLayersHidden, kind);
  return (
    <DialogTrigger>
      <Tip label={partly ? L.layersPartlyHidden : L.layers}>
        <ToggleButton size="S" isQuiet aria-label={L.layers} isSelected={partly}>
          <Layers />
        </ToggleButton>
      </Tip>
      <Popover placement="top start" aria-label={L.layers}>
        <div className={layerList}>
          {toggles.captions.map((kind) => (
            <Switch key={kind} isSelected={shown(kind)} onChange={(on) => setCaptionLayerHidden(kind, !on, toggles.captions)}>
              {captionKindLabel(kind)}
            </Switch>
          ))}
          {toggles.music ? (
            <Switch isSelected={!musicHidden} onChange={(on) => setMusicHidden(!on)}>
              {L.layerMusic}
            </Switch>
          ) : null}
        </div>
      </Popover>
    </DialogTrigger>
  );
}

// ---- 字幕显隐 ----

/** 舞台上隐藏 / 显示字幕：只是这个窗口看不看得见，不改字幕轨、不影响导出（导出里烧不烧字幕另在导出里选）。 */
function CaptionsToggle() {
  const hidden = useEditor((s) => s.captionsHidden);
  const setHidden = useEditor((s) => s.setCaptionsHidden);
  return (
    <Tip label={hidden ? S.showCaptions : S.hideCaptions}>
      <ToggleButton size="S" isQuiet aria-label={F.captions} isSelected={!hidden} onChange={(shown) => setHidden(!shown)}>
        <CloseCaptions />
      </ToggleButton>
    </Tip>
  );
}

// ---- 音量 ----

/** 监听音量（原型 stage.jsx 的音量弹层）：与 ↑/↓、M、全屏播放器同一份，只管这个窗口听多大声，不改视频的混音。 */
function VolumeControl() {
  const { engine } = useEditorActions();
  const [level, setLevelState] = useState<MonitorLevel>(() => monitorLevel(engine.monitor));
  useEffect(() => engine.onMonitor((gain) => setLevelState(monitorLevel(gain))), [engine]);
  const setLevel = (next: MonitorLevel) => engine.setMonitor(monitorGain(next));
  const VolumeIcon = level.muted || level.volume === 0 ? VolumeOff : level.volume <= 50 ? VolumeOne : VolumeTwo;

  return (
    <DialogTrigger>
      <Tip label={P.volume}>
        <ActionButton size="S" isQuiet aria-label={P.volume}>
          <VolumeIcon />
        </ActionButton>
      </Tip>
      <Popover placement="top end" aria-label={P.volume}>
        <div className={volumeRow}>
          <Tip label={level.muted ? P.unmuteTip : P.muteTip}>
            <ActionButton size="S" isQuiet aria-label={level.muted ? P.unmute : P.mute} onPress={() => setLevel(toggleMute(level))}>
              <VolumeIcon />
            </ActionButton>
          </Tip>
          <VolumeSlider
            label={P.volume}
            value={level.muted ? 0 : level.volume}
            onChange={(volume) => setLevel({ volume, muted: false })}
          />
        </div>
      </Popover>
    </DialogTrigger>
  );
}

// ---- 倍速 ----

/** 倍速（原型 `D.speeds`）：与全屏播放器共用一份，只是这个窗口看的快慢；preview.tsx 交给引擎。 */
function RatePicker() {
  const rate = useEditor((s) => s.rate);
  const setRate = useEditor((s) => s.setRate);
  return (
    <MenuTrigger align="start" direction="top">
      <Tip label={P.rate}>
        <ActionButton size="S" isQuiet aria-label={P.rateCurrent(rate)}>
          <SpeedFast />
          <Text UNSAFE_className="bc-tabular" styles={chipText}>{`${rate}×`}</Text>
        </ActionButton>
      </Tip>
      <Menu
        aria-label={P.rate}
        selectionMode="single"
        disallowEmptySelection
        selectedKeys={[String(rate)]}
        onSelectionChange={(keys) => {
          const [next] = keys === 'all' ? [] : [...keys];
          if (next !== undefined) setRate(Number(next));
        }}>
        {PLAYBACK_RATES.map((r) => (
          <MenuItem key={r} id={String(r)} textValue={`${r}×`}>
            {r === 1 ? P.rateNormal : `${r}×`}
          </MenuItem>
        ))}
      </Menu>
    </MenuTrigger>
  );
}

function Tip({ label, children }: { label: string; children: ReactElement }) {
  return (
    <TooltipTrigger placement="top">
      {children}
      <Tooltip>{label}</Tooltip>
    </TooltipTrigger>
  );
}
