import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import type { Plan } from '../src/plan.ts';

const data = await fs.mkdtemp(path.join(os.tmpdir(), 'music-'));
process.env.DATA_DIR = data;
const { audioFormat, saveMusic, sweepMusic, touchMusic, UnsupportedAudioError } = await import('../src/music.ts');

const upload = async (content: string) => {
  const file = path.join(data, 'upload');
  await fs.writeFile(file, content, 'latin1');
  return file;
};
const onDisk = (src: string) => path.join(data, 'public', src.slice('/media/'.length));
const exists = (file: string) => fs.access(file).then(() => true, () => false);
const playing = (...tracks: string[]) =>
  ({ rooms: tracks.map((src) => ({ id: 'a', name: 'A', parts: [], photos: [], music: { src, volume: 1 } })), doors: [], start: { x: 0, z: 0, yaw: 0 } }) as Plan;

test('music is recognised by content', () => {
  assert.equal(audioFormat(Buffer.from('ID3\x04\x00\x00', 'latin1')), 'mp3');
  assert.equal(audioFormat(Buffer.from([0xff, 0xfb, 0x90, 0x00])), 'mp3');
  assert.equal(audioFormat(Buffer.from('OggS\x00\x02', 'latin1')), 'ogg');
  assert.equal(audioFormat(Buffer.from('\x00\x00\x00\x20ftypM4A ', 'latin1')), 'm4a');
});

test('anything else is refused', async () => {
  for (const head of ['<html><script>', 'RIFF\x24\x00\x00\x00WAVE', '\xff\xd8\xff\xe0', '\xff\xf1\x50\x80', '', '\xff']) {
    assert.equal(audioFormat(Buffer.from(head, 'latin1')), null, JSON.stringify(head));
  }
  await assert.rejects(saveMusic(await upload('<html>'), 'song.mp3'), UnsupportedAudioError);
});

test('only music that no plan has played for a day is deleted', async () => {
  const save = async () => (await saveMusic(await upload('ID3\x04'), 'song.mp3')).src;
  const [kept, dropped, forgotten, fresh] = [await save(), await save(), await save(), await save()];
  const photo = path.join(data, 'public', '29f53fa4-ccf8-4e08-a468-8331ab8880c3', 'large.webp');
  await fs.mkdir(path.dirname(photo));
  await fs.writeFile(photo, '');
  const longAgo = new Date(Date.now() - 48 * 60 * 60 * 1000);
  for (const file of [onDisk(kept), onDisk(dropped), onDisk(forgotten), photo]) await fs.utimes(file, longAgo, longAgo);

  await touchMusic(playing(dropped));
  await sweepMusic([playing(kept)]);
  assert.deepEqual(await Promise.all([kept, dropped, forgotten, fresh].map((src) => exists(onDisk(src)))), [true, true, false, true]);
  assert.ok(await exists(photo));
  await fs.rm(data, { recursive: true });
});
