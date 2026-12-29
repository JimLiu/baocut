const voices = (n: number) => pluralForm('ru', n, { one: `${n} встроенный голос`, few: `${n} встроенных голоса`, many: `${n} встроенных голосов`, other: `${n} встроенного голоса` });
import { pluralForm } from '@baocut/protocol';
import type { TtsLocalMessages } from './models-tts-local-copy.ts';


export const ru: TtsLocalMessages = {
  languageShort: (code: string) => { try { return new Intl.DisplayNames(['ru'], { type: 'language' }).of(code) ?? code; } catch { return code; } },
  languagesAny: "Любой язык",
  languagesMore: (shown, total) => `${shown.join(" / ")} и другие (${total} языков)`,
  summaryCloneDescribe: (builtins, byDuration) => `${voices(builtins)}, клонировать голос из записи или создать новый, выбрав пол, возраст и высоту${
      byDuration ? "; можно читать до заданной длительности" : ""
    }`,
  summaryClone: (builtins, style) => `${voices(builtins)} или клонировать голос из записи${style ? "; одной строкой запроса можно задать стиль" : ""}`,
  summaryDescribe: (builtins) => builtins
      ? `Опишите голос одним предложением, модель создаст его; можно также использовать напрямую ${voices(builtins)}`
      : "Опишите голос одним предложением, модель создаст его",
  summaryPreset: (speakers, style) => pluralForm('ru', speakers, { one: `${speakers} готовый голос; выберите для чтения${style ? '; одна строка запроса задаёт тон' : ''}`, few: `${speakers} готовых голоса; выберите для чтения${style ? '; одна строка запроса задаёт тон' : ''}`, many: `${speakers} готовых голосов; выберите для чтения${style ? '; одна строка запроса задаёт тон' : ''}`, other: `${speakers} готового голоса; выберите для чтения${style ? '; одна строка запроса задаёт тон' : ''}` }),
  modeCloneDescribe: "Встроенные голоса / Клон / Описание",
  modeClone: "Встроенные голоса / Клон",
  modeDescribe: "Голос по описанию",
  modePreset: "Готовые голоса",
  factStyle: "Стиль",
  factSlow: "Медленнее",
  nonCommercialChip: "Только некоммерческое",
  licenseCommercial: (name) => `${name} · Коммерческое использование разрешено`,
  licenseNonCommercial: (name, owner) => `${name} · Только некоммерческое · Для коммерческого использования обратитесь в ${owner} отдельно`,
  familyDesc: {
    'qwen3-tts':
      "Qwen3-TTS: у CustomVoice 9 готовых говорящих, тон задаётся одной строкой; Base клонирует эталонную запись; 1.7B VoiceDesign создаёт голос по описанию. 1.7B звучит лучше, но медленнее.",
    indextts2: "IndexTTS: восемь встроенных голосов или клон своей записи; берёт только тембр, не читает расшифровку. IndexTTS 2.5 также меняет темп речи.",
    voxcpm2: "VoxCPM2: восемь встроенных голосов, клон своей записи или новый голос по описанию; лучшее сходство с точной расшифровкой, стиль задаётся одной строкой; вывод 48 кГц.",
    omnivoice: "OmniVoice: восемь встроенных голосов, клон своей записи или новый голос с выбором пола, возраста и высоты из словаря; читает больше всего языков. Только некоммерческое использование.",
  },
  quickDescribe: "Голос полностью определяется описанием: измените описание и получите другого человека",
  quickNonCommercial: (license) => `Только некоммерческое (${license}): для коммерческого содержимого выберите другую модель`,
  quickSlow: "Большая модель: синтез медленнее аналогов, первая загрузка дольше",
};
