import { pluralForm } from '@baocut/protocol';
import type { SpaceOrganizeMessages } from './space-organize-copy.ts';

const plural = (n: number, one: string, few: string, many: string) => pluralForm('ru', n, { one, few, many, other: few });
const items = (n: number) => `${n} ${plural(n, 'элемент', 'элемента', 'элементов')}`;

export const ru: SpaceOrganizeMessages = {
  // Панель инструментов
  groupPicker: 'Группировка',
  groupByVideo: 'Группировать по видео',
  groupNone: 'Не группировать',
  emptyTrash: 'Очистить корзину…',

  // Панель выбора над списком
  selectAll: 'Выбрать всё',
  selected: (count) => `Выбрано: ${count}`,
  total: (size) => `Всего ${size}`,
  expandAll: 'Развернуть всё',
  collapseAll: 'Свернуть всё',
  selectItem: (name) => `Выбрать «${name}»`,
  expand: (name) => `Развернуть «${name}»`,
  collapse: (name) => `Свернуть «${name}»`,

  // Меню группы
  viewGroup: 'Открыть эту группу',
  assign: 'Добавить к видео…',
  assignHint: 'Держать вместе с видео в Space. Файл остаётся на месте.',
  assignAll: 'Добавить всё к видео…',
  cleanup: 'Очистить…',
  cleanupHint: 'Выберите, что переместить в корзину',
  trashGroup: 'Переместить группу в корзину',
  trashGroupVideo: (count) => `Видео и его ${count}`,
  restoreGroup: 'Восстановить группу',
  purgeMore: 'Удалить навсегда…',
  select: 'Выбрать',
  deselect: 'Снять выбор',

  // Кнопка на карточках сетки
  itemsButton: (n) => items(n),
  groupButtonLabel: (count, summary) => (summary ? `Открыть эту группу: ${count}, ${summary}` : `Открыть эту группу: ${count}`),
  groupSize: (size) => `Всего ${size}`,
  groupSizeTitle: (size) => `Эта группа занимает ${size}`,
  columnSize: 'Размер',

  // Панель действий после выбора
  favorite: 'В избранное',
  unfavorite: 'Убрать из избранного',
  trash: 'Переместить в корзину',
  restore: 'Восстановить',

  // Страница группы
  location: 'Расположение',
  searchGroup: 'Поиск в этой группе',
  openVideo: 'Открыть видео',
  emptyGroup: 'В этой группе нет файлов',
  emptyGroupBody: 'Здесь хранятся файлы, экспортированные или созданные из видео.',
  emptyLoose: 'Все файлы входят в видео',
  emptyLooseBody: 'Здесь появляются результаты инструментов и отдельные файлы проектов, и их можно добавить к видео.',

  // Уведомления
  trashedMany: (count) => `Перемещено в корзину: ${count}`,
  trashedGroup: (name) => `«${name}» перемещено в корзину`,
  notMoved: (text, n, reason) => `${text}. Не перемещено: ${items(n)} (${reason})`,
  cannotTrash: (name, reason) => `Не удалось переместить «${name}» в корзину: ${reason}`,
  restoredMany: (count) => `Восстановлено: ${count}`,
  restoredGroup: (name) => `«${name}» восстановлено`,
  favoritedMany: (count) => `Добавлено в избранное: ${count}`,
  unfavoritedMany: (count) => `Убрано из избранного: ${count}`,
  assigned: (count, name) => `Добавлено к видео «${name}»: ${count}`,
  purgedMany: (count, size) => (size ? `Удалено навсегда: ${count}, освобождено ${size}` : `Удалено навсегда: ${count}`),
  keptInTrash: (n) => `Ещё используется и осталось в корзине: ${items(n)}`,
  someFailed: (n, reason) => `Не удалось изменить: ${items(n)} (${reason})`,

  // Очистка группы
  cleanupTitle: (name) => `Очистить «${name}»`,
  cleanupBody: 'Выберите, что переместить в корзину. Пока файлы не удалены навсегда, их можно восстановить из корзины.',
  cleanupSelf: 'Само видео',
  cleanupSelfDesc: 'Таймлайн, расшифровка и версии',
  cleanupShorts: (n) => `Короткие ролики из него (${n})`,
  cleanupShortsFiles: (count) => `Вместе с файлами: ${count}`,
  cleanupShortsAlone: 'Каждый ролик — отдельное видео',
  cleanupKind: (kind, n) => `${kind} (${n})`,
  cleanupLinked: 'Связанные исходные файлы остаются на месте.',
  cleanupBlocked: (n) => `Нельзя переместить в корзину: ${items(n)}`,
  cleanupSum: (count, size) => (size ? `В корзину: ${count} · ${size}` : `В корзину: ${count}`),
  cleanupNone: 'Ничего не выбрано',
  blockedItem: (name, reason) => `${name} (${reason})`,

  // Добавление к видео
  assignTitle: 'Добавить к видео',
  assignLabel: (count) => `Добавляется: ${count}`,
  assignSame: 'Тот же проект',
  assignOther: 'Другие проекты',
  assignVideos: 'Видео',
  assignCurrent: 'Уже в этом видео',
  assignNoProject: 'Вне проекта',
  assignNone: 'Пока нет видео, к которому можно добавить файлы. Сначала создайте видео.',
  assignNote: 'Файлы остаются на месте. Space будет держать их вместе с этим видео, а перенести их в другое видео можно в любой момент.',
  assignConfirm: 'Добавить к видео',

  // Удаление навсегда и очистка корзины
  purgeTitle: 'Удалить навсегда',
  emptyTrashTitle: 'Очистить корзину',
  purgeBody: (count, size) =>
    size ? `Удалить навсегда: ${count}, освободится ${size}. Это нельзя отменить.` : `Удалить навсегда: ${count}. Это нельзя отменить.`,
  purgeNote: 'Файлы, которые ещё используются другим видео, шаблоном или выполняющейся задачей, остаются в корзине. Связанные исходные файлы остаются на месте.',
  purgeConfirm: 'Удалить навсегда',

  // Занятое место внизу боковой панели
  storage: 'Хранилище',
  storageBiggest: (name, size) => `Самое большое: ${name} · ${size}`,
  storageTrash: (size) => `Корзина занимает ${size}`,
  sortBySize: 'Сортировать по размеру',

  issuesMore: (first, more) => `${first} и ещё ${more}`,
};
