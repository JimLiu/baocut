import type { SidebarMessages } from './sidebar.ts';

export const ru: SidebarMessages = {
  status: { answer: 'Ожидание ответа', waiting: "Ожидание одобрения", failed: "Ошибка", running: "Выполняется", unread: "Готово, не прочитано", background: 'Выполняется фоновая команда' },
  stopping: "Остановка",
  group: { waiting: 'Ждут вас', rest: 'Другие сессии' },
  count: {
    answer: (n: number) => `${n} ожидают ответа`,
    waiting: (n: number) => `${n} ожидают одобрения`,
    failed: (n: number) => `${n} с ошибкой`,
    running: (n: number) => `${n} выполняется`,
    unread: (n: number) => `${n} завершено, не прочитано`,
    background: (n: number) => `${n} с фоновыми командами`,
  },
};
