import 'dotenv/config';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { pool } from '../src/db.js';
import { config } from '../src/config.js';
import { hashPassword } from '../src/utils/crypto.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

async function run() {
  const schemaSql = fs.readFileSync(path.resolve(__dirname, '../src/schema.sql'), 'utf8');
  console.log('[migrate] Applying AayamSSO schema to PostgreSQL...');
  await pool.query(schemaSql);

  const pwHash = await hashPassword(config.superAdminInitialPassword);
  const existing = await pool.query('SELECT id FROM users WHERE email = $1::text', [config.superAdminEmail]);

  if (existing.rows.length === 0) {
    await pool.query(
      `INSERT INTO users (email, full_name, password_hash, must_change_password, is_super_admin, is_active)
       VALUES ($1::text, $2::text, $3::text, FALSE, TRUE, TRUE)`,
      [config.superAdminEmail, 'Aayam Super Admin', pwHash]
    );
    console.log(`[migrate] Seeded Super Admin: ${config.superAdminEmail}`);
  } else {
    await pool.query(
      `UPDATE users SET is_super_admin = TRUE, is_active = TRUE, updated_at = NOW() WHERE email = $1::text`,
      [config.superAdminEmail]
    );
    console.log(`[migrate] Verified existing Super Admin: ${config.superAdminEmail}`);
  }

  console.log('[migrate] Done.');
  await pool.end();
}

run().catch(async (err) => {
  console.error('[migrate] Failed:', err);
  await pool.end();
  process.exit(1);
});
