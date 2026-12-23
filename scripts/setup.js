// Creates .env with freshly generated secrets. An existing file keeps every value; only a missing encryption key is added.
import fs from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { generateVAPIDKeys } from 'web-push';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const target = path.join(root, '.env');
const encryptionKey = randomBytes(32).toString('base64url');
if (fs.existsSync(target)) {
  const current = fs.readFileSync(target, 'utf8');
  if (/^TOKEN_ENCRYPTION_KEY=\S/m.test(current)) console.log('.env already exists; left unchanged.');
  else {
    const line = `TOKEN_ENCRYPTION_KEY=${encryptionKey}`;
    fs.writeFileSync(target, /^TOKEN_ENCRYPTION_KEY=.*$/m.test(current) ? current.replace(/^TOKEN_ENCRYPTION_KEY=.*$/m, line) : `${current.trimEnd()}\n\n# Encrypts the Google refresh token in the database\n${line}\n`);
    console.log('Added TOKEN_ENCRYPTION_KEY to .env. Nothing else was changed.');
  }
  process.exit(0);
}
const vapid = generateVAPIDKeys();
const values = {
  JWT_SECRET: randomBytes(48).toString('base64url'),
  TOKEN_ENCRYPTION_KEY: encryptionKey,
  VAPID_PUBLIC_KEY: vapid.publicKey,
  VAPID_PRIVATE_KEY: vapid.privateKey,
};
const content = fs
  .readFileSync(path.join(root, '.env.example'), 'utf8')
  .replace(/^(\w+)=.*$/gm, (line, key) => (values[key] ? `${key}=${values[key]}` : line));
fs.writeFileSync(target, content, { mode: 0o600 });
console.log('Created .env with new secrets.');
