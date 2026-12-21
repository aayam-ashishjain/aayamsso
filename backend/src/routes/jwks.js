import { Router } from 'express';
import { config } from '../config.js';
import { getPublicJwk } from '../utils/crypto.js';

const router = Router();

router.get('/.well-known/jwks.json', (_req, res) => {
  res.setHeader('Cache-Control', 'public, max-age=3600');
  res.json({
    keys: [getPublicJwk()]
  });
});

router.get('/.well-known/openid-configuration', (_req, res) => {
  const base = config.publicBackendUrl;
  res.json({
    issuer: base,
    authorization_endpoint: `${base}/api/auth/authorize`,
    token_endpoint: `${base}/api/auth/token`,
    jwks_uri: `${base}/.well-known/jwks.json`,
    end_session_endpoint: `${base}/api/auth/logout`,
    response_types_supported: ['code'],
    grant_types_supported: ['authorization_code'],
    id_token_signing_alg_values_supported: ['RS256']
  });
});

export default router;
