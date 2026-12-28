import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

test('notification emails use the shared identities and concise headings', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'ifip-email-preview-'));
    const originalDirectory = process.cwd();
    const originalEnvironment = { ...process.env };
    Object.assign(process.env, {
        NODE_ENV: 'development',
        IFIP_LOCAL_TEST_MODE: '1',
        IFIP_TEST_EMAIL_DELIVERY: 'false',
        MONGO_URI: 'mongodb://127.0.0.1:27028/ifip_local_test?authSource=ifip_local_test',
        JWT_ACCESS_SECRET: 'x'.repeat(32),
        JWT_REFRESH_SECRET: 'x'.repeat(32),
        APPLICANT_SESSION_SECRET: 'x'.repeat(32),
        SET_PASSWORD_TOKEN_SECRET: 'x'.repeat(32),
        RESET_PASSWORD_TOKEN_SECRET: 'x'.repeat(32),
        CLOUDINARY_CLOUD_NAME: 'test',
        CLOUDINARY_API_KEY: 'test',
        CLOUDINARY_API_SECRET: 'test',
        CLIENT_URL: 'http://localhost:3000',
        PAYSTACK_SECRET_KEY: 'test',
        PAYSTACK_CALLBACK_URL: 'http://localhost:3000/callback',
        OUTBOX_API_KEY: 'test',
        EMAIL_FROM: 'test@example.com',
    });
    try {
        const { EMAIL_SENDERS, sendNewResourceNotificationEmail, sendNewModuleNotificationEmail, sendNewAssessmentNotificationEmail } =
            await import('../src/services/emailService.js');
        assert.deepEqual([...new Set(Object.values(EMAIL_SENDERS))].sort(), ['IFIP']);
        process.chdir(directory);
        const to = 'preview@example.com';
        await sendNewResourceNotificationEmail({ to, recipientName: 'Test', resourceTitle: 'Reading guide' });
        await sendNewModuleNotificationEmail({ to, recipientName: 'Test', moduleTitle: 'Finance basics' });
        await sendNewAssessmentNotificationEmail({ to, recipientName: 'Test', assessmentTitle: 'Knowledge check' });
        const messages = (await readFile(join(directory, '.env.local-test-mail.jsonl'), 'utf8'))
            .trim().split('\n').map(line => JSON.parse(line) as { html: string; subject: string });
        assert.equal(messages.length, 3);
        for (const [index, heading, detail] of [
            [0, 'New resource available', 'Reading guide'],
            [1, 'New learning module', 'Finance basics'],
            [2, 'Assessment available', 'Knowledge check'],
        ] as const) {
            const { html, subject } = messages[index];
            assert.ok(html.includes(heading));
            assert.ok(html.includes(detail));
            assert.ok(html.includes('max-width: 680px'));
            assert.ok(html.includes('padding: 20px 18px;'));
            assert.doesNotMatch(html + subject, /\p{Extended_Pictographic}/u);
        }
    } finally {
        process.chdir(originalDirectory);
        for (const key of Object.keys(process.env)) if (!(key in originalEnvironment)) delete process.env[key];
        Object.assign(process.env, originalEnvironment);
        await rm(directory, { recursive: true, force: true });
    }
});
