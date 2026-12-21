import { OAuth2Client } from 'google-auth-library';
import { config } from '../config.js';

const client = new OAuth2Client(config.googleClientId || undefined);

export async function verifyGoogleCredential(idToken) {
  if (!config.googleClientId) {
    throw new Error('Google Sign-In is not configured on AayamSSO (GOOGLE_CLIENT_ID missing).');
  }
  const ticket = await client.verifyIdToken({
    idToken,
    audience: config.googleClientId
  });
  const payload = ticket.getPayload();
  if (!payload || !payload.email || !payload.email_verified) {
    throw new Error('Google account email is missing or unverified.');
  }
  return {
    email: payload.email.trim().toLowerCase(),
    sub: payload.sub,
    fullName: payload.name || payload.email.split('@')[0]
  };
}
