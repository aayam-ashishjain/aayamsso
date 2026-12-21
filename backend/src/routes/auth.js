import { Router } from 'express';
import { config } from '../config.js';
import { query, withTransaction } from '../db.js';
import {
  generateRandomToken,
  hashPassword,
  safeHashEqual,
  sha256,
  signAccessToken,
  signPortalToken,
  verifyInternalToken,
  verifyPassword
} from '../utils/crypto.js';
import { verifyGoogleCredential } from '../utils/googleAuth.js';
import { requirePortalAuth } from '../middleware/auth.js';

const router = Router();

function cookieOptions(maxAgeMs) {
  return {
    httpOnly: true,
    secure: config.isProd,
    sameSite: config.isProd ? 'none' : 'lax',
    path: '/',
    maxAge: maxAgeMs
  };
}

async function validateClientAndRedirect(clientId, redirectUri) {
  if (!clientId || !redirectUri) {
    return { error: 'client_id and redirect_uri are required.' };
  }
  const appRes = await query(
    'SELECT id, app_code, name, client_id, redirect_uris, is_active FROM applications WHERE client_id = $1::text',
    [clientId]
  );
  const app = appRes.rows[0];
  if (!app || !app.is_active) {
    return { error: 'Unknown or inactive application client_id.' };
  }
  if (!Array.isArray(app.redirect_uris) || !app.redirect_uris.includes(redirectUri)) {
    return { error: 'redirect_uri is not registered for this application.' };
  }
  return { app };
}

async function resolveUserAppAuthorization(userId, organizationId, applicationId) {
  const sql = `
    SELECT
      u.id AS user_id,
      u.email,
      u.full_name,
      u.is_active AS user_active,
      u.must_change_password,
      o.id AS org_id,
      o.org_code,
      o.name AS org_name,
      o.is_active AS org_active,
      a.id AS app_id,
      a.app_code,
      a.name AS app_name,
      a.is_active AS app_active,
      oa.is_active AS org_app_active,
      om.is_active AS member_active,
      om.is_org_admin,
      uaa.id AS access_id,
      uaa.is_active AS app_access_active
    FROM users u
    JOIN organizations o ON o.id = $2::uuid
    JOIN applications a ON a.id = $3::uuid
    LEFT JOIN organization_applications oa
      ON oa.organization_id = o.id AND oa.application_id = a.id
    LEFT JOIN organization_memberships om
      ON om.organization_id = o.id AND om.user_id = u.id
    LEFT JOIN user_app_access uaa
      ON uaa.organization_id = o.id AND uaa.application_id = a.id AND uaa.user_id = u.id
    WHERE u.id = $1::uuid
  `;
  const res = await query(sql, [userId, organizationId, applicationId]);
  const row = res.rows[0];
  if (!row || !row.user_active) return { ok: false, error: 'User account is inactive.' };
  if (!row.org_active) return { ok: false, error: 'Organization is deactivated.' };
  if (!row.app_active) return { ok: false, error: 'Application is deactivated.' };
  if (!row.org_app_active) return { ok: false, error: 'This organization is not linked to the requested application.' };
  if (!row.member_active) return { ok: false, error: 'You are not an active member of this organization.' };
  if (!row.access_id || !row.app_access_active) {
    return { ok: false, error: 'Your access to this application has not been enabled or was deactivated by your Organization Admin.' };
  }

  const rolesRes = await query(
    `SELECT r.role_code
     FROM user_app_roles uar
     JOIN app_roles r ON r.id = uar.app_role_id
     WHERE uar.user_app_access_id = $1::uuid AND r.is_active = TRUE
     ORDER BY r.role_code ASC`,
    [row.access_id]
  );
  const roles = rolesRes.rows.map((r) => r.role_code);
  if (roles.length === 0) {
    return { ok: false, error: 'No active roles are assigned to your account for this application.' };
  }

  return { ok: true, row, roles };
}

async function createAuthCode(applicationId, organizationId, userId, redirectUri) {
  const rawCode = generateRandomToken(32);
  const expiresAt = new Date(Date.now() + config.authCodeTtlSeconds * 1000);
  await query(
    `INSERT INTO auth_codes (code_hash, application_id, organization_id, user_id, redirect_uri, expires_at)
     VALUES ($1::text, $2::uuid, $3::uuid, $4::uuid, $5::text, $6::timestamptz)`,
    [sha256(rawCode), applicationId, organizationId, userId, redirectUri, expiresAt]
  );
  return rawCode;
}

async function createSsoSessionWithGrant(userId, organizationId) {
  const rawSession = generateRandomToken(32);
  const rawGrant = generateRandomToken(32);
  const expiresAt = new Date(Date.now() + config.ssoSessionHours * 3600 * 1000);
  const grantExpiresAt = new Date(Date.now() + 60 * 1000);
  await query(
    `INSERT INTO sso_sessions (session_token_hash, grant_hash, grant_expires_at, user_id, organization_id, expires_at)
     VALUES ($1::text, $2::text, $3::timestamptz, $4::uuid, $5::uuid, $6::timestamptz)`,
    [sha256(rawSession), sha256(rawGrant), grantExpiresAt, userId, organizationId, expiresAt]
  );
  return { rawSession, rawGrant, expiresAt };
}

function appendRedirectParams(redirectUri, params) {
  const url = new URL(redirectUri);
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null && v !== '') {
      url.searchParams.set(k, String(v));
    }
  }
  return url.toString();
}

// 1. Entry point from calling apps (LedgerMint, StagePulse, etc.)
router.get('/authorize', async (req, res, next) => {
  try {
    const clientId = String(req.query.client_id || '');
    const redirectUri = String(req.query.redirect_uri || '');
    const state = String(req.query.state || '');
    const requestedOrgCode = String(req.query.org_code || '').trim().toUpperCase();
    const prompt = String(req.query.prompt || '');

    const { app, error } = await validateClientAndRedirect(clientId, redirectUri);
    if (error) {
      return res.status(400).json({ error });
    }

    const sessionCookie = req.cookies?.[config.ssoCookieName];
    if (sessionCookie && prompt !== 'login') {
      const sessRes = await query(
        `SELECT s.user_id, s.organization_id, o.org_code
         FROM sso_sessions s
         JOIN organizations o ON o.id = s.organization_id
         WHERE s.session_token_hash = $1::text AND s.expires_at > NOW()`,
        [sha256(sessionCookie)]
      );
      const sess = sessRes.rows[0];
      if (sess && (!requestedOrgCode || sess.org_code === requestedOrgCode)) {
        const authz = await resolveUserAppAuthorization(sess.user_id, sess.organization_id, app.id);
        if (authz.ok && !authz.row.must_change_password) {
          const code = await createAuthCode(app.id, sess.organization_id, sess.user_id, redirectUri);
          return res.redirect(302, appendRedirectParams(redirectUri, { code, state }));
        }
      }
    }

    const loginUrl = appendRedirectParams(`${config.frontendUrl}/sso/login`, {
      client_id: clientId,
      redirect_uri: redirectUri,
      state,
      org_code: requestedOrgCode
    });
    return res.redirect(302, loginUrl);
  } catch (err) {
    return next(err);
  }
});

// 2. Metadata for the hosted SSO login page
router.get('/client-info', async (req, res, next) => {
  try {
    const clientId = String(req.query.client_id || '');
    const redirectUri = String(req.query.redirect_uri || '');
    const { app, error } = await validateClientAndRedirect(clientId, redirectUri);
    if (error) return res.status(400).json({ error });
    return res.json({
      clientId: app.client_id,
      appCode: app.app_code,
      appName: app.name
    });
  } catch (err) {
    return next(err);
  }
});

// 3. Hosted SSO login submission (Org Code + Email/Password OR Google ID Token)
router.post('/sso-login', async (req, res, next) => {
  try {
    const { clientId, redirectUri, state = '', orgCode, email, password, googleCredential } = req.body || {};

    const { app, error } = await validateClientAndRedirect(clientId, redirectUri);
    if (error) return res.status(400).json({ error });

    const normalizedOrgCode = String(orgCode || '').trim().toUpperCase();
    if (!normalizedOrgCode) {
      return res.status(400).json({ error: 'Organization Code is mandatory.' });
    }

    const orgRes = await query(
      'SELECT id, org_code, name, is_active FROM organizations WHERE org_code = $1::text',
      [normalizedOrgCode]
    );
    const org = orgRes.rows[0];
    if (!org || !org.is_active) {
      return res.status(403).json({ error: 'Invalid or deactivated Organization Code.' });
    }

    let user = null;
    let usedGoogle = false;

    if (googleCredential) {
      usedGoogle = true;
      const gUser = await verifyGoogleCredential(googleCredential);
      const uRes = await query(
        'SELECT id, email, full_name, password_hash, must_change_password, google_sub, is_active FROM users WHERE email = $1::text',
        [gUser.email]
      );
      user = uRes.rows[0];
      if (!user) {
        return res.status(403).json({ error: `No AayamSSO account exists for ${gUser.email}. Ask your Organization Admin to add you.` });
      }
      if (!user.google_sub) {
        await query('UPDATE users SET google_sub = $1::text, updated_at = NOW() WHERE id = $2::uuid', [gUser.sub, user.id]);
      }
    } else {
      const normalizedEmail = String(email || '').trim().toLowerCase();
      if (!normalizedEmail || !password) {
        return res.status(400).json({ error: 'Email and password are required.' });
      }
      const uRes = await query(
        'SELECT id, email, full_name, password_hash, must_change_password, is_active FROM users WHERE email = $1::text',
        [normalizedEmail]
      );
      user = uRes.rows[0];
      if (!user || !(await verifyPassword(String(password), user.password_hash))) {
        return res.status(401).json({ error: 'Invalid email or password.' });
      }
    }

    const authz = await resolveUserAppAuthorization(user.id, org.id, app.id);
    if (!authz.ok) {
      return res.status(403).json({ error: authz.error });
    }

    if (!usedGoogle && user.must_change_password) {
      const passwordChangeToken = signPortalToken(
        {
          purpose: 'force_password_change',
          userId: user.id,
          flow: 'sso',
          ssoContext: {
            clientId: app.client_id,
            applicationId: app.id,
            organizationId: org.id,
            redirectUri,
            state
          }
        },
        '15m'
      );
      return res.json({
        requiresPasswordChange: true,
        passwordChangeToken
      });
    }

    const { rawSession, rawGrant } = await createSsoSessionWithGrant(user.id, org.id);
    const code = await createAuthCode(app.id, org.id, user.id, redirectUri);

    res.cookie(config.ssoCookieName, rawSession, cookieOptions(config.ssoSessionHours * 3600 * 1000));

    const completeUrl = appendRedirectParams(`${config.publicBackendUrl}/api/auth/complete-sso`, {
      grant: rawGrant,
      code,
      state
    });

    return res.json({ completeUrl });
  } catch (err) {
    return next(err);
  }
});

// 4. First-party cookie setter & final redirect back to calling app
router.get('/complete-sso', async (req, res, next) => {
  try {
    const grant = String(req.query.grant || '');
    const code = String(req.query.code || '');
    const state = String(req.query.state || '');

    if (!grant || !code) {
      return res.status(400).json({ error: 'Missing grant or authorization code.' });
    }

    const codeRes = await query(
      `SELECT id, redirect_uri, user_id, organization_id
       FROM auth_codes
       WHERE code_hash = $1::text AND used_at IS NULL AND expires_at > NOW()`,
      [sha256(code)]
    );
    const authCodeRow = codeRes.rows[0];
    if (!authCodeRow) {
      return res.status(400).json({ error: 'Authorization code is invalid or expired.' });
    }

    // Rotate session token on top-level navigation so the first-party cookie is guaranteed set
    const rawSession = generateRandomToken(32);
    const sessRes = await query(
      `UPDATE sso_sessions
       SET session_token_hash = $1::text, grant_hash = NULL, grant_expires_at = NULL
       WHERE grant_hash = $2::text AND grant_expires_at > NOW() AND user_id = $3::uuid
       RETURNING id`,
      [sha256(rawSession), sha256(grant), authCodeRow.user_id]
    );

    if (sessRes.rows.length > 0) {
      res.cookie(config.ssoCookieName, rawSession, cookieOptions(config.ssoSessionHours * 3600 * 1000));
    }

    return res.redirect(302, appendRedirectParams(authCodeRow.redirect_uri, { code, state }));
  } catch (err) {
    return next(err);
  }
});

// 5. Backend-to-backend Authorization Code -> RS256 JWT exchange
router.post('/token', async (req, res, next) => {
  try {
    const { grant_type, code, client_id, client_secret, redirect_uri } = req.body || {};

    if (grant_type && grant_type !== 'authorization_code') {
      return res.status(400).json({ error: 'unsupported_grant_type' });
    }
    if (!code || !client_id || !client_secret || !redirect_uri) {
      return res.status(400).json({ error: 'invalid_request', error_description: 'code, client_id, client_secret, and redirect_uri are required.' });
    }

    const appRes = await query(
      'SELECT id, app_code, name, client_id, client_secret_hash, is_active FROM applications WHERE client_id = $1::text',
      [String(client_id)]
    );
    const app = appRes.rows[0];
    if (!app || !app.is_active || !safeHashEqual(String(client_secret), app.client_secret_hash)) {
      return res.status(401).json({ error: 'invalid_client', error_description: 'Invalid client credentials.' });
    }

    const consumed = await query(
      `UPDATE auth_codes
       SET used_at = NOW()
       WHERE code_hash = $1::text
         AND application_id = $2::uuid
         AND redirect_uri = $3::text
         AND used_at IS NULL
         AND expires_at > NOW()
       RETURNING user_id, organization_id, application_id`,
      [sha256(String(code)), app.id, String(redirect_uri)]
    );

    const codeRow = consumed.rows[0];
    if (!codeRow) {
      return res.status(400).json({ error: 'invalid_grant', error_description: 'Authorization code is invalid, already used, or expired.' });
    }

    const authz = await resolveUserAppAuthorization(codeRow.user_id, codeRow.organization_id, codeRow.application_id);
    if (!authz.ok) {
      return res.status(403).json({ error: 'access_denied', error_description: authz.error });
    }

    const { row, roles } = authz;
    const accessToken = signAccessToken({
      sub: row.user_id,
      aud: row.app_code,
      userId: row.user_id,
      email: row.email,
      fullName: row.full_name,
      organizationId: row.org_id,
      orgCode: row.org_code,
      orgName: row.org_name,
      appCode: row.app_code,
      roles,
      role: roles[0],
      isOrgAdmin: row.is_org_admin
    });

    return res.json({
      access_token: accessToken,
      token_type: 'Bearer',
      expires_in: config.accessTokenTtlSeconds,
      user: {
        userId: row.user_id,
        email: row.email,
        fullName: row.full_name,
        organizationId: row.org_id,
        orgCode: row.org_code,
        orgName: row.org_name,
        appCode: row.app_code,
        roles,
        role: roles[0],
        isOrgAdmin: row.is_org_admin
      }
    });
  } catch (err) {
    return next(err);
  }
});

// 6. AayamSSO Portal Login (Super Admin or Organization Admin)
router.post('/portal-login', async (req, res, next) => {
  try {
    const { mode = 'super_admin', orgCode, email, password, googleCredential } = req.body || {};

    let user = null;
    let usedGoogle = false;

    if (googleCredential) {
      usedGoogle = true;
      const gUser = await verifyGoogleCredential(googleCredential);
      const uRes = await query(
        'SELECT id, email, full_name, password_hash, must_change_password, google_sub, is_super_admin, is_active FROM users WHERE email = $1::text',
        [gUser.email]
      );
      user = uRes.rows[0];
      if (!user) {
        return res.status(403).json({ error: `Account ${gUser.email} is not registered in AayamSSO.` });
      }
      if (!user.google_sub) {
        await query('UPDATE users SET google_sub = $1::text, updated_at = NOW() WHERE id = $2::uuid', [gUser.sub, user.id]);
      }
    } else {
      const normalizedEmail = String(email || '').trim().toLowerCase();
      if (!normalizedEmail || !password) {
        return res.status(400).json({ error: 'Email and password are required.' });
      }
      const uRes = await query(
        'SELECT id, email, full_name, password_hash, must_change_password, is_super_admin, is_active FROM users WHERE email = $1::text',
        [normalizedEmail]
      );
      user = uRes.rows[0];
      if (!user || !(await verifyPassword(String(password), user.password_hash))) {
        return res.status(401).json({ error: 'Invalid email or password.' });
      }
    }

    if (!user.is_active) {
      return res.status(403).json({ error: 'This user account is deactivated.' });
    }

    let organization = null;

    if (mode === 'super_admin') {
      if (!user.is_super_admin) {
        return res.status(403).json({ error: 'Only the AayamSSO Super Admin can sign in here.' });
      }
    } else if (mode === 'org_admin') {
      const normalizedOrgCode = String(orgCode || '').trim().toUpperCase();
      if (!normalizedOrgCode) {
        return res.status(400).json({ error: 'Organization Code is required for Organization Admin sign-in.' });
      }
      const orgCheck = await query(
        `SELECT o.id, o.org_code, o.name, o.is_active AS org_active, m.is_org_admin, m.is_active AS member_active
         FROM organizations o
         JOIN organization_memberships m ON m.organization_id = o.id
         WHERE o.org_code = $1::text AND m.user_id = $2::uuid`,
        [normalizedOrgCode, user.id]
      );
      const row = orgCheck.rows[0];
      if (!row || !row.org_active) {
        return res.status(403).json({ error: 'Invalid or deactivated Organization Code.' });
      }
      if (!row.member_active || !row.is_org_admin) {
        return res.status(403).json({ error: 'You are not an active Organization Admin for this organization.' });
      }
      organization = { id: row.id, orgCode: row.org_code, name: row.name };
    } else {
      return res.status(400).json({ error: 'Invalid login mode.' });
    }

    if (!usedGoogle && user.must_change_password) {
      const passwordChangeToken = signPortalToken(
        {
          purpose: 'force_password_change',
          userId: user.id,
          flow: 'portal',
          portalContext: {
            mode,
            organization
          }
        },
        '15m'
      );
      return res.json({
        requiresPasswordChange: true,
        passwordChangeToken
      });
    }

    const token = signPortalToken({
      purpose: 'portal_session',
      userId: user.id,
      email: user.email,
      portalMode: mode,
      organizationId: organization?.id || null,
      orgCode: organization?.orgCode || null
    });

    return res.json({
      token,
      user: {
        id: user.id,
        email: user.email,
        fullName: user.full_name,
        isSuperAdmin: user.is_super_admin,
        portalMode: mode
      },
      organization
    });
  } catch (err) {
    return next(err);
  }
});

// 7. Mandatory first-login password change (completes either SSO flow or Portal login)
router.post('/change-password', async (req, res, next) => {
  try {
    const { passwordChangeToken, newPassword } = req.body || {};
    if (!passwordChangeToken || !newPassword) {
      return res.status(400).json({ error: 'Token and newPassword are required.' });
    }
    if (String(newPassword).length < 8) {
      return res.status(400).json({ error: 'New password must be at least 8 characters long.' });
    }

    let decoded;
    try {
      decoded = verifyInternalToken(passwordChangeToken, 'aayam-sso-portal');
    } catch {
      return res.status(401).json({ error: 'Password change link expired. Please sign in again.' });
    }

    if (decoded.purpose !== 'force_password_change') {
      return res.status(401).json({ error: 'Invalid password change token.' });
    }

    const newHash = await hashPassword(String(newPassword));
    const uRes = await query(
      `UPDATE users
       SET password_hash = $1::text, must_change_password = FALSE, updated_at = NOW()
       WHERE id = $2::uuid AND is_active = TRUE
       RETURNING id, email, full_name, is_super_admin`,
      [newHash, decoded.userId]
    );
    const user = uRes.rows[0];
    if (!user) {
      return res.status(404).json({ error: 'User not found or inactive.' });
    }

    if (decoded.flow === 'sso' && decoded.ssoContext) {
      const { applicationId, organizationId, redirectUri, state } = decoded.ssoContext;
      const authz = await resolveUserAppAuthorization(user.id, organizationId, applicationId);
      if (!authz.ok) {
        return res.status(403).json({ error: authz.error });
      }
      const { rawSession, rawGrant } = await createSsoSessionWithGrant(user.id, organizationId);
      const code = await createAuthCode(applicationId, organizationId, user.id, redirectUri);
      res.cookie(config.ssoCookieName, rawSession, cookieOptions(config.ssoSessionHours * 3600 * 1000));
      const completeUrl = appendRedirectParams(`${config.publicBackendUrl}/api/auth/complete-sso`, {
        grant: rawGrant,
        code,
        state
      });
      return res.json({ completeUrl });
    }

    if (decoded.flow === 'portal' && decoded.portalContext) {
      const { mode, organization } = decoded.portalContext;
      const token = signPortalToken({
        purpose: 'portal_session',
        userId: user.id,
        email: user.email,
        portalMode: mode,
        organizationId: organization?.id || null,
        orgCode: organization?.orgCode || null
      });
      return res.json({
        token,
        user: {
          id: user.id,
          email: user.email,
          fullName: user.full_name,
          isSuperAdmin: user.is_super_admin,
          portalMode: mode
        },
        organization
      });
    }

    return res.json({ ok: true });
  } catch (err) {
    return next(err);
  }
});

// 8. Current portal session profile
router.get('/me', requirePortalAuth, async (req, res, next) => {
  try {
    let organization = null;
    if (req.auth.organizationId) {
      const oRes = await query(
        'SELECT id, org_code, name, is_active FROM organizations WHERE id = $1::uuid',
        [req.auth.organizationId]
      );
      if (oRes.rows[0]) {
        organization = {
          id: oRes.rows[0].id,
          orgCode: oRes.rows[0].org_code,
          name: oRes.rows[0].name
        };
      }
    }
    return res.json({
      user: {
        id: req.auth.userId,
        email: req.auth.email,
        fullName: req.auth.fullName,
        isSuperAdmin: req.auth.isSuperAdmin,
        portalMode: req.auth.portalMode
      },
      organization
    });
  } catch (err) {
    return next(err);
  }
});

// 9. Global SSO Logout (supports both GET redirect from calling apps and POST from portal)
async function handleLogout(req, res, next) {
  try {
    const sessionCookie = req.cookies?.[config.ssoCookieName];
    if (sessionCookie) {
      await query('DELETE FROM sso_sessions WHERE session_token_hash = $1::text', [sha256(sessionCookie)]);
    }
    res.clearCookie(config.ssoCookieName, cookieOptions(0));

    const postLogoutRedirect = String(req.query.post_logout_redirect_uri || '');
    if (req.method === 'GET' && postLogoutRedirect) {
      let targetOrigin;
      try {
        targetOrigin = new URL(postLogoutRedirect).origin;
      } catch {
        return res.status(400).json({ error: 'Invalid post_logout_redirect_uri.' });
      }
      const appsRes = await query('SELECT redirect_uris FROM applications WHERE is_active = TRUE');
      const allowedOrigins = new Set([new URL(config.frontendUrl).origin]);
      for (const row of appsRes.rows) {
        for (const uri of row.redirect_uris || []) {
          try {
            allowedOrigins.add(new URL(uri).origin);
          } catch {}
        }
      }
      if (allowedOrigins.has(targetOrigin)) {
        return res.redirect(302, postLogoutRedirect);
      }
      return res.status(400).json({ error: 'post_logout_redirect_uri origin is not registered.' });
    }

    return res.json({ ok: true });
  } catch (err) {
    return next(err);
  }
}

router.get('/logout', handleLogout);
router.post('/logout', handleLogout);

export default router;
