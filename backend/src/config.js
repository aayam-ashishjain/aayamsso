import 'dotenv/config';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEV_KEYS_PATH = path.resolve(__dirname, '../.dev-keys.json');

function normalizePem(raw) {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (trimmed.includes('-----BEGIN')) {
    return trimmed.replace(/\\n/g, '\n');
  }
  const decoded = Buffer.from(trimmed, 'base64').toString('utf8');
  if (decoded.includes('-----BEGIN')) {
    return decoded;
  }
  return trimmed;
}

function loadKeys() {
  const envPrivate = normalizePem(process.env.JWT_PRIVATE_KEY);
  const envPublic = normalizePem(process.env.JWT_PUBLIC_KEY);

  if (envPrivate && envPublic) {
    return { privateKey: envPrivate, publicKey: envPublic };
  }

  if (process.env.NODE_ENV === 'production') {
    throw new Error(
      'JWT_PRIVATE_KEY and JWT_PUBLIC_KEY are required in production. Run `npm run generate-keys`.'
    );
  }

  if (fs.existsSync(DEV_KEYS_PATH)) {
    const saved = JSON.parse(fs.readFileSync(DEV_KEYS_PATH, 'utf8'));
    return { privateKey: saved.privateKey, publicKey: saved.publicKey };
  }

  const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' }
  });

  fs.writeFileSync(DEV_KEYS_PATH, JSON.stringify({ privateKey, publicKey }, null, 2));
  console.log('[AayamSSO] Generated local dev RS256 keypair at backend/.dev-keys.json');
  return { privateKey, publicKey };
}

const keys = loadKeys();

export const config = {
  port: Number(process.env.PORT || 4000),
  nodeEnv: process.env.NODE_ENV || 'development',
  isProd: process.env.NODE_ENV === 'production',
  databaseUrl: process.env.DATABASE_URL || '',
  publicBackendUrl: (process.env.PUBLIC_BACKEND_URL || 'http://localhost:4000').replace(/\/+$/, ''),
  frontendUrl: (process.env.FRONTEND_URL || 'http://localhost:5173').replace(/\/+$/, ''),
  googleClientId: process.env.GOOGLE_CLIENT_ID || '',
  jwtKeyId: process.env.JWT_KEY_ID || 'aayam-sso-key-1',
  jwtPrivateKey: keys.privateKey,
  jwtPublicKey: keys.publicKey,
  superAdminEmail: (process.env.SUPER_ADMIN_EMAIL || 'admin.aayamdev@gmail.com').trim().toLowerCase(),
  superAdminInitialPassword: process.env.SUPER_ADMIN_INITIAL_PASSWORD || 'AayamAdmin@2026',
  ssoCookieName: 'aayam_sso_sid',
  ssoSessionHours: 12,
  authCodeTtlSeconds: 30,
  accessTokenTtlSeconds: 3600
};
