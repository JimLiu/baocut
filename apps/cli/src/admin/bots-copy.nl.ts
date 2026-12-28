import type { BotsMessages } from './bots-copy.ts';

export const nl: BotsMessages = {
  help: `Gebruik:
  baocut bots list                Je bots, ingebouwde bots die je kunt aanzetten en wat elk doet
  baocut bots show <bot>          Instructies, wat nog ontbreekt en open taken
  baocut bots enable <bot>        Ingebouwde bot aanzetten of gearchiveerde terughalen
  baocut bots memory <bot>        Wat de bot heeft onthouden
  baocut bots send <message> [--bot <bot>] [--file <path>]… [--wait] [--yes]
                                  Een bot iets laten doen; geeft de gestarte taken terug
    --bot <bot>                   Welke bot, naam of id (standaard: de standaardbot)
    --file <path>                 Lokaal bestand of lokale map; mag vaker
    --wait                        Wachten tot elke taak klaar is of je nodig heeft
    --yes                         Toestemmingen goedkeuren; vragen beantwoord je zelf
  baocut bots tasks [<bot>] [--all]
                                  Open taken en resultaten; --all toont alles
  baocut bots task <task id>      Eén taak: stappen, verslag, vraag en alle resultaten
  baocut bots wait <task id>… [--yes]
                                  Wachten tot deze taken klaar zijn of je nodig hebben
  baocut bots reply <task id> <text>
                                  De taak antwoorden (nummer van de optie of tekst) of iets zeggen
  baocut bots start|stop|done|reopen <task id>
                                  Taak starten, stoppen, afronden of heropenen`,
  status: {
    suggested: 'Voorgesteld',
    upNext: 'Hierna',
    scheduled: 'Gepland',
    working: 'Bezig',
    needsReview: 'Klaar om te beoordelen',
    needsInput: 'Wacht op jouw antwoord',
    blocked: 'Gestopt',
    waitingOnOthers: 'Wacht op iets anders',
    done: 'Klaar',
    dismissed: 'Afgewezen',
    merged: 'Samengevoegd',
  },
  tags: { default: 'standaard', builtIn: 'ingebouwd', off: 'uit', archived: 'gearchiveerd' },
  labels: { instructions: 'Instructies', missing: 'Ontbreekt nog', tasks: 'Open taken', steps: 'Stappen', report: 'Verslag', outputs: 'Resultaten' },
  missingBot: 'Geef de bot op met naam of id',
  missingMessage: 'Schrijf wat je wilt versturen',
  missingTask: 'Geef de taak op met de id',
  botNotFound: (query: string, names: readonly string[]) => `Geen bot met de naam ‘${query}’. Bots: ${names.join(', ')}`,
  botAmbiguous: (query: string, ids: readonly string[]) => `Meerdere bots heten ‘${query}’. Gebruik een id: ${ids.join(', ')}`,
  botOff: (name: string, id: string) => `${name} staat uit of is gearchiveerd. Zet eerst aan: baocut bots enable ${id}`,
  enabled: (name: string) => `${name} staat aan`,
  noTasks: 'Geen taken',
  noMemory: 'Nog niets onthouden',
  busy: 'De bot beantwoordt nog iets anders; wordt daarna verstuurd',
  fileMissing: (file: string) => `Bestand niet gevonden: ${file}`,
  replyPrompt: 'Je antwoord (laat leeg om later te antwoorden): ',
  approvalPrompt: 'Toestaan? yes / no (laat leeg om later te antwoorden): ',
  answerYesNo: 'Antwoord met yes of no',
  replied: 'Verstuurd',
  notStarted: 'Deze taak is nog niet begonnen. Start hem eerst: baocut bots start <task id>',
  cannotSteer: 'De taak is bezig en kan nu geen bericht ontvangen. Probeer het als hij stopt',
  needsYou: (count: number) => `Taken die je nodig hebben: ${count}`,
};
