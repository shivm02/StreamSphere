import fs from 'fs';
import path from 'path';
import { pool } from './pool';

export async function runMigrations() {
  const candidateDirs = [
    path.resolve(process.cwd(), '../../db/migrations'),
    path.resolve(process.cwd(), 'db/migrations'),
  ];
  const migrationsDir = candidateDirs.find((d) => fs.existsSync(d));
  if (!migrationsDir) {
    throw new Error('Migrations directory not found');
  }
  const files = fs.readdirSync(migrationsDir).filter((f) => f.endsWith('.sql')).sort();
  for (const file of files) {
    const sql = fs.readFileSync(path.join(migrationsDir, file), 'utf8');
    await pool.query(sql);
  }
}

if (require.main === module) {
  runMigrations()
    .then(async () => {
      console.log('Migrations applied successfully.');
      await pool.end();
    })
    .catch(async (err) => {
      console.error('Migration failed:', err);
      await pool.end();
      process.exit(1);
    });
}
