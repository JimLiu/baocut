import type { FrozenLibraryEntry, Id, LibraryEntry, LibraryFile, Localized } from '@baocut/protocol';
import { libraryError } from './library-errors.ts';
import { RuntimeStorageLibrary as SL } from '@baocut/protocol/messages/runtime-storage';

/** 合成请求里指向音色库的写法：`library:<条目 ID>`。 */
export const LIBRARY_VOICE_PREFIX = 'library:';

export function parseLibraryVoice(voice: string | undefined): Id | null {
  return voice?.startsWith(LIBRARY_VOICE_PREFIX) ? voice.slice(LIBRARY_VOICE_PREFIX.length) : null;
}

/**
 * 出站授权（架构设计 §5.9、§12.5）：把这段声音上传给供应商（克隆）之前必须调用。没有授权声明时拒绝，
 * `conflict` + `VOICE_CONSENT_REQUIRED`：由用户在音色里补上声明后再试，不换一种办法绕过。
 */
export function assertVoiceUploadAllowed(voice: LibraryEntry<'voices'>, providerId: string): void {
  const { consent } = voice.content;
  if (consent.declared && consent.declaredAt) return;
  throw libraryError(
    'VOICE_CONSENT_REQUIRED',
    'conflict',
    SL.voiceConsentRequired({ name: voice.content.name, provider: providerId }),
    { library: 'voices', id: voice.id, providerId },
  );
}

/**
 * 要求说话人本人念授权声明的 Provider（`ProviderCapability.voiceClone.requiresConsentClip`）：克隆前音色必须带授权声明录音，
 * 没有时 `conflict` + `VOICE_CONSENT_CLIP_REQUIRED`：先在音色库里录授权声明再试。
 */
export function assertVoiceConsentClip(voice: LibraryEntry<'voices'>, providerId: string): void {
  if (voice.content.consentClip) return;
  throw libraryError(
    'VOICE_CONSENT_CLIP_REQUIRED',
    'conflict',
    SL.voiceConsentClipRequired({ name: voice.content.name, provider: providerId }),
    { library: 'voices', id: voice.id, providerId },
  );
}

/**
 * 音色的参考录音。只填了音色 ID 的音色（`origin: 'linked'`）没有：要用录音的地方（本机合成、上传克隆、导出音色包）以
 * `conflict` + `VOICE_REFERENCE_REQUIRED` 拒绝，`message` 说清这里为什么用不了。
 */
export function requireVoiceReference(voice: LibraryEntry<'voices'>, message: Localized): LibraryFile {
  const { reference } = voice.content;
  if (reference) return reference;
  throw libraryError('VOICE_REFERENCE_REQUIRED', 'conflict', message, { library: 'voices', id: voice.id, reason: 'no-recording' });
}

/** 使用用户填的音色 ID 之前：本人声明与克隆一样要求，没有时 `conflict` + `VOICE_CONSENT_REQUIRED`。 */
export function assertVoiceLinkAllowed(voice: Pick<LibraryEntry<'voices'>, 'id' | 'content'>, providerId: string): void {
  const { consent } = voice.content;
  if (consent.declared && consent.declaredAt) return;
  throw voiceLinkConsentRequired(voice.content.name, providerId, voice.id);
}

export function voiceLinkConsentRequired(name: string, providerId: string, id?: Id): Error {
  return libraryError('VOICE_CONSENT_REQUIRED', 'conflict', SL.voiceLinkConsentRequired({ name, provider: providerId }), {
    library: 'voices',
    ...(id !== undefined ? { id } : {}),
    providerId,
  });
}

/**
 * `library:<id>` 在一个 Provider 上的音色：用户填了那边的音色 ID（`links`）就用它，否则用有效克隆。都没有、或克隆已过期
 * （参考录音变了、条目删了）时拒绝，`conflict` + `VOICE_CLONE_REQUIRED`（`details.reason`：`missing`、`stale`，没有录音可以
 * 克隆时 `no-recording`）：先创建克隆或填上 ID 再合成。
 */
export function resolveVoiceClone(voice: LibraryEntry<'voices'>, providerId: string): { voiceId: string; entry: FrozenLibraryEntry } {
  const entry: FrozenLibraryEntry = { library: 'voices', id: voice.id, version: voice.version, contentHash: voice.contentHash };
  // 撤回了授权声明的声音，填的 ID 与已有的克隆都不再使用。
  const link = voice.links?.[providerId];
  if (link) {
    assertVoiceLinkAllowed(voice, providerId);
    return { voiceId: link.voiceId, entry };
  }
  const { reference } = voice.content;
  if (!reference) {
    throw libraryError('VOICE_CLONE_REQUIRED', 'conflict', SL.voiceLinkMissing({ name: voice.content.name, provider: providerId }), {
      library: 'voices',
      id: voice.id,
      providerId,
      reason: 'no-recording',
    });
  }
  assertVoiceUploadAllowed(voice, providerId);
  const clone = voice.clones?.[providerId];
  if (clone && clone.state === 'valid' && clone.referenceHash === reference.sha256) return { voiceId: clone.voiceId, entry };
  const reason = clone ? 'stale' : 'missing';
  throw libraryError(
    'VOICE_CLONE_REQUIRED',
    'conflict',
    clone
      ? SL.voiceCloneStale({ name: voice.content.name, provider: providerId })
      : SL.voiceCloneMissing({ name: voice.content.name, provider: providerId }),
    { library: 'voices', id: voice.id, providerId, reason },
  );
}
