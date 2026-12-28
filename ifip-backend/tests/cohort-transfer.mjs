import assert from 'node:assert/strict';
import mongoose from 'mongoose';

// This test only connects to the disposable local replica set started for this suite.
const database = `ifip_transfer_test_${process.pid}`;
await mongoose.connect(`mongodb://127.0.0.1:37119/${database}?directConnection=true&replicaSet=ifiptransfer`);
const { Application } = await import('../src/models/Application.ts');
const { Cohort } = await import('../src/models/Cohort.ts');
const { User } = await import('../src/models/User.ts');
const { CohortTransfer } = await import('../src/models/CohortTransfer.ts');
const { Payment } = await import('../src/models/Payments.ts');
const { previewCohortTransfer, executeCohortTransfer, reverseCohortTransfer, listCohortTransfers } =
  await import('../src/controllers/cohortTransferController.ts');

async function call(handler, body = {}, params = {}) {
  let status = 200, data;
  await handler({ body, params, user: { id: String(admin._id), role: 'admin' }, headers: {}, socket: {} }, {
    status(value) { status = value; return this; },
    json(value) { data = value; return this; },
  });
  return { status, data };
}
let admin;
try {
  admin = await User.create({ email: 'admin@example.invalid', role: 'admin' });
  const source = await Cohort.create({ name: 'Previous', status: 'completed', cohortCap: 10 });
  const destination = await Cohort.create({ name: 'Current', status: 'active', cohortCap: 5 });
  const users = await User.create(['one', 'two', 'ambiguous'].map(name => ({
    email: `${name}@example.invalid`, role: 'participant',
  })));
  const apps = await Application.create([
    { userId: users[0]._id, cohortId: source._id, status: 'completed' },
    { userId: users[1]._id, cohortId: source._id, status: 'placement_ready' },
    { userId: users[2]._id, cohortId: source._id, status: 'completed' },
    { userId: users[2]._id, cohortId: destination._id, status: 'active' },
  ]);
  const payment = await Payment.create({
    applicantId: new mongoose.Types.ObjectId(), applicationId: apps[0]._id,
    provider: 'manual', providerRef: 'fixture-transfer', amount: 25000, status: 'success',
  });
  const body = { sourceCohortId: String(source._id), destinationCohortId: String(destination._id) };
  assert.equal((await call(previewCohortTransfer, { ...body, destinationCohortId: body.sourceCohortId })).status, 400);
  let preview = (await call(previewCohortTransfer, body)).data;
  assert.equal(preview.eligible, 2);
  assert.equal(preview.skipped, 1);
  assert.equal(preview.fits, true);
  assert.equal((await call(executeCohortTransfer, { ...body, fingerprint: 'stale' })).status, 409);
  assert.equal(await CohortTransfer.countDocuments(), 0);
  await Cohort.updateOne({ _id: destination._id }, { cohortCap: 2 });
  preview = (await call(previewCohortTransfer, body)).data;
  assert.equal(preview.fits, false);
  assert.equal((await call(executeCohortTransfer, { ...body, fingerprint: preview.fingerprint })).status, 409);
  await Cohort.updateOne({ _id: destination._id }, { cohortCap: 5 });
  preview = (await call(previewCohortTransfer, body)).data;
  const transferred = await call(executeCohortTransfer, { ...body, fingerprint: preview.fingerprint });
  assert.equal(transferred.status, 200);
  assert.equal(transferred.data.moved, 2);
  for (const app of apps.slice(0, 2)) {
    const saved = await Application.findById(app._id);
    assert.equal(String(saved.cohortId), body.destinationCohortId);
    assert.equal(saved.status, 'active');
    assert.equal(String(saved.lastCohortTransferId), transferred.data.id);
  }
  assert.equal(String((await Application.findById(apps[2]._id)).cohortId), body.sourceCohortId);
  const savedPayment = await Payment.findById(payment._id);
  assert.equal(String(savedPayment.cohortId), body.sourceCohortId);
  assert.equal(savedPayment.amount, 25000);
  assert.equal((await call(executeCohortTransfer, { ...body, fingerprint: preview.fingerprint })).status, 409);
  const history = await call(listCohortTransfers);
  assert.equal(history.data[0].count, 2);
  assert.equal(history.data[0].entries, undefined);
  const reversed = await call(reverseCohortTransfer, {}, { id: transferred.data.id });
  assert.equal(reversed.status, 200);
  assert.equal((await Application.findById(apps[0]._id)).status, 'completed');
  assert.equal((await Application.findById(apps[1]._id)).status, 'placement_ready');
  assert.equal((await call(reverseCohortTransfer, {}, { id: transferred.data.id })).status, 409);
  console.log('PASS preview, eligibility, capacity, stale confirmation, transfer, history and reversal');
} finally {
  // The database name is generated above exclusively for this test process.
  await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
}
