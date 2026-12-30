// MOSS（platform.moss.cn）的音色克隆：注册一个私有音色（架构设计 §5.9、§6.4）。2026-12-30 读过的文档：
//   https://platform.moss.cn/en/docs/reference/voices-create
//   https://platform.moss.cn/en/docs/scenarios/voice-clone
// 文档确认的：`POST {base}/audio/voices`，Bearer，multipart/form-data：`audio_sample`（必填；wav、mp3、m4a、flac，至多 10 MB、
// 30 秒）与 `name`（可选）；响应 `{ id, object: 'audio.voice', name, created_at }`，`id` 就是合成用的 `voice_id`。没有写最短时长，
// 也不要授权声明录音。
// 没有删除音色的接口：文档没有，用真密钥请求 `DELETE {base}/audio/voices/{id}` 与请求一个不存在的路由回的是同一个 404
// （2026-12-30）。所以这个适配器没有 `deleteVoiceClone`，不要的克隆由用户到 MOSS 平台上删。
import fs from 'node:fs/promises';
import { ProviderFailure } from '@baocut/models';
import { ProvidersHttp as PH } from '@baocut/protocol/messages/providers';
import { voiceCloneTimeoutMs, type VoiceCloneAdapter, type VoiceCloneRequest } from '../adapter.ts';
import { trimWavHead } from '../audio/wav-trim.ts';
import { providerFetch } from '../http/provider-fetch.ts';
import { authOf, httpOptions } from '../openai/openai-transcription.ts';
import { MOSS_LABEL, classifyMoss } from './moss-speech.ts';

/** 参考录音的时长（秒）：上限照文档；文档没有写下限，取 1（太短时由接口自己拒绝）。 */
export const MOSS_CLONE_SOURCE_SECONDS = { min: 1, max: 30 } as const;

export class MossVoiceCloneAdapter implements VoiceCloneAdapter {
  readonly version = 'baocut-providers/moss-voices@1';
  readonly sourceSeconds = MOSS_CLONE_SOURCE_SECONDS;

  async createVoiceClone(request: VoiceCloneRequest): Promise<{ voiceId: string }> {
    const { config } = request;
    const sample = trimWavHead(await fs.readFile(request.file), this.sourceSeconds.max).bytes;
    const response = await providerFetch(
      // 上传只发一次：5xx 之后重发可能在账号里多建一个音色，而多出来的只能由用户自己去删。
      httpOptions(MOSS_LABEL, config, { ...request.http, attempts: 1 }),
      {
        method: 'POST',
        url: `${config.baseUrl}/audio/voices`,
        auth: authOf(config),
        body: () => {
          const form = new FormData();
          form.append('name', request.name);
          form.append('audio_sample', new Blob([new Uint8Array(sample)], { type: request.mediaType }), request.fileName);
          return form;
        },
        timeoutMs: voiceCloneTimeoutMs(request.http),
        signal: request.signal,
        classify: classifyMoss,
      },
    );
    let body: { id?: unknown } | null = null;
    try {
      body = response.json<{ id?: unknown } | null>();
    } catch {
      body = null;
    }
    if (typeof body?.id !== 'string' || !body.id) {
      throw new ProviderFailure('protocol', PH.cloneNoVoiceId({ label: MOSS_LABEL }).text);
    }
    return { voiceId: body.id };
  }
}
