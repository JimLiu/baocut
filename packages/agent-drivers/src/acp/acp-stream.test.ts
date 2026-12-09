import { RequestError } from '@agentclientprotocol/sdk';
import { describe, expect, it } from 'vitest';
import { silentLogger } from '@baocut/harness';
import { acpErrorMessage, acpNdJsonStream } from './acp-connection.ts';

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

describe('acpErrorMessage', () => {
  it('keeps a plain-string error.data as the detail', () => {
    expect(acpErrorMessage(new RequestError(-32603, 'Internal error', 'model grok-9 is not available'))).toBe(
      'Internal error: model grok-9 is not available',
    );
    expect(acpErrorMessage(new RequestError(-32603, 'Internal error', { details: 'quota exceeded' }))).toBe('Internal error: quota exceeded');
    expect(acpErrorMessage(new RequestError(-32603, 'Internal error', '  '))).toBe('Internal error');
  });
});
