import { defineCatalog } from '../../message-ref.ts';
import { zhHans } from './music-bundles.zh-Hans.ts';
import { zhHant } from './music-bundles.zh-Hant.ts';
import { ja } from './music-bundles.ja.ts';
import { ko } from './music-bundles.ko.ts';
import { es } from './music-bundles.es.ts';
import { fr } from './music-bundles.fr.ts';
import { de } from './music-bundles.de.ts';
import { nl } from './music-bundles.nl.ts';
import { ptBR } from './music-bundles.pt-BR.ts';
import { it } from './music-bundles.it.ts';
import { ru } from './music-bundles.ru.ts';
import { pl } from './music-bundles.pl.ts';
import { tr } from './music-bundles.tr.ts';
import { vi } from './music-bundles.vi.ts';

/** `packages/models/src/music-bundles.ts` 给人看的文字：音乐生成模型包的许可摘要（模型名、许可证名、厂商名不翻译）。 */
const en = {
  yue2License: 'CC BY-NC 4.0: non-commercial use only, with attribution to the YuE authors; the GGUF conversion keeps the same license',
  yue2InstrumentalLicense: 'CC BY-NC 4.0: non-commercial use only; the instrumental adapter is derived from YuE2 and keeps the same license',
  aceMusicLicense: 'Use means you accept the community license and acceptable use policy. Attribution is required. See §4 for annual revenue above US$500,000 and music generation services.',
  groovaLicense: 'Non-commercial academic research only. No commercial use, no production use and no music generation service for others; generated music may not be used to train other AI models',
};

export type ModelsMusicBundlesMessages = typeof en;

export const ModelsMusicBundles = defineCatalog('modelsMusicBundles', en, { 'zh-Hans': zhHans, 'zh-Hant': zhHant, ja, ko, es, fr, de, nl, 'pt-BR': ptBR, it, ru, pl, tr, vi });
