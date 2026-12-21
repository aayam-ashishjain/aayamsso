import { verifyInternalToken } from '../utils/crypto.js';
import { query } from '../db.js';

export function extractBearer(req) {
  const header = req.headers.authorization || '';
  if (header.startsWith('Bearer ')) {
    return header.slice(7).trim();
  }
  return null;
}

export async function requirePortalAuth(req, res, next) {
  try {
    const token = extractBearer(req);
    if (!token) {
      return res.status(401).json({ error: 'Authentication required.' });
    }
    const decoded = verifyInternalToken(token, 'aayam-sso-portal');
    if (decoded.purpose !== 'portal_session') {
      return res.status(401).json({ error: 'Invalid portal token.' });
    }

    const userRes = await query(
      'SELECT id, email, full_name, is_super_admin, is_active FROM users WHERE id = $1::uuid',
      [decoded.userId]
    );
    const user = userRes.rows[0];
    if (!user || !user.is_active) {
      return res.status(401).json({ error: 'Account is inactive or no longer exists.' });
    }

    req.auth = {
      userId: user.id,
      email: user.email,
      fullName: user.full_name,
      isSuperAdmin: user.is_super_admin,
      portalMode: decoded.portalMode,
      organizationId: decoded.organizationId || null,
      orgCode: decoded.orgCode || null
    };
    return next();
  } catch (err) {
    return res.status(401).json({ error: 'Session expired or invalid. Please sign in again.' });
  }
}

export function requireSuperAdmin(req, res, next) {
  return requirePortalAuth(req, res, () => {
    if (!req.auth.isSuperAdmin || req.auth.portalMode !== 'super_admin') {
      return res.status(403).json({ error: 'Super Admin privileges required.' });
    }
    return next();
  });
}

export function requireOrgAdmin(req, res, next) {
  return requirePortalAuth(req, res, async () => {
    try {
      if (req.auth.portalMode !== 'org_admin' || !req.auth.organizationId) {
        return res.status(403).json({ error: 'Organization Admin session required.' });
      }
      const check = await query(
        `SELECT o.is_active AS org_active, m.is_org_admin, m.is_active AS member_active
         FROM organizations o
         JOIN organization_memberships m ON m.organization_id = o.id
         WHERE o.id = $1::uuid AND m.user_id = $2::uuid`,
        [req.auth.organizationId, req.auth.userId]
      );
      const row = check.rows[0];
      if (!row || !row.org_active || !row.member_active || !row.is_org_admin) {
        return res.status(403).json({ error: 'Organization Admin access has been revoked or deactivated.' });
      }
      return next();
    } catch (err) {
      return next(err);
    }
  });
}
