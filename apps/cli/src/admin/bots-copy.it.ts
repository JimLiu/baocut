import type { BotsMessages } from './bots-copy.ts';

export const it: BotsMessages = {
  help: `Uso:
  baocut bots list                I tuoi bot, quelli integrati da attivare e cosa fa ciascuno
  baocut bots show <bot>          Istruzioni, cosa manca e attività aperte
  baocut bots enable <bot>        Attiva un bot integrato o ripristina uno archiviato
  baocut bots memory <bot>        Cosa ricorda il bot
  baocut bots send <message> [--bot <bot>] [--file <path>]… [--wait] [--yes]
                                  Affida un lavoro a un bot; restituisce le attività avviate
    --bot <bot>                   Quale bot, per nome o id (predefinito: il bot predefinito)
    --file <path>                 File o cartella locale; ripetibile
    --wait                        Attendi che ogni attività finisca o richieda te
    --yes                         Approva i permessi; alle domande rispondi tu
  baocut bots tasks [<bot>] [--all]
                                  Attività aperte e risultati; --all le mostra tutte
  baocut bots task <task id>      Un’attività: passaggi, resoconto, domanda e tutti i risultati
  baocut bots wait <task id>… [--yes]
                                  Attendi che queste attività finiscano o richiedano te
  baocut bots reply <task id> <text>
                                  Rispondi all’attività (numero dell’opzione o testo) o scrivile
  baocut bots start|stop|done|reopen <task id>
                                  Avvia, ferma, completa o riapri un’attività`,
  status: {
    suggested: 'Suggerita',
    upNext: 'Prossime',
    scheduled: 'Programmata',
    working: 'In corso',
    needsReview: 'Da rivedere',
    needsInput: 'Serve una tua risposta',
    blocked: 'Fermata',
    waitingOnOthers: 'In attesa d’altro',
    done: 'Fatta',
    dismissed: 'Scartata',
    merged: 'Unita',
  },
  tags: { default: 'predefinito', builtIn: 'integrato', off: 'disattivato', archived: 'archiviato' },
  labels: { instructions: 'Istruzioni', missing: 'Manca ancora', tasks: 'Attività aperte', steps: 'Passaggi', report: 'Resoconto', outputs: 'Risultati' },
  missingBot: 'Indica il bot con nome o id',
  missingMessage: 'Scrivi cosa inviare',
  missingTask: 'Indica l’attività con il suo id',
  botNotFound: (query: string, names: readonly string[]) => `Nessun bot di nome “${query}”. Bot: ${names.join(', ')}`,
  botAmbiguous: (query: string, ids: readonly string[]) => `Più bot si chiamano “${query}”. Usa un id: ${ids.join(', ')}`,
  botOff: (name: string, id: string) => `${name} è disattivato o archiviato. Prima attivalo: baocut bots enable ${id}`,
  enabled: (name: string) => `${name} è attivo`,
  noTasks: 'Nessuna attività',
  noMemory: 'Ancora nulla in memoria',
  busy: 'Il bot sta rispondendo ad altro; invio appena finisce',
  fileMissing: (file: string) => `File non trovato: ${file}`,
  replyPrompt: 'La tua risposta (lascia vuoto per rispondere dopo): ',
  approvalPrompt: 'Consentire? yes / no (lascia vuoto per rispondere dopo): ',
  answerYesNo: 'Rispondi yes o no',
  replied: 'Inviato',
  notStarted: 'Questa attività non è ancora iniziata. Prima avviala: baocut bots start <task id>',
  cannotSteer: 'L’attività è occupata e ora non può ricevere messaggi. Riprova quando si ferma',
  needsYou: (count: number) => `Attività che richiedono te: ${count}`,
};
