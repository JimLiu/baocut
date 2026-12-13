import { pluralForm } from '../../i18n.ts';
import type { RcAgentToolsMessages } from './rc-agent-tools.ts';

function exportKindLabel(kind: string): string {
  const labels: Record<string, string> = { subtitles: 'субтитры', transcript: 'расшифровка', audio: 'аудио', video: 'видеофайл', portable: 'переносимый пакет', project: 'файл проекта' };
  return labels[kind] ?? kind;
}
function linkImportAfter(p: { target: string; name: string | null; transcribe: boolean; language: string | null; provider: string | null; model: string | null; captions: boolean; dir?: string | null }): string {
  // 文件放进指定目录：导入视频的照常说完，再说文件放在哪。
  if (p.dir && (p.target === 'create' || p.target === 'video')) return `${linkImportAfter({ ...p, dir: null })}, скачанный файл сохранить в ${p.dir}`;
  const recognition = `${p.language ? `, язык ${p.language}` : ''}${p.provider ? ` (${p.provider}${p.model ? ` ${p.model}` : ''})` : ''}`;
  if (p.target === 'create') return `, создать видео${p.name ? ` «${p.name}»` : ' (имя по заголовку страницы)'} и добавить на таймлайн${p.transcribe ? `, затем расшифровать${recognition}${p.captions ? ' и создать слой субтитров' : ''}` : ''}`;
  if (p.target === 'video') return `, импортировать в видео${p.transcribe ? ' и расшифровать' : ''}`;
  if (p.target === 'project') return `, сохранить в downloads/ проекта${p.transcribe ? ' и расшифровать в TXT и SRT' : ''}`;
  if (p.target === 'download') return `, сохранить в папку «Загрузки»${p.transcribe ? ' и расшифровать в TXT и SRT' : ''}`;
  if (p.target === 'folder') return `, сохранить в ${p.dir}${p.transcribe ? ' и расшифровать в TXT и SRT' : ''}`;
  return '';
}

function linkImportCookies(p: { cookies: string | null }): string {
  return p.cookies ? `; использовать cookie входа из ${p.cookies}` : '';
}

export const ru: RcAgentToolsMessages = {
  instructionsNotSet: "Инструкции сессии не заданы: неверный порядок сборки Runtime",

  listSeparator: ", ",
  clauseSeparator: "; ",

  createVideoSummary: (p) => `Создать видео «${p.name}"`,
  editsSummary: (p) => `${p.label} (${pluralForm('ru', p.count, { one: `${p.count} операция`, few: `${p.count} операции`, many: `${p.count} операций`, other: `${p.count} операции` })}: ${p.types})`,
  captionsSummary: (p) => `Добавить: ${p.bilingual ? "двуязычный " : ""}слой субтитров документа ${p.documentId}`,
  captionsLabel: "Добавить слой субтитров",
  undoSummary: (p) => `Отменить правку ${p.transactionId}`,
  undoLatestSummary: "Отменить последнюю правку",
  saveVersionSummary: (p) => `Сохранить текущее состояние как версию «${p.name}»`,
  restoreVersionSummary: (p) => `Вернуться к версии ${p.version}`,
  restoreBeforeVersionSummary: (p) => `Вернуться к состоянию до версии ${p.version}`,
  deleteVideoSummary: (p) => `Удалить видео «${p.name}" (${p.path}): переместить в корзину, откуда можно восстановить в Space в течение ${pluralForm('ru', p.days, { one: `${p.days} день`, few: `${p.days} дня`, many: `${p.days} дней`, other: `${p.days} дня` })}. Исходные файлы связанных материалов остаются на месте`,
  importPackageSummary: (p) => `Открыть переносимый пакет ${p.file}`,
  renameVideoLabel: "Переименовать видео",
  putDocumentSummary: (p) => `Записать новую версию документа ${p.documentId}`,
  newDocumentSummary: (p) => `Создать документ (${p.kind})`,
  updateDocumentLabel: (p) => `Обновить документ «${p.name}"`,
  newDocumentLabel: (p) => `Создать документ «${p.name}"`,
  translationDocumentName: (p) => `${p.language} — перевод`,
  importAssetSummary: (p) => `Импортировать материал ${p.name}${p.place ? " и добавить на таймлайн" : ""}`,
  importAssetLabel: (p) => `Импортировать ${p.name}${p.place ? " и добавить на таймлайн" : ""}`,
  openMediaSaveSummary: (p) => `Скачать «${p.title}» с ${p.source} (${p.license}) в ${p.target} (с номером при совпадении имени, без перезаписи)`,
  openMediaDownloadSummary: (p) => `Скачать «${p.title}» с ${p.source} (${p.license}) и импортировать${p.place ? " на таймлайн" : ""}`,
  sfxSummary: (p) => `Создать звуковой эффект «${p.recipe}» и импортировать его${p.place ? ' на таймлайн' : ''}`,
 
  replaceCompositionSummary: (p) => `Импортировать ${p.name} и заменить им клип ${p.clip} на таймлайне`,
  replaceCompositionLabel: (p) => `Заменить анимированную графику на ${p.name}`,
  pruneAssetsSummary: (p) => `Удалить из видео неиспользуемые материалы (${p.count}): ${p.names}`,
  pruneAssetsLabel: (p) => `Удалить неиспользуемые материалы (${p.count})`,
  bakeCompositionsSummary: (p) => (p.items ? `Отрендерить эту анимированную графику: ${p.items}` : 'Отрендерить всю анимированную графику в видео, у которой нет актуального рендера'),
  assembleSummary: (p) => `Разместить производственный план на таймлайне: сегменты (${p.segments}), видеофрагменты (${p.clips}), карточки (${p.cards}), водяные знаки (${p.watermarks})`,
  assembleTracksLabel: 'Подготовить дорожки для производственного плана',
  assembleRoomLabel: (p) => `Освободить место для сегмента ${p.segment}`,
  assembleRemoveLabel: (p) => `Удалить устаревшие элементы плана (${p.count})`,
  assembleNarrationLabel: (p) => `Разместить закадровый текст (${p.count})`,
  assembleFootageLabel: (p) => `Разместить видеофрагменты (${p.count})`,
  assembleWatermarkLabel: (p) => `Разместить водяные знаки (${p.count})`,
  assembleTransitionsLabel: 'Добавить переходы к видеофрагментам',
  assembleMoveLabel: (p) => `Переместить карточки (${p.count})`,
  assembleRecordName: 'Производственный план',
  adoptChaptersSummary: (p) =>
    `Взять главы из источника ${p.asset} (${p.count})${p.existing ? `, заменив текущие главы (${p.existing})` : ''}`,
  adoptChaptersLabel: 'Взять главы из источника',

  transcribePurpose: (p) => `Расшифровать материал ${p.assetId}`,
  transcribeSummary: (p) => `Расшифровать материал ${p.assetId}${p.provider ? ` (${p.provider}${p.model ? ` ${p.model}` : ""})` : ""}`,
  speechPurpose: (p) => `Синтезировать речь (${pluralForm('ru', p.chars, { one: `${p.chars} символ`, few: `${p.chars} символа`, many: `${p.chars} символов`, other: `${p.chars} символа` })})`,
  speechSummary: (p) => `Синтезировать речь (${pluralForm('ru', p.chars, { one: `${p.chars} символ`, few: `${p.chars} символа`, many: `${p.chars} символов`, other: `${p.chars} символа` })}${p.provider ? `, ${p.provider}` : ""}${p.voice ? `, голос ${p.voice}` : ""})`,
  imageInputsSpaceUnavailable: 'Каталог Space ещё не готов, поэтому входные изображения нельзя указать как элементы Space',
  imageInputsPurpose: (p) => `Сгенерировать изображение (входных изображений: ${p.inputs}): ${p.prompt}`,
  imagePurpose: (p) => `Сгенерировать изображение: ${p.prompt}`,
  musicPurpose: (p: { style: string }) => `Создать музыку: ${p.style}`,
  musicSummary: (p: { mode: string; seconds: number | null; provider: string | null; style: string }) => `Создать ${p.mode === 'song' ? 'песню' : 'инструментальную музыку'}${p.seconds ? `, до ${p.seconds} с` : ''}${p.provider ? `, ${p.provider}` : ''}: ${p.style}`,
  imageSummary: (p) => `Сгенерировать ${pluralForm('ru', p.count, { one: `${p.count} изображение`, few: `${p.count} изображения`, many: `${p.count} изображений`, other: `${p.count} изображения` })}${p.size ? `, ${p.size}` : ""}${p.provider ? `, ${p.provider}` : ""}: ${p.prompt}`,
  cancelJobSummary: (p) => `Отменить задачу ${p.jobId}`,
  retryPipelineSummary: (p) => `Повторить пайплайн ${p.jobId} (${p.pipeline}, попытка ${p.attempt}) с неудачного шага`,
  saveArtifactSummary: (p) => `Сохранить результат ${p.artifactId} как ${p.path}`,
  overwriteArtifactSummary: (p) => `Перезаписать существующий файл ${p.path} результатом ${p.artifactId}`,

  exportSummary: (p) => {
    const range =
      p.rangeStart !== null ? `, ${p.rangeStart}–${p.rangeEnd}с` : p.rangeCount !== null ? `, ${pluralForm('ru', p.rangeCount, { one: `${p.rangeCount} диапазон`, few: `${p.rangeCount} диапазона`, many: `${p.rangeCount} диапазонов`, other: `${p.rangeCount} диапазона` })}` : "";
    const size =
      p.width !== null && p.height !== null
        ? `, ${p.width}×${p.height}`
        : p.width !== null
          ? `, ширина ${p.width}`
          : p.height !== null
            ? `, высота ${p.height}`
            : "";
    const source = p.originalOnly ? ", только исходное аудио" : p.dubGroupId ? `, озвучка ${p.dubGroupId} — только` : "";
    return `Экспортировать ${exportKindLabel(p.kind)} (${p.format}${range}${size}${source})${p.fileName ? ` как ${p.fileName}` : ""}${p.overwrite ? ", перезаписав существующий файл" : ""}`;
  },

  installToolSummary: (p) => `Установить ${p.tool} ${p.version} (${p.estimated ? `около ${p.size}` : p.size}, ${p.license}) из ${p.url} для скачивания видео по ссылкам; скачивание из ${p.host} требует его`,
  linkImportSummary: (p) => `Скачать из ${p.host} через ${p.tool}${p.version ? ` ${p.version}` : ""}: ${p.url}${linkImportAfter(p)}${linkImportCookies(p)}`,
  linkImportConsentSummary: (p) => `Разрешить BaoCut использовать ${p.tool}${p.version ? ` ${p.version}` : ""} на этом компьютере${p.path ? ` (${p.path})` : ""} для скачивания видео с сайтов и скачать из ${p.host}: ${p.url}${linkImportAfter(p)}${linkImportCookies(p)}`,

  downloadSaveSummary: (p) => `Скопировать ${p.source} (${p.size}) из рабочей папки в «Загрузки»: ${p.target} (с номером при совпадении имени, без перезаписи)`,

  grantSummary: (p) => `Передать данные в ${p.recipients}: ${p.items}`,
  grantSummaryItem: (p) => `${p.purpose} (${p.maxCalls === null ? "без лимита вызовов" : `до ${pluralForm('ru', p.maxCalls, { one: `${p.maxCalls} вызов`, few: `${p.maxCalls} вызова`, many: `${p.maxCalls} вызовов`, other: `${p.maxCalls} вызова` })}`})`,

  testModelSummary: (p) => `Проверить локальный пакет модели ${p.bundleId}: выполнить полностью на фиксированном образце`,
  installModelSummary: (p) => `Скачать локальную модель ${p.bundleId}: ${p.estimated ? `около ${p.size} (размер неизвестен, оценка)` : p.size}${p.resumed ? `, продолжая ${p.resumed} уже скачано` : ""}, из ${p.source} (${p.parts})`,

  registerProjectSummary: (p) => `Зарегистрировать существующую папку ${p.path} как проект${p.name ? ` (${p.name})` : ""}`,
  createProjectSummary: (p) => `Создать папку проекта ${p.path}${p.name ? ` (${p.name})` : ""}`,
  adoptSessionSummary: (p) => `Создать проект ${p.name ? `«${p.name}»` : 'с названием первого видео'} и перенести в него видео и файлы этой сессии`,
  bindSessionSummary: (p) =>
    `${p.action}, ${p.project ? `в проекте «${p.project}» (${p.path})` : `в ${p.path} (папка регистрируется как новый проект)`}; эта сессия переходит в этот проект, а видео и файлы из её рабочей папки переносятся туда же`,
  adoptSessionIntoSummary: (p) =>
    `Перенести эту сессию ${p.project ? `в проект «${p.project}» (${p.path})` : `в ${p.path} (папка регистрируется как новый проект)`} вместе с видео и файлами из её рабочей папки`,
  deriveVideoSummary: (p) => `Создать производное видео «${p.name}» из фрагмента ${p.from}–${p.to} этого видео`,
  deriveVideoLabel: (p) => `Создано из «${p.name}»`,
  derivationDocumentName: 'Источник производного видео',
  deriveRangeEmpty: 'После выравнивания по кадрам диапазон пуст',
  deriveUnsupportedItem: (p) => `В диапазоне есть клип, который нельзя скопировать в производное видео (${p.kind})`,
  deriveParentUnplaced: 'Это видео не находится в папке проекта или сеанса, поэтому рядом с ним нельзя создать производное видео',
  derivePanelsInvalid: (p) =>
    `Для разделения ${p.layout} нужно ${p.layout === 'grid' ? 'ровно 4' : p.layout === 'spotlight' ? 'ровно 3' : '2 или 3'} панели, а указано ${p.count}`,
  derivePanelsMain: (p) =>
    p.layout === 'spotlight' ? 'Для разделения spotlight нужен main — номер (0–2) панели, которая идёт наверх' : `main принимает только разделение spotlight; уберите его из разделения ${p.layout}`,
  shotsRangeEmpty: 'После привязки к кадрам диапазон пуст',
  shotsRangeTooLong: (p) => `Диапазон длиннее ${p.minutes} мин; определяйте планы по более коротким частям`,
  shotsNoSpeakers: 'В расшифровке этого видео пока не выделены два или больше говорящих; сначала определите говорящих',
  shotsNotSingleCamera: 'На большинстве выбранных кадров нет одних и тех же 2–4 лиц, значит это не одна общая камера',
  shotsSpeakersUnmatched: 'Не удалось понять, какое лицо в кадре принадлежит кому-либо из говорящих',
  shotsFacesUnavailable: 'Распознавание лиц недоступно',
  installFootageToolSummary: (p) => `Установить ${p.tool} ${p.version} (${p.size}, ${p.license}) с ${p.url} для обработки видеоматериалов`,
  footageSummary: (p) => `${p.tool}: обработать файлы (${p.count}) с ${p.executor} и сохранить результаты в ${p.dir}`,
  separateAudioSummary: (p) => `Разделить аудио (файлов: ${p.count}) на дорожки (${p.stems} шт.) с ${p.model} и сохранить WAV в ${p.dir}`,
  installUpscalerSummary: (p) => `Установить ${p.tool} ${p.version} (${p.size}, ${p.license}) с ${p.url} для увеличения изображений`,
  upscaleSummary: (p) => `Увеличить изображения (${p.count}) в ${p.scale}× с ${p.executor} и сохранить PNG в ${p.dir}`,
  enhanceSummary: (p) => `Улучшить изображения (${p.count}) без изменения размера с ${p.executor} и сохранить PNG в ${p.dir}`,
  imageEditSummary: (p) => `${p.tool}: обработать изображения (${p.count}) с ${p.executor} и сохранить PNG в ${p.dir}`,
  imageEditDefaultModel: 'моделью изображений по умолчанию',
  upscaleGenerativeSummary: (p) => `Отправить изображения (${p.count}) в ${p.model}, чтобы перерисовать их в ${p.scale}× крупнее, и сохранить PNG в ${p.dir}`,
  saveElementSummary: (p) => `Сохранить ${p.path} как шаблон элемента «${p.name}» для всех проектов на этом компьютере`,
  copyElementSummary: (p) => `Скопировать шаблон элемента «${p.name}» в ${p.path}`,
  browserReadSummary: (p) => `Прочитать веб-страницу ${p.url}`,
  browserReadManySummary: (p) => `Прочитать веб-страницы (${p.count}) на ${p.hosts}`,
  browserOpenSummary: (p) => `Открыть ${p.url} во встроенном браузере`,
  browserActClick: (p) => `Нажать «${p.target}» на ${p.site}`,
  browserActDoubleClick: (p) => `Дважды нажать «${p.target}» на ${p.site}`,
  browserActType: (p) => `Ввести «${p.text}» в «${p.target}» на ${p.site}`,
  browserActTypeSubmit: (p) => `Ввести «${p.text}» в «${p.target}» на ${p.site} и нажать Enter`,
  browserActFill: (p) => `Заполнить «${p.target}» значением «${p.text}» на ${p.site}`,
  browserActSelect: (p) => `Выбрать «${p.values}» в «${p.target}» на ${p.site}`,
  browserActPress: (p) => `Нажать ${p.key} на ${p.site}`,
  browserActPressIn: (p) => `Нажать ${p.key} в «${p.target}» на ${p.site}`,
  browserActHover: (p) => `Навести указатель на «${p.target}» на ${p.site}`,
  browserActScroll: (p) => `Прокрутить страницу на ${p.site}`,
  browserActNavigate: (p) => `Перейти с ${p.site} на ${p.url} в той же вкладке`,
  browserActBack: (p) => `Вернуться на страницу назад на ${p.site}`,
  browserActForward: (p) => `Перейти на страницу вперёд на ${p.site}`,
  browserActReload: (p) => `Перезагрузить страницу на ${p.site}`,
  browserActWait: (p) => `Подождать страницу на ${p.site}`,
  browserActUpload: (p) => `Загрузить ${p.files} в «${p.target}» на ${p.site}`,
  browserActSends: (p) => `${p.summary}. Будет отправлено: ${p.fields}`,
  browserActField: (p) => `${p.name}: «${p.value}»`,
  browserActFieldHidden: (p) => `${p.name}: •••`,
  browserActAcceptDialog: (p) => `${p.summary} и принять подтверждение, которое запросит страница`,
};
