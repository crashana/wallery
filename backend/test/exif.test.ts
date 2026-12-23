import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formatCamera, formatDate, formatShutter, publicExif, toExifValues } from '../src/exif.ts';
import { titleFromFilename } from '../src/photos.ts';

test('camera names drop corporate noise and repeated brands', () => {
  assert.equal(formatCamera('NIKON CORPORATION', 'NIKON Z 6'), 'Nikon Z 6');
  assert.equal(formatCamera('SONY', 'ILCE-7M4'), 'Sony ILCE-7M4');
  assert.equal(formatCamera('FUJIFILM', 'X100VI'), 'Fujifilm X100VI');
  assert.equal(formatCamera('LEICA CAMERA AG', 'LEICA M11'), 'Leica M11');
  assert.equal(formatCamera('RICOH IMAGING COMPANY, LTD.', 'RICOH GR III'), 'Ricoh GR III');
  assert.equal(formatCamera(undefined, 'Canon EOS R5'), 'Canon EOS R5');
  assert.equal(formatCamera(undefined, undefined), '');
});

test('shutter speeds read the way cameras show them', () => {
  assert.equal(formatShutter(1 / 250), '1/250 s');
  assert.equal(formatShutter(0.0005), '1/2000 s');
  assert.equal(formatShutter(0.5), '0.5 s');
  assert.equal(formatShutter(30), '30 s');
  assert.equal(formatShutter(0), '');
  assert.equal(formatShutter('x'), '');
});

test('dates keep the wall-clock day and reject empty camera clocks', () => {
  assert.equal(formatDate('2024:03:09 23:59:59'), '2024-03-09');
  assert.equal(formatDate('0000:00:00 00:00:00'), '');
  assert.equal(formatDate(undefined), '');
});

test('missing tags are left out rather than stored empty', () => {
  assert.deepEqual(toExifValues({ Model: 'M11', FNumber: 2.8, ISO: 400 }), { camera: 'M11', aperture: 'f/2.8', iso: '400' });
  assert.equal(toExifValues({ FocalLength: 18.3, FocalLengthIn35mmFormat: 28 }).focalLength, '18.3 mm (28 mm equiv.)');
});

test('plaque: edits win, hidden fields vanish, the master switch hides all', () => {
  const photo = { exif_file: { camera: 'A', iso: '100' }, exif_edits: { camera: 'B' }, exif_hidden: ['iso'], show_exif: true };
  assert.deepEqual(publicExif(photo), { camera: 'B' });
  assert.equal(publicExif({ ...photo, show_exif: false }), null);
  assert.equal(publicExif({ ...photo, exif_hidden: ['iso', 'camera'] }), null);
});

test('only human filenames become titles', () => {
  for (const name of ['DSC_0412.jpg', 'IMG-2041.JPG', 'P1020304.jpg', '20240309_181500.jpg', 'DSCF1023.jpg']) {
    assert.equal(titleFromFilename(name), '', name);
  }
  assert.equal(titleFromFilename('rain-on-5th-avenue.jpg'), 'Rain on 5th avenue');
  assert.equal(titleFromFilename('წვიმა თბილისში.jpg'), 'წვიმა თბილისში');
});
