import type { BotsMessages } from './bots-copy.ts';

export const ru: BotsMessages = {
  help: `Использование:
  baocut bots list                Ваши боты, встроенные боты и чем занят каждый
  baocut bots show <bot>          Инструкции, чего не хватает и открытые задачи
  baocut bots enable <bot>        Включить встроенного бота или вернуть из архива
  baocut bots memory <bot>        Что бот запомнил
  baocut bots send <message> [--bot <bot>] [--file <path>]… [--wait] [--yes]
                                  Поручить что-то боту; возвращает начатые задачи
    --bot <bot>                   Какой бот: имя или id (по умолчанию — основной бот)
    --file <path>                 Локальный файл или папка; можно повторять
    --wait                        Ждать, пока задачи завершатся или понадобитесь вы
    --yes                         Разрешать запросы доступа; на вопросы отвечаете вы
  baocut bots tasks [<bot>] [--all]
                                  Открытые задачи и результаты; --all — все задачи
  baocut bots task <task id>      Одна задача: шаги, отчёт, вопрос и все результаты
  baocut bots wait <task id>… [--yes]
                                  Ждать, пока эти задачи завершатся или понадобитесь вы
  baocut bots reply <task id> <text>
                                  Ответить задаче (номер варианта или текст) или написать ей
  baocut bots start|stop|done|reopen <task id>
                                  Начать, остановить, завершить или открыть задачу снова`,
  status: {
    suggested: 'Предложена',
    upNext: 'Далее',
    scheduled: 'Запланирована',
    working: 'В работе',
    needsReview: 'Ждёт проверки',
    needsInput: 'Нужен ваш ответ',
    blocked: 'Остановлена',
    waitingOnOthers: 'Ждёт другого',
    done: 'Готово',
    dismissed: 'Отменена',
    merged: 'Объединена',
  },
  tags: { default: 'по умолчанию', builtIn: 'встроенный', off: 'выключен', archived: 'в архиве' },
  labels: { instructions: 'Инструкции', missing: 'Не хватает', tasks: 'Открытые задачи', steps: 'Шаги', report: 'Отчёт', outputs: 'Результаты' },
  missingBot: 'Укажите бота по имени или id',
  missingMessage: 'Напишите, что отправить',
  missingTask: 'Укажите id задачи',
  botNotFound: (query: string, names: readonly string[]) => `Нет бота с именем «${query}». Боты: ${names.join(', ')}`,
  botAmbiguous: (query: string, ids: readonly string[]) => `Несколько ботов с именем «${query}». Укажите id: ${ids.join(', ')}`,
  botOff: (name: string, id: string) => `Бот «${name}» выключен или в архиве. Сначала включите: baocut bots enable ${id}`,
  enabled: (name: string) => `Бот «${name}» включён`,
  noTasks: 'Задач нет',
  noMemory: 'Пока ничего не запомнено',
  busy: 'Бот отвечает на другое сообщение; отправим, как только закончит',
  fileMissing: (file: string) => `Файл не найден: ${file}`,
  replyPrompt: 'Ваш ответ (оставьте пустым, чтобы ответить позже): ',
  approvalPrompt: 'Разрешить? yes / no (оставьте пустым, чтобы ответить позже): ',
  answerYesNo: 'Ответьте yes или no',
  replied: 'Отправлено',
  notStarted: 'Задача ещё не начата. Сначала запустите: baocut bots start <task id>',
  cannotSteer: 'Задача занята и сейчас не принимает сообщения. Повторите, когда она остановится',
  needsYou: (count: number) => `Задач, которым нужны вы: ${count}`,
};
