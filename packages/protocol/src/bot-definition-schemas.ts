import { z } from 'zod';
import { BOT_ACCEPTS, BOT_DEFINITION_ID_PATTERN, BOT_DEFINITION_STARTERS, BOT_NEEDS, type BotDefinitionManifest, type BotDefinitionTranslation } from './bot-definitions.ts';
import { BOT_LIMITS, CHANNEL_COLORS, CHANNEL_ICONS } from './bot.ts';

/** 内置 bot 的清单与译文（docs/design/bots §6.2）的校验。未知字段一律拒绝，所以清单里写不进 Agent、模型或强度。 */

const text = (max: number) =>
  z
    .string()
    .min(1)
    .max(max)
    .refine((s) => s === s.trim(), { error: 'has leading or trailing space' });

const SUMMARY_MAX = 200;
const STARTER_MAX = 200;
const starters = z.array(text(STARTER_MAX)).max(BOT_DEFINITION_STARTERS);
const unique = (values: readonly string[]): boolean => new Set(values).size === values.length;

const definitionId = z.string().min(1).max(60).regex(BOT_DEFINITION_ID_PATTERN);

export const botDefinitionManifestSchema = z
  .object({
    schema: z.literal(1),
    id: definitionId,
    version: z.string().regex(/^\d+\.\d+\.\d+$/),
    language: z.string().max(35).regex(/^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/),
    order: z.number().int().min(0).max(100_000),
    default: z.literal(true).optional(),
    enabledByDefault: z.literal(true).optional(),
    name: text(BOT_LIMITS.channelName),
    summary: text(SUMMARY_MAX),
    icon: z.enum(CHANNEL_ICONS).optional(),
    color: z.enum(CHANNEL_COLORS).optional(),
    accepts: z.array(z.enum(BOT_ACCEPTS)).min(1).refine(unique, { error: 'has duplicates' }),
    starters,
    skills: z.array(z.string().min(1).max(100).regex(BOT_DEFINITION_ID_PATTERN)).max(20).refine(unique, { error: 'has duplicates' }),
    needs: z.array(z.enum(BOT_NEEDS)).refine(unique, { error: 'has duplicates' }),
    asksOutputLanguage: z.boolean(),
  })
  .strict()
  .refine((m) => !(m.default && m.enabledByDefault), { error: 'the default bot is always on: leave out enabledByDefault', path: ['enabledByDefault'] });

export const botDefinitionTranslationSchema = z
  .object({ name: text(BOT_LIMITS.channelName), summary: text(SUMMARY_MAX), starters })
  .strict();

export type BotDefinitionParseResult<T> = { ok: true; value: T } | { ok: false; message: string };

function parsed<T>(result: ReturnType<z.ZodType['safeParse']>): BotDefinitionParseResult<T> {
  if (result.success) return { ok: true, value: result.data as T };
  const issue = result.error.issues[0]!;
  const at = issue.path.join('.');
  return { ok: false, message: at ? `${at}: ${issue.message}` : issue.message };
}

export function parseBotDefinitionManifest(value: unknown): BotDefinitionParseResult<BotDefinitionManifest> {
  return parsed(botDefinitionManifestSchema.safeParse(value));
}

/** `count` 是原文起手提示的条数：译文要一样多。 */
export function parseBotDefinitionTranslation(value: unknown, count: number): BotDefinitionParseResult<BotDefinitionTranslation> {
  const result = parsed<BotDefinitionTranslation>(botDefinitionTranslationSchema.safeParse(value));
  if (result.ok && result.value.starters.length !== count) return { ok: false, message: `starters: expected ${count} entries` };
  return result;
}
