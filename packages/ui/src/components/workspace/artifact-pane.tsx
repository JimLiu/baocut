import { useEffect, useRef, useState } from 'react';
import { RpcError, type ArtifactOpenResult, type Id } from '@baocut/protocol';
import { embedArtifact, withLanguage, type EmbeddedArtifact, type EmbedViewEnded, type HostToShell } from '@openartifactsai/harness-kit/embed';
import { ActionButton, Button, ProgressCircle, ToastQueue } from '@react-spectrum/s2';
import { style } from '@react-spectrum/s2/style' with { type: 'macro' };
import { untitled } from '../../copy.ts';
import { canSwap, connectedKey, placeResumer, sameOrigin, viewLink } from '../../model/artifact-view.ts';
import { ARTIFACTS } from '../../model/artifacts-copy.ts';
import { useRuntime } from '../../runtime/context.tsx';
import { onShellMessage, takePreopened, useArtifacts } from '../../state/artifacts-store.ts';
import { useConversationMeta } from '../../state/directory-store.ts';
import { useLocale } from '../../state/locale.ts';
import { useShell } from '../../state/shell-store.ts';
import { startDraftKey } from '../start/open-home.ts';

const frame = style({ flexGrow: 1, width: 'full', minHeight: 0, borderWidth: 0, backgroundColor: 'gray-25' });
const centered = style({
  display: 'flex',
  flexDirection: 'column',
  alignItems: 'center',
  justifyContent: 'center',
  gap: 12,
  flexGrow: 1,
  padding: 24,
  font: 'ui',
  color: 'gray-600',
  textAlign: 'center',
});
const detail = style({ font: 'ui-sm', color: 'gray-600', maxWidth: 480, overflowWrap: 'anywhere' });
const actions = style({ display: 'flex', gap: 8 });
/** 页面上方的一条说明：断过连接、别的电脑打不开、评论去了哪条会话。 */
const bar = style({
  display: 'flex',
  alignItems: 'center',
  gap: 8,
  flexShrink: 0,
  paddingX: 12,
  paddingY: 8,
  font: 'ui',
  color: 'gray-800',
  backgroundColor: 'gray-75',
  borderBottomWidth: 1,
  borderTopWidth: 0,
  borderStartWidth: 0,
  borderEndWidth: 0,
  borderStyle: 'solid',
  borderColor: 'gray-200',
});
const barText = style({ flexGrow: 1, minWidth: 0, overflowWrap: 'anywhere' });

/** 断开后先等自己接上，过了这么久还没接上才说（daemon 重启通常两秒）。 */
const STALE_NOTICE_MS = 4000;
/** 网页端：页面过了这么久还没打招呼，多半是在别的电脑上看。 */
const REMOTE_NOTICE_MS = 8000;

/**
 * 作品页面的沙箱。作品里可以有智能体写的任意网页，不许它把整个 BaoCut 换成别的页面（没有 `allow-top-navigation`）；编辑、弹窗、打印、
 * 下载、全屏放映、在新窗口里打开链接照常。`allow-same-origin` 是它自己那个端口的来源，编辑器靠它存草稿、连 daemon，与 BaoCut 不同源。
 */
const SANDBOX =
  'allow-scripts allow-same-origin allow-forms allow-modals allow-popups allow-popups-to-escape-sandbox allow-downloads allow-pointer-lock allow-presentation';

/** `src`：页面地址，带上打开那一刻的界面语言；之后换语言由 `setLanguage` 告诉页面，地址不变。 */
type State = { status: 'opening' } | { status: 'open'; open: ArtifactOpenResult; src: string } | { status: 'failed'; message: string; viewUrl: string | null };

/** 界面当前的明暗：跟着设置里的外观，「跟随系统」时看系统。 */
function useScheme(): 'light' | 'dark' {
  const setting = useShell((s) => s.colorScheme);
  const [systemDark, setSystemDark] = useState(() => typeof matchMedia === 'function' && matchMedia('(prefers-color-scheme: dark)').matches);
  useEffect(() => {
    if (typeof matchMedia !== 'function') return;
    const query = matchMedia('(prefers-color-scheme: dark)');
    const change = () => setSystemDark(query.matches);
    query.addEventListener('change', change);
    return () => query.removeEventListener('change', change);
  }, []);
  return setting === 'system' ? (systemDark ? 'dark' : 'light') : setting;
}

/**
 * 功能区的作品标签（docs/design/artifacts §5）：`artifacts.open` 拿到 Shell 页面带一次性视图票据的地址，放进 iframe。
 * 页面与宿主之间的消息走 Runtime（Open Artifacts 的 view 模式）：发给页面的用 `artifacts.shellCommand`，页面说的从 `artifacts`
 * 主题的 `artifacts.shell` 事件回来；握手、主题、语言与「新会话」「打开会话」交给 `@openartifactsai/harness-kit/embed`。
 * 智能体刚打开的作品（`artifacts.show`）已经带着票据，先用那一份。
 *
 * daemon 重启后 harness-kit 把视图接回来，页面原样留着。没接回来或 Runtime 重启过，这个视图就没了：看得出没有东西可丢时换一份新的、
 * 回到原来的位置（`canSwap`）；否则留着旧页面，上方说一声，由用户点「重新载入」。没在显示的标签等到切过来再换。
 */
export function ArtifactPane({ url, conversationId, active }: { url: string; conversationId: Id | null; active: boolean }) {
  const runtime = useRuntime();
  const scheme = useScheme();
  const locale = useLocale();
  const artifacts = useArtifacts();
  const { available, connections } = artifacts;
  const [state, setState] = useState<State>({ status: 'opening' });
  const [attempt, setAttempt] = useState(0);
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const embedRef = useRef<EmbeddedArtifact | null>(null);
  const schemeRef = useRef(scheme);
  schemeRef.current = scheme;
  const localeRef = useRef(locale);
  localeRef.current = locale;
  /** kit 说哪个视图没接回来（daemon 重启过，已经又连上），与那时有没有没存的。可能在说又连上了之后才到。 */
  const [viewEnded, setViewEnded] = useState<{ view: string; ended: EmbedViewEnded } | null>(null);
  /** 换过来的新页面要回到的位置。 */
  const resumeRef = useRef('');
  const [ready, setReady] = useState(false);
  const [notice, setNotice] = useState<'stale' | 'remote' | null>(null);
  const [reloading, setReloading] = useState(false);
  const conversation = useConversationMeta(state.status === 'open' && state.open.owner !== conversationId ? state.open.owner : null);

  // 打开：先用智能体刚给的那一份，否则问 Runtime 要一个新视图。
  useEffect(() => {
    let cancelled = false;
    const ready = attempt === 0 ? takePreopened(url) : null;
    if (ready) {
      setState(opened(ready, localeRef.current));
      return;
    }
    setState({ status: 'opening' });
    runtime.client
      .request('artifacts.open', { url, ...(conversationId ? { conversationId } : {}) })
      .then(
        (open) => !cancelled && setState(opened(open, localeRef.current)),
        (error: unknown) => {
          if (cancelled) return;
          const message = error instanceof RpcError || error instanceof Error ? error.message : String(error);
          setState({ status: 'failed', message, viewUrl: null });
        },
      );
    return () => {
      cancelled = true;
    };
  }, [runtime, url, conversationId, attempt]);

  // 又连上了（自己的 home 或共用的那条）而这个标签打开失败过：自动再试一次。
  const connected = connectedKey(connections);
  useEffect(() => {
    if (connected && state.status === 'failed') setAttempt((n) => n + 1);
    // 只在连上的那一刻。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [connected]);

  const link = state.status === 'open' ? viewLink(state.open, artifacts) : 'live';
  const ended = state.status === 'open' && viewEnded?.view === state.open.view ? viewEnded.ended : null;
  /** 这个视图回不来了，要换一份新的页面。 */
  const lost = link === 'gone' || ended !== null;
  /** 页面和 BaoCut 之间此刻不通。 */
  const broken = lost || link === 'down';
  // 断开之后用户碰过页面没有：焦点进了 iframe，外面的窗口会失焦。
  const touchedRef = useRef(false);
  useEffect(() => {
    if (!broken) return;
    const look = () => {
      if (iframeRef.current && document.activeElement === iframeRef.current) touchedRef.current = true;
    };
    // 从断开那一刻记起。又连上了才说没接回来的（`link` 是 `live`），断着的时候碰过的仍算。
    if (link !== 'live') touchedRef.current = false;
    look();
    window.addEventListener('blur', look);
    return () => window.removeEventListener('blur', look);
    // 只在断开和接上的那一刻。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [broken]);
  // 没在显示的标签不提前挂说明：切过来多半马上就换好了，不让它闪一下。
  useEffect(() => {
    if (!broken || !active) return;
    const timer = setTimeout(() => setNotice('stale'), STALE_NOTICE_MS);
    return () => {
      clearTimeout(timer);
      setNotice(null);
    };
  }, [broken, active]);

  const swappable = () => canSwap(embedRef.current?.saved ?? null, touchedRef.current, ended);
  /** 换一份新页面。`asked`：用户点的「重新载入」，否则换之前再看一眼有没有东西会丢。 */
  const reload = async (asked: boolean) => {
    const old = state.status === 'open' ? state.open : null;
    if (!old) return;
    const open = await runtime.client.request('artifacts.open', { url, ...(conversationId ? { conversationId } : {}) });
    if (!asked && (!swappable() || !(ended || sameOrigin(old.embedUrl, open.embedUrl)))) {
      setNotice('stale');
      return;
    }
    // 新页面还没报过位置又断了的（`null`），仍回到上一份的位置；空字符串是说它就在开头。
    resumeRef.current = embedRef.current?.place ?? resumeRef.current;
    setState((now) => (now.status === 'open' && now.open === old ? opened(open, localeRef.current) : now));
  };
  useEffect(() => {
    if (!lost || !active || !connected) return;
    if (!swappable()) {
      setNotice('stale');
      return;
    }
    // 这一次没换成就等下一次连上；这期间上方的说明会出来。
    void reload(false).catch((error: unknown) => console.warn('Could not reopen an artifact page', error));
    // 只在回不来、切过来或又连上的那一刻。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lost, active, connected]);

  // 和页面握手：view 模式，消息经 Runtime 往来。
  const view = state.status === 'open' ? state.open.view : null;
  const embedUrl = state.status === 'open' ? state.open.embedUrl : null;
  useEffect(() => {
    if (!view || !embedUrl) return;
    touchedRef.current = false;
    setReady(false);
    // 每份页面只管一次；之后页面自己重新载入（换了语言）时位置由它自己管。
    const resumer = placeResumer(resumeRef.current, (place) => embedRef.current?.goto(place));
    const embedded = embedArtifact(
      {
        send: (command: HostToShell) =>
          runtime.client.request('artifacts.shellCommand', { view, command: command as unknown as Record<string, unknown> }).then(() => undefined),
        onEvent: (listener) => onShellMessage(view, listener),
      },
      {
        url: embedUrl,
        agentName: 'BaoCut',
        harness: 'baocut',
        theme: { scheme: schemeRef.current },
        language: localeRef.current,
        onReady: () => {
          setReady(true);
          resumer.onReady();
        },
        onPlace: ({ hash }) => resumer.onPlace(hash),
        onSaved: ({ state }) => resumer.onSaved(state),
        onViewEnded: (ended) => setViewEnded({ view, ended }),
        onOpenSession: ({ session }) => {
          if (session) useShell.getState().go({ tab: 'home', conversationId: session, projectId: null });
        },
        onNewSession: ({ prompt }) => {
          // 页面上「新会话」里写的话放进新会话的输入框，由用户自己发（docs/design/artifacts §5）。
          if (prompt) useShell.getState().setDraft(startDraftKey(null), prompt);
          useShell.getState().go({ tab: 'home', conversationId: null, projectId: null });
        },
        onOpenExternal: (link) => openOutside(runtime.host.openExternal, link),
        // 发给页面的消息没送到（多半是 daemon 重启过，这个视图已经没了）：页面照样能看，留一行日志。
        onError: (error) => console.warn('Open Artifacts page message failed', error),
      },
    );
    embedRef.current = embedded;
    return () => {
      embedded.destroy();
      if (embedRef.current === embedded) embedRef.current = null;
    };
  }, [runtime, view, embedUrl]);

  useEffect(() => {
    embedRef.current?.setTheme({ scheme });
  }, [scheme]);
  // 页面等没有没存的东西时，在原来的位置用新语言重新载入。
  useEffect(() => {
    embedRef.current?.setLanguage(locale);
  }, [locale]);

  const web = runtime.host.platform === 'web';
  useEffect(() => {
    if (!web || !view || ready || broken) return;
    const timer = setTimeout(() => setNotice('remote'), REMOTE_NOTICE_MS);
    return () => {
      clearTimeout(timer);
      setNotice(null);
    };
  }, [web, view, ready, broken]);

  if (state.status === 'opening')
    return (
      <div className={centered}>
        <ProgressCircle isIndeterminate aria-label={ARTIFACTS.opening} />
        <span>{ARTIFACTS.opening}</span>
      </div>
    );
  if (state.status === 'failed')
    return (
      <div className={centered} role="alert">
        <span>{available ? ARTIFACTS.openFailed : ARTIFACTS.unavailable}</span>
        <span className={detail}>{state.message}</span>
        <div className={actions}>
          <Button variant="secondary" onPress={() => setAttempt((n) => n + 1)}>
            {ARTIFACTS.retry}
          </Button>
        </div>
      </div>
    );
  const askReload = () => {
    setReloading(true);
    void reload(true)
      .catch((error: Error) => ToastQueue.negative(error.message, { timeout: 5000 }))
      .finally(() => setReloading(false));
  };
  return (
    <>
      {notice === 'stale' ? (
        <div className={bar} role="status">
          <span className={barText}>{ARTIFACTS.stale}</span>
          <Button size="S" variant="secondary" isPending={reloading} onPress={askReload}>
            {ARTIFACTS.reload}
          </Button>
        </div>
      ) : notice === 'remote' ? (
        <div className={bar} role="status">
          <span className={barText}>{ARTIFACTS.remote}</span>
        </div>
      ) : conversation && conversationId ? (
        <div className={bar} role="note">
          <span className={barText}>{ARTIFACTS.commentsGoTo({ title: conversation.title || untitled() })}</span>
          <ActionButton size="S" isQuiet onPress={() => useShell.getState().go({ tab: 'home', conversationId: conversation.id, projectId: null })}>
            {ARTIFACTS.openSession}
          </ActionButton>
        </div>
      ) : null}
      <iframe
        // 换了页面就换一个 iframe：旧页面整个卸下，不在原来的框里跳转。
        key={state.open.embedUrl}
        ref={iframeRef}
        className={frame}
        src={state.src}
        title={state.open.title || ARTIFACTS.kind}
        // 隐藏的标签不抢焦点；页面自己的快捷键只在显示时有用。
        tabIndex={active ? 0 : -1}
        allow="clipboard-read; clipboard-write; fullscreen"
        sandbox={SANDBOX}
      />
    </>
  );
}

function opened(open: ArtifactOpenResult, language: string): State {
  return { status: 'open', open, src: withLanguage(open.embedUrl, language) };
}

/** 交给系统浏览器：桌面端走宿主（只收 http/https），浏览器里直接开新窗口。 */
function openOutside(open: ((url: string) => Promise<void>) | undefined, url: string): void {
  if (open) void open(url).catch((error: Error) => ToastQueue.negative(error.message, { timeout: 5000 }));
  else window.open(url, '_blank', 'noopener,noreferrer');
}
