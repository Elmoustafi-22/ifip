import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { Writable } from 'node:stream';
import mongoose from 'mongoose';

const port = Number(process.env.IFIP_COHORT_TEST_MONGO_PORT ?? 37117);
assert.ok(Number.isInteger(port) && port > 0 && port <= 65535);
const database = `ifip_current_cohort_test_${process.pid}`;
const uri = `mongodb://127.0.0.1:${port}/${database}?directConnection=true&replicaSet=ifiptest`;
Object.assign(process.env, {
  NODE_ENV: 'test', MONGO_URI: uri, JWT_ACCESS_SECRET: 'x'.repeat(32),
  JWT_REFRESH_SECRET: 'y'.repeat(32), APPLICANT_SESSION_SECRET: 'a'.repeat(32),
  SET_PASSWORD_TOKEN_SECRET: 's'.repeat(32), RESET_PASSWORD_TOKEN_SECRET: 'r'.repeat(32),
  CLOUDINARY_CLOUD_NAME: 'fixture', CLOUDINARY_API_KEY: 'fixture', CLOUDINARY_API_SECRET: 'fixture',
  CLIENT_URL: 'http://127.0.0.1:3217', REDIS_URL: 'redis://127.0.0.1:1',
  OUTBOX_API_KEY: 'fixture', EMAIL_FROM: 'fixture@example.invalid',
  FLUTTERWAVE_SECRET_KEY: 'fixture', FLUTTERWAVE_CALLBACK_URL: 'http://127.0.0.1:3217/verify-payment',
  FLUTTERWAVE_WEBHOOK_HASH: 'fixture-hash', PAYSTACK_SECRET_KEY: 'fixture',
  PAYSTACK_CALLBACK_URL: 'http://127.0.0.1:3217/verify-payment',
});
globalThis.fetch = async () => new Response(JSON.stringify({ id: 'fixture-message' }), {
  status: 202, headers: { 'content-type': 'application/json' },
});

const { prepareCurrentCohortApplicant, recordManualPaymentForApplicant } = await import('../src/controllers/adminController.ts');
const { verifyApplicantOtp } = await import('../src/controllers/applicantController.ts');
const { redisClient } = await import('../src/services/redisService.ts');
const { createCurrentCohortDraft } = await import('../src/services/applicantCohorts.ts');
const { Cohort } = await import('../src/models/Cohort.ts');
const { Applicant } = await import('../src/models/Applicants.ts');
const { Payment } = await import('../src/models/Payments.ts');
const { Application } = await import('../src/models/Application.ts');
const { User } = await import('../src/models/User.ts');
const { default: cloudinary } = await import('../src/config/cloudinary.ts');
cloudinary.uploader.upload_stream = (_options, completed) => new Writable({
  write(_chunk, _encoding, done) { done(); },
  final(done) {
    completed(null, { secure_url: 'https://example.invalid/receipt.pdf' });
    done();
  },
});

const actor = new mongoose.Types.ObjectId();
async function call(fn, request) {
  let status = 200, body;
  await fn({ headers: {}, socket: {}, user: { id: String(actor), role: 'admin' }, query: {}, ...request }, {
    status(value) { status = value; return this; },
    json(value) { body = value; return this; },
  });
  return { status, body };
}

const now = Date.now(), day = 86400000;
const completeProfile = {
  email: 'returning@example.invalid', emailVerified: true, currentStep: 6,
  fullName: 'Returning Applicant', phone: '+123456789', dob: new Date('1998-01-01'),
  gender: 'Female', country: 'Gambia', stateCity: 'Banjul',
  academicInfo: { status: 'Graduate', institution: 'Fixture University', fieldOfStudy: 'Finance' },
  programInterest: { primary: ['Islamic finance'] },
  motivation: { whyApplying: 'I want to learn finance.', careerGoals: 'I want to work in finance.' },
  levyAcknowledged: true,
  declaration: { confirmed: true, signature: 'Returning Applicant', date: new Date() },
};

try {
  await mongoose.connect(uri, { serverSelectionTimeoutMS: 10000 });
  await Promise.all([Cohort, Applicant, Payment, Application, User].map(model => model.init()));
  const oldCohort = await Cohort.create({ name: 'Previous', registrationStartDate: new Date(now - 60 * day), registrationEndDate: new Date(now - 30 * day) });
  const currentCohort = await Cohort.create({ name: 'Current', registrationStartDate: new Date(now - day), registrationEndDate: new Date(now + day), cohortCap: 10 });
  const source = await Applicant.create({ ...completeProfile, cohortId: oldCohort._id });

  const automaticSource = await Applicant.create({ ...completeProfile, email: 'automatic@example.invalid', cohortId: oldCohort._id });
  redisClient.get = async () => crypto.createHash('sha256').update('123456').digest('hex');
  redisClient.del = async () => 1;
  const verified = await call(verifyApplicantOtp, { body: { email: automaticSource.email, otp: '123456' } });
  assert.equal(verified.status, 200, JSON.stringify(verified.body));
  assert.equal(String(verified.body.applicant.cohortId), currentCohort.id);
  assert.notEqual(String(verified.body.applicant._id), automaticSource.id);
  assert.equal(verified.body.applicant.declaration?.confirmed, undefined);
  assert.ok(await Applicant.findById(automaticSource.id));
  assert.equal((await call(verifyApplicantOtp, { body: { email: automaticSource.email, otp: '123456' } })).body.applicant.id, verified.body.applicant.id);

  const fresh = await createCurrentCohortDraft(source, currentCohort._id, false);
  assert.notEqual(fresh.id, source.id);
  assert.equal(String(fresh.cohortId), currentCohort.id);
  assert.equal(fresh.fullName, source.fullName);
  assert.equal(fresh.declaration?.confirmed, undefined);
  assert.equal(fresh.levyAcknowledged, false);
  assert.equal(fresh.currentStep, 5);
  assert.equal((await Applicant.findById(source.id)).declaration.signature, completeProfile.declaration.signature);
  assert.equal((await createCurrentCohortDraft(source, currentCohort._id, false)).id, fresh.id);

  const oldPayment = reference => call(recordManualPaymentForApplicant, {
    params: { applicantId: source.id }, body: { amount: '35', currency: 'USD', reference, expectedCohortId: oldCohort.id },
  });
  assert.equal((await oldPayment('OLD-REF')).status, 409);
  const prepare = () => call(prepareCurrentCohortApplicant, { params: { applicantId: source.id } });
  const prepared = await prepare();
  assert.equal(prepared.status, 200, JSON.stringify(prepared.body));
  assert.equal(prepared.body.applicantId, fresh.id);
  assert.equal((await Applicant.findById(fresh.id)).declaration.signature, completeProfile.declaration.signature);
  assert.equal((await prepare()).status, 200);
  assert.equal(await Applicant.countDocuments({ email: source.email, cohortId: currentCohort._id }), 1);

  await Payment.create({ applicantId: source._id, providerRef: 'OLD-PENDING', amount: 3000, currency: 'USD', status: 'pending' });
  assert.equal((await prepare()).status, 409);
  const record = reference => call(recordManualPaymentForApplicant, {
    params: { applicantId: fresh.id },
    file: { mimetype: 'application/pdf', buffer: Buffer.from('fixture receipt') },
    body: { amount: '35', currency: 'USD', reference, expectedCohortId: currentCohort.id },
  });
  assert.equal((await record('CURRENT-REF')).status, 409);
  await Payment.deleteOne({ providerRef: 'OLD-PENDING' });
  const enrolled = await record('CURRENT-REF');
  assert.equal(enrolled.status, 200, JSON.stringify(enrolled.body));
  assert.equal(String(enrolled.body.payment.cohortId), currentCohort.id);
  assert.equal(enrolled.body.payment.amount, 3500);
  assert.equal(enrolled.body.payment.receiptUrl, 'https://example.invalid/receipt.pdf');
  assert.equal(String(enrolled.body.application.cohortId), currentCohort.id);
  assert.equal((await record('CURRENT-REF')).status, 200);
  assert.equal(await Payment.countDocuments({ applicantId: fresh._id, status: 'success' }), 1);
  assert.equal(await Application.countDocuments({ cohortId: currentCohort._id }), 1);
  assert.ok(await Applicant.findById(source.id));
  assert.equal(await Applicant.findById(fresh.id), null);
  console.log('PASS OTP current-cohort entry, prior draft preservation, signed admin preparation, pending payment guard, receipt upload, and idempotent current-fee enrollment');
} finally {
  if (mongoose.connection.readyState === 1) await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
}
