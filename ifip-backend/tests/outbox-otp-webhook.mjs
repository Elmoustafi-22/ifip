import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';

const key = Buffer.from('fixture-webhook-secret');
Object.assign(process.env, {
  NODE_ENV: 'test', MONGO_URI: 'mongodb://127.0.0.1:1/ifip_webhook_fixture',
  JWT_ACCESS_SECRET: 'x'.repeat(32), JWT_REFRESH_SECRET: 'y'.repeat(32),
  APPLICANT_SESSION_SECRET: 'a'.repeat(32), SET_PASSWORD_TOKEN_SECRET: 's'.repeat(32),
  RESET_PASSWORD_TOKEN_SECRET: 'r'.repeat(32), CLOUDINARY_CLOUD_NAME: 'fixture',
  CLOUDINARY_API_KEY: 'fixture', CLOUDINARY_API_SECRET: 'fixture',
  CLIENT_URL: 'http://127.0.0.1:3217', OUTBOX_API_KEY: 'fixture',
  OUTBOX_WEBHOOK_SECRET: 'whsec_' + key.toString('base64'), EMAIL_FROM: 'fixture@example.invalid',
  PAYSTACK_SECRET_KEY: 'fixture', PAYSTACK_CALLBACK_URL: 'http://127.0.0.1:3217/verify-payment',
});

const { AuditLog } = await import('../src/models/AuditLog.ts');
const { handleOutboxWebhook } = await import('../src/controllers/outboxWebhookController.ts');
const saved = new Map();
AuditLog.updateOne = async (filter, update) => {
  const id = String(filter._id);
  if (!saved.has(id)) saved.set(id, update.$setOnInsert);
};

async function deliver(type, metadata = { kind: 'applicant_otp' }, signatureValid = true) {
  const body = Buffer.from(JSON.stringify({ type, created_at: new Date().toISOString(), data: {
    message_id: 'message_fixture', to: 'applicant@example.invalid', subject: 'Verify Your Application — IFIP',
    stream: 'transactional', campaign_id: null, metadata,
  } }));
  const webhookId = type + ':fixture';
  const timestamp = String(Math.floor(Date.now() / 1000));
  const signed = `${webhookId}.${timestamp}.${body.toString()}`;
  const signature = createHmac('sha256', signatureValid ? key : Buffer.from('wrong-key')).update(signed).digest('base64');
  const headers = { 'webhook-id': webhookId, 'webhook-timestamp': timestamp, 'webhook-signature': `v1,${signature}` };
  let status;
  const req = { body, headers, header: name => headers[name.toLowerCase()] };
  const res = { sendStatus: code => { status = code; } };
  await handleOutboxWebhook(req, res);
  return status;
}

assert.equal(await deliver('message.delivered'), 200);
assert.equal(await deliver('message.delivered'), 200);
assert.equal(saved.size, 1);
assert.equal([...saved.values()][0].action, 'OTP_EMAIL_DELIVERED');
assert.equal(await deliver('message.deferred'), 200);
assert.equal([...saved.values()].some(value => value.action === 'OTP_EMAIL_DELAYED'), true);
assert.equal(await deliver('message.suppressed'), 200);
assert.equal([...saved.values()].some(value => value.action === 'OTP_EMAIL_SUPPRESSED'), true);
assert.equal(await deliver('message.bounced', { kind: 'marketing' }), 200);
assert.equal(saved.size, 3);
assert.equal(await deliver('message.failed', { kind: 'applicant_otp' }, false), 400);
assert.equal(saved.size, 3);
console.log('PASS signed OTP events, retry deduplication, unrelated mail, and bad signatures');
