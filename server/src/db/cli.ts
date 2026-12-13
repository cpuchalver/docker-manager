import { createPool } from './pool.js';
import { migrate } from './migrate.js';

const url = process.env.DATABASE_URL;
if (!url) throw new Error('DATABASE_URL is required');
const db = createPool(url);
const applied = await migrate(db, console.log);
console.log(applied.length ? `${applied.length} migration(s) applied` : 'database up to date');
await db.end();
