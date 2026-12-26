import { useEffect, useRef } from 'react';
import { gateLevel, initGate, isSpeaking, type PrompterMode } from '../../model/recording-prompter.ts';
import { openMicrophone } from './recording-media.ts';
import { tick } from './prompter-run.ts';

/*
 * 让稿子自己往前走（录制提词器设计 §4）：匀速按时间，有声才滚看麦克风电平。麦克风只在要用它的方式下、正在滚的时候打开，
 * 停下、收起或切到匀速立即关掉。
 */

/** 每隔多久走一步。 */
const TICK_MS = 100;
/** 一步最多算这么久：电脑睡过一觉回来不能一下子滚到底。 */
const MAX_STEP = 1;

/** `rolling`：窗开着、在滚、没在编辑；`mode` 是实际用的方式；`microphone` 是要打开的麦克风（名字）。 */
export function usePrompterVoice({ rolling, mode, microphone }: { rolling: boolean; mode: PrompterMode; microphone: string | null }): void {
  const gate = useRef(initGate());
  const listening = rolling && mode !== 'steady' ? microphone : null;

  useEffect(() => {
    if (!listening) return;
    gate.current = initGate();
    return openMicrophone(listening, {
      onLevel: (level, dt) => {
        gate.current = gateLevel(gate.current, level, dt, Date.now());
      },
    });
  }, [listening]);

  useEffect(() => {
    if (!rolling) return;
    let last = performance.now();
    const id = window.setInterval(() => {
      const now = performance.now();
      tick(Math.min(MAX_STEP, (now - last) / 1000), mode, isSpeaking(gate.current, Date.now()));
      last = now;
    }, TICK_MS);
    return () => window.clearInterval(id);
  }, [rolling, mode]);
}
