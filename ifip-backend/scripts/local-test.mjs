import { randomBytes } from 'node:crypto';
import { existsSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';

const root = fileURLToPath(new URL('../../', import.meta.url));
const envFile = fileURLToPath(new URL('../../.env.mongo-test.local', import.meta.url));
const action = process.argv[2];
const random = () => randomBytes(32).toString('hex');
const compose = ['compose', '--env-file', envFile, '-f', 'docker-compose.test-db.yml'];
function docker(args, quiet = false) {
  const result = spawnSync('docker', args, { cwd: root, encoding: 'utf8', stdio: quiet ? 'pipe' : 'inherit' });
  if (result.error) throw result.error;
  return result;
}
if (!['setup', 'start', 'stop'].includes(action)) throw new Error('Use setup, start, or stop.');
if (action === 'setup' && !existsSync(envFile)) {
  const appPassword = random();
  const values = {
    LOCAL_MONGO_ROOT_USER: 'ifip_root', LOCAL_MONGO_ROOT_PASSWORD: random(),
    LOCAL_MONGO_APP_USER: 'ifip_app', LOCAL_MONGO_APP_PASSWORD: appPassword,
    MONGO_URI: `mongodb://ifip_app:${appPassword}@127.0.0.1:27028/ifip_local_test?authSource=ifip_local_test&directConnection=true&replicaSet=ifiptest`,
    IFIP_LOCAL_TEST_MODE: '1', NODE_ENV: 'development', PORT: '5100',
    CLIENT_URL: 'http://localhost:3000', REDIS_URL: 'redis://127.0.0.1:6388',
    JWT_ACCESS_SECRET: random(), JWT_REFRESH_SECRET: random(), APPLICANT_SESSION_SECRET: random(),
    SET_PASSWORD_TOKEN_SECRET: random(), RESET_PASSWORD_TOKEN_SECRET: random(),
    CLOUDINARY_CLOUD_NAME: 'local-test', CLOUDINARY_API_KEY: 'local-test', CLOUDINARY_API_SECRET: 'local-test',
    PAYSTACK_SECRET_KEY: 'local-test', PAYSTACK_CALLBACK_URL: 'http://localhost:3000/verify-payment',
    OUTBOX_API_KEY: 'local-test', EMAIL_FROM: 'local-test@example.invalid',
    SEED_SUPERADMIN_PASSWORD: randomBytes(18).toString('base64url'),
    SEED_ADMIN_PASSWORD: randomBytes(18).toString('base64url'),
    SEED_PARTNER_PASSWORD: randomBytes(18).toString('base64url'),
    SEED_PARTICIPANT_PASSWORD: randomBytes(18).toString('base64url'),
    SEED_EXTRA_PASSWORD: randomBytes(18).toString('base64url')
  };
  writeFileSync(envFile, Object.entries(values).map(([key, value]) => `${key}=${value}`).join('\n') + '\n', { flag: 'wx', mode: 0o600 });
  console.log('Created .env.mongo-test.local. Keep this file private.');
}
if (!existsSync(envFile)) throw new Error('Run npm run local-test:setup first.');
if (action === 'stop') {
  const result = docker([...compose, 'stop']);
  process.exit(result.status ?? 1);
}
const up = docker([...compose, 'up', '-d']);
if (up.status !== 0) process.exit(up.status ?? 1);
let initialized = false;
for (let attempt = 0; attempt < 60; attempt++) {
  const result = docker([...compose, 'exec', '-T', 'mongo', 'mongosh', '--quiet', '--file', '/opt/ifip/init-replica.js'], true);
  if (result.status === 0) { initialized = true; break; }
  if (attempt === 59) console.error(result.stderr || result.stdout);
  await delay(2000);
}
if (!initialized) throw new Error('MongoDB initialization failed. Inspect Docker logs.');
console.log('Local MongoDB and Redis are ready. Run npm run seed:local-test to seed accounts.');
