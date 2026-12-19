import type { Id } from './domain.ts';

export const BAOCUT_URL_SCHEME = 'baocut';
const PREFIX = `${BAOCUT_URL_SCHEME}://sessions/`;
const SESSION_ID = /^[A-Za-z0-9_-]{1,128}$/;

/** Only the BaoCut conversation ID travels in the link, including for imported sessions. */
export function sessionDeepLink(conversationId: Id): string {
  if (!SESSION_ID.test(conversationId)) throw new Error('Invalid session ID');
  return PREFIX + conversationId;
}

/** Match the original string so URL normalization cannot turn extra path segments into a valid link. */
export function parseSessionDeepLink(value: string): Id | null {
  if (value.slice(0, PREFIX.length).toLowerCase() !== PREFIX) return null;
  const id = value.slice(PREFIX.length);
  return SESSION_ID.test(id) ? id : null;
}
