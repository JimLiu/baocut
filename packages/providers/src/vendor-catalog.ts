import type { ProviderVendorInfo, TextModelInfo } from '@baocut/protocol';
import { ProvidersConfig as PC } from '@baocut/protocol/messages/providers';

/**
 * 服务商目录里的 OpenAI 兼容文本服务商（架构设计 §6.4 的目录表）：显示名、`kind`、官网、图标、基址（有国际与中国两个基址的
 * 按账号的 `region` 取）与内置模型表。`generateText` 共用兼容适配器；Qwen 另接同步 ASR（`qwen/qwen-adapter.ts`）
 * 与 Qwen-Audio 语音合成（`qwen/qwen-audio-speech.ts`），方舟另接 Seed Audio 语音合成与参考音色（`volcengine/seed-audio.ts`）。
 * 目录里标 P1 的语音、转写与生图只写进 `vendor.planned`，界面据此标「尚未接入」，不作为能力报告。
 *
 * 模型表按各家的官方目录维护，2026-12-27 核对；每家保留少量主力模型，第一个是默认。未逐个核对的限制取保守值：上下文
 * 128K token、单次输出 8192 token；已核对的按模型覆盖。推理强度只声明已核对的档位，适配器按服务商换算；
 * `temperature` 按模型声明，`seed` 不发。费用按 `unknown`。`models.refreshProvider` 取到的列表里没有的
 * 模型会标为不可用，不需要猜错的 ID 继续占着默认值。
 */

export const COMPAT_VENDOR_IDS = [
  'deepseek',
  'moonshot',
  'qwen',
  'zhipu',
  'minimax',
  'volcengine',
  'xai',
  'mistral',
  'groq',
  'openrouter',
  'siliconflow',
  'trustedrouter',
] as const;
export type CompatVendorId = (typeof COMPAT_VENDOR_IDS)[number];

export interface CompatVendor {
  label: string;
  vendor: ProviderVendorInfo;
  /** 地区 → 基址；第一个是缺省的地区。 */
  regions: Record<string, string>;
  jsonMode: 'json_schema' | 'json_object';
  /** 产品的推理强度 → 服务商的参数值；未指定时原样发送。 */
  effortMap?: Partial<Record<TextModelInfo['efforts'][number], string>>;
  /** 没指定推理强度时并进请求体的字段。 */
  bodyWithoutEffort?: Record<string, unknown>;
  /**
   * 没指定推理强度时下发模型的 `defaultEffort`（模型表里最低的一档）：这些模型缺省用高档或最高档思考，思考又计入
   * `max_tokens`，整页回写会很慢，还可能被思考吃完上限（与 Gemini 相同，§6.4）。没有声明推理强度的模型不受影响。
   */
  sendDefaultEffort?: boolean;
  /** 随文本请求发送的固定请求头。 */
  headers?: Record<string, string>;
  models: TextModelInfo[];
}

function text(modelId: string, label: string, isDefault = false, extra: Partial<TextModelInfo> = {}): TextModelInfo {
  return {
    modelId,
    label,
    ...(isDefault ? { default: true } : {}),
    contextTokens: 128_000,
    maxOutputTokens: 8192,
    efforts: [],
    defaultEffort: null,
    structuredOutput: true,
    acceptsTemperature: true,
    acceptsSeed: false,
    cost: 'unknown',
    ...extra,
  };
}

const GLOBAL_CN = ['global', 'cn'];

const KIMI_K3 = {
  contextTokens: 1_048_576,
  maxOutputTokens: 131_072,
  efforts: ['low', 'medium', 'high'],
  defaultEffort: 'low',
  acceptsTemperature: false,
} satisfies Partial<TextModelInfo>;

const GLM_5 = {
  contextTokens: 1_048_576,
  maxOutputTokens: 131_072,
  efforts: ['low', 'medium', 'high'],
  defaultEffort: 'high',
} satisfies Partial<TextModelInfo>;

const MINIMAX_THINKING = {
  contextTokens: 1_000_000,
  maxOutputTokens: 131_072,
  efforts: ['low', 'medium', 'high'],
  defaultEffort: 'low',
  acceptsTemperature: false,
} satisfies Partial<TextModelInfo>;

export const COMPAT_VENDORS: Record<CompatVendorId, CompatVendor> = {
  deepseek: {
    label: 'DeepSeek',
    vendor: { kind: 'vendor', website: 'https://platform.deepseek.com', icon: 'deepseek' },
    regions: { global: 'https://api.deepseek.com/v1' },
    jsonMode: 'json_object',
    // V4 thinks by default and max_tokens covers reasoning and answer together, so a whole-page rewrite can spend the
    // limit on reasoning and come back as HTTP 200 with empty content. No effort is declared, so thinking is always off.
    bodyWithoutEffort: { thinking: { type: 'disabled' } },
    // V4.1 is the model version; the API id remains deepseek-flash.
    // https://api-docs.deepseek.com/quick_start/pricing/
    models: [text('deepseek-v4-pro', 'DeepSeek V4 Pro', true), text('deepseek-flash', 'DeepSeek V4.1 Flash')],
  },
  moonshot: {
    get label() {
      return PC.vendorKimi().text;
    },
    vendor: { kind: 'vendor', regions: GLOBAL_CN, website: 'https://platform.moonshot.ai', icon: 'moonshot' },
    regions: { global: 'https://api.moonshot.ai/v1', cn: 'https://api.moonshot.cn/v1' },
    jsonMode: 'json_object',
    // K3 models always think (low / high / max, default max) and fix temperature at 1. The output limit is the vendor's
    // default. K2 models closed to new accounts in November 2026 and retire at the end of December.
    // https://platform.kimi.ai/docs/models
    // https://platform.kimi.ai/docs/api/chat
    effortMap: { low: 'low', medium: 'high', high: 'max' },
    sendDefaultEffort: true,
    models: [
      text('kimi-k3.1-pro', 'Kimi K3.1 Pro', true, KIMI_K3),
      text('kimi-k3', 'Kimi K3', false, KIMI_K3),
    ],
  },
  qwen: {
    get label() {
      return PC.vendorQwen().text;
    },
    vendor: {
      kind: 'vendor',
      regions: GLOBAL_CN,
      website: 'https://bailian.console.aliyun.com',
      icon: 'qwen',
      // 百炼的模型多、更新快：内置的之外，用户可以手动添加文本与同步 ASR 模型。
      declarable: ['generateText', 'transcribe'],
    },
    regions: {
      global: 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1',
      cn: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    },
    jsonMode: 'json_object',
    // Qwen4 Max counts thinking in max_tokens and only tells low and high apart (medium means high); the older models
    // count the answer alone, so they keep the conservative limit and the vendor's own thinking default.
    // https://www.alibabacloud.com/help/en/model-studio/qwen-api-via-openai-chat-completions
    sendDefaultEffort: true,
    models: [
      text('qwen4-max', 'Qwen4 Max', true, {
        contextTokens: 1_000_000,
        maxOutputTokens: 131_072,
        efforts: ['low', 'high'],
        defaultEffort: 'low',
      }),
      text('qwen3.8-max', 'Qwen3.8 Max'),
      text('qwen3.8-flash', 'Qwen3.8 Flash'),
      text('qwen3.7-plus', 'Qwen3.7 Plus'),
    ],
  },
  zhipu: {
    get label() {
      return PC.vendorZhipu().text;
    },
    vendor: { kind: 'vendor', regions: GLOBAL_CN, website: 'https://z.ai', icon: 'zhipu' },
    regions: { global: 'https://api.z.ai/api/paas/v4', cn: 'https://open.bigmodel.cn/api/paas/v4' },
    jsonMode: 'json_object',
    // GLM-5.4 and GLM-5.3 / Flash always think. Our low / medium / high map to low / high / max.
    // https://docs.z.ai/guides/llm/glm-5.4
    // https://docs.z.ai/guides/llm/glm-5.3
    // https://docs.z.ai/guides/vlm/glm-5.3-flash
    // https://docs.bigmodel.cn/cn/guide/capabilities/thinking
    effortMap: { low: 'low', medium: 'high', high: 'max' },
    models: [
      text('glm-5.4', 'GLM-5.4', true, GLM_5),
      text('glm-5.3', 'GLM-5.3', false, GLM_5),
      text('glm-5.3-flash', 'GLM-5.3 Flash', false, GLM_5),
    ],
  },
  minimax: {
    label: 'MiniMax',
    vendor: { kind: 'vendor', regions: GLOBAL_CN, website: 'https://platform.minimax.io', icon: 'minimax', planned: ['synthesizeSpeech'] },
    regions: { global: 'https://api.minimax.io/v1', cn: 'https://api.minimaxi.com/v1' },
    jsonMode: 'json_object',
    // M4 and M3.1 Flash always think (default max); M3 thinks too but ignores reasoning_effort. Thinking counts toward
    // max_tokens, so the limits are the vendor's defaults. Temperature is fixed at 1.
    // https://platform.minimax.io/docs/guides/models-intro
    // https://platform.minimax.io/docs/api-reference/text-openai-api
    sendDefaultEffort: true,
    models: [
      text('MiniMax-M4', 'MiniMax M4', true, MINIMAX_THINKING),
      text('MiniMax-M3.1-Flash', 'MiniMax M3.1 Flash', false, MINIMAX_THINKING),
      text('MiniMax-M3', 'MiniMax M3', false, { contextTokens: 1_000_000, maxOutputTokens: 65_536, acceptsTemperature: false }),
      // Retired 2026-11-18. Kept visible for saved selections, rejected before dispatch.
      text('MiniMax-M2.7', 'MiniMax M2.7', false, { available: false, unavailableReason: 'unsupported' }),
    ],
  },
  volcengine: {
    get label() {
      return PC.vendorVolcengine().text;
    },
    vendor: { kind: 'vendor', website: 'https://www.volcengine.com/product/ark', icon: 'volcengine', planned: ['generateImage'] },
    regions: { cn: 'https://ark.cn-beijing.volces.com/api/v3' },
    jsonMode: 'json_object',
    // Ark model ids include hyphenated versions and the release date.
    // For 2.2 Turbo, max_tokens also covers thinking; minimal turns thinking off and medium means high. For 2.1 it covers
    // the answer alone.
    // https://docs.volcengine.com/docs/ark/responses-api-deep-thinking?lang=zh
    sendDefaultEffort: true,
    models: [
      text('doubao-seed-2-1-pro-260915', 'Doubao Seed 2.1 Pro', true, { contextTokens: 1_048_576 }),
      text('doubao-seed-2-2-turbo-261215', 'Doubao Seed 2.2 Turbo', false, {
        contextTokens: 1_048_576,
        maxOutputTokens: 131_072,
        efforts: ['minimal', 'low', 'high'],
        defaultEffort: 'minimal',
      }),
      text('doubao-seed-2-1-lite-260915', 'Doubao Seed 2.1 Lite', false, { contextTokens: 1_048_576 }),
    ],
  },
  xai: {
    get label() {
      return PC.vendorXai().text;
    },
    vendor: { kind: 'vendor', website: 'https://console.x.ai', icon: 'xai', planned: ['generateImage'] },
    regions: { global: 'https://api.x.ai/v1' },
    jsonMode: 'json_schema',
    // https://docs.grok.com/developers/models — no published grok-4.7-mini.
    models: [text('grok-4.7', 'Grok 4.7', true, { contextTokens: 500_000, efforts: ['low', 'medium', 'high'], defaultEffort: 'high' })],
  },
  mistral: {
    label: 'Mistral',
    vendor: { kind: 'vendor', website: 'https://console.mistral.ai', icon: 'mistral' },
    regions: { global: 'https://api.mistral.ai/v1' },
    jsonMode: 'json_schema',
    // mistral-large-latest is Large 4: it thinks by default (high) and answers in chunks. Its output limit isn't published;
    // 65,536 leaves room for thinking. Medium retires 2027-04-30.
    // https://docs.mistral.ai/models/mistral-large-4-0
    sendDefaultEffort: true,
    models: [
      text('mistral-large-latest', 'Mistral Large', true, {
        contextTokens: 1_000_000,
        maxOutputTokens: 65_536,
        efforts: ['low', 'medium', 'high'],
        defaultEffort: 'low',
      }),
      text('mistral-5-flash', 'Mistral 5 Flash', false, { contextTokens: 1_000_000, maxOutputTokens: 65_536 }),
      text('mistral-medium-latest', 'Mistral Medium'),
      text('mistral-small-latest', 'Mistral Small', false, { contextTokens: 256_000 }),
    ],
  },
  groq: {
    label: 'Groq',
    vendor: { kind: 'vendor', website: 'https://console.groq.com', icon: 'groq', planned: ['transcribe'] },
    regions: { global: 'https://api.groq.com/openai/v1' },
    jsonMode: 'json_schema',
    // https://console.groq.com/docs/models — Llama 3.3 is now enterprise-only; GPT-OSS 20B is the fast public option.
    models: [text('openai/gpt-oss-120b', 'GPT-OSS 120B', true), text('openai/gpt-oss-20b', 'GPT-OSS 20B'), text('llama-3.3-70b-versatile', 'Llama 3.3 70B')],
  },
  openrouter: {
    label: 'OpenRouter',
    vendor: { kind: 'relay', website: 'https://openrouter.ai', icon: 'openrouter' },
    regions: { global: 'https://openrouter.ai/api/v1' },
    jsonMode: 'json_schema',
    models: [
      // IDs verified against https://openrouter.ai/api/v1/models on 2026-12-27.
      // Omit sampling overrides for Gemini 4, whose native API ignores custom values.
      text('anthropic/claude-sonnet-5.6', 'Claude Sonnet 5.6', true, { acceptsTemperature: false }),
      text('anthropic/claude-opus-5.6', 'Claude Opus 5.6', false, { acceptsTemperature: false }),
      text('anthropic/claude-fable-5.2', 'Claude Fable 5.2', false, { acceptsTemperature: false }),
      text('openai/gpt-6.2-sol', 'GPT-6.2 Sol', false, { acceptsTemperature: false }),
      text('openai/gpt-6.3-astra', 'GPT-6.3 Astra', false, { acceptsTemperature: false }),
      text('google/gemini-4-hydrogen', 'Gemini 4 Hydrogen', false, { acceptsTemperature: false }),
      text('google/gemini-4-neon', 'Gemini 4 Neon', false, { acceptsTemperature: false }),
      text('google/gemini-4-carbon', 'Gemini 4 Carbon', false, { acceptsTemperature: false }),
      text('google/gemini-helium', 'Gemini Helium', false, { acceptsTemperature: false }),
      text('google/gemini-3.8-flash', 'Gemini 3.8 Flash'),
    ],
  },
  siliconflow: {
    get label() {
      return PC.vendorSiliconflow().text;
    },
    vendor: { kind: 'relay', website: 'https://cloud.siliconflow.cn', icon: 'siliconflow', planned: ['synthesizeSpeech', 'transcribe'] },
    regions: { cn: 'https://api.siliconflow.cn/v1' },
    jsonMode: 'json_object',
    // Full listing requires a key (GET /models returns 401); retain existing IDs until an account refresh confirms changes.
    models: [text('zai-org/GLM-5.3', 'GLM-5.3', true), text('moonshotai/Kimi-K3', 'Kimi K3'), text('Qwen/Qwen3.7-Max', 'Qwen3.7 Max')],
  },
  trustedrouter: {
    label: 'TrustedRouter',
    vendor: {
      kind: 'relay',
      website: 'https://trustedrouter.com/?utm_source=baocut',
      icon: 'trustedrouter',
      // 中转平台的模型多：内置的之外，用户可以手动添加列表里的其他文本模型。
      declarable: ['generateText'],
    },
    regions: { global: 'https://api.trustedrouter.com/v1' },
    jsonMode: 'json_schema',
    headers: { 'X-Title': 'BaoCut' },
    models: [
      // IDs verified against https://api.trustedrouter.com/v1/models (public) on 2026-12-28.
      // Omit sampling overrides for models that ignore or reject custom values.
      text('anthropic/claude-sonnet-5.6', 'Claude Sonnet 5.6', true, { acceptsTemperature: false }),
      text('anthropic/claude-opus-5.6', 'Claude Opus 5.6', false, { acceptsTemperature: false }),
      text('anthropic/claude-fable-5.2', 'Claude Fable 5.2', false, { acceptsTemperature: false }),
      text('openai/gpt-6.2-sol', 'GPT-6.2 Sol', false, { acceptsTemperature: false }),
      text('openai/gpt-6.3-astra', 'GPT-6.3 Astra', false, { acceptsTemperature: false }),
      text('google/gemini-4-hydrogen', 'Gemini 4 Hydrogen', false, { acceptsTemperature: false }),
      text('google/gemini-3.8-flash', 'Gemini 3.8 Flash'),
      text('x-ai/grok-4.7', 'Grok 4.7', false, { contextTokens: 500_000 }),
      text('deepseek/deepseek-v4.1-flash', 'DeepSeek V4.1 Flash', false, { contextTokens: 1_048_576, maxOutputTokens: 65_536 }),
      text('z-ai/glm-5.3', 'GLM-5.3', false, { contextTokens: 1_048_576, maxOutputTokens: 131_072 }),
      text('moonshotai/kimi-k3', 'Kimi K3'),
      text('qwen/qwen3.8-max', 'Qwen3.8 Max', false, { acceptsTemperature: false }),
      text('minimax/minimax-m3', 'MiniMax M3'),
      text('mistralai/mistral-large-4', 'Mistral Large 4', false, { contextTokens: 1_000_000 }),
    ],
  },
};
