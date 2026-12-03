// One-off: give fighters saved before thumbnails existed a thumbnail, so the roster stops sending their
// full photos. Safe to rerun; only rows with a photo and no thumbnail are touched. Photos are never changed.
//   node scripts/backfill-thumbs.js          (reports what it would do)
//   node scripts/backfill-thumbs.js --write  (saves the thumbnails)
require('dotenv').config({ path: require('node:path').join(__dirname, '../.env.local'), quiet: true });
const { createCanvas, loadImage } = require('@napi-rs/canvas');
const { getPool } = require('../lib/db');
const { ensureFighterTable } = require('../lib/fighter-schema');
const FighterThumb = require('../public/fighter-thumb.js');

(async () => {
  const write = process.argv.includes('--write');
  const pool = getPool();
  await ensureFighterTable(pool);
  const { rows } = await pool.query('SELECT id FROM fighters WHERE image_data IS NOT NULL AND thumb_data IS NULL ORDER BY created_at');
  for (const { id } of rows) {
    const { rows: [fighter] } = await pool.query('SELECT name, image_data, crop FROM fighters WHERE id = $1', [id]);
    const comma = fighter.image_data.indexOf(',');
    const image = await loadImage(Buffer.from(fighter.image_data.slice(comma + 1), 'base64')).catch(() => null);
    const thumb = image && FighterThumb.make(image, fighter.crop, createCanvas);
    if (!thumb) { console.log(`skipped  ${id}  ${fighter.name}  (photo could not be read)`); continue; }
    if (write) {
      await pool.query('UPDATE fighters SET thumb_data = $2, thumb_crop = $3 WHERE id = $1 AND thumb_data IS NULL',
        [id, thumb.data, thumb.crop ? JSON.stringify(thumb.crop) : null]);
    }
    console.log(`${write ? 'saved  ' : 'would save'}  ${id}  ${fighter.name}  ${Math.round(fighter.image_data.length / 1024)} KB -> ${Math.round(thumb.data.length / 1024)} KB`);
  }
  console.log(`${rows.length} fighter(s) ${write ? 'processed' : 'need a thumbnail; rerun with --write to save'}.`);
  await pool.end();
})().catch(error => { console.error(error.message); process.exit(1); });
