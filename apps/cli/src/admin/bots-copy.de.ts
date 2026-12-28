import type { BotsMessages } from './bots-copy.ts';

export const de: BotsMessages = {
  help: `Verwendung:
  baocut bots list                Alle Bots, integrierte Bots zum Einschalten und was jeder gerade tut
  baocut bots show <bot>          Anweisungen, was noch fehlt und offene Aufgaben
  baocut bots enable <bot>        Integrierten Bot einschalten oder archivierten zurückholen
  baocut bots memory <bot>        Was sich der Bot gemerkt hat
  baocut bots send <message> [--bot <bot>] [--file <path>]… [--wait] [--yes]
                                  Einem Bot etwas auftragen; gibt die gestarteten Aufgaben zurück
    --bot <bot>                   Welcher Bot, Name oder ID (Standard: der Standard-Bot)
    --file <path>                 Lokale Datei oder Ordner; mehrfach möglich
    --wait                        Warten, bis jede Aufgabe fertig ist oder dich braucht
    --yes                         Berechtigungen erlauben; Fragen beantwortest du selbst
  baocut bots tasks [<bot>] [--all]
                                  Offene Aufgaben und Ergebnisse; --all zeigt alle
  baocut bots task <task id>      Eine Aufgabe: Schritte, Bericht, Frage und alle Ergebnisse
  baocut bots wait <task id>… [--yes]
                                  Warten, bis diese Aufgaben fertig sind oder dich brauchen
  baocut bots reply <task id> <text>
                                  Frage der Aufgabe beantworten (Nummer oder Text) oder ihr schreiben
  baocut bots start|stop|done|reopen <task id>
                                  Aufgabe starten, stoppen, abschließen oder wieder öffnen`,
  status: {
    suggested: 'Vorgeschlagen',
    upNext: 'Als Nächstes',
    scheduled: 'Geplant',
    working: 'In Arbeit',
    needsReview: 'Zur Prüfung bereit',
    needsInput: 'Braucht deine Antwort',
    blocked: 'Angehalten',
    waitingOnOthers: 'Wartet auf anderes',
    done: 'Erledigt',
    dismissed: 'Verworfen',
    merged: 'Zusammengeführt',
  },
  tags: { default: 'Standard', builtIn: 'integriert', off: 'aus', archived: 'archiviert' },
  labels: { instructions: 'Anweisungen', missing: 'Fehlt noch', tasks: 'Offene Aufgaben', steps: 'Schritte', report: 'Bericht', outputs: 'Ergebnisse' },
  missingBot: 'Gib den Bot mit Name oder ID an',
  missingMessage: 'Schreib, was gesendet werden soll',
  missingTask: 'Gib die Aufgabe mit ihrer ID an',
  botNotFound: (query: string, names: readonly string[]) => `Kein Bot namens „${query}“. Bots: ${names.join(', ')}`,
  botAmbiguous: (query: string, ids: readonly string[]) => `Mehrere Bots heißen „${query}“. Nimm eine ID: ${ids.join(', ')}`,
  botOff: (name: string, id: string) => `${name} ist aus oder archiviert. Erst einschalten: baocut bots enable ${id}`,
  enabled: (name: string) => `${name} ist eingeschaltet`,
  noTasks: 'Keine Aufgaben',
  noMemory: 'Noch nichts gemerkt',
  busy: 'Der Bot antwortet gerade auf etwas anderes; wird danach gesendet',
  fileMissing: (file: string) => `Datei nicht gefunden: ${file}`,
  replyPrompt: 'Deine Antwort (leer lassen, um später zu antworten): ',
  approvalPrompt: 'Erlauben? yes / no (leer lassen, um später zu antworten): ',
  answerYesNo: 'Antworte mit yes oder no',
  replied: 'Gesendet',
  notStarted: 'Diese Aufgabe hat noch nicht begonnen. Erst starten: baocut bots start <task id>',
  cannotSteer: 'Die Aufgabe ist beschäftigt und nimmt gerade keine Nachricht an. Versuch es, wenn sie anhält',
  needsYou: (count: number) => `Aufgaben, die dich brauchen: ${count}`,
};
