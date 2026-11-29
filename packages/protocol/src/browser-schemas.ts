import { z } from 'zod';
import { BROWSER_BARRIERS, BROWSER_ERROR_CODES, BROWSER_HOST_OPS, type BrowserBarrier, type BrowserErrorCode, type BrowserHostOp } from './browser.ts';

/** `browserHost.*` 与 `browser.*` 的入站校验（内置浏览器设计 §3、§4），由 `schemas.ts` 并进方法表。 */

const id = z.string().min(1).max(200);
const tabId = z.string().regex(/^web_[A-Za-z0-9_-]{1,60}$/);
const barrier = z.enum(BROWSER_BARRIERS as [BrowserBarrier, ...BrowserBarrier[]]);

export const browserTabStateSchema = z
  .object({
    tab: tabId,
    url: z.string().max(8192),
    title: z.string().max(2000),
    owner: z.union([z.literal('user'), z.object({ agent: id }).strict()]),
    loading: z.boolean(),
    shown: z.boolean(),
    touched: z.boolean(),
    barrier: barrier.optional(),
    ephemeral: z.boolean().optional(),
  })
  .strict();

const hostError = z
  .object({
    code: z.enum(BROWSER_ERROR_CODES as [BrowserErrorCode, ...BrowserErrorCode[]]),
    message: z.string().max(4000),
  })
  .strict();

const report = z.discriminatedUnion('type', [
  z.object({ type: z.literal('tab'), tab: browserTabStateSchema }).strict(),
  z.object({ type: z.literal('tab.removed'), tab: tabId }).strict(),
]);

export const BROWSER_PARAM_SCHEMAS = {
  'browserHost.attach': z
    .object({
      capabilities: z
        .object({ ops: z.array(z.enum(BROWSER_HOST_OPS as [BrowserHostOp, ...BrowserHostOp[]])).max(32), windowless: z.boolean().optional() })
        .strict(),
      tabs: z.array(browserTabStateSchema).max(500),
    })
    .strict(),
  // 结果的形状按请求的种类在 `BrowserService` 里查（`HOST_RESULT_SCHEMAS`）；这里只限外形。正文与截图可能很大，帧的上限兜底。
  'browserHost.respond': z
    .object({ id, result: z.unknown().optional(), error: hostError.optional() })
    .strict()
    .refine((p) => (p.result === undefined) !== (p.error === undefined), { message: 'Give exactly one of result and error' }),
  'browserHost.report': z.object({ events: z.array(report).min(1).max(500) }).strict(),
  'browser.tabs': z.object({}).strict(),
  'browser.share': z.object({ tab: tabId, conversationId: id }).strict(),
  'browser.revoke': z.object({ tab: tabId, conversationId: id }).strict(),
  'browser.takeover': z.object({ tab: tabId }).strict(),
  'browser.handback': z.object({ tab: tabId }).strict(),
};

/** 宿主回答的结果按请求种类的校验：宿主是本机的桌面主进程，但结果会进模型的上下文与磁盘，形状不对就当宿主出错。 */
export const BROWSER_HOST_RESULT_SCHEMAS: { [O in BrowserHostOp]: z.ZodType } = {
  open: z.object({ tab: browserTabStateSchema, barrier: barrier.optional() }).strict(),
  read: z
    .object({
      url: z.string().max(8192),
      title: z.string().max(2000),
      text: z.string().max(10_000_000),
      format: z.literal('markdown').optional(),
      partial: z.boolean().optional(),
      barrier: barrier.optional(),
    })
    .strict(),
  snapshot: z
    .object({
      url: z.string().max(8192),
      title: z.string().max(2000),
      text: z.string().max(1_000_000),
      truncated: z.boolean(),
      barrier: barrier.optional(),
    })
    .strict(),
  screenshot: z
    .object({
      data: z.string().max(40_000_000),
      width: z.number().int().positive().max(10_000),
      height: z.number().int().positive().max(100_000),
    })
    .strict(),
  close: z.object({}).strict(),
  facts: z
    .object({
      url: z.string().max(8192),
      facts: z
        .object({
          role: z.string().max(100),
          name: z.string().max(200),
          tag: z.string().max(50),
          type: z.string().max(50).optional(),
          href: z.string().max(8192).optional(),
          inForm: z.boolean(),
          submits: z.boolean(),
          editable: z.boolean(),
          sensitive: z.boolean(),
          disabled: z.boolean(),
          search: z.boolean().optional(),
          expandable: z.boolean().optional(),
          form: z
            .array(z.object({ name: z.string().max(200), value: z.string().max(200), sensitive: z.boolean() }).strict())
            .max(20)
            .optional(),
        })
        .strict()
        .nullable(),
    })
    .strict(),
  act: z
    .object({
      url: z.string().max(8192),
      title: z.string().max(2000),
      dialogs: z
        .array(
          z
            .object({
              type: z.enum(['alert', 'confirm', 'prompt', 'beforeunload']),
              message: z.string().max(500),
              handled: z.enum(['accepted', 'dismissed']),
            })
            .strict(),
        )
        .max(20)
        .optional(),
      popups: z.array(z.string().max(8192)).max(5).optional(),
      downloads: z
        .array(
          z
            .object({
              filename: z.string().min(1).max(255),
              url: z.string().max(8192),
              bytes: z.number().int().nonnegative().optional(),
              path: z.string().max(4096).optional(),
              error: z.enum(['too-large', 'timeout', 'failed']).optional(),
            })
            .strict(),
        )
        .max(3)
        .optional(),
      barrier: barrier.optional(),
    })
    .strict(),
};
