/**
 * 用量估算的价目表（架构设计 §6.10）：按 `providerId/modelId` 给出标价，只在读用量（`models.usage`）时估算用，
 * 不写进账本，也不参与预算准入（预算读模型描述的 `ModelPrice`，§7.8；两份暂时分开）。
 *
 * 金额是十进制字符串（与 `Money` 相同，最多 6 位小数），币种原样，不换算。每个单价在注释里写明官方价目页与查阅日期；
 * 拿不准的不填——没有单价的模型估算不出，计入「未知」。
 */

export interface ModelUnitPrice {
  currency: 'USD' | 'CNY';
  /** 每百万输入 token（不含缓存命中的部分）。 */
  inputPerMTok?: string;
  /** 每百万输出 token。 */
  outputPerMTok?: string;
  /** 每百万缓存命中的输入 token；不给时这部分按 `inputPerMTok` 算。 */
  cachedPerMTok?: string;
  /** 每分钟音频（转写）。 */
  audioPerMinute?: string;
  /** 每千字符（语音合成，按 Unicode 码点）。 */
  per1kChars?: string;
  /** 每张图。 */
  perImage?: string;
}

function usd(inputPerMTok: string, outputPerMTok: string, cachedPerMTok?: string): ModelUnitPrice {
  return { currency: 'USD', inputPerMTok, outputPerMTok, ...(cachedPerMTok ? { cachedPerMTok } : {}) };
}

function cny(inputPerMTok: string, outputPerMTok: string, cachedPerMTok: string): ModelUnitPrice {
  return { currency: 'CNY', inputPerMTok, outputPerMTok, cachedPerMTok };
}

/**
 * 以下都查阅于 2026-12-27。有意不填的几类：
 * - 按单次请求的提示长度分档的（OpenAI GPT-6.x、claude-haiku-5-5、grok-4.7）：一条用量会合并多次请求，分不清落在哪一档；
 * - 两个地区价格不同或没核实到的（GLM、MiniMax、Qwen；Kimi），以及按时段或限期打折的（DeepSeek、gemini-3.8-flash、gemini-3.6-flash）。
 */
export const MODEL_PRICES: Readonly<Record<string, ModelUnitPrice>> = {
  // https://platform.claude.com/docs/en/about-claude/pricing
  'anthropic/claude-sonnet-5-6': usd('2', '10', '0.1'),
  'anthropic/claude-opus-5-6': usd('4', '20', '0.2'),
  'anthropic/claude-fable-5-2': usd('8', '40', '0.2'),
  'anthropic/claude-sonnet-5-5': usd('2', '10', '0.1'),
  'anthropic/claude-opus-5-5': usd('4', '20', '0.2'),
  'anthropic/claude-fable-5-1': usd('10', '50', '0.25'),
  'anthropic/claude-haiku-4-5': usd('1', '5', '0.1'),
  // https://developers.openai.com/api/docs/pricing
  'openai/whisper-1': { currency: 'USD', audioPerMinute: '0.006' },
  'openai/gpt-transcribe': { currency: 'USD', audioPerMinute: '0.0045' },
  'openai/gpt-4o-transcribe': { currency: 'USD', audioPerMinute: '0.006' },
  'openai/gpt-4o-mini-transcribe': { currency: 'USD', audioPerMinute: '0.003' },
  'openai/tts-1': { currency: 'USD', per1kChars: '0.015' },
  'openai/tts-1-hd': { currency: 'USD', per1kChars: '0.03' },
  // https://aistudio.google.com/docs/pricing（标准档，文本输入）
  'google/gemini-4-carbon': usd('4', '20', '0.2'),
  'google/gemini-4-neon': usd('3', '15', '0.15'),
  'google/gemini-4-hydrogen': usd('1.5', '7.5', '0.075'),
  'google/gemini-helium': usd('1.5', '7.5', '0.075'),
  'google/gemini-3.5-flash-lite': usd('0.3', '2.5', '0.03'),
  'google/gemini-3.1-flash-lite': usd('0.25', '1.5', '0.025'),
  // https://mistral.ai/pricing
  'mistral/mistral-large-latest': usd('0.7', '2.1', '0.07'),
  'mistral/mistral-5-flash': usd('0.21', '0.6', '0.025'),
  'mistral/mistral-small-latest': usd('0.15', '0.6'),
  // https://console.groq.com/docs/models
  'groq/openai/gpt-oss-120b': usd('0.33', '0.71'),
  'groq/openai/gpt-oss-20b': usd('0.17', '0.36'),
  // https://docs.volcengine.com/docs/ark/model-pricing?lang=zh（在线推理常规档，非音频输入；只有中国区）
  'volcengine/doubao-seed-2-2-turbo-261215': cny('3', '15', '0.15'),
  'volcengine/doubao-seed-2-1-pro-260915': cny('6', '30', '1.2'),
  'volcengine/doubao-seed-2-1-lite-260915': cny('0.8', '2.7', '0.16'),
  // https://platform.moss.cn/en/pricing（2026-12-30：每万字符 0.20 元）
  'moss/moss-tts-2.0-pro-preview': { currency: 'CNY', per1kChars: '0.02' },
};

export function modelPrice(providerId: string, modelId: string): ModelUnitPrice | null {
  return MODEL_PRICES[`${providerId}/${modelId}`] ?? null;
}
