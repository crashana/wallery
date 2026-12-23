import assert from 'node:assert/strict';
import { test } from 'node:test';
import { audioFormat } from '../src/rooms.ts';

test('music is recognised by content', () => {
  assert.equal(audioFormat(Buffer.from('ID3\x04\x00\x00', 'latin1')), 'mp3');
  assert.equal(audioFormat(Buffer.from([0xff, 0xfb, 0x90, 0x00])), 'mp3');
  assert.equal(audioFormat(Buffer.from('OggS\x00\x02', 'latin1')), 'ogg');
  assert.equal(audioFormat(Buffer.from('\x00\x00\x00\x20ftypM4A ', 'latin1')), 'm4a');
});

test('anything else is refused', () => {
  for (const head of ['<html><script>', 'RIFF\x24\x00\x00\x00WAVE', '\xff\xd8\xff\xe0', '\xff\xf1\x50\x80', '', '\xff']) {
    assert.equal(audioFormat(Buffer.from(head, 'latin1')), null, JSON.stringify(head));
  }
});
