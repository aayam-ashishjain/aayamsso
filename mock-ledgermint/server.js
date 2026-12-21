import 'dotenv/config';
import crypto from 'crypto';
import express from 'express';
import cookieParser from 'cookie-parser';
import jwt from 'jsonwebtoken';

const app = express();
app.use(cookieParser());

const PORT = Number(process.env.PORT || 5001);
const SSO_API = (process.env.AAYAM_SSO_API || 'http://localhost:4000').replace(/\/+$/, '');
const CLIENT_ID = process.env.CLIENT_ID || 'aayam_ledgermint_localdemo';
const CLIENT_SECRET = process.env.CLIENT_SECRET || 'aayam_sec_ledgermint_localdemo_secret_2026';
const REDIRECT_URI = process.env.REDIRECT_URI || `http://localhost:${PORT}/auth/callback`;

// Verify RS256 JWT strictly using AayamSSO's public JWKS endpoint
async function verifyWithJwks(token) {
  const decodedHeader = jwt.decode(token, { complete: true });
  if (!decodedHeader?.header?.kid) {
    throw new Error('JWT missing kid header');
  }
  const res = await fetch(`${SSO_API}/.well-known/jwks.json`);
  if (!res.ok) throw new Error('Failed to fetch AayamSSO JWKS');
  const { keys } = await res.json();
  const jwk = keys.find((k) => k.kid === decodedHeader.header.kid) || keys[0];
  if (!jwk) throw new Error('No matching JWK found');

  const publicKey = crypto.createPublicKey({ key: jwk, format: 'jwk' });
  return jwt.verify(token, publicKey, {
    algorithms: ['RS256'],
    issuer: SSO_API,
    audience: 'ledgermint'
  });
}

app.get('/', async (req, res) => {
  const token = req.cookies?.ledgermint_token;
  let claims = null;
  let verifyError = '';

  if (token) {
    try {
      claims = await verifyWithJwks(token);
    } catch (err) {
      verifyError = err.message;
    }
  }

  res.send(`<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <title>Mock LedgerMint — AayamSSO Test Client</title>
  <style>
    body { font-family: system-ui, sans-serif; background: #f8fafc; color: #0f172a; margin: 40px auto; max-width: 720px; padding: 0 16px; }
    .card { background: #fff; border: 1px solid #e2e8f0; border-radius: 12px; padding: 24px; }
    .btn { display: inline-block; background: #4f46e5; color: #fff; text-decoration: none; padding: 10px 16px; border-radius: 8px; font-weight: 600; margin-right: 8px; }
    .btn-outline { background: #fff; color: #334155; border: 1px solid #cbd5e1; }
    pre { background: #0f172a; color: #e2e8f0; padding: 16px; border-radius: 8px; overflow-x: auto; font-size: 13px; }
  </style>
</head>
<body>
  <div class="card">
    <h1>Mock LedgerMint (Port ${PORT})</h1>
    <p>Tests the full <strong>AayamSSO</strong> Auth Code Exchange + RS256 JWKS verification + Silent Cross-App SSO loop.</p>
    ${verifyError ? `<p style="color:#be123c">Token Verification Error: ${verifyError}</p>` : ''}
    ${
      claims
        ? `
      <p style="color:#047857;font-weight:600">Authenticated &amp; RS256 Signature Verified via /.well-known/jwks.json</p>
      <pre>${JSON.stringify(claims, null, 2)}</pre>
      <div style="margin-top:16px">
        <a class="btn" href="/login">Test Silent SSO (Re-authorize)</a>
        <a class="btn btn-outline" href="/local-logout">Local Logout Only</a>
        <a class="btn btn-outline" href="/global-logout">Global AayamSSO Logout</a>
      </div>
    `
        : `
      <div style="margin-top:16px">
        <a class="btn" href="/login">Sign in with AayamSSO</a>
      </div>
    `
    }
  </div>
</body>
</html>`);
});

app.get('/login', (req, res) => {
  const state = crypto.randomBytes(16).toString('hex');
  res.cookie('oauth_state', state, { httpOnly: true, sameSite: 'lax' });
  const authUrl = new URL(`${SSO_API}/api/auth/authorize`);
  authUrl.searchParams.set('client_id', CLIENT_ID);
  authUrl.searchParams.set('redirect_uri', REDIRECT_URI);
  authUrl.searchParams.set('state', state);
  res.redirect(302, authUrl.toString());
});

app.get('/auth/callback', async (req, res) => {
  try {
    const { code, state } = req.query;
    if (!code) return res.status(400).send('Missing authorization code');
    if (!state || state !== req.cookies?.oauth_state) {
      return res.status(400).send('Invalid OAuth state (CSRF check failed)');
    }
    res.clearCookie('oauth_state');

    const tokenRes = await fetch(`${SSO_API}/api/auth/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        grant_type: 'authorization_code',
        code,
        client_id: CLIENT_ID,
        client_secret: CLIENT_SECRET,
        redirect_uri: REDIRECT_URI
      })
    });

    const data = await tokenRes.json();
    if (!tokenRes.ok) {
      return res.status(400).send(`Token exchange failed: ${JSON.stringify(data)}`);
    }

    // Verify RS256 signature before trusting token
    await verifyWithJwks(data.access_token);

    res.cookie('ledgermint_token', data.access_token, {
      httpOnly: true,
      sameSite: 'lax',
      maxAge: (data.expires_in || 3600) * 1000
    });
    return res.redirect(302, '/');
  } catch (err) {
    return res.status(500).send(`Callback error: ${err.message}`);
  }
});

app.get('/local-logout', (_req, res) => {
  res.clearCookie('ledgermint_token');
  res.redirect(302, '/');
});

app.get('/global-logout', (_req, res) => {
  res.clearCookie('ledgermint_token');
  const logoutUrl = new URL(`${SSO_API}/api/auth/logout`);
  logoutUrl.searchParams.set('post_logout_redirect_uri', `http://localhost:${PORT}/`);
  res.redirect(302, logoutUrl.toString());
});

app.listen(PORT, () => {
  console.log(`[Mock LedgerMint] Running at http://localhost:${PORT}`);
  console.log(`[Mock LedgerMint] Using AayamSSO API at ${SSO_API}`);
});
