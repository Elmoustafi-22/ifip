import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { loadLocalTestConfig } from './localTestConfig.js';
import { User } from '../models/User.js';
import { Applicant } from '../models/Applicants.js';
import { Application } from '../models/Application.js';
import { Payment } from '../models/Payments.js';
import { PartnerOrganization } from '../models/PartnerOrganization.js';
import { Cohort } from '../models/Cohort.js';

const config = loadLocalTestConfig();
try {
    await mongoose.connect(config.MONGO_URI);
    for (const [email, role, key] of [
        ['abdulqadirmustopha@gmail.com', 'superadmin', 'SEED_SUPERADMIN_PASSWORD'],
        ['admin@example.com', 'admin', 'SEED_ADMIN_PASSWORD'],
        ['elmoustafi97@gmail.com', 'partner', 'SEED_PARTNER_PASSWORD'],
        ['partner@example.com', 'partner', 'SEED_EXTRA_PASSWORD'],
        ['mustophaqadir@gmail.com', 'participant', 'SEED_PARTICIPANT_PASSWORD'],
        ['learner@example.com', 'participant', 'SEED_EXTRA_PASSWORD']
    ]) {
        assert.equal(await User.countDocuments({ email }), 1);
        const user = await User.findOne({ email });
        assert.ok(user);
        assert.equal(user.role, role);
        assert.ok(await user.comparePassword(config[key]), `Password differs for ${email}`);
        if (role === 'partner') {
            assert.ok(await PartnerOrganization.exists({ _id: user.orgId, portalEnabled: true }));
        }
        if (role === 'participant') {
            const app = await Application.findOne({ userId: user._id, status: 'active' });
            assert.ok(app);
            assert.ok(await Cohort.exists({ _id: app.cohortId, status: 'active' }));
            const payment = await Payment.findOne({ _id: app.paymentId, applicationId: app._id, status: 'success', provider: 'manual' });
            assert.ok(payment);
            assert.ok(await Applicant.exists({ _id: payment.applicantId, email, cohortId: app.cohortId, isPaid: true }));
        }
    }
    console.log('Local accounts, passwords, partner links and paid active enrollments verified.');
} finally {
    await mongoose.disconnect();
}
