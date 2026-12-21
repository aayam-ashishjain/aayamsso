import crypto from 'crypto';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { config } from '../config.js';

export function sha256(value) {
  return crypto.createHash('sha256').update(String(value)).digest('hex');
}

export function safeHashEqual(rawValue, expectedHash) {
  const computed = Buffer.from(sha256(rawValue), 'hex');
  const expected = Buffer.from(expectedHash, 'hex');
  if (computed.length !== expected.length) return false;
  return crypto.timingSafeEqual(computed, expected);
}

export function generateRandomToken(bytes = 32) {
  return crypto.randomBytes(bytes).toString('base64url');
}

export function generateClientId(appCode) {
  const suffix = crypto.randomBytes(8).toString('hex');
  return `aayam_${appCode.toLowerCase().replace(/[^a-z0-9]/g, '')}_${suffix}`;
}

export function generateClientSecret() {
  return `aayam_sec_${crypto.randomBytes(32).toString('base64url')}`;
}

export async function hashPassword(password) {
  return bcrypt.hash(password, 12);
}

export async function verifyPassword(password, hash) {
  if (!hash) return false;
  return bcrypt.compare(password, hash);
}

export function signAccessToken(payload) {
  return jwt.sign(payload, config.jwtPrivateKey, {
    algorithm: 'RS256',
    expiresIn: config.accessTokenTtlSeconds,
    issuer: config.publicBackendUrl,
    keyid: config.jwtKeyId
  });
}

export function signPortalToken(payload, expiresIn = '8h') {
  return jwt.sign(payload, config.jwtPrivateKey, {
    algorithm: 'RS256',
    expiresIn,
    issuer: config.publicBackendUrl,
    audience: 'aayam-sso-portal',
    keyid: config.jwtKeyId
  });
}

export function verifyInternalToken(token, audience = 'aayam-sso-portal') {
  return jwt.verify(token, config.jwtPublicKey, {
    algorithms: ['RS256'],
    issuer: config.publicBackendUrl,
    audience
  });
}

export function getPublicJwk() {
  const keyObj = crypto.createPublicKey(config.jwtPublicKey);
  const jwk = keyObj.export({ format: 'jwk' });
  return {
    ...jwk,
    use: 'sig',
    alg: 'RS256',
    kid: config.jwtKeyId
  };
}
