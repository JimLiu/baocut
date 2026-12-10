import { useEffect, useState } from 'react';
import type { Sequence, Track } from '@baocut/protocol';
import { EditLabel } from '@baocut/protocol/messages/ui';
import { ActionButton, Button, DialogTrigger, NumberField, Popover, Tooltip, TooltipTrigger } from '@react-spectrum/s2';
import VolumeOff from '@react-spectrum/s2/icons/VolumeOff';
import VolumeOne from '@react-spectrum/s2/icons/VolumeOne';
import VolumeTwo from '@react-spectrum/s2/icons/VolumeTwo';
import { iconStyle, style } from '@react-spectrum/s2/style' with { type: 'macro' };
import {
  TRACK_VOLUME_MAX,
  TRACK_VOLUME_SLIDER_MAX,
  clampPercent,
  trackDb,
  trackPercent,
  trackVolumeIcon,
  trackVolumeReadout,
  type TrackVolumeIcon,
} from '../../model/track-volume.ts';
import { useEditor } from '../../state/editor-store.ts';
import { EDITOR_COPY as E } from './editor-copy.ts';
import { useEditorActions } from './editor-context.tsx';
import { VolumeSlider } from './volume-slider.tsx';

const panel = style({ display: 'flex', flexDirection: 'column', gap: 8, width: 260 });
const head = style({ display: 'flex', alignItems: 'baseline', gap: 8, minWidth: 0 });
const headName = style({ flexGrow: 1, minWidth: 0, font: 'ui', fontWeight: 'bold', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' });
const headDb = style({ flexShrink: 0, font: 'ui-sm', color: 'gray-700' });
const row = style({ display: 'flex', alignItems: 'center', gap: 4 });
const numberField = style({ width: 84, flexShrink: 0 });
const note = style({ font: 'ui-xs', color: 'gray-600', margin: 0 });
const adjustedIcon = iconStyle({ color: 'accent' });

const ICONS: Record<TrackVolumeIcon, typeof VolumeTwo> = { off: VolumeOff, low: VolumeOne, full: VolumeTwo };
const PERCENT: Intl.NumberFormatOptions = { style: 'unit', unit: 'percent', maximumFractionDigits: 0 };

/**
 * 行头的喇叭（产品设计 §5.1「轨道音量」）：点开是轨道音量的小弹层——静音钮、0–200% 的杆、到 400% 的精确输入、dB 读数，
 * 调过的多一枚「恢复 100%」。拖杆时值进草稿（只叠给预览听），松手提交一笔 `updateTrack`；静音与原来的喇叭是同一个开关。
 * 锁着的轨道只能看，要先解锁（引擎同样拒绝）。
 */
export function TrackVolumeButton({
  track,
  label,
  sequence,
  editable,
}: {
  track: Track;
  /** 轨道的全名：提示、读屏名与弹层头上都用它。 */
  label: string;
  sequence: Pick<Sequence, 'id' | 'revision'>;
  editable: boolean;
}) {
  const { apply } = useEditorActions();
  const actual = trackPercent(track);
  const [drag, setDrag] = useState<number | null>(null);
  // 刚提交、视频还没回来的值：显示它，不闪回旧值（失败或被引擎改过时过一会儿放弃）。
  const [pending, setPending] = useState<number | null>(null);
  useEffect(() => {
    if (pending !== null && actual === pending) setPending(null);
  }, [actual, pending]);
  useEffect(() => {
    if (pending === null) return;
    const timer = setTimeout(() => setPending(null), 1500);
    return () => clearTimeout(timer);
  }, [pending]);
  const percent = drag ?? pending ?? actual;
  const muted = track.muted;
  const locked = track.locked;
  const canChange = editable && !locked;
  const T = E.trackVolume;
  const Icon = ICONS[trackVolumeIcon({ muted, volume: percent / 100 })];
  const tip = muted ? T.mutedTip(label) : T.tip(label, trackVolumeReadout(percent));

  const live = (value: number) => {
    setDrag(value);
    useEditor.getState().setTrackDraft({ trackId: track.id, revision: sequence.revision, volume: value / 100 });
  };
  const commit = (value: number) => {
    setDrag(null);
    const next = clampPercent(value);
    if (next === (pending ?? actual)) {
      useEditor.getState().setTrackDraft(null);
      return;
    }
    setPending(next);
    void apply([{ type: 'updateTrack', sequenceId: sequence.id, trackId: track.id, volume: next / 100 }], EditLabel.setTrackVolume()).then(
      (receipt) => {
        if (!receipt) {
          useEditor.getState().setTrackDraft(null);
          setPending(null);
        }
      },
    );
  };
  const toggleMute = () =>
    void apply(
      [{ type: 'updateTrack', sequenceId: sequence.id, trackId: track.id, muted: !muted }],
      muted ? EditLabel.unmuteTrack() : EditLabel.muteTrack(),
    );

  return (
    <DialogTrigger
      onOpenChange={(open) => {
        // 关上时还在拖（键盘 Esc）：丢掉没提交的值。
        if (!open && drag !== null) {
          setDrag(null);
          useEditor.getState().setTrackDraft(null);
        }
      }}>
      <TooltipTrigger>
        <ActionButton isQuiet size="XS" aria-label={tip} isDisabled={!editable}>
          <Icon styles={percent !== 100 && !muted ? adjustedIcon : undefined} />
        </ActionButton>
        <Tooltip>{tip}</Tooltip>
      </TooltipTrigger>
      <Popover placement="bottom start" aria-label={T.title(label)}>
        {/* 弹层经 portal 渲染，但 React 的事件仍沿组件树冒泡到行头：按在杆上不能变成拖行头。 */}
        <div className={panel} onPointerDown={(event) => event.stopPropagation()}>
          <div className={head}>
            <span className={headName} title={label}>
              {label}
            </span>
            <span className={`${headDb} bc-tabular`}>{muted ? T.muted : trackDb(percent)}</span>
          </div>
          <div className={row}>
            <TooltipTrigger>
              <ActionButton isQuiet size="S" aria-label={muted ? E.unmuteTrack(label) : E.muteTrack(label)} isDisabled={!canChange} onPress={toggleMute}>
                {muted ? <VolumeOff /> : <VolumeTwo />}
              </ActionButton>
              <Tooltip>{muted ? E.unmuteTrack(label) : E.muteTrack(label)}</Tooltip>
            </TooltipTrigger>
            <VolumeSlider
              label={T.title(label)}
              value={Math.min(percent, TRACK_VOLUME_SLIDER_MAX)}
              max={TRACK_VOLUME_SLIDER_MAX}
              step={1}
              isDisabled={muted || !canChange}
              onChange={live}
              onChangeEnd={commit}
            />
            <NumberField
              size="S"
              aria-label={T.title(label)}
              styles={numberField}
              hideStepper
              value={percent}
              minValue={0}
              maxValue={TRACK_VOLUME_MAX}
              step={1}
              formatOptions={PERCENT}
              isDisabled={muted || !canChange}
              onChange={(value) => {
                if (Number.isFinite(value)) commit(value);
              }}
            />
          </div>
          <p className={note}>{T.note}</p>
          {percent !== 100 ? (
            <div>
              <Button variant="secondary" size="S" isDisabled={muted || !canChange} onPress={() => commit(100)}>
                {T.reset}
              </Button>
            </div>
          ) : null}
        </div>
      </Popover>
    </DialogTrigger>
  );
}
