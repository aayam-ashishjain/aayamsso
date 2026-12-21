import { Router } from 'express';
import { query, withTransaction } from '../db.js';
import { requireSuperAdmin } from '../middleware/auth.js';
import {
  generateClientId,
  generateClientSecret,
  hashPassword,
  sha256
} from '../utils/crypto.js';

const router = Router();
router.use(requireSuperAdmin);

router.get('/overview', async (_req, res, next) => {
  try {
    const [apps, orgs, users, sessions] = await Promise.all([
      query('SELECT COUNT(*)::int AS total, COUNT(*) FILTER (WHERE is_active)::int AS active FROM applications'),
      query('SELECT COUNT(*)::int AS total, COUNT(*) FILTER (WHERE is_active)::int AS active FROM organizations'),
      query('SELECT COUNT(*)::int AS total FROM users WHERE is_super_admin = FALSE'),
      query('SELECT COUNT(*)::int AS active FROM sso_sessions WHERE expires_at > NOW()')
    ]);
    return res.json({
      applications: apps.rows[0],
      organizations: orgs.rows[0],
      users: users.rows[0],
      activeSessions: sessions.rows[0].active
    });
  } catch (err) {
    return next(err);
  }
});

// ---------------- Applications & Roles ----------------

router.get('/apps', async (_req, res, next) => {
  try {
    const appsRes = await query(
      `SELECT a.id, a.app_code, a.name, a.description, a.client_id, a.redirect_uris, a.is_active, a.created_at,
              COUNT(oa.id) FILTER (WHERE oa.is_active)::int AS linked_org_count
       FROM applications a
       LEFT JOIN organization_applications oa ON oa.application_id = a.id
       GROUP BY a.id
       ORDER BY a.created_at DESC`
    );
    const rolesRes = await query(
      `SELECT id, application_id, role_code, role_name, description, is_active
       FROM app_roles
       ORDER BY role_code ASC`
    );
    const rolesByApp = new Map();
    for (const r of rolesRes.rows) {
      if (!rolesByApp.has(r.application_id)) rolesByApp.set(r.application_id, []);
      rolesByApp.get(r.application_id).push(r);
    }
    const items = appsRes.rows.map((a) => ({
      ...a,
      roles: rolesByApp.get(a.id) || []
    }));
    return res.json({ applications: items });
  } catch (err) {
    return next(err);
  }
});

router.post('/apps', async (req, res, next) => {
  try {
    const { appCode, name, description = '', redirectUris = [], roles = [] } = req.body || {};
    const normalizedCode = String(appCode || '').trim().toLowerCase();
    if (!normalizedCode || !/^[a-z0-9_-]{2,64}$/.test(normalizedCode)) {
      return res.status(400).json({ error: 'appCode must be 2-64 chars (lowercase letters, numbers, - or _).' });
    }
    if (!name || !String(name).trim()) {
      return res.status(400).json({ error: 'Application name is required.' });
    }
    const cleanUris = (Array.isArray(redirectUris) ? redirectUris : String(redirectUris).split('\n'))
      .map((u) => String(u).trim())
      .filter(Boolean);
    if (cleanUris.length === 0) {
      return res.status(400).json({ error: 'At least one callback redirect URI is required.' });
    }
    for (const u of cleanUris) {
      try {
        new URL(u);
      } catch {
        return res.status(400).json({ error: `Invalid redirect URI: ${u}` });
      }
    }

    const clientId = generateClientId(normalizedCode);
    const clientSecret = generateClientSecret();

    const created = await withTransaction(async (client) => {
      const appRes = await client.query(
        `INSERT INTO applications (app_code, name, description, client_id, client_secret_hash, redirect_uris)
         VALUES ($1::text, $2::text, $3::text, $4::text, $5::text, $6::text[])
         RETURNING id, app_code, name, description, client_id, redirect_uris, is_active, created_at`,
        [normalizedCode, String(name).trim(), String(description).trim(), clientId, sha256(clientSecret), cleanUris]
      );
      const app = appRes.rows[0];

      const insertedRoles = [];
      for (const r of roles) {
        const rc = String(r.roleCode || '').trim().toUpperCase().replace(/\s+/g, '_');
        const rn = String(r.roleName || rc).trim();
        if (!rc) continue;
        const rRes = await client.query(
          `INSERT INTO app_roles (application_id, role_code, role_name, description)
           VALUES ($1::uuid, $2::text, $3::text, $4::text)
           ON CONFLICT (application_id, role_code) DO NOTHING
           RETURNING id, application_id, role_code, role_name, description, is_active`,
          [app.id, rc, rn, String(r.description || '').trim()]
        );
        if (rRes.rows[0]) insertedRoles.push(rRes.rows[0]);
      }

      return { ...app, roles: insertedRoles };
    });

    return res.status(201).json({
      application: created,
      clientSecret
    });
  } catch (err) {
    if (err.code === '23505') {
      return res.status(409).json({ error: 'An application with that appCode already exists.' });
    }
    return next(err);
  }
});

router.patch('/apps/:appId', async (req, res, next) => {
  try {
    const { appId } = req.params;
    const { name, description, redirectUris, isActive } = req.body || {};

    let cleanUris = null;
    if (redirectUris !== undefined) {
      cleanUris = (Array.isArray(redirectUris) ? redirectUris : String(redirectUris).split('\n'))
        .map((u) => String(u).trim())
        .filter(Boolean);
      if (cleanUris.length === 0) {
        return res.status(400).json({ error: 'At least one redirect URI is required.' });
      }
      for (const u of cleanUris) {
        try {
          new URL(u);
        } catch {
          return res.status(400).json({ error: `Invalid redirect URI: ${u}` });
        }
      }
    }

    const updated = await query(
      `UPDATE applications
       SET name = COALESCE($1::text, name),
           description = COALESCE($2::text, description),
           redirect_uris = COALESCE($3::text[], redirect_uris),
           is_active = COALESCE($4::boolean, is_active),
           updated_at = NOW()
       WHERE id = $5::uuid
       RETURNING id, app_code, name, description, client_id, redirect_uris, is_active`,
      [
        name !== undefined ? String(name).trim() : null,
        description !== undefined ? String(description).trim() : null,
        cleanUris,
        typeof isActive === 'boolean' ? isActive : null,
        appId
      ]
    );
    if (!updated.rows[0]) return res.status(404).json({ error: 'Application not found.' });
    return res.json({ application: updated.rows[0] });
  } catch (err) {
    return next(err);
  }
});

router.post('/apps/:appId/rotate-secret', async (req, res, next) => {
  try {
    const { appId } = req.params;
    const clientSecret = generateClientSecret();
    const updated = await query(
      `UPDATE applications
       SET client_secret_hash = $1::text, updated_at = NOW()
       WHERE id = $2::uuid
       RETURNING id, app_code, client_id`,
      [sha256(clientSecret), appId]
    );
    if (!updated.rows[0]) return res.status(404).json({ error: 'Application not found.' });
    return res.json({ application: updated.rows[0], clientSecret });
  } catch (err) {
    return next(err);
  }
});

router.post('/apps/:appId/roles', async (req, res, next) => {
  try {
    const { appId } = req.params;
    const { roleCode, roleName, description = '' } = req.body || {};
    const rc = String(roleCode || '').trim().toUpperCase().replace(/\s+/g, '_');
    if (!rc || !/^[A-Z0-9_-]{2,64}$/.test(rc)) {
      return res.status(400).json({ error: 'roleCode must be 2-64 chars (uppercase letters, numbers, _ or -).' });
    }
    const rn = String(roleName || rc).trim();
    const inserted = await query(
      `INSERT INTO app_roles (application_id, role_code, role_name, description)
       VALUES ($1::uuid, $2::text, $3::text, $4::text)
       RETURNING id, application_id, role_code, role_name, description, is_active`,
      [appId, rc, rn, String(description).trim()]
    );
    return res.status(201).json({ role: inserted.rows[0] });
  } catch (err) {
    if (err.code === '23505') {
      return res.status(409).json({ error: 'This roleCode already exists for the application.' });
    }
    return next(err);
  }
});

router.patch('/roles/:roleId', async (req, res, next) => {
  try {
    const { roleId } = req.params;
    const { roleName, description, isActive } = req.body || {};
    const updated = await query(
      `UPDATE app_roles
       SET role_name = COALESCE($1::text, role_name),
           description = COALESCE($2::text, description),
           is_active = COALESCE($3::boolean, is_active)
       WHERE id = $4::uuid
       RETURNING id, application_id, role_code, role_name, description, is_active`,
      [
        roleName !== undefined ? String(roleName).trim() : null,
        description !== undefined ? String(description).trim() : null,
        typeof isActive === 'boolean' ? isActive : null,
        roleId
      ]
    );
    if (!updated.rows[0]) return res.status(404).json({ error: 'Role not found.' });
    return res.json({ role: updated.rows[0] });
  } catch (err) {
    return next(err);
  }
});

// ---------------- Organizations, Org Admins & Org-App Links ----------------

router.get('/orgs', async (_req, res, next) => {
  try {
    const [orgsRes, adminsRes, linksRes] = await Promise.all([
      query(
        `SELECT o.id, o.org_code, o.name, o.is_active, o.created_at,
                COUNT(DISTINCT m.user_id) FILTER (WHERE m.is_active)::int AS active_user_count
         FROM organizations o
         LEFT JOIN organization_memberships m ON m.organization_id = o.id
         GROUP BY o.id
         ORDER BY o.created_at DESC`
      ),
      query(
        `SELECT m.organization_id, m.user_id, m.is_org_admin, m.is_active,
                u.email, u.full_name, u.is_active AS user_global_active
         FROM organization_memberships m
         JOIN users u ON u.id = m.user_id
         WHERE m.is_org_admin = TRUE
         ORDER BY u.email ASC`
      ),
      query(
        `SELECT oa.organization_id, oa.application_id, oa.is_active,
                a.app_code, a.name AS app_name, a.is_active AS app_global_active
         FROM organization_applications oa
         JOIN applications a ON a.id = oa.application_id
         ORDER BY a.name ASC`
      )
    ]);

    const adminsByOrg = new Map();
    for (const a of adminsRes.rows) {
      if (!adminsByOrg.has(a.organization_id)) adminsByOrg.set(a.organization_id, []);
      adminsByOrg.get(a.organization_id).push(a);
    }

    const linksByOrg = new Map();
    for (const l of linksRes.rows) {
      if (!linksByOrg.has(l.organization_id)) linksByOrg.set(l.organization_id, []);
      linksByOrg.get(l.organization_id).push(l);
    }

    const organizations = orgsRes.rows.map((o) => ({
      ...o,
      orgAdmins: adminsByOrg.get(o.id) || [],
      linkedApps: linksByOrg.get(o.id) || []
    }));

    return res.json({ organizations });
  } catch (err) {
    return next(err);
  }
});

router.post('/orgs', async (req, res, next) => {
  try {
    const { orgCode, name, adminEmail, adminName, adminTempPassword, applicationIds = [] } = req.body || {};
    const normalizedOrgCode = String(orgCode || '').trim().toUpperCase();
    if (!normalizedOrgCode || !/^[A-Z0-9_-]{2,64}$/.test(normalizedOrgCode)) {
      return res.status(400).json({ error: 'orgCode must be 2-64 chars (uppercase letters, numbers, - or _).' });
    }
    if (!name || !String(name).trim()) {
      return res.status(400).json({ error: 'Organization name is required.' });
    }
    const normalizedEmail = String(adminEmail || '').trim().toLowerCase();
    if (!normalizedEmail || !normalizedEmail.includes('@')) {
      return res.status(400).json({ error: 'A valid Application_Organization_Admin email is required.' });
    }

    const result = await withTransaction(async (client) => {
      const orgRes = await client.query(
        `INSERT INTO organizations (org_code, name)
         VALUES ($1::text, $2::text)
         RETURNING id, org_code, name, is_active, created_at`,
        [normalizedOrgCode, String(name).trim()]
      );
      const org = orgRes.rows[0];

      let userRes = await client.query('SELECT id, email, full_name FROM users WHERE email = $1::text', [normalizedEmail]);
      let adminUser = userRes.rows[0];
      let createdNewUser = false;

      if (!adminUser) {
        if (!adminTempPassword || String(adminTempPassword).length < 8) {
          throw Object.assign(new Error('Temporary password (min 8 chars) is required for a new Org Admin user.'), { status: 400 });
        }
        const pwHash = await hashPassword(String(adminTempPassword));
        const insUser = await client.query(
          `INSERT INTO users (email, full_name, password_hash, must_change_password)
           VALUES ($1::text, $2::text, $3::text, TRUE)
           RETURNING id, email, full_name`,
          [normalizedEmail, String(adminName || normalizedEmail.split('@')[0]).trim(), pwHash]
        );
        adminUser = insUser.rows[0];
        createdNewUser = true;
      }

      await client.query(
        `INSERT INTO organization_memberships (organization_id, user_id, is_org_admin, is_active)
         VALUES ($1::uuid, $2::uuid, TRUE, TRUE)
         ON CONFLICT (organization_id, user_id)
         DO UPDATE SET is_org_admin = TRUE, is_active = TRUE, updated_at = NOW()`,
        [org.id, adminUser.id]
      );

      for (const appId of applicationIds) {
        await client.query(
          `INSERT INTO organization_applications (organization_id, application_id, is_active)
           VALUES ($1::uuid, $2::uuid, TRUE)
           ON CONFLICT (organization_id, application_id) DO UPDATE SET is_active = TRUE`,
          [org.id, appId]
        );
      }

      return { org, adminUser, createdNewUser };
    });

    return res.status(201).json(result);
  } catch (err) {
    if (err.code === '23505') {
      return res.status(409).json({ error: 'An organization with that orgCode already exists.' });
    }
    return next(err);
  }
});

router.patch('/orgs/:orgId', async (req, res, next) => {
  try {
    const { orgId } = req.params;
    const { name, isActive } = req.body || {};
    const updated = await query(
      `UPDATE organizations
       SET name = COALESCE($1::text, name),
           is_active = COALESCE($2::boolean, is_active),
           updated_at = NOW()
       WHERE id = $3::uuid
       RETURNING id, org_code, name, is_active`,
      [
        name !== undefined ? String(name).trim() : null,
        typeof isActive === 'boolean' ? isActive : null,
        orgId
      ]
    );
    if (!updated.rows[0]) return res.status(404).json({ error: 'Organization not found.' });
    return res.json({ organization: updated.rows[0] });
  } catch (err) {
    return next(err);
  }
});

router.post('/orgs/:orgId/admins', async (req, res, next) => {
  try {
    const { orgId } = req.params;
    const { email, fullName, tempPassword } = req.body || {};
    const normalizedEmail = String(email || '').trim().toLowerCase();
    if (!normalizedEmail || !normalizedEmail.includes('@')) {
      return res.status(400).json({ error: 'Valid email is required.' });
    }

    const result = await withTransaction(async (client) => {
      const orgCheck = await client.query('SELECT id FROM organizations WHERE id = $1::uuid', [orgId]);
      if (!orgCheck.rows[0]) {
        throw Object.assign(new Error('Organization not found.'), { status: 404 });
      }

      let uRes = await client.query('SELECT id, email, full_name FROM users WHERE email = $1::text', [normalizedEmail]);
      let user = uRes.rows[0];
      if (!user) {
        if (!tempPassword || String(tempPassword).length < 8) {
          throw Object.assign(new Error('Temporary password (min 8 chars) is required for a new user.'), { status: 400 });
        }
        const pwHash = await hashPassword(String(tempPassword));
        const ins = await client.query(
          `INSERT INTO users (email, full_name, password_hash, must_change_password)
           VALUES ($1::text, $2::text, $3::text, TRUE)
           RETURNING id, email, full_name`,
          [normalizedEmail, String(fullName || normalizedEmail.split('@')[0]).trim(), pwHash]
        );
        user = ins.rows[0];
      }

      await client.query(
        `INSERT INTO organization_memberships (organization_id, user_id, is_org_admin, is_active)
         VALUES ($1::uuid, $2::uuid, TRUE, TRUE)
         ON CONFLICT (organization_id, user_id)
         DO UPDATE SET is_org_admin = TRUE, is_active = TRUE, updated_at = NOW()`,
        [orgId, user.id]
      );

      return user;
    });

    return res.status(201).json({ admin: result });
  } catch (err) {
    return next(err);
  }
});

router.patch('/orgs/:orgId/admins/:userId', async (req, res, next) => {
  try {
    const { orgId, userId } = req.params;
    const { isActive, isOrgAdmin } = req.body || {};
    const updated = await query(
      `UPDATE organization_memberships
       SET is_active = COALESCE($1::boolean, is_active),
           is_org_admin = COALESCE($2::boolean, is_org_admin),
           updated_at = NOW()
       WHERE organization_id = $3::uuid AND user_id = $4::uuid
       RETURNING organization_id, user_id, is_org_admin, is_active`,
      [
        typeof isActive === 'boolean' ? isActive : null,
        typeof isOrgAdmin === 'boolean' ? isOrgAdmin : null,
        orgId,
        userId
      ]
    );
    if (!updated.rows[0]) return res.status(404).json({ error: 'Org Admin membership not found.' });
    return res.json({ membership: updated.rows[0] });
  } catch (err) {
    return next(err);
  }
});

router.post('/orgs/:orgId/apps', async (req, res, next) => {
  try {
    const { orgId } = req.params;
    const { applicationId } = req.body || {};
    if (!applicationId) return res.status(400).json({ error: 'applicationId is required.' });

    const linked = await query(
      `INSERT INTO organization_applications (organization_id, application_id, is_active)
       VALUES ($1::uuid, $2::uuid, TRUE)
       ON CONFLICT (organization_id, application_id)
       DO UPDATE SET is_active = TRUE
       RETURNING id, organization_id, application_id, is_active`,
      [orgId, applicationId]
    );
    return res.status(201).json({ link: linked.rows[0] });
  } catch (err) {
    return next(err);
  }
});

router.patch('/orgs/:orgId/apps/:appId', async (req, res, next) => {
  try {
    const { orgId, appId } = req.params;
    const { isActive } = req.body || {};
    if (typeof isActive !== 'boolean') {
      return res.status(400).json({ error: 'isActive boolean is required.' });
    }
    const updated = await query(
      `UPDATE organization_applications
       SET is_active = $1::boolean
       WHERE organization_id = $2::uuid AND application_id = $3::uuid
       RETURNING id, organization_id, application_id, is_active`,
      [isActive, orgId, appId]
    );
    if (!updated.rows[0]) return res.status(404).json({ error: 'Organization-Application link not found.' });
    return res.json({ link: updated.rows[0] });
  } catch (err) {
    return next(err);
  }
});

export default router;
