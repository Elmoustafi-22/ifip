import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parse } from 'dotenv';

export const localTestEnvFile = fileURLToPath(new URL('../../../.env.mongo-test.local', import.meta.url));
const integrationFile = fileURLToPath(new URL('../../../.env.mongo-integrations.local', import.meta.url));

export function loadLocalTestConfig() {
    const values = parse(readFileSync(localTestEnvFile));
    const uri = new URL(values.MONGO_URI);
    if (values.IFIP_LOCAL_TEST_MODE !== '1' || values.NODE_ENV !== 'development' ||
        uri.protocol !== 'mongodb:' || uri.hostname !== '127.0.0.1' ||
        uri.port !== '27028' || uri.pathname !== '/ifip_local_test' ||
        !uri.username || !uri.password || uri.searchParams.get('authSource') !== 'ifip_local_test' ||
        uri.searchParams.get('directConnection') !== 'true' ||
        uri.searchParams.get('replicaSet') !== 'ifiptest') {
        throw new Error('Refusing to use a database outside the dedicated local test configuration.');
    }
    Object.assign(process.env, values);
    process.env.IFIP_TEST_EMAIL_DELIVERY = 'false';
    process.env.IFIP_TEST_CLOUDINARY = 'false';
    if (existsSync(integrationFile)) {
        const integration = parse(readFileSync(integrationFile));
        const allowed = new Set([
            'CLOUDINARY_CLOUD_NAME', 'CLOUDINARY_API_KEY', 'CLOUDINARY_API_SECRET',
            'OUTBOX_API_KEY', 'EMAIL_FROM', 'EMAIL_REPLY_TO',
            'IFIP_TEST_EMAIL_DELIVERY', 'IFIP_TEST_EMAIL_ALLOWLIST', 'IFIP_TEST_CLOUDINARY'
        ]);
        for (const key of Object.keys(integration)) {
            if (!allowed.has(key) && !['COHORT_CAP', 'REDIS_URL', 'OUTBOX_WEBHOOK_SECRET'].includes(key)) {
                throw new Error(`Unsupported local integration setting: ${key}`);
            }
        }
        const cloudKeys = ['CLOUDINARY_CLOUD_NAME', 'CLOUDINARY_API_KEY', 'CLOUDINARY_API_SECRET'];
        const cloudEnabled = integration.IFIP_TEST_CLOUDINARY === undefined
            ? cloudKeys.every(key => Boolean(integration[key]?.trim()))
            : integration.IFIP_TEST_CLOUDINARY === 'true';
        const emailEnabled = integration.IFIP_TEST_EMAIL_DELIVERY === 'true';
        if (cloudEnabled && cloudKeys.some(key => !integration[key]?.trim())) {
            throw new Error('Cloudinary integration requires all three Cloudinary credentials.');
        }
        const recipients = (integration.IFIP_TEST_EMAIL_ALLOWLIST ?? '').split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
        if (emailEnabled && (!integration.OUTBOX_API_KEY || !integration.EMAIL_FROM ||
            !recipients.length || recipients.some(email => !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)))) {
            throw new Error('Email integration requires an API key, sender and valid recipient allowlist.');
        }
        if (cloudEnabled) for (const key of cloudKeys) process.env[key] = integration[key];
        if (emailEnabled) {
            for (const key of ['OUTBOX_API_KEY', 'EMAIL_FROM', 'EMAIL_REPLY_TO']) {
                if (integration[key]) process.env[key] = integration[key];
            }
            process.env.IFIP_TEST_EMAIL_DELIVERY = 'true';
            process.env.IFIP_TEST_EMAIL_ALLOWLIST = recipients.join(',');
        }
        process.env.IFIP_TEST_CLOUDINARY = cloudEnabled ? 'true' : 'false';
    } else {
        process.env.IFIP_TEST_CLOUDINARY = 'false';
    }
    if (process.env.IFIP_TEST_EMAIL_DELIVERY !== 'true' || !existsSync(integrationFile)) {
        process.env.IFIP_TEST_EMAIL_DELIVERY = 'false';
    }
    return values;
}
