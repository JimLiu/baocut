import type { TranscribeSpeakersMessages } from './transcribe-speakers.ts';

export const zhHans: TranscribeSpeakersMessages = {
  packFallback: '说话人区分',
  builtinNote: (model: string) => `${model} 自带说话人区分，转录时一起完成`,
  builtinSummary: '识别说话人 · 模型自带',
  noneNote: (model: string) => `${model} 不区分说话人；需要时换一只本机模型，或自带区分的服务`,
  missingNote: (pack: string, size: string | null) => `要先下载「${pack}」${size ? `（${size}）` : ''}，下完才能区分说话人`,
  missingSummary: '识别说话人 · 要先下载模型',
  onNote: '转写之后用「说话人区分」给每句标上说话人，字幕与文稿都会带名字',
  summaryOn: '识别说话人',
  offNote: '不区分说话人，字幕与文稿不标名字',
  summaryOff: '不识别说话人',
  downloading: (pack: string, pct: number | null) => `正在下载「${pack}」${pct === null ? '…' : `· ${pct}%`}`,
  cleanLabel: "去掉口癖",
  cleanOnNote: "文稿写说话人想说的话：「嗯、那个」这类口癖和说错重来的半句不写进去，字幕更干净。剪口播就找不到这些口了，想剪口播请关掉。",
  cleanOffNote: "照说的写：口癖和说错重来都留着，剪口播靠它们找可剪的口。只要字幕时可以打开，文稿更干净。",
  cleanSummary: "去掉口癖",
};
