import type { RcAgentToolsMessages } from './rc-agent-tools.ts';

function exportKindLabel(kind: string): string {
  switch (kind) {
    case 'subtitles':
      return '字幕';
    case 'transcript':
      return '文字起こし';
    case 'audio':
      return '音声';
    case 'video':
      return '動画ファイル';
    case 'portable':
      return 'ポータブルパッケージ';
    case 'project':
      return 'プロジェクトファイル';
    default:
      return kind;
  }
}

function linkImportAfter(p: { target: string; name: string | null; transcribe: boolean; language: string | null; provider: string | null; model: string | null; captions: boolean; dir?: string | null }): string {
  // 文件放进指定目录：导入视频的照常说完，再说文件放在哪。
  if (p.dir && (p.target === 'create' || p.target === 'video')) return `${linkImportAfter({ ...p, dir: null })}（ダウンロードしたファイルは ${p.dir} に保存）`;
  const recognition = `${p.language ? `、言語 ${p.language}` : ''}${p.provider ? `（${p.provider}${p.model ? ` ${p.model}` : ''}）` : ''}`;
  if (p.target === 'create') {
    return `、動画${p.name ? `「${p.name}」` : '（名前はページタイトル）'}を作成してタイムラインに追加${p.transcribe ? `してから文字起こし${recognition}${p.captions ? 'と字幕レイヤーの作成' : ''}` : ''}`;
  }
  if (p.target === 'video') return `、動画に読み込み${p.transcribe ? 'して文字起こし' : ''}`;
  if (p.target === 'project') return `、プロジェクトの downloads/ に保存${p.transcribe ? 'して TXT と SRT に文字起こし' : ''}`;
  if (p.target === 'download') return `、ダウンロードフォルダに保存${p.transcribe ? 'して TXT と SRT に文字起こし' : ''}`;
  if (p.target === 'folder') return `、${p.dir} に保存${p.transcribe ? 'して TXT と SRT に文字起こし' : ''}`;
  return '';
}

function linkImportCookies(p: { cookies: string | null }): string {
  return p.cookies ? `。${p.cookies} のサイトログイン情報（Cookie）を使用` : '';
}

export const ja: RcAgentToolsMessages = {

  instructionsNotSet: 'セッションの指示が設定されていません：Runtime の組み立て順序が正しくありません',
  listSeparator: '、',
  clauseSeparator: '、',

  createVideoSummary: (p) => `動画「${p.name}」を作成`,
  editsSummary: (p) => `${p.label}（${p.count} 件の操作：${p.types}）`,
  captionsSummary: (p) => `ドキュメント ${p.documentId} の${p.bilingual ? 'バイリンガル' : ''}字幕レイヤーを追加`,
  captionsLabel: '字幕レイヤーを追加',
  undoSummary: (p) => `編集 ${p.transactionId} を取り消し`,
  undoLatestSummary: '直前の編集を取り消し',
  saveVersionSummary: (p) => `現在の状態をバージョン「${p.name}」として保存`,
  restoreVersionSummary: (p) => `バージョン ${p.version} に戻す`,
  restoreBeforeVersionSummary: (p) => `バージョン ${p.version} より前に戻す`,
  deleteVideoSummary: (p) =>
    `動画「${p.name}」（${p.path}）を削除：ゴミ箱に移動し、${p.days} 日間は Space で復元できます。リンクした素材の元ファイルはそのまま残ります`,
  importPackageSummary: (p) => `ポータブルパッケージ ${p.file} を開く`,
  renameVideoLabel: '動画の名前を変更',
  putDocumentSummary: (p) => `ドキュメント ${p.documentId} の新しいバージョンを書き込み`,
  newDocumentSummary: (p) => `ドキュメントを作成（${p.kind}）`,
  updateDocumentLabel: (p) => `ドキュメント「${p.name}」を更新`,
  newDocumentLabel: (p) => `ドキュメント「${p.name}」を作成`,
  translationDocumentName: (p) => `${p.language} の翻訳`,
  importAssetSummary: (p) => `素材 ${p.name} を読み込み${p.place ? '、タイムラインに追加' : ''}`,
  importAssetLabel: (p) => `${p.name} を読み込み${p.place ? '、タイムラインに追加' : ''}`,
  openMediaSaveSummary: (p) => `${p.source} から「${p.title}」（${p.license}）を ${p.target} にダウンロード（同名のファイルがあれば番号を付け、上書きしません）`,
  openMediaDownloadSummary: (p) => `${p.source} から「${p.title}」（${p.license}）をダウンロードして読み込み${p.place ? '、タイムラインに追加' : ''}`,
  sfxSummary: (p) => `効果音「${p.recipe}」を生成して読み込み${p.place ? '、タイムラインに追加' : ''}`,
 
  replaceCompositionSummary: (p) => `${p.name} を読み込み、タイムライン上のクリップ ${p.clip} と置き換え`,
  replaceCompositionLabel: (p) => `モーショングラフィックを ${p.name} に置き換え`,
  pruneAssetsSummary: (p) => `使われていない素材を動画から削除（${p.count} 個）：${p.names}`,
  pruneAssetsLabel: (p) => `使われていない素材を整理（${p.count} 個）`,
  bakeCompositionsSummary: (p) => (p.items ? `これらのモーショングラフィックをベイク：${p.items}` : '動画内で未ベイクまたは古くなったモーショングラフィックをすべてベイク'),
  assembleSummary: (p) => `制作計画をタイムラインに配置：セグメント ${p.segments} 個、実写クリップ ${p.clips} 個、カード ${p.cards} 枚、透かし ${p.watermarks} 個`,
  assembleTracksLabel: '制作計画用のトラックを準備',
  assembleRoomLabel: (p) => `セグメント ${p.segment} の場所を空ける`,
  assembleRemoveLabel: (p) => `制作計画の古い項目を削除（${p.count} 個）`,
  assembleNarrationLabel: (p) => `ナレーションを配置（${p.count} 個）`,
  assembleFootageLabel: (p) => `実写クリップを配置（${p.count} 個）`,
  assembleWatermarkLabel: (p) => `透かしを配置（${p.count} 個）`,
  assembleTransitionsLabel: '実写クリップにトランジションを追加',
  assembleMoveLabel: (p) => `カードを移動（${p.count} 枚）`,
  assembleRecordName: '制作計画',
  adoptChaptersSummary: (p) =>
    `${p.asset} の配信元のチャプターを採用（${p.count} 個）${p.existing ? `、既存のチャプター（${p.existing} 個）を置き換え` : ''}`,
  adoptChaptersLabel: '配信元のチャプターを採用',

  transcribePurpose: (p) => `素材 ${p.assetId} を文字起こし`,
  transcribeSummary: (p) =>
    `素材 ${p.assetId} を文字起こし${p.provider ? `（${p.provider}${p.model ? ` ${p.model}` : ''}）` : ''}`,
  speechPurpose: (p) => `音声合成（${p.chars} 文字）`,
  speechSummary: (p) =>
    `音声合成（${p.chars} 文字${p.provider ? `、${p.provider}` : ''}${p.voice ? `、声 ${p.voice}` : ''}）`,
  imageInputsSpaceUnavailable: 'Space の一覧がまだ準備できていないため、項目で入力画像を指定できません',
  imageInputsPurpose: (p) => `入力画像 ${p.inputs} 枚から画像を生成：${p.prompt}`,
  imagePurpose: (p) => `画像を生成：${p.prompt}`,
  musicPurpose: (p: { style: string }) => `音楽を生成: ${p.style}`,
  musicSummary: (p: { mode: string; seconds: number | null; provider: string | null; style: string }) => `${p.mode === 'song' ? '楽曲' : 'インスト'}を生成${p.seconds ? `（最長 ${p.seconds} 秒）` : ''}${p.provider ? `、${p.provider}` : ''}: ${p.style}`,
  imageSummary: (p) => `画像を生成（${p.count} 枚${p.size ? `、${p.size}` : ''}${p.provider ? `、${p.provider}` : ''}）：${p.prompt}`,
  cancelJobSummary: (p) => `タスク ${p.jobId} をキャンセル`,
  retryPipelineSummary: (p) =>
    `パイプライン ${p.jobId}（${p.pipeline}、${p.attempt} 回目）を失敗したステップから再実行`,
  saveArtifactSummary: (p) => `生成物 ${p.artifactId} を ${p.path} として保存`,
  overwriteArtifactSummary: (p) => `生成物 ${p.artifactId} で既存のファイル ${p.path} を上書き`,

  exportSummary: (p) => {
    const range = p.rangeStart !== null ? `、${p.rangeStart}–${p.rangeEnd} 秒` : p.rangeCount !== null ? `、${p.rangeCount} 区間` : '';
    const size =
      p.width !== null && p.height !== null
        ? `、${p.width}×${p.height}`
        : p.width !== null
          ? `、幅 ${p.width}`
          : p.height !== null
            ? `、高さ ${p.height}`
            : '';
    const source = p.originalOnly ? '、元の音声のみ' : p.dubGroupId ? `、吹き替え ${p.dubGroupId} のみ` : '';
    return `${exportKindLabel(p.kind)}を書き出し（${p.format}${range}${size}${source}）${p.fileName ? `、ファイル名 ${p.fileName}` : ''}${p.overwrite ? '、既存のファイルを上書き' : ''}`;
  },

  installToolSummary: (p) =>
    `リンクから動画をダウンロードするため、${p.url} から ${p.tool} ${p.version}（${p.estimated ? `約 ${p.size}` : p.size}、${p.license}）をインストール。${p.host} からのダウンロードに必要です`,
  linkImportSummary: (p) =>
    `${p.tool}${p.version ? ` ${p.version}` : ''} で ${p.host} からダウンロード：${p.url}${linkImportAfter(p)}${linkImportCookies(p)}`,
  linkImportConsentSummary: (p) =>
    `BaoCut がこのコンピュータの ${p.tool}${p.version ? ` ${p.version}` : ''}${p.path ? `（${p.path}）` : ' '}を使って Web サイトから動画をダウンロードすることを許可し、${p.host} からダウンロード：${p.url}${linkImportAfter(p)}${linkImportCookies(p)}`,

  downloadSaveSummary: (p) =>
    `作業フォルダの ${p.source}（${p.size}）をダウンロードフォルダにコピー：${p.target}（同名のファイルがあれば番号を付け、上書きしません）`,

  grantSummary: (p) => `${p.recipients} にデータを送信：${p.items}`,
  grantSummaryItem: (p) => `${p.purpose}（${p.maxCalls === null ? '呼び出し回数の上限なし' : `最大 ${p.maxCalls} 回`}）`,

  testModelSummary: (p) => `ローカルモデルパッケージ ${p.bundleId} を確認：固定のサンプルで最初から最後まで実行`,
  installModelSummary: (p) =>
    `ローカルモデル ${p.bundleId} をダウンロード：${p.estimated ? `約 ${p.size}（サイズ不明のため推定）` : p.size}${p.resumed ? `、ダウンロード済みの ${p.resumed} から再開` : ''}、ダウンロード元 ${p.source}（${p.parts}）`,

  registerProjectSummary: (p) => `既存のフォルダ ${p.path} をプロジェクトとして登録${p.name ? `（${p.name}）` : ''}`,
  createProjectSummary: (p) => `プロジェクトフォルダ ${p.path} を作成${p.name ? `（${p.name}）` : ''}`,
  adoptSessionSummary: (p) => `プロジェクト${p.name ? `「${p.name}」` : '（最初の動画の名前）'}を作成し、このセッションの動画とファイルを移動`,
  bindSessionSummary: (p) =>
    `${p.action}（作成先：${p.project ? `プロジェクト「${p.project}」（${p.path}）` : `${p.path}、新しいプロジェクトとして登録`}）。このセッションはそのプロジェクトに属し、作業フォルダにある動画とファイルも移動`,
  adoptSessionIntoSummary: (p) =>
    `このセッションを${p.project ? `プロジェクト「${p.project}」（${p.path}）` : `${p.path}（新しいプロジェクトとして登録）`}に移し、作業フォルダの動画とファイルも移動`,
  deriveVideoSummary: (p) => `この動画の ${p.from}–${p.to} から子動画「${p.name}」を作成`,
  deriveVideoLabel: (p) => `「${p.name}」から派生`,
  derivationDocumentName: '派生元',
  deriveRangeEmpty: 'フレームに合わせると範囲が空になります',
  deriveUnsupportedItem: (p) => `範囲に子動画へコピーできないクリップがあります（${p.kind}）`,
  deriveParentUnplaced: 'この動画はプロジェクトやセッションのフォルダーにないため、隣に子動画を作成できません',
  derivePanelsInvalid: (p) =>
    `${p.layout} の分割画面には ${p.layout === 'grid' ? '4' : p.layout === 'spotlight' ? '3' : '2 か 3'} マス必要ですが、${p.count} マス指定されています`,
  derivePanelsMain: (p) =>
    p.layout === 'spotlight' ? 'spotlight の分割画面には main（上のマスに置くマスの番号、0–2）が必要です' : `main を使うのは spotlight の分割画面だけです。${p.layout} の分割画面からは外してください`,
  shotsRangeEmpty: 'フレームに合わせると範囲が空になります',
  shotsRangeTooLong: (p) => `範囲が ${p.minutes} 分を超えています。短く分けてショットを検出してください`,
  shotsNoSpeakers: 'この素材の文字起こしでは話者がまだ 2 人以上に分かれていません。先に話者を識別してください',
  shotsNotSingleCamera: 'サンプルしたフレームの多くで同じ 2〜4 人の顔が写っていないため、固定の引きカメラ 1 台ではありません',
  shotsSpeakersUnmatched: 'どの話者が画面のどの顔なのか判別できませんでした',
  shotsFacesUnavailable: '顔検出を利用できません',
  installFootageToolSummary: (p) => `素材を処理するため、${p.url} から ${p.tool} ${p.version}（${p.size}、${p.license}）をインストール`,
  footageSummary: (p) => `${p.tool}：ファイル（${p.count} 個）を ${p.executor} で処理し、結果を ${p.dir} に保存`,
  separateAudioSummary: (p) => `音声（${p.count} ファイル）を ${p.model} で ${p.stems} トラックに分離し、WAV を ${p.dir} に保存`,
  installUpscalerSummary: (p) => `画像を拡大するため、${p.url} から ${p.tool} ${p.version}（${p.size}、${p.license}）をインストール`,
  upscaleSummary: (p) => `${p.executor} で画像（${p.count} 枚）を ${p.scale} 倍に拡大し、PNG を ${p.dir} に保存`,
  enhanceSummary: (p) => `${p.executor} で画像（${p.count} 枚）を同じサイズのまま高画質化し、PNG を ${p.dir} に保存`,
  imageEditSummary: (p) => `${p.tool}：画像（${p.count} 枚）を ${p.executor} で処理し、PNG を ${p.dir} に保存`,
  imageEditDefaultModel: '既定の画像モデル',
  upscaleGenerativeSummary: (p) => `画像（${p.count} 枚）を ${p.model} に送って ${p.scale} 倍の大きさで描き直し、PNG を ${p.dir} に保存`,
  saveElementSummary: (p) => `${p.path} をこのコンピューター上のすべてのプロジェクトで使える要素テンプレート「${p.name}」として保存`,
  copyElementSummary: (p) => `要素テンプレート「${p.name}」を ${p.path} にコピー`,
  browserReadSummary: (p) => `ウェブページ ${p.url} を読む`,
  browserReadManySummary: (p) => `${p.hosts} のウェブページ ${p.count} 件を読む`,
  browserOpenSummary: (p) => `内蔵ブラウザーで ${p.url} を開く`,
  browserActClick: (p) => `${p.site} で「${p.target}」をクリック`,
  browserActDoubleClick: (p) => `${p.site} で「${p.target}」をダブルクリック`,
  browserActType: (p) => `${p.site} の「${p.target}」に「${p.text}」と入力`,
  browserActTypeSubmit: (p) => `${p.site} の「${p.target}」に「${p.text}」と入力して Enter を押す`,
  browserActFill: (p) => `${p.site} の「${p.target}」を「${p.text}」にする`,
  browserActSelect: (p) => `${p.site} の「${p.target}」で「${p.values}」を選ぶ`,
  browserActPress: (p) => `${p.site} で ${p.key} を押す`,
  browserActPressIn: (p) => `${p.site} の「${p.target}」で ${p.key} を押す`,
  browserActHover: (p) => `${p.site} で「${p.target}」にポインターを合わせる`,
  browserActScroll: (p) => `${p.site} でページをスクロール`,
  browserActNavigate: (p) => `同じタブで ${p.site} から ${p.url} に移動`,
  browserActBack: (p) => `${p.site} で前のページに戻る`,
  browserActForward: (p) => `${p.site} で次のページに進む`,
  browserActReload: (p) => `${p.site} のページを再読み込み`,
  browserActWait: (p) => `${p.site} でページを待つ`,
  browserActUpload: (p) => `${p.site} の「${p.target}」に ${p.files} をアップロード`,
  browserActSends: (p) => `${p.summary}。送信される内容：${p.fields}`,
  browserActField: (p) => `${p.name}：「${p.value}」`,
  browserActFieldHidden: (p) => `${p.name}：•••`,
  browserActAcceptDialog: (p) => `${p.summary}。ページの確認ダイアログも承認する`,
};
