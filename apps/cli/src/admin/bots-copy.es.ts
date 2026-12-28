import type { BotsMessages } from './bots-copy.ts';

export const es: BotsMessages = {
  help: `Uso:
  baocut bots list                Tus bots, los integrados que puedes activar y qué hace cada uno
  baocut bots show <bot>          Instrucciones, lo que falta y tareas abiertas
  baocut bots enable <bot>        Activa un bot integrado o recupera uno archivado
  baocut bots memory <bot>        Lo que recuerda el bot
  baocut bots send <message> [--bot <bot>] [--file <path>]… [--wait] [--yes]
                                  Encarga algo a un bot; devuelve las tareas que ha iniciado
    --bot <bot>                   Qué bot, por nombre o id (por defecto: el bot predeterminado)
    --file <path>                 Archivo o carpeta local; se puede repetir
    --wait                        Espera a que cada tarea termine o te necesite
    --yes                         Aprueba los permisos; las preguntas las respondes tú
  baocut bots tasks [<bot>] [--all]
                                  Tareas abiertas y resultados; --all muestra todas
  baocut bots task <task id>      Una tarea: pasos, informe, pregunta y todos los resultados
  baocut bots wait <task id>… [--yes]
                                  Espera a que estas tareas terminen o te necesiten
  baocut bots reply <task id> <text>
                                  Responde a la tarea (número de opción o texto) o dile algo
  baocut bots start|stop|done|reopen <task id>
                                  Inicia, detén, completa o reabre una tarea`,
  status: {
    suggested: 'Sugerida',
    upNext: 'A continuación',
    scheduled: 'Programada',
    working: 'En curso',
    needsReview: 'Lista para revisar',
    needsInput: 'Necesita tu respuesta',
    blocked: 'Detenida',
    waitingOnOthers: 'Esperando a otros',
    done: 'Hecha',
    dismissed: 'Descartada',
    merged: 'Fusionada',
  },
  tags: { default: 'predeterminado', builtIn: 'integrado', off: 'desactivado', archived: 'archivado' },
  labels: { instructions: 'Instrucciones', missing: 'Falta', tasks: 'Tareas abiertas', steps: 'Pasos', report: 'Informe', outputs: 'Resultados' },
  missingBot: 'Indica el bot por su nombre o id',
  missingMessage: 'Escribe qué quieres enviar',
  missingTask: 'Indica la tarea por su id',
  botNotFound: (query: string, names: readonly string[]) => `No hay ningún bot llamado «${query}». Bots: ${names.join(', ')}`,
  botAmbiguous: (query: string, ids: readonly string[]) => `Hay varios bots llamados «${query}». Usa un id: ${ids.join(', ')}`,
  botOff: (name: string, id: string) => `${name} está desactivado o archivado. Actívalo primero: baocut bots enable ${id}`,
  enabled: (name: string) => `${name} está activado`,
  noTasks: 'No hay tareas',
  noMemory: 'Todavía no recuerda nada',
  busy: 'El bot está respondiendo a otra cosa; se enviará en cuanto termine',
  fileMissing: (file: string) => `No existe el archivo: ${file}`,
  replyPrompt: 'Tu respuesta (déjala vacía para responder más tarde): ',
  approvalPrompt: '¿Permitir? yes / no (déjalo vacío para responder más tarde): ',
  answerYesNo: 'Responde yes o no',
  replied: 'Enviado',
  notStarted: 'Esta tarea aún no ha empezado. Iníciala primero: baocut bots start <task id>',
  cannotSteer: 'La tarea está ocupada y ahora no puede recibir mensajes. Inténtalo cuando se detenga',
  needsYou: (count: number) => `Tareas que te necesitan: ${count}`,
};
