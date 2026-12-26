import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSurface } from './recording-surface.tsx';

/*
 * 提词窗的菜单与弹层画在窗里面，窗只有 240 高（最小 120）时放不下：打开之前请主进程把窗往下加高一截透明的地方，关掉后收回；
 * 下面没有地方时往上加高，提词窗贴着窗底不动。提词窗自己的大小（`box`）一直不变。
 */

/** 最高的那个菜单（三种滚动方式带说明，加上语言）要这么高。 */
const NEED = 300;
/** 触发它的那一条在窗底，占这么高。 */
const BAR = 48;
/** 菜单收起的动画走完再收窗。 */
const LEAVE_MS = 200;

export interface PrompterPopup {
  /** 开着的是哪一个；都没开时 null。 */
  id: string | null;
  /** 有弹层开着或正在收起：工具条留着。 */
  shown: boolean;
  /** 弹层往哪边开。 */
  side: 'top' | 'bottom';
  toggle(id: string, open: boolean): void;
}

interface Room {
  height: number;
  up: boolean;
}

/** 窗上下各能加高多少，够不够放下弹层；不用加高时 null。 */
function roomFor(height: number): Room | null {
  if (height - BAR >= NEED) return null;
  const screen = window.screen as Screen & { availTop?: number };
  const bottom = (screen.availTop ?? 0) + screen.availHeight;
  if (bottom - (window.screenY + height) >= NEED) return { height: NEED, up: false };
  return { height: NEED - (height - BAR), up: true };
}

const nextResize = (): Promise<void> =>
  new Promise((resolve) => {
    const done = () => {
      window.removeEventListener('resize', done);
      window.clearTimeout(id);
      resolve();
    };
    const id = window.setTimeout(done, 150);
    window.addEventListener('resize', done);
  });

export function usePrompterRoom(): { box: { width: number; height: number }; up: boolean; popup: PrompterPopup } {
  const { act } = useSurface();
  const acting = useRef(act);
  acting.current = act;
  const [box, setBox] = useState(() => ({ width: window.innerWidth, height: window.innerHeight }));
  const [room, setRoom] = useState<Room | null>(null);
  const roomRef = useRef<Room | null>(null);
  const [id, setId] = useState<string | null>(null);
  const [shown, setShown] = useState(false);
  const leaving = useRef(0);

  useEffect(() => {
    const onResize = () => {
      if (!roomRef.current) setBox({ width: window.innerWidth, height: window.innerHeight });
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  const close = useCallback(() => {
    setId(null);
    window.clearTimeout(leaving.current);
    leaving.current = window.setTimeout(() => {
      setShown(false);
      if (!roomRef.current) return;
      const { up } = roomRef.current;
      const resized = nextResize();
      void acting.current({ type: 'prompter-room', height: 0, up }).then(async () => {
        await resized;
        roomRef.current = null;
        setRoom(null);
        setBox({ width: window.innerWidth, height: window.innerHeight });
      });
    }, LEAVE_MS);
  }, []);

  const toggle = useCallback(
    (next: string, open: boolean) => {
      if (!open) return close();
      window.clearTimeout(leaving.current);
      setShown(true);
      const need = roomRef.current ? null : roomFor(window.innerHeight);
      if (!need) return setId(next);
      roomRef.current = need;
      setRoom(need);
      const resized = nextResize();
      void acting.current({ type: 'prompter-room', height: need.height, up: need.up }).then(async () => {
        await resized;
        setId(next);
      });
    },
    [close],
  );

  // 点到别的应用：菜单收不到那一下，窗又还是加高的，会挡住下面。
  useEffect(() => {
    if (!id) return;
    window.addEventListener('blur', close);
    return () => window.removeEventListener('blur', close);
  }, [id, close]);

  const popup = useMemo<PrompterPopup>(() => ({ id, shown, side: room && !room.up ? 'bottom' : 'top', toggle }), [id, shown, room, toggle]);
  return { box, up: !!room?.up, popup };
}
