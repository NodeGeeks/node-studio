import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { inlineReferenceImageSchema } from '@nodestudio/shared';
import { referenceByteLimit, referenceImageFromBytes } from './reference-image.js';

const png = Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10]);

describe('reference image attachment', () => {
  it('encodes a png for the chat turn and rejects other files', () => {
    const image = referenceImageFromBytes('sketches/clip.png', 'image/png', png);
    assert.ok(!('error' in image));
    if ('error' in image) return;
    assert.equal(image.name, 'clip.png');
    assert.equal(image.contentType, 'image/png');
    assert.equal(
      inlineReferenceImageSchema.safeParse({ contentType: image.contentType, dataBase64: image.dataBase64 }).success,
      true,
    );
    const text = referenceImageFromBytes('notes.txt', 'text/plain', png);
    assert.ok('error' in text);
    assert.equal(text.error, 'Reference images are png, jpeg, gif, or webp.');
    const empty = referenceImageFromBytes('empty.png', 'image/png', new Uint8Array());
    assert.ok('error' in empty);
    assert.equal(empty.error, 'The reference image is empty.');
    const huge = referenceImageFromBytes('huge.jpg', 'image/jpeg', new Uint8Array(referenceByteLimit + 1));
    assert.ok('error' in huge);
    assert.match(huge.error, /1\.4 MB/);
  });

  it('uses the file extension when the browser omits a type', () => {
    const image = referenceImageFromBytes('photo.WEBP', '', Uint8Array.from([1, 2, 3]));
    assert.ok(!('error' in image));
    if ('error' in image) return;
    assert.equal(image.contentType, 'image/webp');
  });
});
