import { Fragment, memo, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from 'react';
import { Button } from '@react-spectrum/s2';
import AlertTriangle from '@react-spectrum/s2/icons/AlertTriangle';
import { intlLocale, localizeText } from '@baocut/protocol';
import { guessLanguage } from '../../model/cue-edit.ts';
import {
  keyAction,
  lineMap,
  pieces,
  prompterPhase,
  resizeBox,
  resolveMode,
  sentenceAt,
  snapLine,
  yAt,
  type PrompterBox,
  type PrompterDoc,
  type PrompterLine,
  type PrompterMode,
  type PrompterNote,
  type PrompterSentence,
} from '../../model/recording-prompter.ts';
import { canPreview } from '../../model/recording.ts';
import { formatBytes } from '../../model/space.ts';
import { speaks } from '../../model/tools-models.ts';
import { useRecordingPrompter } from '../../state/recording-prompter-store.ts';
import { act, enterPhase, onOpened, scrollBy, usePrompterRun } from './prompter-run.ts';
import { deviceName } from './recording-media.ts';
import { RP } from './recording-prompter-copy.ts';
import { useSurface } from './recording-surface.tsx';
import { dragScreen } from './surface-parts.tsx';
import { PrompterEditor, PrompterTools } from './surface-prompter-tools.tsx';
import { usePrompterRoom } from './use-prompter-room.ts';
import { usePrompterVoice } from './use-prompter-voice.ts';

/*
 * 提词窗（docs/design/teleprompter §2、§4、§7）：录制时悬浮在屏幕上的稿子，念到哪滚到哪。透明、置顶、不抢焦点、不被录进去的小窗，
 * 缺省 640 × 240、最小 320 × 120、在屏幕顶部居中。
 *   · 阅读线在高度三分之一处，左侧一个小三角：当前句最亮，念过的变暗；跟随语音时当前句里念过的字也逐渐变暗。
 *   · 拖任意处移动，拖四边四角缩放；位置与大小由主进程收进屏幕，记在本机存储里。
 *   · 固定深色：它浮在别人的画面上，不跟 BaoCut 的明暗走。
 * 稿子、念到哪在 prompter-run.ts，工具条与编辑在 surface-prompter-tools.tsx，麦克风与自动滚动在 use-prompter-voice.ts。
 */

const EDGES = ['n', 's', 'e', 'w', 'nw', 'ne', 'sw', 'se'] as const;
/** 新出现的说明亮这么久，之后跟着工具条出现。 */
const NOTE_MS = 6000;
/** 一下子跳出一屏时，新的当前句标出来这么久。 */
const LANDED_MS = 1200;

export function SurfacePrompter() {
  const s = useSurface();
  const p = s.state.prompter;
  const prefs = useRecordingPrompter();
  const { editing, run } = usePrompterRun();
  const root = useRef<HTMLDivElement>(null);
  const { box, up, popup } = usePrompterRoom();
  // 选取时要看得见下面的屏幕与录制卡：主进程先把铺满的窗收回原来的大小，开始之后再铺满。
  const full = p.full && s.state.session?.phase !== 'picker';
  const { mode, note, action, microphone, language, wanted } = useMode();

  const phase = prompterPhase(s.state.recording?.state ?? null, s.state.session?.phase ?? null);
  useEffect(() => {
    if (phase) enterPhase(phase);
  }, [phase]);
  useEffect(() => {
    if (p.open) onOpened();
  }, [p.open]);
  // 全局快捷键：主进程每按一次 `seq` 加一。窗打开之前按过的不补做。
  const seen = useRef(p.command?.seq ?? 0);
  useEffect(() => {
    if (!p.command || p.command.seq <= seen.current) return;
    seen.current = p.command.seq;
    if (!usePrompterRun.getState().editing) act(p.command.key);
  }, [p.command]);
  const rolling = p.open && run.playing && !editing;
  const { lost } = usePrompterVoice({ rolling, mode, microphone });
  // 趁倒计时就把模型加载好，开始录的第一句就能跟；停下时让出来，别的任务要用。
  const listen = wanted && (rolling || (p.open && !run.held && (phase === 'countdown' || phase === 'starting')));
  const tell = s.act;
  useEffect(() => {
    void tell({ type: 'prompter-listen', on: listen, language });
  }, [tell, listen, language]);

  const move = (e: ReactPointerEvent, next: (from: PrompterBox, dx: number, dy: number) => PrompterBox) => {
    const from = { x: window.screenX, y: window.screenY + (up ? window.innerHeight - box.height : 0), ...box };
    let last: PrompterBox | null = null;
    dragScreen(
      e,
      (dx, dy) => {
        last = next(from, dx, dy);
        void s.act({ type: 'prompter-bounds', box: last, final: false });
      },
      () => {
        if (!last) return;
        void s.act({ type: 'prompter-bounds', box: last, final: true }).then((reply) => {
          if (reply.ok && reply.box) useRecordingPrompter.getState().patch({ box: reply.box });
        });
      },
    );
  };
  const onPointerDown = (e: ReactPointerEvent) => {
    const at = e.target as Element;
    // 弹出的菜单是 React 子节点、不是窗里的节点：点它不算点窗。
    if (e.button !== 0 || !root.current?.contains(at) || at.closest('button, textarea, .bc-rtp-edge')) return;
    if (!editing) root.current.focus({ preventScroll: true });
    if (!full) move(e, (from, dx, dy) => ({ ...from, x: from.x + dx, y: from.y + dy }));
  };
  // 挂在整扇窗上：刚打开、刚编辑完时焦点不在任何元素上，按键也要管用。弹出的菜单在窗的节点之外，它们自己收键盘。
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const at = e.target as Node;
      const idle = at === document.body || at === root.current;
      if (!(idle || root.current?.contains(at)) || e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || e.isComposing) return;
      const key = keyAction(e.key, { editing, onControl: !idle });
      if (!key) return;
      e.preventDefault();
      if (key !== 'blur') return act(key);
      (document.activeElement as HTMLElement | null)?.blur();
      void s.act({ type: 'prompter-blur' });
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [editing, s]);

  const style = { width: box.width, height: box.height, [up ? 'bottom' : 'top']: 0, '--bc-rtp-alpha': `${prefs.alpha}%` } as CSSProperties;
  const cls = ['bc-rtp', full && 'is-full', editing && 'is-editing', popup.shown && 'is-busy'].filter(Boolean).join(' ');
  return (
    <div ref={root} className={cls} style={style} role="dialog" aria-label={RP.title} tabIndex={-1} onPointerDown={onPointerDown}>
      <div className="bc-rtp-bg" aria-hidden="true" />
      {editing ? (
        <PrompterEditor popup={popup} />
      ) : (
        <>
          <Reader width={box.width} height={box.height} mode={mode} />
          <div className="bc-rtp-foot">
            <Note note={lost ? 'lost' : note} action={action} captured={p.captured} />
            <PrompterTools width={box.width} full={full} mode={mode} popup={popup} />
          </div>
        </>
      )}
      {full
        ? null
        : EDGES.map((k) => (
            <span
              key={k}
              className={`bc-rtp-edge bc-rtp-edge--${k}`}
              onPointerDown={(e) => {
                e.stopPropagation();
                move(e, (from, dx, dy) => resizeBox(from, k, dx, dy));
              }}
            />
          ))}
    </div>
  );
}

/** 选的方式此刻能不能用、退到哪一档、为什么（§5.5），以及要打开的麦克风；`wanted` 是除了识别模型都齐了，该让它听着。 */
function useMode() {
  const s = useSurface();
  const mode = useRecordingPrompter((x) => x.mode);
  const language = useRecordingPrompter((x) => x.language);
  const text = useRecordingPrompter((x) => x.text);
  const follow = s.state.prompter.follow;
  const r = s.state.recording;
  const id = r ? r.options.microphone : (s.choice?.microphone ?? null);
  const microphone = deviceName(s.sources, 'microphone', id);
  const tag = useMemo(() => (language === 'auto' ? guessLanguage(text) : language), [language, text]);
  // 还不知道选了什么（启动器刚开、重新开始时旧的那次刚丢掉）：不当成没选麦克风，免得闪一下提示。
  const known = { microphone, language: tag ?? null };
  if (!r && !s.choice) return { mode, note: null, action: null, wanted: false, ...known };
  const env = {
    microphone: !!id,
    permission: canPreview(s.sources?.permissions.microphone),
    model: follow?.model ?? null,
    language: !tag || !follow?.languages.length || speaks(follow.languages, tag),
  };
  return { ...resolveMode(mode, env), wanted: resolveMode(mode, { ...env, model: 'ready' }).mode === 'follow', ...known };
}

// ---- 稿子正文 ----

/** 正在念的那一句（跟随语音时）：念过的字逐渐变暗，没念到的保持最亮。 */
function Spoken({ sentence, upto }: { sentence: PrompterSentence; upto: number }) {
  return pieces(sentence).map((x) => (
    <span key={x.pos} className={x.pos < upto ? 'bc-rtp-u is-said' : 'bc-rtp-u'}>
      {x.text}
    </span>
  ));
}

/** 只在换稿子、换到下一句，或跟随语音念过下一个字词时重画。`upto` 是跟随时念到第几个字词，别的方式是 -1。 */
const Script = memo(function Script({ doc, now, upto }: { doc: PrompterDoc; now: number; upto: number }) {
  return doc.paras.map((para, i) => (
    <p key={i} className="bc-rtp-p" dir="auto">
      {para.map((x) => (
        <Fragment key={x.i}>
          <span data-s={x.i} className={`bc-rtp-s${x.i < now ? ' is-past' : x.i === now ? ' is-now' : ''}`}>
            {x.i === now && upto >= 0 ? <Spoken sentence={x} upto={upto} /> : x.text}
          </span>
          {x.br ? <br /> : null}
        </Fragment>
      ))}
    </p>
  ));
});

/** 量每句占的行（像素只在这里出现，位置一律按字词存）。 */
function measure(el: HTMLElement, doc: PrompterDoc): PrompterLine[] {
  const top = el.getBoundingClientRect().top;
  const rows = Array.from(el.querySelectorAll('[data-s]'), (x) => Array.from(x.getClientRects(), (r) => ({ y: Math.round(r.top - top), w: r.width })));
  return lineMap(doc, rows);
}

function Reader({ width, height, mode }: { width: number; height: number; mode: PrompterMode }) {
  const { doc, run, lines } = usePrompterRun();
  const size = useRecordingPrompter((x) => x.size);
  const mirror = useRecordingPrompter((x) => x.mirror);
  const view = useRef<HTMLDivElement>(null);
  const text = useRef<HTMLDivElement>(null);
  const lineH = Math.round(size * 1.5);
  useLayoutEffect(() => {
    if (text.current) usePrompterRun.setState({ lines: measure(text.current, doc) });
  }, [doc, size, width]);
  // 滚轮要拦住默认行为，React 的 onWheel 是 passive 的。
  useEffect(() => {
    const el = view.current!;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      scrollBy(e.deltaY);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);
  const follow = mode === 'follow';
  const y = follow && run.playing ? snapLine(lines, run.pos) : yAt(lines, run.pos);
  // 跟着念时一下子跳到一屏以外：直接切过去，把新的当前句标出来，不让眼睛跟着飞过一大片字。
  const from = useRef(y);
  const [landed, setLanded] = useState(false);
  useLayoutEffect(() => {
    const far = Math.abs(y - from.current) > height;
    from.current = y;
    if (far && follow && run.playing) setLanded(true);
    // 只看位置变了多少
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [y]);
  useEffect(() => {
    if (!landed) return;
    const id = window.setTimeout(() => setLanded(false), LANDED_MS);
    return () => window.clearTimeout(id);
  }, [landed]);
  const motion = landed ? ' is-landed' : run.playing ? (follow ? ' is-follow' : ' is-roll') : '';
  return (
    <div ref={view} className={`bc-rtp-read${mirror ? ' is-mirror' : ''}`}>
      <span className="bc-rtp-line" aria-hidden="true" />
      <div
        ref={text}
        className={`bc-rtp-text${motion}`}
        style={{ fontSize: size, lineHeight: `${lineH}px`, transform: `translateY(${(height / 3 - lineH / 2 - y).toFixed(1)}px)` }}>
        <Script doc={doc} now={sentenceAt(doc, run.pos)?.i ?? -1} upto={follow ? Math.floor(run.pos) : -1} />
      </div>
    </div>
  );
}

// ---- 说明 ----

const percent = (v: number): string => new Intl.NumberFormat(intlLocale(), { style: 'percent' }).format(v);

type NoteKind = PrompterNote | 'lost' | 'captured';
/** 说的是此刻正在发生的事：一直亮着，过去了自己消失。 */
const LASTING: ReadonlySet<NoteKind> = new Set<NoteKind>(['captured', 'lost', 'downloading']);

/** 退下来的原因、没对上稿子、会被录进去：新出现时亮几秒，之后跟着工具条出现；可以按的没在滚时一直在，`LASTING` 的一直在。 */
function Note({ note, action, captured }: { note: PrompterNote | 'lost' | null; action: 'permission' | 'download' | null; captured: boolean }) {
  const s = useSurface();
  const playing = usePrompterRun((x) => x.run.playing);
  const follow = s.state.prompter.follow;
  const kind: NoteKind | null = captured ? 'captured' : note;
  const [fresh, setFresh] = useState(true);
  useEffect(() => {
    setFresh(true);
    const id = window.setTimeout(() => setFresh(false), NOTE_MS);
    return () => window.clearTimeout(id);
  }, [kind]);
  // 下载没能开始：原因写在这一条里（小窗里没有别处可以说），换了情形或再按一次就清掉。
  const [refused, setRefused] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  useEffect(() => setRefused(null), [kind]);
  const onPress = async () => {
    if (action !== 'download') return void s.act({ type: 'permission', permission: 'microphone' });
    setRefused(null);
    setAsking(true);
    const reply = await s.act({ type: 'prompter-download' });
    setAsking(false);
    if (!reply.ok) setRefused(localizeText(reply.message, reply.messageRef));
  };
  if (!kind) return null;
  const button = captured ? null : action;
  const shown = fresh || LASTING.has(kind) || (!!button && !playing);
  const text = refused ?? noteText(kind, follow?.progress ?? null);
  return (
    <div className={`bc-rtp-note${shown ? ' is-shown' : ''}`} role="status">
      {captured ? <AlertTriangle /> : null}
      <span>{text}</span>
      {button ? (
        <Button size="S" variant="secondary" isDisabled={asking} onPress={() => void onPress()}>
          {button === 'download' ? RP.download(follow?.bytes ? formatBytes(follow.bytes) : '').trim() : RP.openSettings}
        </Button>
      ) : null}
    </div>
  );
}

function noteText(kind: NoteKind, progress: number | null): string {
  switch (kind) {
    case 'captured':
      return RP.captured;
    case 'lost':
      return RP.lost;
    case 'no-microphone':
      return RP.noMicrophone;
    case 'no-permission':
      return RP.noPermission;
    case 'language':
      return RP.languageUnsupported;
    case 'missing':
      return RP.modelMissing;
    case 'downloading':
      return RP.downloading(percent(progress ?? 0));
    case 'busy':
      return RP.modelBusy;
    case 'slow':
      return RP.modelSlow;
    case 'failed':
      return RP.modelFailed;
    case 'offline':
      return RP.modelOffline;
    case 'unsupported':
      return RP.modelUnsupported;
  }
}
