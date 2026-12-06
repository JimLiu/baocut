import { pluralForm } from '@baocut/protocol';
import type { SpaceGroupsMessages } from './space-groups-copy.ts';

const plural = (n: number, one: string, few: string, many: string) => pluralForm('ru', n, { one, few, many, other: few });

export const ru: SpaceGroupsMessages = {
  bucket: {
    folderType: 'Папка индекса',
    folderDesc: 'Только чтение; файлы остаются на месте',
    videoName: (name) => `Файлы «${name}»`,
    videoType: 'Файлы видео',
    videoTrashed: 'Видео в корзине',
    videoGone: 'Видео больше нет в Space',
    projectType: 'Файлы проекта',
    projectDesc: 'Файлы этого проекта, не входящие ни в одно видео',
    conversationType: 'Файлы сессии',
    conversationDesc: 'Созданы в сессии вне проекта',
    noneName: 'Вне проекта',
    noneType: 'Без категории',
    noneDesc: 'Файлы вне проектов и сессий',
  },
  videos: (n) => `${n} видео`,
  shorts: (n) => `${n} ${plural(n, 'короткий ролик', 'коротких ролика', 'коротких роликов')}`,
  files: (n) => `${n} ${plural(n, 'файл', 'файла', 'файлов')}`,
  list: (parts) => parts.join(', '),
  noFiles: 'Нет файлов',
  shortsKind: (n) => `Короткие ролики ${n}`,
  block: {
    readOnly: 'Файлы в папке индекса доступны только для чтения',
    generating: 'Ещё создаётся',
    placeholder: 'Не удалось создать, можно только убрать',
  },
};
