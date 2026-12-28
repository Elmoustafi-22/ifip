import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
Object.assign(process.env, {
  NODE_ENV: 'test', MONGO_URI: 'mongodb://127.0.0.1:1/fixture',
  JWT_ACCESS_SECRET: 'x'.repeat(32), JWT_REFRESH_SECRET: 'y'.repeat(32),
  APPLICANT_SESSION_SECRET: 'a'.repeat(32), SET_PASSWORD_TOKEN_SECRET: 's'.repeat(32),
  RESET_PASSWORD_TOKEN_SECRET: 'r'.repeat(32), CLOUDINARY_CLOUD_NAME: 'fixture',
  CLOUDINARY_API_KEY: 'fixture', CLOUDINARY_API_SECRET: 'fixture', CLIENT_URL: 'http://127.0.0.1:3217',
  REDIS_URL: 'redis://127.0.0.1:1', OUTBOX_API_KEY: 'fixture', EMAIL_FROM: 'fixture@example.invalid',
  FLUTTERWAVE_SECRET_KEY: 'fixture', FLUTTERWAVE_CALLBACK_URL: 'http://127.0.0.1:3217/verify-payment',
  FLUTTERWAVE_WEBHOOK_HASH: 'fixture', PAYSTACK_SECRET_KEY: 'fixture',
  PAYSTACK_CALLBACK_URL: 'http://127.0.0.1:3217/verify-payment',
});
const { redisClient } = await import('../src/services/redisService.ts');
const { storeApplicantOtp, hasApplicantOtp, clearApplicantOtp } = await import('../src/services/applicantOtpStore.ts');
const { Applicant } = await import('../src/models/Applicants.ts');
const { Cohort } = await import('../src/models/Cohort.ts');
const { resumeApplication, getMyApplicant } = await import('../src/controllers/applicantController.ts');
const hash = code => createHash('sha256').update(code).digest('hex');
const codes = new Map();
let legacy = null;
// Redis boundary fixture. The Lua script itself needs a Redis integration test.
redisClient.eval = async (script, { keys, arguments: args }) => {
  assert.match(script, /ZREMRANGEBYRANK/);
  codes.set(args[2], Number(args[1]));
  return 1;
};
redisClient.zScore = async (_key, value) => codes.get(value) ?? null;
redisClient.zRangeWithScores = async () => [...codes.values()].map(score => ({ score }));
redisClient.get = async () => legacy;
redisClient.del = async () => { codes.clear(); legacy = null; return 1; };
await storeApplicantOtp('test@example.invalid', hash('123456'), 600);
await storeApplicantOtp('test@example.invalid', hash('654321'), 600);
assert.equal(await hasApplicantOtp('test@example.invalid', '123456'), 'valid');
assert.equal(await hasApplicantOtp('test@example.invalid', '654321'), 'valid');
assert.equal(await hasApplicantOtp('test@example.invalid', '111111'), 'incorrect');
codes.set(hash('222222'), Date.now() - 1);
assert.equal(await hasApplicantOtp('test@example.invalid', '222222'), 'incorrect');
legacy = hash('333333');
assert.equal(await hasApplicantOtp('test@example.invalid', '333333'), 'valid');
await clearApplicantOtp('test@example.invalid');
assert.equal(await hasApplicantOtp('test@example.invalid', '123456'), 'expired');

let draft;
Applicant.findOne = async () => draft;
Applicant.findById = async () => draft;
Cohort.findOne = () => ({ session: async () => ({ _id: 'current', name: 'Current intake' }) });
async function response(handler, req) {
  let body, status = 200;
  await handler(req, { status(n) { status = n; return this; }, json(value) { body = value; return this; } });
  return { status, body };
}
draft = { id: 'fixture', cohortId: 'previous', isPaid: false, refreshExpiry() {},
  async save() {}, toObject() { return { cohortId: this.cohortId }; } };
assert.equal((await response(resumeApplication, { body: { token: 'fixture' } })).body.registrationContext.previousCohort, true);
assert.equal((await response(getMyApplicant, { applicant: { id: 'fixture' } })).body.registrationContext.currentCohortName, 'Current intake');
draft.cohortId = 'current';
assert.equal((await response(resumeApplication, { body: { token: 'fixture' } })).body.registrationContext, undefined);
draft.cohortId = 'previous';
draft.isPaid = true;
assert.equal((await response(resumeApplication, { body: { token: 'fixture' } })).body.registrationContext, undefined);
console.log('PASS delayed codes, legacy code, expiry, cleanup and cohort resume context');
