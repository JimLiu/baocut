import { RequestError } from '@agentclientprotocol/sdk';
import { describe, expect, it } from 'vitest';
import { silentLogger } from '@baocut/harness';
import { acpErrorMessage, acpNdJsonStream, isSessionGone } from './acp-connection.ts';

/** stdout 的分行与错误说明（paseo 154428259 与 e20ea2aaf）。 */

function stdout(chunks: string[]): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  return new ReadableStream({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
      controller.close();
    },
  });
}

async function readAll(stream: ReadableStream<unknown>): Promise<unknown[]> {
  const out: unknown[] = [];
  const reader = stream.getReader();
  while (true) {
    const { value, done } = await reader.read();
    if (done) return out;
    out.push(value);
  }
}

const sink = () => new WritableStream<Uint8Array>();

describe('acpNdJsonStream', () => {
  it('joins lines split across chunks, skips non-JSON and non-object lines, and turns string ids back into numbers', async () => {
    const { readable } = acpNdJsonStream(
      sink(),
      stdout(['{"jsonrpc":"2.0","id":"7","res', 'ult":{}}\nlog line\n[1,2]\n42\n', '{"jsonrpc":"2.0","method":"x"}']),
      silentLogger,
    );
    expect(await readAll(readable)).toEqual([
      { jsonrpc: '2.0', id: 7, result: {} },
      { jsonrpc: '2.0', method: 'x' },
    ]);
  });

  it('stops reading at a line over the limit and reports it once', async () => {
    const overflows: number[] = [];
    const { readable } = acpNdJsonStream(
      sink(),
      stdout(['{"jsonrpc":"2.0","method":"a"}\n', `{"jsonrpc":"2.0","method":"${'x'.repeat(40)}`, '"}\n{"jsonrpc":"2.0","method":"b"}\n']),
      silentLogger,
      { maxLineChars: 32, onOverflow: (chars) => overflows.push(chars) },
    );
    expect(await readAll(readable)).toEqual([{ jsonrpc: '2.0', method: 'a' }]);
    expect(overflows).toHaveLength(1);
  });
});

describe('isSessionGone', () => {
  const id = '01990000-0000-4000-8000-000000000001';

  it.each([
    [{ code: -32002, message: `Session not found: ${id}` }],
    [{ code: -32002, message: 'Resource not found', data: { uri: id } }],
    [{ code: -32602, message: 'Invalid params', data: { message: `Session "${id}" not found` } }],
    [{ code: -32603, message: 'Internal error', data: { details: `Invalid session identifier "${id}"` } }],
    [{ code: -32603, message: `No such session: ${id}` }],
  ])('原会话不在了：%j', (error) => {
    expect(isSessionGone(error)).toBe(true);
  });

  it.each([
    [{ code: -32603, message: `Failed to read session ${id}; retry, or load it with session/load` }],
    [{ code: -32603, message: 'Session load failed: model fake-pro not found' }],
    [{ code: -32000, message: 'Authentication required' }],
    [new Error('session/load timed out')],
  ])('说不清的当它还在：%j', (error) => {
    expect(isSessionGone(error)).toBe(false);
  });
});

describe('acpErrorMessage', () => {
  it('keeps a plain-string error.data as the detail', () => {
    expect(acpErrorMessage(new RequestError(-32603, 'Internal error', 'model grok-9 is not available'))).toBe(
      'Internal error: model grok-9 is not available',
    );
    expect(acpErrorMessage(new RequestError(-32603, 'Internal error', { details: 'quota exceeded' }))).toBe('Internal error: quota exceeded');
    expect(acpErrorMessage(new RequestError(-32603, 'Internal error', '  '))).toBe('Internal error');
  });
});
