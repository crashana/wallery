import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createSaver } from '../src/admin/plan/saver.ts';

/** A server that answers when told to. */
function server() {
  const received: string[] = [];
  const waiting: { answer: () => void; fail: () => void }[] = [];
  const send = (version: string) => {
    received.push(version);
    return new Promise<void>((resolve, reject) => waiting.push({ answer: resolve, fail: () => reject(new Error('offline')) }));
  };
  const settle = () => new Promise((resolve) => setImmediate(resolve));
  return {
    received, send,
    answer: async () => { waiting.shift()!.answer(); await settle(); },
    fail: async () => { waiting.shift()!.fail(); await settle(); },
  };
}

test('saving goes on after a save that had nothing to do', async () => {
  const { send, received, answer } = server();
  const save = createSaver<string>('a', send, () => {});
  await save('a');
  await save('a');
  const done = save('b');
  assert.deepEqual(received, ['b']);
  await answer();
  await done;
  await save('b');
  assert.deepEqual(received, ['b']);
});

test('changes made while saving are saved last, one request at a time', async () => {
  const { send, received, answer } = server();
  const saved: string[] = [];
  const save = createSaver<string>('a', send, (v) => saved.push(v));
  const done = Promise.all([save('b'), save('c'), save('d')]);
  assert.deepEqual(received, ['b']);
  await answer();
  assert.deepEqual(received, ['b', 'd']);
  await answer();
  await done;
  assert.deepEqual(saved, ['b', 'd']);
});

test('undoing back to the saved version while the next is on its way saves it again', async () => {
  const { send, received, answer } = server();
  const save = createSaver<string>('a', send, () => {});
  const done = Promise.all([save('b'), save('a')]);
  await answer();
  await answer();
  await done;
  assert.deepEqual(received, ['b', 'a']);
});

test('a save that failed can be tried again', async () => {
  const { send, received, answer, fail } = server();
  const saved: string[] = [];
  const save = createSaver<string>('a', send, (v) => saved.push(v));
  const first = assert.rejects(save('b'), /offline/);
  await fail();
  await first;
  const again = save('b');
  await answer();
  await again;
  assert.deepEqual([received, saved], [['b', 'b'], ['b']]);
});
