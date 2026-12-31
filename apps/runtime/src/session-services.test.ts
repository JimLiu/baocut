import { expect, it, vi } from 'vitest';
import { SessionServices } from './session-services.ts';

function services(answers: (boolean | null)[]) {
  const query = vi.fn(async () => (answers.length > 1 ? answers.shift()! : answers[0]!));
  return { query, services: new SessionServices({ query, confirmMs: 1, checkMs: 5, idlePollMs: 5 }) };
}

it('asks again before believing the session services are gone', async () => {
  const blip = services([false, true]);
  await expect(blip.services.check()).resolves.toBe(false);
  const gone = services([false, false]);
  await expect(gone.services.check()).resolves.toBe(true);
  expect(gone.services.lost).toBe(true);
});

it('keeps the last answer when the question goes unanswered, and recovers', async () => {
  const { services: state } = services([false, false, null, true]);
  await state.check();
  await expect(state.check()).resolves.toBe(true);
  await expect(state.check()).resolves.toBe(false);
});

it('shares one query between simultaneous checks', async () => {
  const { services: state, query } = services([true]);
  await Promise.all([state.check(), state.check()]);
  expect(query).toHaveBeenCalledTimes(1);
});

it('waits for running work, then reports idle once', async () => {
  const { services: state } = services([true, false]);
  let busy = true;
  const onLost = vi.fn();
  const onIdle = vi.fn();
  state.watch({ busy: () => busy, onLost, onIdle });
  await vi.waitFor(() => expect(onLost).toHaveBeenCalledTimes(1));
  await new Promise((resolve) => setTimeout(resolve, 40));
  expect(onIdle).not.toHaveBeenCalled();
  busy = false;
  await vi.waitFor(() => expect(onIdle).toHaveBeenCalledTimes(1));
  await new Promise((resolve) => setTimeout(resolve, 30));
  expect(onIdle).toHaveBeenCalledTimes(1);
  expect(onLost).toHaveBeenCalledTimes(1);
});

it('does nothing while the services stay reachable or after it is stopped', async () => {
  const { services: state, query } = services([true]);
  const onIdle = vi.fn();
  const stop = state.watch({ busy: () => false, onLost: vi.fn(), onIdle });
  await vi.waitFor(() => expect(query.mock.calls.length).toBeGreaterThan(2));
  stop();
  const calls = query.mock.calls.length;
  await new Promise((resolve) => setTimeout(resolve, 30));
  expect(query.mock.calls.length).toBeLessThanOrEqual(calls + 1);
  expect(onIdle).not.toHaveBeenCalled();
});
