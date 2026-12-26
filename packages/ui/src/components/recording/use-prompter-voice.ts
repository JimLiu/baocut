import { useEffect, useRef, useState } from 'react';
import { followDone, PrompterFollower } from '../../model/prompter-follow.ts';
import { gateLevel, initGate, isSpeaking, type PrompterMode } from '../../model/recording-prompter.ts';
import { openMicrophone } from './recording-media.ts';
import { followTo, tick, usePrompterRun } from './prompter-run.ts';
import { useSurface } from './recording-surface.tsx';

/*
 * 让稿子自己往前走（录制提词器设计 §4、§5）：匀速按时间，有声才滚看麦克风电平，跟随语音把声音送去识别、把听到的文字对到稿子上。
 * 麦克风只在要用它的方式下、正在滚的时候打开，停下、收起或切到匀速立即关掉。
 */

/** 每隔多久走一步。 */
const TICK_MS = 100;
/** 一步最多算这么久：电脑睡过一觉回来不能一下子滚到底。 */
const MAX_STEP = 1;
/** 数出了几秒声时，字与字之间这么短的空也算在出声。 */
const VOICE_HANG_MS = 200;
/** 手动挪过之后把时钟拨快这么多：对方看到声音不连着，就不再拿挪动之前说的话来听。 */
const SKIP_MS = 1000;

/** 跟着念的这一次：对位置的，和声音的时钟（最近一段声音末尾的时刻，毫秒，与它到的时候）。 */
interface Follow {
  who: PrompterFollower;
  at: number;
  arrived: number;
  skipped: number;
  /** 上一步停在哪：不一样了就是手动挪过。 */
  pos: number;
}

/** 声音的时钟此刻是几秒：两段声音之间按过去的时间补上。 */
const clock = (f: Follow): number => (f.at + Math.min(TICK_MS * 2, performance.now() - f.arrived)) / 1000;

/** `rolling`：窗开着、在滚、没在编辑；`mode` 是实际用的方式；`microphone` 是要打开的麦克风（名字）。`lost` 是跟着念时好一会儿没对上稿子。 */
export function usePrompterVoice({ rolling, mode, microphone }: { rolling: boolean; mode: PrompterMode; microphone: string | null }): { lost: boolean } {
  const { act } = useSurface();
  const gate = useRef(initGate());
  const follow = useRef<Follow | null>(null);
  const [lost, setLost] = useState(false);
  const listening = rolling && mode !== 'steady' ? microphone : null;
  const following = mode === 'follow';

  useEffect(() => {
    if (!listening) return;
    gate.current = initGate();
    const { doc, run } = usePrompterRun.getState();
    const f: Follow | null = following ? { who: new PrompterFollower(doc, run.pos), at: 0, arrived: performance.now(), skipped: 0, pos: run.pos } : null;
    follow.current = f;
    const close = openMicrophone(listening, {
      onLevel: (level, dt) => {
        const now = Date.now();
        gate.current = gateLevel(gate.current, level, dt, now);
        f?.who.voice(clock(f), dt, isSpeaking(gate.current, now, VOICE_HANG_MS));
      },
      ...(f
        ? {
            onPcm: (pcm: Int16Array, at: number) => {
              f.at = at + f.skipped;
              f.arrived = performance.now();
              void act({ type: 'prompter-voice', pcm: new Uint8Array(pcm.buffer), at: f.at }).then((reply) => {
                if (reply.ok && reply.heard) f.who.heard(reply.heard.text, reply.heard.at / 1000, clock(f));
              });
            },
          }
        : {}),
    });
    return () => {
      close();
      follow.current = null;
      setLost(false);
    };
  }, [listening, following, act]);

  useEffect(() => {
    if (!rolling) return;
    let last = performance.now();
    const id = window.setInterval(() => {
      const now = performance.now();
      const dt = Math.min(MAX_STEP, (now - last) / 1000);
      last = now;
      const f = follow.current;
      if (!f) return tick(dt, mode, isSpeaking(gate.current, Date.now()));
      step(f);
      setLost(f.who.lost(clock(f)));
    }, TICK_MS);
    return () => window.clearInterval(id);
  }, [rolling, mode]);

  return { lost };
}

/** 跟随语音走一步。 */
function step(f: Follow): void {
  const { doc, run } = usePrompterRun.getState();
  if (run.pos !== f.pos) {
    f.skipped += SKIP_MS;
    f.at += SKIP_MS;
    f.who.move(clock(f), run.pos);
  }
  const pos = f.who.at(clock(f), run.pos);
  followTo(pos, pos !== run.pos && followDone(doc, pos));
  f.pos = usePrompterRun.getState().run.pos;
}
