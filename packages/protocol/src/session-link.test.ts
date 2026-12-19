import { expect, it } from 'vitest';
import { newId } from './ids.ts';
import { parseSessionDeepLink, sessionDeepLink } from './session-link.ts';

it('round-trips the BaoCut session ID and preserves its case', () => {
  const id = newId('conv');
  expect(sessionDeepLink(id)).toBe(`baocut://sessions/${id}`);
  expect(parseSessionDeepLink(sessionDeepLink(id))).toBe(id);
  expect(parseSessionDeepLink('BAOCUT://Sessions/conv_A-b')).toBe('conv_A-b');
});

it('accepts only one ID, with no credentials, extra paths or parameters', () => {
  for (const url of [
    'https://sessions/conv_1', 'baocut://user@sessions/conv_1', 'baocut://sessions:90/conv_1',
    'baocut://other/conv_1', 'baocut://sessions', 'baocut://sessions/', 'baocut://sessions/../conv_1',
    'baocut://sessions/conv_1/extra', 'baocut://sessions/conv_1?send=1', 'baocut://sessions/conv_1#key=abc',
    'baocut://sessions/a%2Fb', 'baocut://sessions/a\\b', 'baocut://sessions/a\nb', 'baocut://sessions/' + 'a'.repeat(129),
  ]) expect(parseSessionDeepLink(url), url).toBeNull();
  expect(() => sessionDeepLink('')).toThrow();
  expect(() => sessionDeepLink('conv_1?send=1')).toThrow();
});
