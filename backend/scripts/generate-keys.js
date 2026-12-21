import crypto from 'crypto';

const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', {
  modulusLength: 2048,
  publicKeyEncoding: { type: 'spki', format: 'pem' },
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' }
});

const escapedPrivate = privateKey.replace(/\n/g, '\\n');
const escapedPublic = publicKey.replace(/\n/g, '\\n');

console.log('\nCopy these into backend/.env and Render Environment Variables:\n');
console.log(`JWT_KEY_ID=aayam-sso-key-1`);
console.log(`JWT_PRIVATE_KEY="${escapedPrivate}"`);
console.log(`JWT_PUBLIC_KEY="${escapedPublic}"`);
console.log('');
