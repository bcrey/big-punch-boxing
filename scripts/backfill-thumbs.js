// Gives every fighter that has a photo but no thumbnail one. The live site already does this by itself
// when the roster is read; this is for running it by hand. Needs the database settings in .env.local.
process.chdir(require('node:path').join(__dirname, '..'));
require('dotenv').config({ path: ['.env.local', '.env'], quiet: true });
const { getPool } = require('../lib/db');
const { ensureFighterTable } = require('../lib/fighter-schema');
const { fillMissingThumbs } = require('../lib/thumbs');

(async () => {
  const pool = getPool();
  await ensureFighterTable(pool);
  const done = await fillMissingThumbs(pool, 1000);
  for (const f of done) console.log(`saved  ${f.id}  ${f.name}  ${Math.round(f.from / 1024)} KB -> ${Math.round(f.to / 1024)} KB`);
  console.log(`${done.length} fighter(s) given a thumbnail.`);
  await pool.end();
})().catch(error => { console.error(error.message || error.code || String(error)); process.exit(1); });
