/* 简洁会话头与消息产物卡（product-design §3.2–§3.3 的用户修订）。
   顶部保留标题与会话菜单（产物改在标题栏的「会话摘要」里看）；视频在消息中出现，点击在 Home 右侧打开。
   视频卡（§3.2.7、§4.2）：视频记录一存在就出现（转录开始、下载完成、导入完成），「打开编辑器」始终可用；
   头上一枚状态（BADGE 词表），下面是这部视频上的活（agent-cards.jsx 的 MovieJobRows）：只摊开正在进行的，
   都结束了只摊开最后一件，其余收进「之前的 N 项」展开才看到，里面有失败待处理的那一行写「N 项待处理」（BC_AGENT_CARDS.foldRows，§3.2.2）。
   线程里一条会话一部视频一张卡（锚点见 BC_AGENT_PROJECTS.sessionArtifacts），与「会话摘要」弹层里那张一样算整条会话的活。
   内容从视频记录与任务记录算（BC_AGENT_CARDS.movieCard）。
   预览图（§3.2.2 视频卡）：默认不画播放钮；能在卡里播的视频（有可播放的预览源、源文件在），指针移上去或键盘聚焦时
   中间出现播放钮，点一下就在卡里原地播，带播放控制（media-preview-video.jsx 的 MediaVideoSurface），不离开会话；
   不能播的点预览图照旧打开编辑器。播的是视频的原片，不是剪过的版本。 */
(function () {
  const {useState} = React;
  const AP = window.BC_AGENT_PROJECTS;

  // product-design §3.2.7: a visual delivery card opens the movie in the right pane.
  function SessionMoviePreview({movie, duration, playable}) {
    const [failedPoster, setFailedPoster] = useState(null);
    const poster = movie?.preview?.poster;
    const hasPoster = poster && failedPoster !== poster;
    const missing = movie?.src?.state === 'missing';
    const demo = !hasPoster && !missing && movie?.sample && movie?.bare && !movie?.preview;
    const sample = window.BC_DATA.subtitle.sample;
    const sourceLang = movie?.lang === '英语' ? 'en' : 'zh';
    const targetLang = sourceLang === 'en' ? 'zh' : 'en';
    return <span className="chat-movie__preview" aria-hidden="true">
      {hasPoster && !missing ? <img src={poster} alt="" onError={() => setFailedPoster(poster)} />
        : demo ? <span className="chat-movie__demo" style={{background: window.BC_DATA.sources.video[0].grad}}>
          <span className="chat-movie__sample">示例画面</span>
          <span className="chat-movie__captions">
            {movie.entry === 'trans' && <span>{sample[targetLang].line}</span>}
            <span>{sample[sourceLang].line}</span>
          </span>
        </span> : <span className="chat-movie__empty"><Ic n={missing ? 'alert' : 'film'} />{missing ? '找不到源文件' : '暂无缩略图'}</span>}
      {playable && hasPoster && <span className="chat-movie__open"><Ic n="play" className="ic--20" /></span>}
      {duration > 0 && <span className="chat-movie__duration">{window.BC_TIME.timecode(duration, {decimals: 0})}</span>}
    </span>;
  }

  /** `openInstead` 换掉打开的去处（bot 的主会话在右栏开产物页，不去功能区），这时卡下面也不列活。 */
  function SessionArtifactCard({item, sess, onOpen, openInstead}) {
    return <ArtifactCard item={item} sess={sess} onOpen={onOpen} openInstead={openInstead} />;
  }

  function ArtifactCard({item, sess, onOpen, openInstead}) {
    const app = useApp();
    const R = window.RSP;
    const kind = window.BC_SPACE.KINDS[item.kind];
    /* 作品卡（docs/design/artifacts §4–§5）：一行，类型图标、标题、类型名；同一份作品几次回执合成一张，点了在右侧作品标签里打开 */
    const ART = window.BC_HOME_ARTIFACTS;
    const artifact = item.kind === 'artifact' && ART ? {id: ART.idOf(item.url), name: item.title || ART.COPY.untitled, detail: ART.cardDetail(item)} : null;
    const Icon = R.Icons[artifact ? ART.iconName(item.type) : kind?.icon || 'FileText'];
    const movie = item.kind === 'movie';
    const project = movie ? app.projects.find(p => p.id === item.id) : null;
    /* 线程里的卡与「会话摘要」弹层里的同一张卡都列整条会话在这部视频上的活 */
    const card = movie ? window.BC_AGENT_CARDS.movieCard(project, sess, app.tasks) : null;
    const open = openInstead || (() => {
      if (movie) { onOpen?.(); app.openMovie(item.id, {sid: sess.id, via: 'home'}); }
      else if (artifact) { onOpen?.(); app.openWorkspaceArtifact(artifact.id, sess.id); }
      else { onOpen?.(); app.openWorkspaceFile(item.id, sess.id); }
    });
    const dur = project ? project.duration : item.dur;
    /* 卡里原地播：开合只是这张卡自己的事（局部 useState）。播放器在 App 入口里晚于本文件加载，渲染时再取。 */
    const [playing, setPlaying] = useState(false);
    const preview = project && project.preview;
    const playable = !!(preview && preview.url && preview.poster && project.src?.state !== 'missing' && window.MediaVideoSurface);
    const Player = window.MediaVideoSurface;
    return <>
      {movie ? <div className="chat-output chat-output--movie">
        {playing && playable ? <div className="chat-movie__player">
          <Player file={{id: `movie:${project.id}`, name: item.name, previewSrc: preview.url, poster: preview.poster}}
            initial={{time: 0, volume: 1, muted: false, rate: 1, paused: false}} />
        </div> : <BCAction className="chat-movie__preview-action" aria-label={playable ? `播放视频「${item.name}」` : `打开视频「${item.name}」`}
          onClick={playable ? () => setPlaying(true) : open}>
          <SessionMoviePreview movie={project} duration={dur} playable={playable} />
        </BCAction>}
        <div className="chat-movie__footer"><div className="chat-output__body"><strong title={item.name}>{item.name}</strong>
          <span className="chat-movie__meta"><Chip tone={card.badge.tone}>{card.badge.text}</Chip>
            <span>视频{dur ? ` · ${window.BC_TIME.duration(dur)}` : ''}</span></span></div>
          <div className="chat-movie__actions"><R.ActionButton size="S" onPress={open}><R.Text>打开编辑器</R.Text></R.ActionButton></div>
        </div>
        {window.MovieJobRows && !openInstead ? <window.MovieJobRows shown={card.shown} earlier={card.earlier} pending={card.pending} /> : null}
      </div> : artifact ? <BCAction className="chat-output" aria-label={`打开作品「${artifact.name}」`} onClick={open}>
        <span className="chat-output__icon"><Icon /></span>
        <span className="chat-output__body"><strong title={artifact.name}>{artifact.name}</strong><span>{artifact.detail}</span></span>
        <R.Icons.OpenIn />
      </BCAction> : <BCAction className="chat-output" aria-label={`预览「${item.name}」`} onClick={open}>
        <span className="chat-output__icon"><Icon /></span>
        <span className="chat-output__body"><strong title={item.name}>{item.name}</strong>
          <span>{kind?.label || '文件'}{item.dur ? ` · ${window.BC_TIME.duration(item.dur)}` : ''}</span>
        </span>
        <Ic n="eye" className="ic--16" />
      </BCAction>}

    </>;
  }

  function HomeSessionHead({sess, dir}) {
    const app = useApp();
    const R = window.RSP;
    const dirId = sess ? AP.dirOf(sess, app.projects) : dir || null;
    const d = dirId ? app.dirById(dirId) : null;
    const title = sess?.title || '新会话';
    const link = AP.sessionDeepLink(sess);
    const [scheduling, setScheduling] = useState(false);
    // 定时任务（agent-schedule.jsx）：只有 App 有
    const scheduled = sess && app.schedules ? app.schedules.filter((s) => s.target.type === 'session' && s.target.id === sess.id).length : 0;
    const onAction = k => {
      if (k === 'pin') app.toggleSessionPin(sess.id);
      else if (k === 'space') app.go({r: 'projects', id: d.id});
      else if (k === 'new') app.go(d ? {r: 'agent', dir: d.id} : {r: 'home'});
      else if (k === 'brand') app.go({r: 'skills', dir: d.id});
      else if (k === 'reveal') app.toast(`已在文件夹中显示 ${d.path}（演示）`);
      // 查找条在线程里（agent-thread.jsx `AgentThread`），按会话 id 叫它打开
      else if (k === 'find') window.dispatchEvent(new CustomEvent('bc-session-find', {detail: sess.id}));
      else if (k === 'copy-link' && link) copyToClipboard(link).then(ok =>
        app.toast(ok ? AP.LINK_COPY.copied : AP.LINK_COPY.failed, ok ? 'positive' : 'negative'));
      else if (k === 'schedule') setScheduling(true);
    };
    const hasBrand = !!d && window.BC_PROJECT_BRAND.hasBrand(app.projectBrands, d.id);
    return <div className="hhd">
      <R.Heading level={1} UNSAFE_className="hhd__title" title={title}>{title}</R.Heading>
      {sess && ['running', 'waiting'].includes(sess.status) ? <span className="hhd__status" role="status">
        {sess.status === 'running' ? '进行中' : window.BC_AGENT_TURN.waitingLabel(sess, true)}</span> : null}
      {/* 项目目录不在了：要用目录的几项变灰（同侧栏项目菜单），记录照常能看 */}
      <R.ActionMenu aria-label="会话操作" isQuiet onAction={onAction} disabledKeys={d && d.missing ? ['new', 'space', 'brand', 'reveal'] : []}>
        <R.MenuItem id="new" textValue="新建会话"><R.Icons.Add /><R.Text>{d ? '在此项目中新建会话' : '新建会话'}</R.Text></R.MenuItem>
        {sess && sess.messages.length ? <R.MenuItem id="find" textValue="在会话中查找"><R.Icons.Search /><R.Text slot="label">在会话中查找</R.Text><R.Keyboard>⌘F</R.Keyboard></R.MenuItem> : null}
        {link ? <R.MenuItem id="copy-link" textValue={AP.LINK_COPY.action}><R.Icons.Link /><R.Text>{AP.LINK_COPY.action}</R.Text></R.MenuItem> : null}
        {sess ? <R.MenuItem id="pin" textValue={sess.pinned ? '取消置顶' : '置顶'}><R.Icons.PinOn /><R.Text>{sess.pinned ? '取消置顶' : '置顶'}</R.Text></R.MenuItem> : null}
        {sess && !sess.archived && app.schedules ? <R.MenuItem id="schedule" textValue="定时运行"><R.Icons.ClockPending /><R.Text slot="label">定时运行…</R.Text>
          {scheduled ? <R.Text slot="description">已有 {scheduled} 个定时任务</R.Text> : null}</R.MenuItem> : null}
        {d ? <R.MenuItem id="space" textValue={`在 Space 中查看 ${d.name}`}><R.Icons.Asset /><R.Text>{d.name}</R.Text></R.MenuItem> : null}
        {d ? <R.MenuItem id="brand" textValue="项目品牌（BRAND.md）"><R.Icons.Bookmark /><R.Text slot="label">项目品牌（BRAND.md）</R.Text>
          <R.Text slot="description">{hasBrand ? '这个项目的会话自动参考' : '还没有，新建一份'}</R.Text></R.MenuItem> : null}
        {d ? <R.MenuItem id="reveal" textValue="在文件夹中显示项目"><R.Icons.OpenIn /><R.Text>在文件夹中显示项目</R.Text></R.MenuItem> : null}
      </R.ActionMenu>
      {scheduling ? <window.ScheduleDialog sess={sess} onClose={() => setScheduling(false)} /> : null}
    </div>;
  }

  Object.assign(window, {HomeSessionHead, SessionArtifactCard});
})();
