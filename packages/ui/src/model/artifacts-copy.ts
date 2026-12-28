import { templateNameIn } from '@openartifactsai/protocol';
import { defineMessages, getLocale, type ArtifactRelaySource, type ArtifactTemplate } from '@baocut/protocol';
import { zhHans } from './artifacts-copy.zh-Hans.ts';
import { zhHant } from './artifacts-copy.zh-Hant.ts';
import { ja } from './artifacts-copy.ja.ts';
import { ko } from './artifacts-copy.ko.ts';
import { es } from './artifacts-copy.es.ts';
import { fr } from './artifacts-copy.fr.ts';
import { de } from './artifacts-copy.de.ts';
import { nl } from './artifacts-copy.nl.ts';
import { ptBR } from './artifacts-copy.pt-BR.ts';
import { it } from './artifacts-copy.it.ts';
import { ru } from './artifacts-copy.ru.ts';
import { pl } from './artifacts-copy.pl.ts';
import { tr } from './artifacts-copy.tr.ts';
import { vi } from './artifacts-copy.vi.ts';

/**
 * Open Artifacts 作品在界面上的文案（docs/design/artifacts §5）：作品标签、产物卡片上的种类，与打不开时的说明。
 * 「作品」是 Open Artifacts 的 artifact，与 Job 的产物不同（术语表「作品」）。英文写在这里，译文在 `artifacts-copy.zh-Hans.ts` 等。
 */
const en = {
  kind: 'Artifact',
  opening: 'Opening artifact…',
  unavailable: 'Artifacts aren’t available right now.',
  openFailed: 'Couldn’t open this artifact.',
  retry: 'Try again',
  openInBrowser: 'Open in browser',
  // 页面和 daemon 的连接断过（页面自己不会接回来）；不能替用户换页面时说一声，给「重新载入」。
  stale: 'This page lost its connection to Open Artifacts. Changes you made since then may not be saved. Copy anything you want to keep before you reload.',
  reload: 'Reload',
  // 网页端：别的电脑上打开的 BaoCut，作品页面的地址是 BaoCut 那台电脑的本机地址，打不开。
  remote: 'This page is taking a while. Artifacts only open on the computer that runs BaoCut.',
  // 从分叉出来的会话里打开：评论回到做它的那条会话。
  commentsGoTo: (p: { title: string }) => `Comments you send from this page go to “${p.title}”.`,
  openSession: 'Open session',
  // 会话里由作品页面引起的那几轮，头上一行说明来由。
  from: {
    comment: (p: { title: string }) => `Comment on “${p.title}”`,
    request: (p: { title: string }) => `Request from “${p.title}”`,
    task: (p: { title: string }) => `Update from “${p.title}”`,
    page: 'Comment on an artifact',
  },
  types: {
    slides: 'Slides',
    docs: 'Doc',
    design: 'Design',
    designSystem: 'Design system',
    sheets: 'Sheet',
    data: 'Data',
    whiteboard: 'Whiteboard',
    page: 'Web page',
    // 不再新建（视频与动画由 BaoCut 自己做），以前做的作品还要显示名字。
    motion: 'Animation',
  },
};
export type ArtifactsMessages = typeof en;
export const ARTIFACTS = defineMessages(en, { 'zh-Hans': zhHans, 'zh-Hant': zhHant, ja, ko, es, fr, de, nl, 'pt-BR': ptBR, it, ru, pl, tr, vi });

/** 卡片上的种类：用模板做的写模板的名字（播客精华与文稿），由模板自己带着各种语言的；没用模板、模板没有名字的写作品类型。 */
export function artifactKindLabel(artifact: { type: string; template?: ArtifactTemplate }): string {
  // 没有名字时 `templateNameIn` 退回 id：那是给程序看的，不显示。
  const name = artifact.template && templateNameIn({ ...artifact.template, slug: '' }, getLocale());
  return name || artifactTypeLabel(artifact.type);
}

/** 会话里由作品页面引起的一轮的来由。旧条目没记是哪份作品，或那份作品还没有标题时，用笼统的说法。 */
export function artifactSourceLabel(source: ArtifactRelaySource | undefined): string {
  return source?.title ? ARTIFACTS.from[source.reason]({ title: source.title }) : ARTIFACTS.from.page;
}

/** 作品类型的名字：Open Artifacts 自带的那几种有译名，别的（自装的类型）没有，退回「作品」。 */
export function artifactTypeLabel(type: string): string {
  const types = ARTIFACTS.types as Record<string, string>;
  const key = type === 'design-system' ? 'designSystem' : type;
  return (Object.hasOwn(types, key) ? types[key] : undefined) ?? ARTIFACTS.kind;
}
