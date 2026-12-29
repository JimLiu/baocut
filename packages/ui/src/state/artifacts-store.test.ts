import { describe, expect, it, vi } from 'vitest';
import type { ArtifactOpenResult } from '@baocut/protocol';
import { artifactsFeed, onShellMessage, rememberPreopened, takePreopened } from './artifacts-store.ts';

const URL_A = 'open-artifacts://artifact/aaaaaaaaaaaaaaaaaaaaa1';
const URL_B = 'open-artifacts://artifact/bbbbbbbbbbbbbbbbbbbbb2';

function open(url: string, view: string): ArtifactOpenResult {
  return { url, title: '', type: 'docs', viewUrl: 'http://127.0.0.1:1/a', embedUrl: 'http://127.0.0.1:1/v', view, connection: 'C1', owner: null };
}

describe('preopened artifact pages', () => {
  it('gives a page once', () => {
    rememberPreopened(open(URL_A, 'v1'));
    expect(takePreopened(URL_A)?.view).toBe('v1');
    expect(takePreopened(URL_A)).toBeNull();
  });

  it('forgets a page whose view ended before a tab took it, and keeps the others', () => {
    rememberPreopened(open(URL_A, 'v1'));
    rememberPreopened(open(URL_B, 'v2'));
    artifactsFeed.event({ type: 'artifacts.shell', view: 'v1', message: { openArtifacts: 'view_ended' } });
    expect(takePreopened(URL_A)).toBeNull();
    expect(takePreopened(URL_B)?.view).toBe('v2');
  });

  it('keeps a page on other messages, and still hands every message to the tab', () => {
    const listener = vi.fn();
    const stop = onShellMessage('v1', listener);
    rememberPreopened(open(URL_A, 'v1'));
    artifactsFeed.event({ type: 'artifacts.shell', view: 'v1', message: { openArtifacts: 'place' } });
    artifactsFeed.event({ type: 'artifacts.shell', view: 'v1', message: null });
    stop();
    expect(listener).toHaveBeenCalledTimes(2);
    expect(takePreopened(URL_A)?.view).toBe('v1');
  });
});
