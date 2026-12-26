// 语音合成的结果只给下载地址的供应商（火山方舟 Seed Audio、阿里云百炼 Qwen-Audio-TTS）共用的取回。
import { ProviderFailure } from '@baocut/models';
import { ProvidersHttp as PH } from '@baocut/protocol/messages/providers';
import { generationTimeoutMs, type SpeechRequest } from '../adapter.ts';
import { providerFetch, type ProviderHttpOptions } from './provider-fetch.ts';

/** 按同一套请求规矩把结果 GET 回来。与接口同源才带密钥（供应商给的一般是对象存储的签名地址，不带）。 */
export async function downloadSpeechAudio(
  url: string,
  request: SpeechRequest,
  options: ProviderHttpOptions,
  auth: { header: string; value: string } | null,
): Promise<Buffer> {
  const { label } = options;
  let target: URL | null = null;
  try {
    target = new URL(url);
  } catch {
    target = null;
  }
  if (!target || (target.protocol !== 'https:' && target.protocol !== 'http:')) {
    throw new ProviderFailure('protocol', PH.badAudioUrl({ label }).text);
  }
  const response = await providerFetch(options, {
    method: 'GET',
    url: target.href,
    auth: target.origin === new URL(request.config.baseUrl).origin ? auth : null,
    timeoutMs: generationTimeoutMs(request.http),
    signal: request.signal,
  });
  const type = response.contentType?.split(';')[0]!.trim().toLowerCase() ?? '';
  if (type.startsWith('text/') || type.includes('json') || type.includes('xml')) {
    throw new ProviderFailure('protocol', PH.audioUrlNotAudio({ label, type }).text);
  }
  if (response.bytes.length === 0) throw new ProviderFailure('protocol', PH.emptyAudio({ label }).text);
  return response.bytes;
}
