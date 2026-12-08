// Creates the SQLite database and loads sample data. Use --fresh to start over.
import { count } from 'drizzle-orm';
import fs from 'fs';
import path from 'path';
import { retails } from '../database/schema';

async function main(): Promise<void> {
  const root = path.resolve(__dirname, '..');
  const file = path.resolve(root, process.env.DB_PATH || 'database/retail.sqlite');

  if (process.argv.includes('--fresh')) {
    fs.rmSync(file, { force: true });
    fs.rmSync(`${file}-wal`, { force: true });
    fs.rmSync(`${file}-shm`, { force: true });
  }

  const isNew = !fs.existsSync(file);

  const { default: db, raw } = await import('../config/db');
  raw.exec(fs.readFileSync(path.join(root, 'database/schema.sqlite.sql'), 'utf8'));

  if (isNew) {
    const row = db.select({ count: count() }).from(retails).get();
    if (row?.count === 0) {
      raw.exec(fs.readFileSync(path.join(root, 'database/seed.sqlite.sql'), 'utf8'));
    }
  }

  console.log(`${isNew ? 'Created and seeded' : 'Schema checked for'} ${file}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
