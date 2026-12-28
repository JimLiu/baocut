import type { BotsMessages } from './bots-copy.ts';

export const fr: BotsMessages = {
  help: `Utilisation :
  baocut bots list                Vos bots, les bots intégrés à activer et ce que fait chacun
  baocut bots show <bot>          Instructions, ce qui manque et tâches en cours
  baocut bots enable <bot>        Activer un bot intégré ou rétablir un bot archivé
  baocut bots memory <bot>        Ce dont le bot se souvient
  baocut bots send <message> [--bot <bot>] [--file <path>]… [--wait] [--yes]
                                  Confier un travail à un bot ; renvoie les tâches lancées
    --bot <bot>                   Quel bot, par nom ou id (par défaut : le bot par défaut)
    --file <path>                 Fichier ou dossier local ; répétable
    --wait                        Attendre que chaque tâche soit finie ou ait besoin de vous
    --yes                         Accepter les autorisations ; vous répondez aux questions
  baocut bots tasks [<bot>] [--all]
                                  Tâches ouvertes et résultats ; --all les montre toutes
  baocut bots task <task id>      Une tâche : étapes, rapport, question et tous les résultats
  baocut bots wait <task id>… [--yes]
                                  Attendre que ces tâches soient finies ou aient besoin de vous
  baocut bots reply <task id> <text>
                                  Répondre à la tâche (numéro d’option ou texte) ou lui écrire
  baocut bots start|stop|done|reopen <task id>
                                  Lancer, arrêter, terminer ou rouvrir une tâche`,
  status: {
    suggested: 'Suggérée',
    upNext: 'À suivre',
    scheduled: 'Planifiée',
    working: 'En cours',
    needsReview: 'À relire',
    needsInput: 'Attend votre réponse',
    blocked: 'Arrêtée',
    waitingOnOthers: 'En attente d’autre chose',
    done: 'Terminée',
    dismissed: 'Abandonnée',
    merged: 'Fusionnée',
  },
  tags: { default: 'par défaut', builtIn: 'intégré', off: 'désactivé', archived: 'archivé' },
  labels: { instructions: 'Instructions', missing: 'Il manque', tasks: 'Tâches ouvertes', steps: 'Étapes', report: 'Rapport', outputs: 'Résultats' },
  missingBot: 'Indiquez le bot par son nom ou son id',
  missingMessage: 'Écrivez ce qu’il faut envoyer',
  missingTask: 'Indiquez la tâche par son id',
  botNotFound: (query: string, names: readonly string[]) => `Aucun bot nommé « ${query} ». Bots : ${names.join(', ')}`,
  botAmbiguous: (query: string, ids: readonly string[]) => `Plusieurs bots s’appellent « ${query} ». Utilisez un id : ${ids.join(', ')}`,
  botOff: (name: string, id: string) => `${name} est désactivé ou archivé. Activez-le d’abord : baocut bots enable ${id}`,
  enabled: (name: string) => `${name} est activé`,
  noTasks: 'Aucune tâche',
  noMemory: 'Rien en mémoire pour l’instant',
  busy: 'Le bot répond à autre chose ; envoi dès qu’il a fini',
  fileMissing: (file: string) => `Fichier introuvable : ${file}`,
  replyPrompt: 'Votre réponse (laissez vide pour répondre plus tard) : ',
  approvalPrompt: 'Autoriser ? yes / no (laissez vide pour répondre plus tard) : ',
  answerYesNo: 'Répondez yes ou no',
  replied: 'Envoyé',
  notStarted: 'Cette tâche n’a pas commencé. Lancez-la d’abord : baocut bots start <task id>',
  cannotSteer: 'La tâche est occupée et ne peut pas recevoir de message. Réessayez quand elle s’arrête',
  needsYou: (count: number) => `Tâches qui ont besoin de vous : ${count}`,
};
