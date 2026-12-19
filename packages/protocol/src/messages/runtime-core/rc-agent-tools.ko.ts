import type { RcAgentToolsMessages } from './rc-agent-tools.ts';

function exportKindLabel(kind: string): string {
  switch (kind) {
    case 'subtitles':
      return '자막';
    case 'transcript':
      return '전사본';
    case 'audio':
      return '오디오';
    case 'video':
      return '영상 파일';
    case 'portable':
      return '휴대용 패키지';
    case 'project':
      return '프로젝트 파일';
    default:
      return kind;
  }
}

function linkImportAfter(p: { target: string; name: string | null; transcribe: boolean; language: string | null; provider: string | null; model: string | null; captions: boolean; dir?: string | null }): string {
  // 文件放进指定目录：导入视频的照常说完，再说文件放在哪。
  if (p.dir && (p.target === 'create' || p.target === 'video')) return `${linkImportAfter({ ...p, dir: null })} (다운로드한 파일은 ${p.dir}에 저장)`;
  const recognition = `${p.language ? `, 언어 ${p.language}` : ''}${p.provider ? `(${p.provider}${p.model ? ` ${p.model}` : ''})` : ''}`;
  if (p.target === 'create') {
    return `, 영상${p.name ? ` “${p.name}”` : '(페이지 제목으로 이름 지정)'} 만들기 및 타임라인에 추가${p.transcribe ? `, 이후 전사${recognition}${p.captions ? ' 및 자막 레이어 만들기' : ''}` : ''}`;
  }
  if (p.target === 'video') return `, 영상으로 가져오기${p.transcribe ? ' 및 전사' : ''}`;
  if (p.target === 'project') return `, 프로젝트의 downloads/에 저장${p.transcribe ? ' 및 TXT와 SRT로 전사' : ''}`;
  if (p.target === 'download') return `, 다운로드 폴더에 저장${p.transcribe ? ' 및 TXT와 SRT로 전사' : ''}`;
  if (p.target === 'folder') return `, ${p.dir}에 저장${p.transcribe ? ' 및 TXT와 SRT로 전사' : ''}`;
  return '';
}

function linkImportCookies(p: { cookies: string | null }): string {
  return p.cookies ? `; ${p.cookies}의 웹사이트 로그인 쿠키 사용` : '';
}

export const ko: RcAgentToolsMessages = {

  instructionsNotSet: '세션 지침이 설정되지 않았습니다: Runtime 조립 순서가 잘못되었습니다',
  listSeparator: ', ',
  clauseSeparator: '; ',

  createVideoSummary: (p) => `영상 “${p.name}” 만들기`,
  editsSummary: (p) => `${p.label}(편집 ${p.count}개: ${p.types})`,
  captionsSummary: (p) => `문서 ${p.documentId}의 ${p.bilingual ? '이중 언어 ' : ''}자막 레이어 추가`,
  captionsLabel: '자막 레이어 추가',
  undoSummary: (p) => `수정 ${p.transactionId} 실행 취소`,
  undoLatestSummary: '최근 수정 실행 취소',
  saveVersionSummary: (p) => `현재 상태를 버전 “${p.name}”(으)로 저장`,
  restoreVersionSummary: (p) => `버전 ${p.version}(으)로 되돌리기`,
  restoreBeforeVersionSummary: (p) => `버전 ${p.version} 이전으로 되돌리기`,
  deleteVideoSummary: (p) =>
    `영상 “${p.name}”(${p.path}) 삭제: 휴지통으로 옮기며 ${p.days}일 동안 Space에서 복원할 수 있습니다. 연결된 소재의 원본 파일은 그대로 둡니다`,
  importPackageSummary: (p) => `휴대용 패키지 ${p.file} 열기`,
  renameVideoLabel: '영상 이름 변경',
  putDocumentSummary: (p) => `문서 ${p.documentId}의 새 버전 쓰기`,
  newDocumentSummary: (p) => `문서 만들기(${p.kind})`,
  updateDocumentLabel: (p) => `문서 “${p.name}” 업데이트`,
  newDocumentLabel: (p) => `문서 “${p.name}” 만들기`,
  translationDocumentName: (p) => `${p.language} 번역`,
  importAssetSummary: (p) => `소재 ${p.name} 가져오기${p.place ? ' 및 타임라인에 추가' : ''}`,
  importAssetLabel: (p) => `${p.name} 가져오기${p.place ? ' 및 타임라인에 추가' : ''}`,
  openMediaSaveSummary: (p) => `${p.source}에서 "${p.title}"(${p.license})을(를) ${p.target}에 다운로드(이름이 겹치면 번호를 붙이며 덮어쓰지 않음)`,
  openMediaDownloadSummary: (p) => `${p.source}에서 "${p.title}"(${p.license}) 다운로드 후 가져오기${p.place ? ' 및 타임라인에 추가' : ''}`,
  sfxSummary: (p) => `효과음 "${p.recipe}"을(를) 생성해 가져오기${p.place ? ' 후 타임라인에 추가' : ''}`,
 
  replaceCompositionSummary: (p) => `${p.name} 가져오기 및 타임라인의 클립 ${p.clip} 교체`,
  replaceCompositionLabel: (p) => `모션 그래픽을 ${p.name}(으)로 교체`,
  pruneAssetsSummary: (p) => `사용하지 않는 소재를 동영상에서 삭제(${p.count}개): ${p.names}`,
  pruneAssetsLabel: (p) => `사용하지 않는 소재 정리(${p.count}개)`,
  bakeCompositionsSummary: (p) => (p.items ? `이 모션 그래픽 베이크: ${p.items}` : '동영상에서 베이크되지 않았거나 오래된 모션 그래픽을 모두 베이크'),
  assembleSummary: (p) => `제작 계획을 타임라인에 배치: 세그먼트 ${p.segments}개, 실사 클립 ${p.clips}개, 카드 ${p.cards}개, 워터마크 ${p.watermarks}개`,
  assembleTracksLabel: '제작 계획용 트랙 준비',
  assembleRoomLabel: (p) => `세그먼트 ${p.segment} 자리 만들기`,
  assembleRemoveLabel: (p) => `제작 계획의 오래된 항목 삭제(${p.count}개)`,
  assembleNarrationLabel: (p) => `내레이션 배치(${p.count}개)`,
  assembleFootageLabel: (p) => `실사 클립 배치(${p.count}개)`,
  assembleWatermarkLabel: (p) => `워터마크 배치(${p.count}개)`,
  assembleTransitionsLabel: '실사 클립에 전환 효과 추가',
  assembleMoveLabel: (p) => `카드 이동(${p.count}개)`,
  assembleRecordName: '제작 계획',
  adoptChaptersSummary: (p) => `${p.asset}의 원본 챕터 적용(${p.count}개)${p.existing ? `, 기존 챕터 ${p.existing}개 대체` : ''}`,
  adoptChaptersLabel: '원본 챕터 적용',

  transcribePurpose: (p) => `소재 ${p.assetId} 전사`,
  transcribeSummary: (p) => `소재 ${p.assetId} 전사${p.provider ? `(${p.provider}${p.model ? ` ${p.model}` : ''})` : ''}`,
  speechPurpose: (p) => `음성 합성(${p.chars}자)`,
  speechSummary: (p) => `음성 합성(${p.chars}자${p.provider ? `, ${p.provider}` : ''}${p.voice ? `, 목소리 ${p.voice}` : ''})`,
  imageInputsSpaceUnavailable: 'Space 목록이 아직 준비되지 않아 항목으로 입력 이미지를 지정할 수 없습니다',
  imageInputsPurpose: (p) => `입력 이미지 ${p.inputs}장으로 이미지 생성: ${p.prompt}`,
  imagePurpose: (p) => `이미지 생성: ${p.prompt}`,
  musicPurpose: (p: { style: string }) => `음악 생성: ${p.style}`,
  musicSummary: (p: { mode: string; seconds: number | null; provider: string | null; style: string }) => `${p.mode === 'song' ? '노래' : '연주곡'} 생성${p.seconds ? `, 최대 ${p.seconds}초` : ''}${p.provider ? `, ${p.provider}` : ''}: ${p.style}`,
  imageSummary: (p) => `이미지 생성(${p.count}장${p.size ? `, ${p.size}` : ''}${p.provider ? `, ${p.provider}` : ''}): ${p.prompt}`,
  cancelJobSummary: (p) => `작업 ${p.jobId} 취소`,
  retryPipelineSummary: (p) => `실패한 단계부터 파이프라인 ${p.jobId} 다시 실행(${p.pipeline}, ${p.attempt}번째 시도)`,
  saveArtifactSummary: (p) => `결과물 ${p.artifactId}을(를) ${p.path}에 저장`,
  overwriteArtifactSummary: (p) => `결과물 ${p.artifactId}의 내용으로 기존 파일 ${p.path} 덮어쓰기`,

  exportSummary: (p) => {
    const range = p.rangeStart !== null ? `, ${p.rangeStart}–${p.rangeEnd}초` : p.rangeCount !== null ? `, 구간 ${p.rangeCount}개` : '';
    const size =
      p.width !== null && p.height !== null
        ? `, ${p.width}×${p.height}`
        : p.width !== null
          ? `, 너비 ${p.width}`
          : p.height !== null
            ? `, 높이 ${p.height}`
            : '';
    const source = p.originalOnly ? ', 원본 오디오만' : p.dubGroupId ? `, 더빙 ${p.dubGroupId}만` : '';
    return `${exportKindLabel(p.kind)} 내보내기(${p.format}${range}${size}${source})${p.fileName ? `, 파일 이름 ${p.fileName}` : ''}${p.overwrite ? ', 기존 파일 덮어쓰기' : ''}`;
  },

  installToolSummary: (p) =>
    `${p.url}에서 ${p.tool} ${p.version} 설치(${p.estimated ? `약 ${p.size}` : p.size}, ${p.license}): 링크에서 영상을 다운로드하는 데 쓰며 ${p.host}에서 다운로드하려면 필요합니다`,
  linkImportSummary: (p) => `${p.host}에서 다운로드(${p.tool}${p.version ? ` ${p.version}` : ''} 사용): ${p.url}${linkImportAfter(p)}${linkImportCookies(p)}`,
  linkImportConsentSummary: (p) =>
    `BaoCut이 이 컴퓨터의 ${p.tool}${p.version ? ` ${p.version}` : ''}${p.path ? `(${p.path})` : ''} 도구로 웹사이트에서 영상을 다운로드하도록 허용하고 ${p.host}에서 다운로드: ${p.url}${linkImportAfter(p)}${linkImportCookies(p)}`,

  downloadSaveSummary: (p) =>
    `작업 폴더의 ${p.source}(${p.size}) 파일을 다운로드 폴더에 복사: ${p.target}(이름이 겹치면 번호를 붙이며 덮어쓰지 않음)`,

  grantSummary: (p) => `${p.recipients}에 데이터 공유: ${p.items}`,
  grantSummaryItem: (p) => `${p.purpose}(${p.maxCalls === null ? '호출 횟수 제한 없음' : `최대 ${p.maxCalls}회 호출`})`,

  testModelSummary: (p) => `로컬 모델 패키지 ${p.bundleId} 확인: 고정 샘플로 처음부터 끝까지 실행`,
  installModelSummary: (p) =>
    `로컬 모델 ${p.bundleId} 다운로드: ${p.estimated ? `약 ${p.size}(크기를 알 수 없어 추정)` : p.size}${p.resumed ? `, 이미 받은 ${p.resumed}부터 이어 받기` : ''}, 출처 ${p.source}(${p.parts})`,

  registerProjectSummary: (p) => `기존 폴더를 프로젝트로 등록: ${p.path}${p.name ? `(${p.name})` : ''}`,
  createProjectSummary: (p) => `프로젝트 폴더 ${p.path}${p.name ? `(${p.name})` : ''} 만들기`,
  adoptSessionSummary: (p) => `프로젝트${p.name ? ` '${p.name}'` : '(첫 번째 동영상 이름)'}를 만들고 이 세션의 동영상과 파일을 옮기기`,
  bindSessionSummary: (p) =>
    `${p.action}, 위치: ${p.project ? `프로젝트 '${p.project}'(${p.path})` : `${p.path}(새 프로젝트로 등록)`}. 이 세션은 이 프로젝트에 속하게 되고, 작업 폴더에 있던 동영상과 파일도 함께 옮기기`,
  adoptSessionIntoSummary: (p) =>
    `이 세션을 ${p.project ? `프로젝트 '${p.project}'(${p.path})` : `${p.path}(새 프로젝트로 등록)`}(으)로 옮기고 작업 폴더의 동영상과 파일도 함께 옮기기`,
  deriveVideoSummary: (p) => `이 영상의 ${p.from}–${p.to} 구간으로 하위 영상 “${p.name}” 만들기`,
  deriveVideoLabel: (p) => `“${p.name}”에서 파생`,
  derivationDocumentName: '파생 출처',
  deriveRangeEmpty: '프레임에 맞추면 구간이 비어 있습니다',
  deriveUnsupportedItem: (p) => `구간에 하위 영상으로 복사할 수 없는 클립이 있습니다(${p.kind})`,
  deriveParentUnplaced: '이 영상은 프로젝트나 세션 폴더에 있지 않아 옆에 하위 영상을 만들 수 없습니다',
  derivePanelsInvalid: (p) => `${p.layout} 분할 화면에는 ${p.layout === 'grid' ? '4' : p.layout === 'spotlight' ? '3' : '2~3'}칸이 필요하지만 ${p.count}칸이 주어졌습니다`,
  derivePanelsMain: (p) =>
    p.layout === 'spotlight' ? 'spotlight 분할 화면에는 main(위 칸에 놓을 칸의 번호, 0~2)이 필요합니다' : `main은 spotlight 분할 화면에서만 씁니다. ${p.layout} 분할 화면에서는 빼세요`,
  shotsRangeEmpty: '프레임에 맞추면 구간이 비어 있습니다',
  shotsRangeTooLong: (p) => `구간이 ${p.minutes}분을 넘습니다. 더 짧게 나눠서 샷을 감지하세요`,
  shotsNoSpeakers: '이 원본의 전사에서 아직 화자가 2명 이상으로 나뉘지 않았습니다. 먼저 화자를 식별하세요',
  shotsNotSingleCamera: '샘플 프레임 대부분에 같은 2~4개의 얼굴이 보이지 않아 고정된 와이드 카메라 한 대가 아닙니다',
  shotsSpeakersUnmatched: '어느 화자가 화면의 어느 얼굴인지 알아낼 수 없습니다',
  shotsFacesUnavailable: '얼굴 감지를 사용할 수 없습니다',
  installFootageToolSummary: (p) => `영상을 처리하기 위해 ${p.url}에서 ${p.tool} ${p.version}(${p.size}, ${p.license}) 설치`,
  footageSummary: (p) => `${p.tool}: 파일(${p.count}개)을 ${p.executor}(으)로 처리하고 결과를 ${p.dir}에 저장`,
  separateAudioSummary: (p) => `오디오(파일 ${p.count}개)를 ${p.model}(으)로 ${p.stems}개 트랙으로 분리하고 WAV를 ${p.dir}에 저장`,
  installUpscalerSummary: (p) => `이미지를 확대하기 위해 ${p.url}에서 ${p.tool} ${p.version}(${p.size}, ${p.license}) 설치`,
  upscaleSummary: (p) => `${p.executor}(으)로 이미지(${p.count}개)를 ${p.scale}배 확대하고 PNG를 ${p.dir}에 저장`,
  enhanceSummary: (p) => `${p.executor}(으)로 이미지(${p.count}개)를 같은 크기로 화질 개선하고 PNG를 ${p.dir}에 저장`,
  imageEditSummary: (p) => `${p.tool}: 이미지(${p.count}개)를 ${p.executor}(으)로 처리하고 PNG를 ${p.dir}에 저장`,
  imageEditDefaultModel: '기본 이미지 모델',
  upscaleGenerativeSummary: (p) => `이미지(${p.count}개)를 ${p.model}에 보내 ${p.scale}배 크기로 다시 그리고 PNG를 ${p.dir}에 저장`,
  saveElementSummary: (p) => `모든 로컬 프로젝트에서 사용할 수 있도록 ${p.path} 폴더를 “${p.name}” 요소 템플릿으로 저장`,
  copyElementSummary: (p) => `“${p.name}” 요소 템플릿을 ${p.path} 경로에 복사`,
  browserReadSummary: (p) => `웹 페이지 ${p.url} 읽기`,
  browserReadManySummary: (p) => `${p.hosts}의 웹 페이지 ${p.count}개 읽기`,
  browserOpenSummary: (p) => `내장 브라우저에서 ${p.url} 열기`,
  browserActClick: (p) => `${p.site}에서 “${p.target}” 클릭`,
  browserActDoubleClick: (p) => `${p.site}에서 “${p.target}” 두 번 클릭`,
  browserActType: (p) => `${p.site}의 “${p.target}”에 “${p.text}” 입력`,
  browserActTypeSubmit: (p) => `${p.site}의 “${p.target}”에 “${p.text}” 입력 후 Enter`,
  browserActFill: (p) => `${p.site}의 “${p.target}”을(를) “${p.text}”(으)로 채우기`,
  browserActSelect: (p) => `${p.site}의 “${p.target}”에서 “${p.values}” 선택`,
  browserActPress: (p) => `${p.site}에서 ${p.key} 누르기`,
  browserActPressIn: (p) => `${p.site}의 “${p.target}”에서 ${p.key} 누르기`,
  browserActHover: (p) => `${p.site}에서 “${p.target}”에 포인터 올리기`,
  browserActScroll: (p) => `${p.site}에서 페이지 스크롤`,
  browserActNavigate: (p) => `같은 탭에서 ${p.site}에서 ${p.url}(으)로 이동`,
  browserActBack: (p) => `${p.site}에서 이전 페이지로`,
  browserActForward: (p) => `${p.site}에서 다음 페이지로`,
  browserActReload: (p) => `${p.site}의 페이지 새로 고침`,
  browserActWait: (p) => `${p.site}에서 페이지 기다리기`,
  browserActUpload: (p) => `${p.site}의 “${p.target}”에 ${p.files} 업로드`,
  browserActSends: (p) => `${p.summary}. 보내는 내용: ${p.fields}`,
  browserActField: (p) => `${p.name}: “${p.value}”`,
  browserActFieldHidden: (p) => `${p.name}: •••`,
  browserActAcceptDialog: (p) => `${p.summary}, 페이지의 확인 창도 수락`,
};
