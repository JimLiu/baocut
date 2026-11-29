import { defineCatalog } from '../../message-ref.ts';
import { zhHans } from './upscale-bundles.zh-Hans.ts';
import { zhHant } from './upscale-bundles.zh-Hant.ts';
import { ja } from './upscale-bundles.ja.ts';
import { ko } from './upscale-bundles.ko.ts';
import { es } from './upscale-bundles.es.ts';
import { fr } from './upscale-bundles.fr.ts';
import { de } from './upscale-bundles.de.ts';
import { nl } from './upscale-bundles.nl.ts';
import { ptBR } from './upscale-bundles.pt-BR.ts';
import { it } from './upscale-bundles.it.ts';
import { ru } from './upscale-bundles.ru.ts';
import { pl } from './upscale-bundles.pl.ts';
import { tr } from './upscale-bundles.tr.ts';
import { vi } from './upscale-bundles.vi.ts';

/** `packages/models/src/upscale-bundles.ts` 给人看的文字：图片放大模型包的许可摘要（模型名、许可证名不翻译）。 */
const en = {
  kandinskySrLicense: 'MIT: commercial use allowed; the VAE comes from FLUX.1-schnell (Apache 2.0)',
};

export type ModelsUpscaleBundlesMessages = typeof en;

export const ModelsUpscaleBundles = defineCatalog('modelsUpscaleBundles', en, { 'zh-Hans': zhHans, 'zh-Hant': zhHant, ja, ko, es, fr, de, nl, 'pt-BR': ptBR, it, ru, pl, tr, vi });
