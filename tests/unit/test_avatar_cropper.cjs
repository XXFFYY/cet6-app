const assert = require('node:assert/strict');
const path = require('node:path');
const { build } = require('esbuild');

(async () => {
  const result = await build({ entryPoints: [path.resolve(__dirname, '../../src/services/avatarCrop.ts')], bundle: true, write: false, platform: 'node', format: 'cjs' });
  const fixture = { exports: {} };
  new Function('module', 'exports', result.outputFiles[0].text)(fixture, fixture.exports);
  const { INITIAL_CROP, constrainCrop, cropImageSize, cropSourceRect, transformCrop, gestureCrop,
    renderCroppedAvatar, fitAvatarPngEnvelope, MIN_AVATAR_URL_SIZE, MAX_AVATAR_URL_SIZE } = fixture.exports;
  const close = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-8, `${actual} != ${expected}`);
  const wide = { width: 480, height: 240 }, tall = { width: 240, height: 480 }, square = { width: 640, height: 640 };
  assert.deepEqual(cropImageSize(wide, 1), { width: 2, height: 1 });
  assert.deepEqual(cropImageSize(tall, 2), { width: 2, height: 4 });
  assert.throws(() => cropImageSize({ width: 0, height: 20 }, 1), /尺寸/);
  assert.throws(() => cropImageSize({ width: Infinity, height: 20 }, 1), /尺寸/);
  assert.deepEqual(constrainCrop(square, { zoom: 0, offsetX: 20, offsetY: -20 }), { zoom: 1, offsetX: 0, offsetY: 0 });
  assert.deepEqual(constrainCrop(square, { zoom: 5, offsetX: 20, offsetY: -20 }), { zoom: 3, offsetX: 1, offsetY: -1 });
  assert.deepEqual(constrainCrop(wide, { zoom: NaN, offsetX: Infinity, offsetY: NaN }), { zoom: 1, offsetX: 0, offsetY: 0 });
  assert.deepEqual(cropSourceRect(wide, INITIAL_CROP), { x: 120, y: 0, width: 240, height: 240 });
  assert.deepEqual(cropSourceRect(tall, INITIAL_CROP), { x: 0, y: 120, width: 240, height: 240 });
  assert.deepEqual(cropSourceRect(wide, { zoom: 1, offsetX: .5, offsetY: 0 }), { x: 0, y: 0, width: 240, height: 240 });
  assert.deepEqual(cropSourceRect(wide, { zoom: 2, offsetX: -.5, offsetY: .5 }), { x: 240, y: 0, width: 120, height: 120 });

  const anchor = { x: .2, y: -.1 };
  const anchored = transformCrop(square, INITIAL_CROP, 2, anchor);
  close(anchored.offsetX, -.2); close(anchored.offsetY, .1);
  close((anchor.x - anchored.offsetX) / anchored.zoom, anchor.x);
  close((anchor.y - anchored.offsetY) / anchored.zoom, anchor.y);
  assert.deepEqual(transformCrop(square, anchored, 1), INITIAL_CROP);
  const pan = gestureCrop(wide, INITIAL_CROP, [{ x: 0, y: 0 }], [{ x: .3, y: .2 }]);
  close(pan.offsetX, .3); close(pan.offsetY, 0);
  const pinch = gestureCrop(square, INITIAL_CROP, [{ x: -.2, y: 0 }, { x: .2, y: 0 }], [{ x: -.2, y: .1 }, { x: .6, y: .1 }]);
  close(pinch.zoom, 2); close(pinch.offsetX, .2); close(pinch.offsetY, .1);
  const moving = gestureCrop(square, pinch, [{ x: -.2, y: 0 }, { x: .2, y: 0 }], [{ x: -.1, y: .1 }, { x: .3, y: .1 }]);
  close(moving.zoom, 2); close(moving.offsetX, .3); close(moving.offsetY, .2);
  // Zoom limits use the effective ratio, so a stationary pinch cannot drift.
  const maxed = { zoom: 3, offsetX: .2, offsetY: .1 };
  assert.deepEqual(gestureCrop(square, maxed, [{ x: -.1, y: 0 }, { x: .1, y: 0 }], [{ x: -.4, y: 0 }, { x: .4, y: 0 }]), maxed);
  assert.equal(gestureCrop(wide, pan, [], []), pan);
  assert.equal(gestureCrop(wide, pan, [{ x: 0, y: 0 }], []), pan);
  assert.ok(Number.isFinite(gestureCrop(square, INITIAL_CROP, [{ x: 0, y: 0 }, { x: 0, y: 0 }], [{ x: -.2, y: 0 }, { x: .2, y: 0 }]).zoom));
  // Sweep aspect ratios, zooms and extreme gestures. Every exported source
  // rectangle must fit the image and every viewport edge must remain covered.
  let cases = 0;
  for (const image of [wide, tall, square, { width: 8000, height: 5 }, { width: 1, height: 1 }]) {
    for (const zoom of [.1, 1, 1.001, 1.5, 2, 3, 10]) {
      for (const offsetX of [-100, -.3, 0, .5, 100]) {
        for (const offsetY of [-100, -.3, 0, .5, 100]) {
          const safe = constrainCrop(image, { zoom, offsetX, offsetY }), size = cropImageSize(image, safe.zoom);
          assert.ok(size.width / 2 - Math.abs(safe.offsetX) >= .5 - 1e-8);
          assert.ok(size.height / 2 - Math.abs(safe.offsetY) >= .5 - 1e-8);
          const area = cropSourceRect(image, safe);
          assert.ok(area.x >= -1e-8 && area.y >= -1e-8);
          assert.ok(area.x + area.width <= image.width + 1e-8 && area.y + area.height <= image.height + 1e-8);
          cases++;
        }
      }
    }
  }
  console.log(`PASS: crop source mapping, anchor zoom, drag, moving pinch, zoom limits, degenerate gestures and ${cases} boundary cases`);

  const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl6iHcAAAAASUVORK5CYII=';
  const padded = fitAvatarPngEnvelope(png);
  assert.ok(padded.length >= MIN_AVATAR_URL_SIZE && padded.length <= MAX_AVATAR_URL_SIZE);
  assert.equal(fitAvatarPngEnvelope(padded), padded);
  assert.throws(() => fitAvatarPngEnvelope('data:,'), /处理失败/);
  assert.throws(() => fitAvatarPngEnvelope('data:image/png;base64,' + 'A'.repeat(MAX_AVATAR_URL_SIZE)), /处理失败/);
  const raw = Buffer.from(padded.split(',')[1], 'base64');
  let cursor = 8;
  const chunks = [];
  while (cursor < raw.length) {
    const length = raw.readUInt32BE(cursor), type = raw.toString('ascii', cursor + 4, cursor + 8);
    chunks.push(type);
    if (type === 'tEXt') {
      const bytes = raw.subarray(cursor + 4, cursor + 8 + length);
      let crc = 0xffffffff;
      for (const byte of bytes) { crc ^= byte; for (let bit = 0; bit < 8; bit++) crc = crc & 1 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1; }
      assert.equal(raw.readUInt32BE(cursor + 8 + length), (crc ^ 0xffffffff) >>> 0);
      assert.equal(raw.toString('ascii', cursor + 8, cursor + 16), 'Comment\0');
    }
    cursor += 12 + length;
  }
  assert.equal(cursor, raw.length);
  assert.deepEqual(chunks, ['IHDR', 'IDAT', 'tEXt', 'IEND']);
  const original = Buffer.from(png.split(',')[1], 'base64');
  assert.ok(raw.subarray(0, original.length - 12).equals(original.subarray(0, -12)));
  assert.ok(raw.subarray(-12).equals(original.subarray(-12)));

  const calls = [], context = { beginPath() { calls.push('begin') }, arc(...args) { calls.push(['arc', ...args]) }, clip() { calls.push('clip') }, fillRect(...args) { calls.push(['fill', ...args]) }, drawImage(...args) { calls.push(['draw', ...args.slice(1)]) } };
  const canvas = { getContext: () => context, toDataURL: type => { assert.equal(type, 'image/png'); return png; } };
  const previousDocument = global.document;
  try {
    global.document = { createElement: type => { assert.equal(type, 'canvas'); return canvas; } };
    const result = renderCroppedAvatar({ naturalWidth: 480, naturalHeight: 240 }, { zoom: 2, offsetX: -.5, offsetY: .5 });
    assert.ok(result.length >= MIN_AVATAR_URL_SIZE && result.length <= MAX_AVATAR_URL_SIZE);
    assert.equal(canvas.width, 160); assert.equal(canvas.height, 160);
    assert.deepEqual(calls, ['begin', ['arc', 80, 80, 80, 0, Math.PI * 2], 'clip', ['fill', 0, 0, 160, 160], ['draw', 240, 0, 120, 120, 0, 0, 160, 160]]);
    assert.equal(context.imageSmoothingEnabled, true); assert.equal(context.imageSmoothingQuality, 'high');
    canvas.getContext = () => null;
    assert.throws(() => renderCroppedAvatar({ naturalWidth: 10, naturalHeight: 10 }, INITIAL_CROP), /处理失败/);
  } finally { global.document = previousDocument; }
  console.log('PASS: 160×160 circular Canvas rendering, transparent exterior, PNG chunk CRC/pixel preservation, 30–80 KiB Data URL envelope and export failures');
})().catch(error => { console.error(error); process.exitCode = 1; });
