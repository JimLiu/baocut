import type { BotsMessages } from './bots-copy.ts';

export const pl: BotsMessages = {
  help: `Użycie:
  baocut bots list                Twoje boty, wbudowane do włączenia i co robi każdy z nich
  baocut bots show <bot>          Instrukcje, czego brakuje i otwarte zadania
  baocut bots enable <bot>        Włącz wbudowanego bota lub przywróć zarchiwizowanego
  baocut bots memory <bot>        Co bot zapamiętał
  baocut bots send <message> [--bot <bot>] [--file <path>]… [--wait] [--yes]
                                  Zleć coś botowi; zwraca rozpoczęte zadania
    --bot <bot>                   Który bot: nazwa lub id (domyślnie: bot domyślny)
    --file <path>                 Lokalny plik lub folder; można powtarzać
    --wait                        Czekaj, aż zadania się skończą lub będą cię potrzebować
    --yes                         Zatwierdzaj uprawnienia; na pytania odpowiadasz ty
  baocut bots tasks [<bot>] [--all]
                                  Otwarte zadania i wyniki; --all pokazuje wszystkie
  baocut bots task <task id>      Jedno zadanie: kroki, raport, pytanie i wszystkie wyniki
  baocut bots wait <task id>… [--yes]
                                  Czekaj, aż te zadania się skończą lub będą cię potrzebować
  baocut bots reply <task id> <text>
                                  Odpowiedz zadaniu (numer opcji lub tekst) albo coś mu napisz
  baocut bots start|stop|done|reopen <task id>
                                  Rozpocznij, zatrzymaj, zakończ lub otwórz ponownie zadanie`,
  status: {
    suggested: 'Proponowane',
    upNext: 'Następne',
    scheduled: 'Zaplanowane',
    working: 'W toku',
    needsReview: 'Do przejrzenia',
    needsInput: 'Czeka na Twoją odpowiedź',
    blocked: 'Zatrzymane',
    waitingOnOthers: 'Czeka na coś innego',
    done: 'Gotowe',
    dismissed: 'Odrzucone',
    merged: 'Scalone',
  },
  tags: { default: 'domyślny', builtIn: 'wbudowany', off: 'wyłączony', archived: 'zarchiwizowany' },
  labels: { instructions: 'Instrukcje', missing: 'Brakuje', tasks: 'Otwarte zadania', steps: 'Kroki', report: 'Raport', outputs: 'Wyniki' },
  missingBot: 'Podaj nazwę lub id bota',
  missingMessage: 'Napisz, co wysłać',
  missingTask: 'Podaj id zadania',
  botNotFound: (query: string, names: readonly string[]) => `Nie ma bota „${query}”. Boty: ${names.join(', ')}`,
  botAmbiguous: (query: string, ids: readonly string[]) => `Kilka botów nazywa się „${query}”. Użyj id: ${ids.join(', ')}`,
  botOff: (name: string, id: string) => `Bot ${name} jest wyłączony lub zarchiwizowany. Najpierw go włącz: baocut bots enable ${id}`,
  enabled: (name: string) => `Bot ${name} jest włączony`,
  noTasks: 'Brak zadań',
  noMemory: 'Nic jeszcze nie zapamiętano',
  busy: 'Bot odpowiada na coś innego; wyślemy, gdy skończy',
  fileMissing: (file: string) => `Nie ma pliku: ${file}`,
  replyPrompt: 'Twoja odpowiedź (zostaw puste, aby odpowiedzieć później): ',
  approvalPrompt: 'Zezwolić? yes / no (zostaw puste, aby odpowiedzieć później): ',
  answerYesNo: 'Odpowiedz yes lub no',
  replied: 'Wysłano',
  notStarted: 'To zadanie jeszcze się nie zaczęło. Najpierw je rozpocznij: baocut bots start <task id>',
  cannotSteer: 'Zadanie jest zajęte i nie przyjmie teraz wiadomości. Spróbuj, gdy się zatrzyma',
  needsYou: (count: number) => `Zadania, które cię potrzebują: ${count}`,
};
