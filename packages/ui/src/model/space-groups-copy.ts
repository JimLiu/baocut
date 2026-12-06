import { defineMessages } from '@baocut/protocol';
import { zhHans } from './space-groups-copy.zh-Hans.ts';
import { zhHant } from './space-groups-copy.zh-Hant.ts';
import { ja } from './space-groups-copy.ja.ts';
import { ko } from './space-groups-copy.ko.ts';
import { es } from './space-groups-copy.es.ts';
import { fr } from './space-groups-copy.fr.ts';
import { de } from './space-groups-copy.de.ts';
import { nl } from './space-groups-copy.nl.ts';
import { ptBR } from './space-groups-copy.pt-BR.ts';
import { it } from './space-groups-copy.it.ts';
import { ru } from './space-groups-copy.ru.ts';
import { pl } from './space-groups-copy.pl.ts';
import { tr } from './space-groups-copy.tr.ts';
import { vi } from './space-groups-copy.vi.ts';

/** Space 按视频整理的文案（model/space-groups.ts；译文在 `space-groups-copy.<语言>.ts`）。 */
const en = {
  /** 没有归入视频的一堆文件：类型（「类型」一列）与说明（「来源」一列、一组的页头）。名字另由项目名、会话名、索引文件夹名给。 */
  bucket: {
    folderType: 'Index folder',
    folderDesc: 'Read-only; the files stay where they are',
    /** 视频进了回收站或不在了：它的文件堆在一起，名字写是谁的文件。 */
    videoName: (name: string) => `Files from “${name}”`,
    videoType: 'Video files',
    videoTrashed: 'The video is in the Trash',
    videoGone: 'The video is no longer in Space',
    projectType: 'Project files',
    projectDesc: "Files in this project that aren't in a video",
    conversationType: 'Session files',
    conversationDesc: "Made in a session that isn't in a project",
    noneName: 'Not in a project',
    noneType: 'Unsorted',
    noneDesc: "Files that aren't in a project or a session",
  },
  videos: (n: number) => (n === 1 ? '1 video' : `${n} videos`),
  shorts: (n: number) => (n === 1 ? '1 short' : `${n} shorts`),
  files: (n: number) => (n === 1 ? '1 file' : `${n} files`),
  /** 几样东西连成一句：「2 shorts, 6 files」。 */
  list: (parts: readonly string[]) => parts.join(', '),
  noFiles: 'No files',
  /** 组的明细里短视频那一项：「Shorts 2 · Exports 2」。 */
  shortsKind: (n: number) => `Shorts ${n}`,
  /** 为什么不能移入回收站（产品设计 §4.9）。 */
  block: {
    readOnly: 'Files in an index folder are read-only',
    generating: 'Still generating',
    placeholder: 'It failed and can only be cleared',
  },
};
export type SpaceGroupsMessages = typeof en;
export const M = defineMessages(en, { 'zh-Hans': zhHans, 'zh-Hant': zhHant, ja, ko, es, fr, de, nl, 'pt-BR': ptBR, it, ru, pl, tr, vi });
