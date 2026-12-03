// Makes thumbnails on the server for fighters that have a photo but no thumbnail: ones saved before
// thumbnails existed, or by a browser tab still running older code. Photos are never changed.
const FighterThumb = require('../public/fighter-thumb.js');

const unreadable = new Set(); // photos that could not be drawn; not retried until the server restarts

async function fillMissingThumbs(pool, limit = 10) {
  const { rows } = await pool.query(
    'SELECT id FROM fighters WHERE image_data IS NOT NULL AND thumb_data IS NULL AND deleted_at IS NULL ORDER BY created_at LIMIT $1', [limit + unreadable.size]);
  const ids = rows.map(r => r.id).filter(id => !unreadable.has(id)).slice(0, limit);
  if (!ids.length) return [];
  const { createCanvas, loadImage } = require('@napi-rs/canvas');
  const done = [];
  for (const id of ids) {
    const { rows: [fighter] } = await pool.query('SELECT name, image_data, crop FROM fighters WHERE id = $1', [id]);
    if (!fighter?.image_data) continue;
    const image = await loadImage(Buffer.from(fighter.image_data.slice(fighter.image_data.indexOf(',') + 1), 'base64')).catch(() => null);
    const thumb = image && FighterThumb.make(image, fighter.crop, createCanvas);
    if (!thumb) { unreadable.add(id); continue; }
    // Only fill a thumbnail for the photo it was made from: a save in the meantime wins.
    await pool.query('UPDATE fighters SET thumb_data = $2, thumb_crop = $3 WHERE id = $1 AND thumb_data IS NULL AND image_data = $4',
      [id, thumb.data, thumb.crop ? JSON.stringify(thumb.crop) : null, fighter.image_data]);
    done.push({ id, name: fighter.name, from: fighter.image_data.length, to: thumb.data.length });
  }
  return done;
}

module.exports = { fillMissingThumbs };
