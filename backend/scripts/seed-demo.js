import 'dotenv/config';
import { pool, withTransaction } from '../src/db.js';
import { hashPassword, sha256 } from '../src/utils/crypto.js';

const DEMO_CLIENT_ID = 'aayam_ledgermint_localdemo';
const DEMO_CLIENT_SECRET = 'aayam_sec_ledgermint_localdemo_secret_2026';

async function run() {
  await withTransaction(async (client) => {
    // 1. Upsert LedgerMint demo app
    const appRes = await client.query(
      `INSERT INTO applications (app_code, name, description, client_id, client_secret_hash, redirect_uris, is_active)
       VALUES ('ledgermint', 'LedgerMint', 'Invoicing, Challan & Bank Reconciliation SaaS', $1::text, $2::text, $3::text[], TRUE)
       ON CONFLICT (app_code) DO UPDATE
       SET client_id = $1::text, client_secret_hash = $2::text, redirect_uris = $3::text[], is_active = TRUE, updated_at = NOW()
       RETURNING id`,
      [DEMO_CLIENT_ID, sha256(DEMO_CLIENT_SECRET), ['http://localhost:5001/auth/callback']]
    );
    const appId = appRes.rows[0].id;

    // 2. Seed roles
    const roleDefs = [
      ['CA_PARTNER', 'CA Partner', 'Full firm approval and billing rights'],
      ['ACCOUNTANT', 'Accountant', 'Creates invoices and reconciles bank statements'],
      ['AUDITOR', 'Auditor', 'Read-only audit access'],
      ['VIEWER', 'Viewer', 'Dashboard viewer']
    ];
    const roleIds = {};
    for (const [code, name, desc] of roleDefs) {
      const rRes = await client.query(
        `INSERT INTO app_roles (application_id, role_code, role_name, description, is_active)
         VALUES ($1::uuid, $2::text, $3::text, $4::text, TRUE)
         ON CONFLICT (application_id, role_code) DO UPDATE SET is_active = TRUE
         RETURNING id`,
        [appId, code, name, desc]
      );
      roleIds[code] = rRes.rows[0].id;
    }

    // 3. Seed DEMO-CA organization
    const orgRes = await client.query(
      `INSERT INTO organizations (org_code, name, is_active)
       VALUES ('DEMO-CA', 'Sharma & Associates CA', TRUE)
       ON CONFLICT (org_code) DO UPDATE SET is_active = TRUE
       RETURNING id`
    );
    const orgId = orgRes.rows[0].id;

    // 4. Link DEMO-CA -> LedgerMint
    await client.query(
      `INSERT INTO organization_applications (organization_id, application_id, is_active)
       VALUES ($1::uuid, $2::uuid, TRUE)
       ON CONFLICT (organization_id, application_id) DO UPDATE SET is_active = TRUE`,
      [orgId, appId]
    );

    // 5. Seed Org Admin
    const adminHash = await hashPassword('OrgAdmin@2026');
    const orgAdminRes = await client.query(
      `INSERT INTO users (email, full_name, password_hash, must_change_password, is_active)
       VALUES ('orgadmin@demo-ca.in', 'Rajesh Sharma', $1::text, FALSE, TRUE)
       ON CONFLICT (email) DO UPDATE SET is_active = TRUE
       RETURNING id`,
      [adminHash]
    );
    const orgAdminId = orgAdminRes.rows[0].id;

    await client.query(
      `INSERT INTO organization_memberships (organization_id, user_id, is_org_admin, is_active)
       VALUES ($1::uuid, $2::uuid, TRUE, TRUE)
       ON CONFLICT (organization_id, user_id) DO UPDATE SET is_org_admin = TRUE, is_active = TRUE`,
      [orgId, orgAdminId]
    );

    // 6. Seed End User with multiple roles (CA_PARTNER + AUDITOR)
    const userHash = await hashPassword('DemoUser@2026');
    const userRes = await client.query(
      `INSERT INTO users (email, full_name, password_hash, must_change_password, is_active)
       VALUES ('user@demo-ca.in', 'Neha Verma', $1::text, FALSE, TRUE)
       ON CONFLICT (email) DO UPDATE SET is_active = TRUE
       RETURNING id`,
      [userHash]
    );
    const userId = userRes.rows[0].id;

    await client.query(
      `INSERT INTO organization_memberships (organization_id, user_id, is_org_admin, is_active)
       VALUES ($1::uuid, $2::uuid, FALSE, TRUE)
       ON CONFLICT (organization_id, user_id) DO UPDATE SET is_active = TRUE`,
      [orgId, userId]
    );

    const accessRes = await client.query(
      `INSERT INTO user_app_access (organization_id, application_id, user_id, is_active)
       VALUES ($1::uuid, $2::uuid, $3::uuid, TRUE)
       ON CONFLICT (organization_id, application_id, user_id) DO UPDATE SET is_active = TRUE
       RETURNING id`,
      [orgId, appId, userId]
    );
    const accessId = accessRes.rows[0].id;

    for (const rc of ['CA_PARTNER', 'AUDITOR']) {
      await client.query(
        `INSERT INTO user_app_roles (user_app_access_id, app_role_id)
         VALUES ($1::uuid, $2::uuid)
         ON CONFLICT DO NOTHING`,
        [accessId, roleIds[rc]]
      );
    }
  });

  console.log('\n=== AayamSSO Local Demo Seed Complete ===');
  console.log(`Mock LedgerMint CLIENT_ID     : ${DEMO_CLIENT_ID}`);
  console.log(`Mock LedgerMint CLIENT_SECRET : ${DEMO_CLIENT_SECRET}`);
  console.log('Organization Code             : DEMO-CA');
  console.log('Org Admin Login               : orgadmin@demo-ca.in / OrgAdmin@2026');
  console.log('App User Login (2 roles)      : user@demo-ca.in / DemoUser@2026');
  console.log('=========================================\n');

  await pool.end();
}

run().catch(async (err) => {
  console.error('[seed-demo] Failed:', err);
  await pool.end();
  process.exit(1);
});
