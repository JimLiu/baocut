import type { ArtifactsMessages } from './artifacts-copy.ts';

export const ru: ArtifactsMessages = {
  kind: 'Артефакт',
  opening: 'Открываем артефакт…',
  unavailable: 'Артефакты сейчас недоступны.',
  openFailed: 'Не удалось открыть этот артефакт.',
  retry: 'Повторить',
  openInBrowser: 'Открыть в браузере',
  stale: 'Эта страница потеряла связь с Open Artifacts. Сделанные с тех пор изменения могли не сохраниться. Перед перезагрузкой скопируйте то, что хотите сохранить.',
  reload: 'Перезагрузить',
  remote: 'Страница долго не открывается. Артефакты открываются только на компьютере, где работает BaoCut.',
  commentsGoTo: (p: { title: string }) => `Комментарии с этой страницы попадут в «${p.title}».`,
  openSession: 'Открыть сессию',
  from: {
    comment: (p: { title: string }) => `Комментарий к «${p.title}»`,
    request: (p: { title: string }) => `Запрос из «${p.title}»`,
    task: (p: { title: string }) => `Новости по «${p.title}»`,
    page: 'Комментарий к артефакту',
  },
  templates: {
    podcastDigest: 'Главное из подкаста',
  },
  types: {
    slides: 'Слайды',
    docs: 'Документ',
    design: 'Дизайн',
    designSystem: 'Дизайн-система',
    sheets: 'Таблица',
    data: 'Данные',
    whiteboard: 'Доска',
    page: 'Веб-страница',
    motion: 'Анимация',
  },
};
