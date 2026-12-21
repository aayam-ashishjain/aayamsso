import { Router } from 'express';
import { query, withTransaction } from '../db.js';
import { requireOrgAdmin } from '../middleware/auth.js';
import { hashPassword } from '../utils/crypto.js';

const router = Router();
router.use(requireOrgAdmin);

// Organization details + linked active applications + their active roles
router.get('/context', async (req, res, next) => {
  try {
    const orgId = req.auth.organizationId;
    const [orgRes, appsRes, rolesRes] = await Promise.all([
      query('SELECT id, org_code, name, is_active FROM organizations WHERE id = $1::uuid', [orgId]),
      query(
        `SELECT a.id, a.app_code, a.name, a.description
         FROM organization_applications oa
         JOIN applications a ON a.id = oa.application_id
         WHERE oa.organization_id = $1::uuid AND oa.is_active = TRUE AND a.is_active = TRUE
         ORDER BY a.name ASC`,
        [orgId]
      ),
      query(
        `SELECT r.id, r.application_id, r.role_code, r.role_name, r.description
         FROM app_roles r
         JOIN organization_applications oa ON oa.application_id = r.application_id
         WHERE oa.organization_id = $1::uuid AND oa.is_active = TRUE AND r.is_active = TRUE
         ORDER BY r.role_code ASC`,
        [orgId]
      )
    ]);

    const rolesByApp = new Map();
    for (const r of rolesRes.rows) {
      if (!rolesByApp.has(r.application_id)) rolesByApp.set(r.application_id, []);
      rolesByApp.get(r.application_id).push(r);
    }

    return res.json({
      organization: orgRes.rows[0],
      linkedApplications: appsRes.rows.map((a) => ({
        ...a,
        roles: rolesByApp.get(a.id) || []
      }))
    });
  } catch (err) {
    return next(err);
  }
});

// List all users in this organization with per-application status and assigned multi-roles
router.get('/users', async (req, res, next) => {
  try {
    const orgId = req.auth.organizationId;
    const [membersRes, accessRes, rolesRes] = await Promise.all([
      query(
        `SELECT u.id, u.email, u.full_name, u.must_change_password, u.is_active AS user_global_active,
                m.is_org_admin, m.is_active AS membership_active, m.created_at
         FROM organization_memberships m
         JOIN users u ON u.id = m.user_id
         WHERE m.organization_id = $1::uuid
         ORDER BY m.is_org_admin DESC, u.full_name ASC`,
        [orgId]
      ),
      query(
        `SELECT uaa.id AS access_id, uaa.user_id, uaa.application_id, uaa.is_active,
                a.app_code, a.name AS app_name
         FROM user_app_access uaa
         JOIN applications a ON a.id = uaa.application_id
         WHERE uaa.organization_id = $1::uuid`,
        [orgId]
      ),
      query(
        `SELECT uar.user_app_access_id, r.id AS role_id, r.role_code, r.role_name, r.is_active
         FROM user_app_roles uar
         JOIN user_app_access uaa ON uaa.id = uar.user_app_access_id
         JOIN app_roles r ON r.id = uar.app_role_id
         WHERE uaa.organization_id = $1::uuid
         ORDER BY r.role_code ASC`,
        [orgId]
      )
    ]);

    const rolesByAccess = new Map();
    for (const r of rolesRes.rows) {
      if (!rolesByAccess.has(r.user_app_access_id)) rolesByAccess.set(r.user_app_access_id, []);
      rolesByAccess.get(r.user_app_access_id).push(r);
    }

    const accessByUser = new Map();
    for (const a of accessRes.rows) {
      if (!accessByUser.has(a.user_id)) accessByUser.set(a.user_id, []);
      accessByUser.get(a.user_id).push({
        accessId: a.access_id,
        applicationId: a.application_id,
        appCode: a.app_code,
        appName: a.app_name,
        isActive: a.is_active,
        roles: rolesByAccess.get(a.access_id) || []
      });
    }

    return res.json({
      users: membersRes.rows.map((u) => ({
        ...u,
        appAccess: accessByUser.get(u.id) || []
      }))
    });
  } catch (err) {
    return next(err);
  }
});

// Create (or attach existing) user to this organization with initial app + multi-role assignments
router.post('/users', async (req, res, next) => {
  try {
    const orgId = req.auth.organizationId;
    const { email, fullName, tempPassword, appAssignments = [] } = req.body || {};
    const normalizedEmail = String(email || '').trim().toLowerCase();
    if (!normalizedEmail || !normalizedEmail.includes('@')) {
      return res.status(400).json({ error: 'A valid user email is required.' });
    }

    const result = await withTransaction(async (client) => {
      let uRes = await client.query('SELECT id, email, full_name FROM users WHERE email = $1::text', [normalizedEmail]);
      let user = uRes.rows[0];
      let createdNewUser = false;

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
        createdNewUser = true;
      }

      await client.query(
        `INSERT INTO organization_memberships (organization_id, user_id, is_org_admin, is_active)
         VALUES ($1::uuid, $2::uuid, FALSE, TRUE)
         ON CONFLICT (organization_id, user_id)
         DO UPDATE SET is_active = TRUE, updated_at = NOW()`,
        [orgId, user.id]
      );

      for (const assignment of appAssignments) {
        const { applicationId, roleIds = [] } = assignment;
        if (!applicationId || !Array.isArray(roleIds) || roleIds.length === 0) continue;

        // Ensure application is actively linked to this organization
        const linkCheck = await client.query(
          `SELECT 1 FROM organization_applications oa
           JOIN applications a ON a.id = oa.application_id
           WHERE oa.organization_id = $1::uuid AND oa.application_id = $2::uuid AND oa.is_active = TRUE AND a.is_active = TRUE`,
          [orgId, applicationId]
        );
        if (linkCheck.rows.length === 0) {
          throw Object.assign(new Error('One of the selected applications is not linked to your organization.'), { status: 400 });
        }

        const validRoles = await client.query(
          `SELECT id FROM app_roles WHERE application_id = $1::uuid AND id = ANY($2::uuid[]) AND is_active = TRUE`,
          [applicationId, roleIds]
        );
        if (validRoles.rows.length === 0) continue;

        const accessRes = await client.query(
          `INSERT INTO user_app_access (organization_id, application_id, user_id, is_active)
           VALUES ($1::uuid, $2::uuid, $3::uuid, TRUE)
           ON CONFLICT (organization_id, application_id, user_id)
           DO UPDATE SET is_active = TRUE, updated_at = NOW()
           RETURNING id`,
          [orgId, applicationId, user.id]
        );
        const accessId = accessRes.rows[0].id;

        await client.query('DELETE FROM user_app_roles WHERE user_app_access_id = $1::uuid', [accessId]);
        for (const vr of validRoles.rows) {
          await client.query(
            `INSERT INTO user_app_roles (user_app_access_id, app_role_id)
             VALUES ($1::uuid, $2::uuid)
             ON CONFLICT DO NOTHING`,
            [accessId, vr.id]
          );
        }
      }

      return { user, createdNewUser };
    });

    return res.status(201).json(result);
  } catch (err) {
    return next(err);
  }
});

// Toggle user membership active/inactive within this organization
router.patch('/users/:userId/status', async (req, res, next) => {
  try {
    const orgId = req.auth.organizationId;
    const { userId } = req.params;
    const { isActive } = req.body || {};

    if (typeof isActive !== 'boolean') {
      return res.status(400).json({ error: 'isActive boolean is required.' });
    }
    if (userId === req.auth.userId && !isActive) {
      return res.status(400).json({ error: 'You cannot deactivate your own Organization Admin membership.' });
    }

    const updated = await query(
      `UPDATE organization_memberships
       SET is_active = $1::boolean, updated_at = NOW()
       WHERE organization_id = $2::uuid AND user_id = $3::uuid
       RETURNING organization_id, user_id, is_active`,
      [isActive, orgId, userId]
    );
    if (!updated.rows[0]) return res.status(404).json({ error: 'User membership not found in this organization.' });
    return res.json({ membership: updated.rows[0] });
  } catch (err) {
    return next(err);
  }
});

// Upsert a user's per-application access and multi-role set
router.put('/users/:userId/apps/:appId', async (req, res, next) => {
  try {
    const orgId = req.auth.organizationId;
    const { userId, appId } = req.params;
    const { isActive = true, roleIds = [] } = req.body || {};

    await withTransaction(async (client) => {
      const memCheck = await client.query(
        'SELECT 1 FROM organization_memberships WHERE organization_id = $1::uuid AND user_id = $2::uuid',
        [orgId, userId]
      );
      if (memCheck.rows.length === 0) {
        throw Object.assign(new Error('User does not belong to your organization.'), { status: 404 });
      }

      const linkCheck = await client.query(
        `SELECT 1 FROM organization_applications oa
         JOIN applications a ON a.id = oa.application_id
         WHERE oa.organization_id = $1::uuid AND oa.application_id = $2::uuid AND oa.is_active = TRUE AND a.is_active = TRUE`,
        [orgId, appId]
      );
      if (linkCheck.rows.length === 0) {
        throw Object.assign(new Error('Application is not actively linked to your organization.'), { status: 400 });
      }

      const accessRes = await client.query(
        `INSERT INTO user_app_access (organization_id, application_id, user_id, is_active)
         VALUES ($1::uuid, $2::uuid, $3::uuid, $4::boolean)
         ON CONFLICT (organization_id, application_id, user_id)
         DO UPDATE SET is_active = $4::boolean, updated_at = NOW()
         RETURNING id`,
        [orgId, appId, userId, Boolean(isActive)]
      );
      const accessId = accessRes.rows[0].id;

      await client.query('DELETE FROM user_app_roles WHERE user_app_access_id = $1::uuid', [accessId]);
      if (Array.isArray(roleIds) && roleIds.length > 0) {
        const validRoles = await client.query(
          'SELECT id FROM app_roles WHERE application_id = $1::uuid AND id = ANY($2::uuid[]) AND is_active = TRUE',
          [appId, roleIds]
        );
        for (const r of validRoles.rows) {
          await client.query(
            'INSERT INTO user_app_roles (user_app_access_id, app_role_id) VALUES ($1::uuid, $2::uuid) ON CONFLICT DO NOTHING',
            [accessId, r.id]
          );
        }
      }
    });

    return res.json({ ok: true });
  } catch (err) {
    return next(err);
  }
});

// Quick toggle: activate / deactivate user for a specific application in this org
router.patch('/users/:userId/apps/:appId/status', async (req, res, next) => {
  try {
    const orgId = req.auth.organizationId;
    const { userId, appId } = req.params;
    const { isActive } = req.body || {};
    if (typeof isActive !== 'boolean') {
      return res.status(400).json({ error: 'isActive boolean is required.' });
    }

    const updated = await query(
      `UPDATE user_app_access
       SET is_active = $1::boolean, updated_at = NOW()
       WHERE organization_id = $2::uuid AND application_id = $3::uuid AND user_id = $4::uuid
       RETURNING id, is_active`,
      [isActive, orgId, appId, userId]
    );
    if (!updated.rows[0]) {
      return res.status(404).json({ error: 'User has no access record for this application yet.' });
    }
    return res.json({ access: updated.rows[0] });
  } catch (err) {
    return next(err);
  }
});

// Reset temporary password for a member of this organization
router.post('/users/:userId/reset-password', async (req, res, next) => {
  try {
    const orgId = req.auth.organizationId;
    const { userId } = req.params;
    const { tempPassword } = req.body || {};

    if (!tempPassword || String(tempPassword).length < 8) {
      return res.status(400).json({ error: 'Temporary password must be at least 8 characters.' });
    }

    const check = await query(
      `SELECT u.id, u.is_super_admin
       FROM organization_memberships m
       JOIN users u ON u.id = m.user_id
       WHERE m.organization_id = $1::uuid AND m.user_id = $2::uuid`,
      [orgId, userId]
    );
    const target = check.rows[0];
    if (!target) return res.status(404).json({ error: 'User not found in your organization.' });
    if (target.is_super_admin) {
      return res.status(403).json({ error: 'Cannot reset password for the AayamSSO Super Admin.' });
    }

    const pwHash = await hashPassword(String(tempPassword));
    await query(
      'UPDATE users SET password_hash = $1::text, must_change_password = TRUE, updated_at = NOW() WHERE id = $2::uuid',
      [pwHash, userId]
    );

    return res.json({ ok: true });
  } catch (err) {
    return next(err);
  }
});

export default router;
