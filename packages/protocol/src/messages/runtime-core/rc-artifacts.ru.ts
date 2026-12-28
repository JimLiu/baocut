import type { RcArtifactsMessages } from './rc-artifacts.ts';

export const ru: RcArtifactsMessages = {
  unavailable: "Артефакты недоступны: не удалось запустить Open Artifacts.",
  unavailableBecause: (p: { reason: string }) => `Артефакты недоступны: ${p.reason}`,
  runtimeMissing: "Артефакты недоступны: в BaoCut нет файлов Open Artifacts. Переустановите BaoCut и повторите попытку.",
  startFailed: "Артефакты недоступны: Open Artifacts не запустился. Повторите попытку или перезапустите BaoCut.",
  wrongVersion: "Артефакты недоступны: запущенная версия Open Artifacts не подходит к этой версии BaoCut. Перезапустите BaoCut и повторите попытку.",
  disconnected: "BaoCut потерял связь с Open Artifacts. Повторите попытку чуть позже.",
  sharedUnavailable: "Этот артефакт хранится в библиотеке, которой пользуются другие ваши приложения, и сейчас BaoCut не может её открыть. Повторите попытку чуть позже.",
  collaboratorComment: (p: { title: string }) => `Кто-то из тех, с кем вы поделились «${p.title}», оставил комментарий. Агент прочитает его, когда в следующий раз будет работать с этим артефактом.`,
  notFound: "Этот артефакт не найден. Возможно, он был удалён.",
  viewGone: "Этот просмотр артефакта закрыт. Откройте артефакт снова.",
  confirmAction: (p: { tool: string; action: string }) => `Выполнить «${p.action}» для артефакта (${p.tool})`,
  skillName: "Артефакты",
  skillSummary: "Слайды, документы, макеты, таблицы и другое в Open Artifacts",
};
