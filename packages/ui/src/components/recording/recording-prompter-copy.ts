import { defineMessages } from '@baocut/protocol';
import { zhHans } from './recording-prompter-copy.zh-Hans.ts';
import { zhHant } from './recording-prompter-copy.zh-Hant.ts';
import { ja } from './recording-prompter-copy.ja.ts';
import { ko } from './recording-prompter-copy.ko.ts';
import { es } from './recording-prompter-copy.es.ts';
import { fr } from './recording-prompter-copy.fr.ts';
import { de } from './recording-prompter-copy.de.ts';
import { nl } from './recording-prompter-copy.nl.ts';
import { ptBR } from './recording-prompter-copy.pt-BR.ts';
import { it } from './recording-prompter-copy.it.ts';
import { ru } from './recording-prompter-copy.ru.ts';
import { pl } from './recording-prompter-copy.pl.ts';
import { tr } from './recording-prompter-copy.tr.ts';
import { vi } from './recording-prompter-copy.vi.ts';

/**
 * 录制提词器（docs/design/teleprompter）：提词窗，以及启动器、控制条里打开它的入口（英文是键与类型的来源）。
 * 稿子按字还是按词数，由稿子本身决定；`n` 是已按界面语言写好的数字，`count` 是数本身，给分单复数的语言用。
 */
const en = {
  title: 'Teleprompter',
  open: 'Open teleprompter',
  close: 'Close teleprompter',
  pillOn: 'Open',
  pillOff: 'Closed',

  // 工具条
  pause: 'Pause scrolling',
  pauseTip: 'Pause scrolling (Space)',
  play: 'Resume scrolling',
  playTip: 'Resume scrolling (Space)',
  mode: 'Scrolling',
  modeNow: (mode: string) => `Scrolling: ${mode}`,
  steady: 'Steady',
  steadyHint: 'Scrolls at a set speed',
  gated: 'While speaking',
  gatedHint: 'Scrolls as you speak, stops when you pause',
  follow: 'Follow my voice',
  followHint: 'Scrolls to the sentence you’re reading',
  language: 'Language',
  scriptLanguage: 'Script language',
  languageAuto: 'Detect automatically',
  speed: 'Speed',
  speedChars: 'Speed (characters/min)',
  speedWords: 'Speed (words/min)',
  perMinuteChars: (n: string) => `${n} char/min`,
  perMinuteWords: (n: string) => `${n} wpm`,
  slower: 'Slower',
  slowerTip: 'Slower (←)',
  faster: 'Faster',
  fasterTip: 'Faster (→)',
  look: 'Appearance',
  lookOf: 'Teleprompter appearance',
  size: 'Text size',
  alpha: 'Background opacity',
  mirror: 'Mirror',
  mirrorTip: 'Mirror: flip the text for a beam splitter',
  edit: 'Edit script',
  full: 'Fill this screen',
  restore: 'Restore size',

  // 编辑稿子
  script: 'Script',
  placeholder: 'Paste what you want to say. Leave a blank line between paragraphs.',
  import: 'Import',
  importScript: 'Import script',
  fromVideo: 'This video’s transcript',
  fromFile: 'Text file…',
  fileHint: '.md or .txt',
  clear: 'Clear script',
  cleared: 'Script cleared.',
  importedVideo: 'Transcript imported. It’s a copy, so changes here don’t affect the original.',
  importedFile: (name: string) => `Imported “${name}”.`,
  importFailed: (reason: string) => `Couldn’t import: ${reason}`,
  emptyScript: 'There is no text to read in it.',
  undo: 'Undo',
  done: 'Done',
  sizeChars: (n: string, count: number, time: string) => `${n} ${count === 1 ? 'character' : 'characters'} · about ${time}`,
  sizeWords: (n: string, count: number, time: string) => `${n} ${count === 1 ? 'word' : 'words'} · about ${time}`,
  tooLong: (max: string, n: string) => `The limit is ${max} characters or words. This script has ${n}.`,

  // 为什么没有按选的方式滚
  noMicrophone: 'No microphone selected. Scrolling at a steady speed.',
  noPermission: 'BaoCut can’t use the microphone. Scrolling at a steady speed.',
  openSettings: 'Open System Settings',
  modelMissing: 'Following your voice needs a speech model.',
  download: (size: string) => `Download ${size}`,
  downloading: (percent: string) => `Downloading the speech model, ${percent}. It starts following when ready.`,
  modelBusy: 'The speech model is busy. It starts following when it’s free.',
  modelSlow: 'This computer can’t keep up. Scrolling while you speak for this recording.',
  modelFailed: 'The speech model didn’t start. Scrolling while you speak.',
  modelOffline: 'Speech recognition isn’t available right now. Scrolling while you speak.',
  modelUnsupported: 'This computer can’t follow your voice. Scrolling while you speak.',
  languageUnsupported: 'This language can’t be followed yet. Scrolling while you speak.',
  captured: 'The teleprompter will show in the recording',
  lost: 'Lost your place in the script. Waiting here.',
};

export type RecordingPrompterMessages = typeof en;

export const RP = defineMessages(en, { 'zh-Hans': zhHans, 'zh-Hant': zhHant, ja, ko, es, fr, de, nl, 'pt-BR': ptBR, it, ru, pl, tr, vi });
