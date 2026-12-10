import { useMemo, useRef, type RefObject } from 'react';
import { Tooltip } from '@react-spectrum/s2';
import { style } from '@react-spectrum/s2/style' with { type: 'macro' };
import { useLocale } from 'react-aria/I18nProvider';
import { Slider, SliderThumb, SliderTrack } from 'react-aria-components/Slider';
import { TooltipContext, TooltipTriggerStateContext } from 'react-aria-components/Tooltip';

// 滑杆照媒体播放器的音量杆画（media-player.tsx）：S2 的 Slider 总在杆上方摆一个读数，这里读数只在悬停提示里出现。
const volumeSlider = style({ flexGrow: 1, minWidth: 0, paddingEnd: 8 });
const volumeTrack = style({ position: 'relative', height: 20, width: 'full', cursor: 'default' });
const volumeRail = style({ position: 'absolute', insetX: 0, top: 8, height: 4, borderRadius: 'full', backgroundColor: 'gray-300' });
const volumeFill = style({
  position: 'absolute',
  insetStart: 0,
  top: 8,
  height: 4,
  borderRadius: 'full',
  backgroundColor: { default: 'accent', isDisabled: 'gray-400' },
});
// react-aria 给拇指的是 translate(-50%, -50%)：顶边放在杆的竖向中线上，拇指才压在细轨正中。
const volumeThumb = style({
  top: '[50%]',
  size: 14,
  borderRadius: 'full',
  backgroundColor: 'white',
  borderWidth: 2,
  borderStyle: 'solid',
  borderColor: { default: 'gray-800', isDisabled: 'gray-400' },
  boxShadow: { default: 'elevated', isDisabled: 'none' },
  outlineStyle: { default: 'none', isFocusVisible: 'solid' },
  outlineColor: 'focus-ring',
  outlineWidth: 2,
  outlineOffset: 2,
});

/** 读数写成「70%」：悬停提示显示它，读屏也念它。 */
const VOLUME_FORMAT: Intl.NumberFormatOptions = { style: 'unit', unit: 'percent' };

/**
 * 不显示数字的音量杆（百分比）：鼠标停在杆上或拖着拇指时，拇指上方出提示写当前音量。
 * 提示锚在整条杆上，横向偏移到拇指的位置，拖动时跟着走。预览栏的监听音量与时间线行头的轨道音量共用它。
 */
export function VolumeSlider({
  label,
  value,
  max = 100,
  step = 5,
  isDisabled,
  onChange,
  onChangeEnd,
}: {
  /** 读屏名（杆上不写字）。 */
  label: string;
  value: number;
  max?: number;
  /**
   * react-aria 会把受控值吸到步长上，值要按什么粒度来决定步长。缺省 5（原型的监听音量是 25）：↑/↓ 一档 10 调出来的 70% 在
   * 25 一档的杆上会画成 75%。轨道音量有精确输入（任意整数百分比），步长给 1。
   */
  step?: number;
  isDisabled?: boolean;
  onChange(volume: number): void;
  onChangeEnd?(volume: number): void;
}) {
  const trackRef = useRef<HTMLDivElement>(null);
  const { direction } = useLocale();
  return (
    <Slider
      aria-label={label}
      className={volumeSlider}
      minValue={0}
      maxValue={max}
      step={step}
      value={value}
      isDisabled={isDisabled}
      formatOptions={VOLUME_FORMAT}
      onChange={onChange}
      onChangeEnd={onChangeEnd}>
      <SliderTrack ref={trackRef} className={volumeTrack}>
        {({ state, isHovered }) => {
          const percent = state.getThumbPercent(0);
          // 拇指中心离杆中心多远；从右往左排版时杆是反的。
          const shift = ((direction === 'rtl' ? 1 - percent : percent) - 0.5) * (trackRef.current?.clientWidth ?? 0);
          return (
            <>
              <div className={volumeRail} />
              <div className={volumeFill({ isDisabled: !!isDisabled })} style={{ width: `${percent * 100}%` }} />
              <SliderThumb className={volumeThumb} />
              <TrackTip anchorRef={trackRef} isOpen={!isDisabled && (isHovered || state.isThumbDragging(0))} crossOffset={shift}>
                {state.getThumbValueLabel(0)}
              </TrackTip>
            </>
          );
        }}
      </SliderTrack>
    </Slider>
  );
}

/**
 * 由调用方决定开合、锚在任意元素上的 S2 提示。TooltipTrigger 要一个能聚焦的触发器，滑杆里那个是拇指里藏起来的 input，
 * 鼠标碰不到；这里直接把开合状态与锚点交给 react-aria 的提示上下文。提示只是给眼睛看的，读屏从滑杆的 aria-valuetext 读数。
 */
function TrackTip({
  anchorRef,
  isOpen,
  crossOffset,
  children,
}: {
  anchorRef: RefObject<HTMLElement | null>;
  isOpen: boolean;
  crossOffset: number;
  children: string;
}) {
  const state = useMemo(() => ({ isOpen, open: () => {}, close: () => {}, shouldSkipAnimation: false }), [isOpen]);
  return (
    <TooltipTriggerStateContext.Provider value={state}>
      <TooltipContext.Provider value={{ triggerRef: anchorRef, crossOffset }}>
        <Tooltip>{children}</Tooltip>
      </TooltipContext.Provider>
    </TooltipTriggerStateContext.Provider>
  );
}
