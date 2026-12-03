const test = require('node:test');
const assert = require('node:assert/strict');
const { createCanvas, loadImage } = require('@napi-rs/canvas');
const FighterThumb = require('../public/fighter-thumb.js');
const { fakePool, response, useFakePool } = require('./fake-pool');

const photo = async (width, height, transparent) => {
  const canvas = createCanvas(width, height);
  const context = canvas.getContext('2d');
  if (!transparent) { context.fillStyle = '#b98'; context.fillRect(0, 0, width, height); }
  context.fillStyle = '#c00';
  context.fillRect(width / 4, height / 4, width / 2, height / 2);
  return loadImage(canvas.toBuffer('image/png'));
};

test('a thumbnail is a small copy of the cropped head with the crop moved into its pixels', async () => {
  const image = await photo(2000, 1600);
  const crop = { sx: 500, sy: 400, sw: 1000, sh: 800, mode: 'outline', ovalRatio: 1.25, editorZoom: 2,
    outline: [{ x: 500, y: 400 }, { x: 1500, y: 400 }, { x: 1000, y: 1200 }] };
  const thumb = FighterThumb.make(image, crop, createCanvas);
  assert.match(thumb.data, /^data:image\/jpeg;base64,/);
  assert.ok(thumb.data.length < 40000, 'far smaller than the photo');
  const small = await loadImage(thumb.data);
  assert.deepEqual([small.width, small.height], [400, 320]);
  assert.deepEqual(thumb.crop, { sx: 0, sy: 0, sw: 400, sh: 320, mode: 'outline', ovalRatio: 1.25,
    outline: [{ x: 0, y: 0 }, { x: 400, y: 0 }, { x: 200, y: 320 }] });
});

test('crops that hang off the photo, missing crops and cut-out photos are handled', async () => {
  const image = await photo(300, 200);
  const off = FighterThumb.make(image, { sx: -100, sy: 50, sw: 300, sh: 300 }, createCanvas);
  const small = await loadImage(off.data);
  assert.deepEqual([small.width, small.height], [200, 150], 'only the part inside the photo is kept, never enlarged');
  assert.deepEqual(off.crop, { sx: -100, sy: 0, sw: 300, sh: 300 });
  const whole = FighterThumb.make(image, null, createCanvas);
  assert.equal(whole.crop, null);
  assert.equal((await loadImage(whole.data)).width, 300);
  const cutout = FighterThumb.make(await photo(300, 200, true), null, createCanvas);
  assert.match(cutout.data, /^data:image\/png/, 'transparency survives');
});

test('the roster sends thumbnails, the editor fetches the full photo, and a name-only save keeps the photo', async () => {
  const pool = fakePool();
  useFakePool(pool);
  delete require.cache[require.resolve('../api/fighters.js')];
  delete require.cache[require.resolve('../api/fighters/[id].js')];
  const fighters = require('../api/fighters.js');
  const fighterById = require('../api/fighters/[id].js');
  pool.answer(/FROM sessions/, [{ email: 'owner@example.com' }]);
  pool.answer(/SELECT owner_email, visibility FROM fighters/, [{ owner_email: 'owner@example.com', visibility: 'private' }]);
  pool.answer(/SELECT visibility FROM fighters WHERE id = \$1 AND owner_email/, [{ visibility: 'private' }]);
  pool.answer(/SELECT id, image_data, crop FROM fighters/, [{ id: 'one', image_data: 'data:image/jpeg;base64,FULL', crop: { sx: 1 } }]);
  const call = async (handler, method, body) => {
    const res = response();
    await handler({ method, body, query: { id: 'one' }, headers: { authorization: 'Bearer ' + 'x'.repeat(40) } }, res);
    return res;
  };

  await call(fighters, 'GET');
  assert.match(pool.last(/SELECT id, name/).sql, /COALESCE\(thumb_data, image_data\) AS image_data/);
  assert.match(pool.last(/SELECT id, name/).sql, /CASE WHEN thumb_data IS NOT NULL THEN thumb_crop ELSE crop END AS crop/);

  const full = await call(fighterById, 'GET');
  assert.equal(full.data.image_data, 'data:image/jpeg;base64,FULL');

  await call(fighters, 'POST', { id: 'one', name: 'Renamed' });
  assert.equal(pool.last(/INSERT INTO fighters/).values[6], true, 'no photo field: keep the stored photo');
  await call(fighters, 'POST', { id: 'one', name: 'Photo', imageData: 'data:image/jpeg;base64,FULL', crop: { sx: 1 },
    thumbData: 'data:image/jpeg;base64,SMALL', thumbCrop: { sx: 0 } });
  assert.deepEqual(pool.last(/INSERT INTO fighters/).values.slice(6), [false, 'data:image/jpeg;base64,SMALL', '{"sx":0}']);
  await call(fighters, 'POST', { id: 'one', name: 'Bad', imageData: 'data:image/jpeg;base64,FULL', thumbData: 'javascript:alert(1)' });
  assert.deepEqual(pool.last(/INSERT INTO fighters/).values.slice(6), [false, null, null], 'a thumbnail that is not an image is dropped');
});

test('the server gives older fighters a thumbnail without touching the photo', async () => {
  const { fillMissingThumbs } = require('../lib/thumbs');
  const canvas = createCanvas(1200, 900);
  canvas.getContext('2d').fillRect(0, 0, 1200, 900);
  const full = canvas.toDataURL('image/jpeg');
  const pool = fakePool();
  pool.answer(/SELECT id FROM fighters WHERE image_data IS NOT NULL AND thumb_data IS NULL/, [{ id: 'old' }, { id: 'broken' }]);
  pool.answer(/SELECT name, image_data, crop FROM fighters/, values => values[0] === 'old'
    ? [{ name: 'Old', image_data: full, crop: { sx: 100, sy: 100, sw: 800, sh: 600 } }]
    : [{ name: 'Broken', image_data: 'data:image/jpeg;base64,AAAA', crop: null }]);
  const done = await fillMissingThumbs(pool);
  assert.deepEqual(done.map(f => f.id), ['old']);
  const update = pool.last(/UPDATE fighters SET thumb_data/);
  assert.match(update.sql, /thumb_data IS NULL AND image_data = \$4/);
  assert.match(update.values[1], /^data:image\/jpeg;base64,/);
  assert.equal(update.values[2], '{"sx":0,"sy":0,"sw":400,"sh":300}');
  assert.equal(update.values[3], full);
  pool.calls.length = 0;
  assert.deepEqual(await fillMissingThumbs(pool), [{ id: 'old', name: 'Old', from: full.length, to: update.values[1].length }]);
  assert.equal(pool.calls.filter(c => /SELECT name/.test(c.sql) && c.values[0] === 'broken').length, 0, 'an unreadable photo is not retried');
});
