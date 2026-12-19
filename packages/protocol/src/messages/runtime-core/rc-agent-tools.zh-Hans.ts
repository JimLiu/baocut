import type { RcAgentToolsMessages } from './rc-agent-tools.ts';

function exportKindLabel(kind: string): string {
  switch (kind) {
    case 'subtitles':
      return '字幕';
    case 'transcript':
      return '文稿';
    case 'audio':
      return '音频';
    case 'video':
      return '成片';
    case 'portable':
      return '便携包';
    case 'project':
      return '工程';
    default:
      return kind;
  }
}

function linkImportAfter(p: { target: string; name: string | null; transcribe: boolean; language: string | null; provider: string | null; model: string | null; captions: boolean; dir?: string | null }): string {
  // 文件放进指定目录：导入视频的照常说完，再说文件放在哪。
  if (p.dir && (p.target === 'create' || p.target === 'video')) return `${linkImportAfter({ ...p, dir: null })}，下载的文件保存在 ${p.dir}`;
  const recognition = `${p.language ? `，语言 ${p.language}` : ''}${p.provider ? `（${p.provider}${p.model ? ` ${p.model}` : ''}）` : ''}`;
  if (p.target === 'create') return `，新建视频${p.name ? `「${p.name}」` : '（名字取页面标题）'}并放上时间线${p.transcribe ? `，再转写${recognition}${p.captions ? '、建立字幕层' : ''}` : ''}`;
  if (p.target === 'video') return `，导入视频${p.transcribe ? '并转写' : ''}`;
  if (p.target === 'project') return `，保存到项目的 downloads/${p.transcribe ? '并转写为 TXT 与 SRT 文稿' : ''}`;
  if (p.target === 'download') return `，保存到下载目录${p.transcribe ? '并转写为 TXT 与 SRT 文稿' : ''}`;
  if (p.target === 'folder') return `，保存到 ${p.dir}${p.transcribe ? '并转写为 TXT 与 SRT 文稿' : ''}`;
  return '';
}

function linkImportCookies(p: { cookies: string | null }): string {
  return p.cookies ? `；读取 ${p.cookies} 的网站登录信息（Cookie）` : '';
}

export const zhHans: RcAgentToolsMessages = {
  instructionsNotSet: '会话指导还没有设上：Runtime 装配顺序有误',

  listSeparator: '、',
  clauseSeparator: '；',

  createVideoSummary: (p) => `新建视频「${p.name}」`,
  editsSummary: (p) => `${p.label}（${p.count} 个操作：${p.types}）`,
  captionsSummary: (p) => `给文档 ${p.documentId} 建立${p.bilingual ? '双语' : ''}字幕层`,
  captionsLabel: '建立字幕层',
  undoSummary: (p) => `撤销修改 ${p.transactionId}`,
  undoLatestSummary: '撤销最近的一笔修改',
  saveVersionSummary: (p) => `把当前状态保存为版本「${p.name}」`,
  restoreVersionSummary: (p) => `回到版本 ${p.version}`,
  restoreBeforeVersionSummary: (p) => `回到版本 ${p.version} 之前`,
  deleteVideoSummary: (p) => `删除视频「${p.name}」（${p.path}）：移进回收站，${p.days} 天内可以在 Space 里恢复；链接素材的原文件不动`,
  importPackageSummary: (p) => `打开便携包 ${p.file}`,
  renameVideoLabel: '改视频名',
  putDocumentSummary: (p) => `写入文档 ${p.documentId} 的新版本`,
  newDocumentSummary: (p) => `新建文档（${p.kind}）`,
  updateDocumentLabel: (p) => `更新文档「${p.name}」`,
  newDocumentLabel: (p) => `新建文档「${p.name}」`,
  translationDocumentName: (p) => `${p.language} 译文`,
  importAssetSummary: (p) => `导入素材 ${p.name}${p.place ? ' 并放到时间线上' : ''}`,
  importAssetLabel: (p) => `导入 ${p.name}${p.place ? ' 并放到时间线上' : ''}`,
  openMediaSaveSummary: (p) => `从 ${p.source} 下载「${p.title}」（${p.license}）到 ${p.target}（重名时加序号，不覆盖）`,
  openMediaDownloadSummary: (p) => `从 ${p.source} 下载「${p.title}」（${p.license}）并导入${p.place ? '，放到时间线上' : ''}`,
  sfxSummary: (p) => `生成音效「${p.recipe}」并导入${p.place ? '，放到时间线上' : ''}`,
 
  replaceCompositionSummary: (p) => `导入 ${p.name}，替换时间线上的片段 ${p.clip}`,
  replaceCompositionLabel: (p) => `把代码画面替换为 ${p.name}`,
  pruneAssetsSummary: (p) => `从视频里删掉没有用到的素材（${p.count} 个）：${p.names}`,
  pruneAssetsLabel: (p) => `清理没有用到的素材（${p.count} 个）`,
  bakeCompositionsSummary: (p) => (p.items ? `烘焙这些代码画面：${p.items}` : '烘焙视频里还没烘焙或已经过期的全部代码画面'),
  assembleSummary: (p) => `把制作计划放到时间线上：段落 ${p.segments} 个、实拍片段 ${p.clips} 个、卡片 ${p.cards} 个、水印 ${p.watermarks} 个`,
  assembleTracksLabel: '为制作计划准备轨道',
  assembleRoomLabel: (p) => `为段落 ${p.segment} 腾出位置`,
  assembleRemoveLabel: (p) => `移除制作计划里过时的条目（${p.count} 个）`,
  assembleNarrationLabel: (p) => `放置旁白（${p.count} 段）`,
  assembleFootageLabel: (p) => `放置实拍片段（${p.count} 个）`,
  assembleWatermarkLabel: (p) => `放置水印（${p.count} 个）`,
  assembleTransitionsLabel: '给实拍片段加转场',
  assembleMoveLabel: (p) => `移动卡片（${p.count} 张）`,
  assembleRecordName: '制作计划',
  adoptChaptersSummary: (p) => `采用 ${p.asset} 来源自带的章节（${p.count} 个）${p.existing ? `，替换现有的 ${p.existing} 个章节` : ''}`,
  adoptChaptersLabel: '采用来源章节',

  transcribePurpose: (p) => `转写素材 ${p.assetId}`,
  transcribeSummary: (p) => `转写素材 ${p.assetId}${p.provider ? `（${p.provider}${p.model ? ` ${p.model}` : ''}）` : ''}`,
  speechPurpose: (p) => `合成语音（${p.chars} 个字符）`,
  speechSummary: (p) => `合成语音（${p.chars} 个字符${p.provider ? `，${p.provider}` : ''}${p.voice ? `，音色 ${p.voice}` : ''}）`,
  imageInputsSpaceUnavailable: 'Space 目录还没有准备好，不能按条目给输入图',
  imageInputsPurpose: (p) => `按 ${p.inputs} 张输入图生成图片：${p.prompt}`,
  imagePurpose: (p) => `生成图片：${p.prompt}`,
  musicPurpose: (p: { style: string }) => `生成音乐：${p.style}`,
  musicSummary: (p: { mode: string; seconds: number | null; provider: string | null; style: string }) => `生成${p.mode === 'song' ? '歌曲' : '纯音乐'}${p.seconds ? `，最长 ${p.seconds} 秒` : ''}${p.provider ? `，${p.provider}` : ''}：${p.style}`,
  imageSummary: (p) => `生成图片（${p.count} 张${p.size ? `，${p.size}` : ''}${p.provider ? `，${p.provider}` : ''}）：${p.prompt}`,
  cancelJobSummary: (p) => `取消任务 ${p.jobId}`,
  retryPipelineSummary: (p) => `从失败的那一步重跑流程 ${p.jobId}（${p.pipeline}，第 ${p.attempt} 次）`,
  saveArtifactSummary: (p) => `把产物 ${p.artifactId} 存为 ${p.path}`,
  overwriteArtifactSummary: (p) => `用产物 ${p.artifactId} 覆盖已有文件 ${p.path}`,

  exportSummary: (p) => {
    const range = p.rangeStart !== null ? `，${p.rangeStart}–${p.rangeEnd} 秒` : p.rangeCount !== null ? `，${p.rangeCount} 段` : '';
    const size =
      p.width !== null && p.height !== null
        ? `，${p.width}×${p.height}`
        : p.width !== null
          ? `，宽 ${p.width}`
          : p.height !== null
            ? `，高 ${p.height}`
            : '';
    const source = p.originalOnly ? '，只要原声' : p.dubGroupId ? `，只要配音 ${p.dubGroupId}` : '';
    return `导出${exportKindLabel(p.kind)}（${p.format}${range}${size}${source}）${p.fileName ? `为 ${p.fileName}` : ''}${p.overwrite ? '，覆盖已有文件' : ''}`;
  },

  installToolSummary: (p) =>
    `为了从链接下载视频，安装 ${p.tool} ${p.version}（${p.estimated ? `约 ${p.size}` : p.size}，${p.license}），来自 ${p.url}；之后从 ${p.host} 下载要用它`,
  linkImportSummary: (p) => `用 ${p.tool}${p.version ? ` ${p.version}` : ''} 从 ${p.host} 下载：${p.url}${linkImportAfter(p)}${linkImportCookies(p)}`,
  linkImportConsentSummary: (p) =>
    `允许 BaoCut 使用本机的 ${p.tool}${p.version ? ` ${p.version}` : ''}${p.path ? `（${p.path}）` : ''}从网站下载视频，并从 ${p.host} 下载：${p.url}${linkImportAfter(p)}${linkImportCookies(p)}`,

  downloadSaveSummary: (p) => `把工作目录里的 ${p.source}（${p.size}）复制到下载目录：${p.target}（重名时加序号，不覆盖）`,

  grantSummary: (p) => `把数据交给 ${p.recipients}：${p.items}`,
  grantSummaryItem: (p) => `${p.purpose}（${p.maxCalls === null ? '不限次数' : `至多 ${p.maxCalls} 次`}）`,

  testModelSummary: (p) => `检查本地模型包 ${p.bundleId}：用固定样本完整跑一遍`,
  installModelSummary: (p) =>
    `下载本地模型 ${p.bundleId}：${p.estimated ? `约 ${p.size}（大小未知，按估计）` : p.size}${p.resumed ? `，续传已下载的 ${p.resumed}` : ''}，来自 ${p.source}（${p.parts}）`,

  registerProjectSummary: (p) => `把已有的目录登记为项目 ${p.path}${p.name ? `（${p.name}）` : ''}`,
  createProjectSummary: (p) => `新建项目目录 ${p.path}${p.name ? `（${p.name}）` : ''}`,
  adoptSessionSummary: (p) => `新建项目${p.name ? `「${p.name}」` : '（以第一个视频命名）'}，把这个会话的视频与文件搬进去`,
  bindSessionSummary: (p) =>
    `${p.action}，建在${p.project ? `项目「${p.project}」（${p.path}）` : ` ${p.path}（登记为新项目）`}；这个会话从此属于这个项目，工作目录里已有的视频与文件一起搬过去`,
  adoptSessionIntoSummary: (p) =>
    `把这个会话放进${p.project ? `项目「${p.project}」（${p.path}）` : ` ${p.path}（登记为新项目）`}，工作目录里的视频与文件一起搬过去`,
  deriveVideoSummary: (p) => `从这个视频的 ${p.from}–${p.to} 派生子视频「${p.name}」`,
  deriveVideoLabel: (p) => `从「${p.name}」派生`,
  derivationDocumentName: '派生来源',
  deriveRangeEmpty: '对齐到帧之后区间是空的',
  deriveUnsupportedItem: (p) => `区间里有不能复制到子视频的片段（${p.kind}）`,
  deriveParentUnplaced: '这个视频不在项目或会话的目录里，没法在它旁边建子视频',
  derivePanelsInvalid: (p) => `${p.layout} 分屏要 ${p.layout === 'grid' ? '4' : p.layout === 'spotlight' ? '3' : '2 或 3'} 格，给了 ${p.count} 格`,
  derivePanelsMain: (p) =>
    p.layout === 'spotlight' ? 'spotlight 分屏要给 main：放到上格的那一格的序号（0–2）' : `只有 spotlight 分屏用 main，${p.layout} 分屏不要给`,
  shotsRangeEmpty: '对齐到帧之后区间是空的',
  shotsRangeTooLong: (p) => `区间超过 ${p.minutes} 分钟，请分段检测镜头`,
  shotsNoSpeakers: '这一路原片的转写里还没分出 2 个以上说话人，请先识别说话人',
  shotsNotSingleCamera: '取样的画面里多数不是同样 2–4 张脸，不是单个全景机位',
  shotsSpeakersUnmatched: '认不出哪个说话人是画面里的哪张脸',
  shotsFacesUnavailable: '人脸检测不可用',
  installFootageToolSummary: (p) => `从 ${p.url} 安装 ${p.tool} ${p.version}（${p.size}，${p.license}），用来处理素材`,
  footageSummary: (p) => `${p.tool}：文件（${p.count} 个）用 ${p.executor} 处理，结果存到 ${p.dir}`,
  separateAudioSummary: (p) => `把音频（${p.count} 个文件）用 ${p.model} 拆成 ${p.stems} 轨，WAV 存到 ${p.dir}`,
  installUpscalerSummary: (p) => `从 ${p.url} 安装 ${p.tool} ${p.version}（${p.size}，${p.license}），用来放大图片`,
  upscaleSummary: (p) => `用 ${p.executor} 把图片（${p.count} 张）放大 ${p.scale} 倍，PNG 存到 ${p.dir}`,
  enhanceSummary: (p) => `用 ${p.executor} 把图片（${p.count} 张）按原尺寸增强，PNG 存到 ${p.dir}`,
  imageEditSummary: (p) => `${p.tool}：图片（${p.count} 张）用 ${p.executor} 处理，PNG 存到 ${p.dir}`,
  imageEditDefaultModel: '生图的默认模型',
  upscaleGenerativeSummary: (p) => `把图片（${p.count} 张）发给 ${p.model} 按 ${p.scale} 倍重画，PNG 存到 ${p.dir}`,
  saveElementSummary: (p) => `将 ${p.path} 保存为元素模板「${p.name}」，供本机所有项目使用`,
  copyElementSummary: (p) => `将元素模板「${p.name}」复制到 ${p.path}`,
  browserReadSummary: (p) => `读网页 ${p.url}`,
  browserReadManySummary: (p) => `读 ${p.hosts} 上的 ${p.count} 个网页`,
  browserOpenSummary: (p) => `在内置浏览器里打开 ${p.url}`,
  browserActClick: (p) => `在 ${p.site} 上点「${p.target}」`,
  browserActDoubleClick: (p) => `在 ${p.site} 上双击「${p.target}」`,
  browserActType: (p) => `在 ${p.site} 的「${p.target}」里输入「${p.text}」`,
  browserActTypeSubmit: (p) => `在 ${p.site} 的「${p.target}」里输入「${p.text}」并按回车`,
  browserActFill: (p) => `把 ${p.site} 上的「${p.target}」填成「${p.text}」`,
  browserActSelect: (p) => `在 ${p.site} 的「${p.target}」里选「${p.values}」`,
  browserActPress: (p) => `在 ${p.site} 上按 ${p.key}`,
  browserActPressIn: (p) => `在 ${p.site} 的「${p.target}」里按 ${p.key}`,
  browserActHover: (p) => `在 ${p.site} 上把指针移到「${p.target}」`,
  browserActScroll: (p) => `在 ${p.site} 上滚动页面`,
  browserActNavigate: (p) => `在同一个标签里从 ${p.site} 打开 ${p.url}`,
  browserActBack: (p) => `在 ${p.site} 上后退一页`,
  browserActForward: (p) => `在 ${p.site} 上前进一页`,
  browserActReload: (p) => `重新载入 ${p.site} 上的页面`,
  browserActWait: (p) => `在 ${p.site} 上等页面`,
  browserActUpload: (p) => `在 ${p.site} 上往「${p.target}」上传 ${p.files}`,
  browserActSends: (p) => `${p.summary}。会交出去：${p.fields}`,
  browserActField: (p) => `${p.name}：「${p.value}」`,
  browserActFieldHidden: (p) => `${p.name}：•••`,
  browserActAcceptDialog: (p) => `${p.summary}，并确定页面弹出的确认`,
};
