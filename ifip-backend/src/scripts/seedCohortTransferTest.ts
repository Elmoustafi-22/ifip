import mongoose from 'mongoose';
import bcrypt from 'bcryptjs';
import { loadLocalTestConfig } from './localTestConfig.js';
import { User } from '../models/User.js';
import { Cohort } from '../models/Cohort.js';
import { Applicant } from '../models/Applicants.js';
import { Application } from '../models/Application.js';
import { Payment } from '../models/Payments.js';

const config = loadLocalTestConfig();
const password = config.SEED_EXTRA_PASSWORD;
if (!password || password.length < 12) throw new Error('A valid SEED_EXTRA_PASSWORD is required.');

try {
    await mongoose.connect(config.MONGO_URI);
    const destination = await Cohort.findOne({ name: 'IFIP Local Test Cohort', status: 'active' });
    if (!destination) throw new Error('Seed the local test accounts and active cohort first.');
    const day = 86400000;
    const now = Date.now();
    const source = await Cohort.findOneAndUpdate(
        { name: 'IFIP Transfer Test Previous Cohort' },
        { $setOnInsert: {
            status: 'completed', startDate: new Date(now - 180 * day), endDate: new Date(now - 90 * day),
            registrationStartDate: new Date(now - 210 * day), registrationEndDate: new Date(now - 181 * day),
            cohortCap: 100, totalWeeks: 12
        } }, { upsert: true, returnDocument: 'after' }
    );
    for (const fixture of [
        { email: 'transfer.completed@example.com', name: 'Transfer Completed Test', status: 'completed' as const },
        { email: 'transfer.ready@example.com', name: 'Transfer Ready Test', status: 'placement_ready' as const }
    ]) {
        let user = await User.findOne({ email: fixture.email });
        if (user && user.role !== 'participant') throw new Error(`Role conflict for ${fixture.email}.`);
        if (!user) user = await User.create({
            email: fixture.email, fullName: fixture.name, role: 'participant', emailVerified: true,
            passwordHash: await bcrypt.hash(password, 12)
        });
        // Preserve an existing enrollment, including one already transferred.
        const existing = await Application.findOne({ userId: user._id });
        if (existing) {
            console.log(`Preserved existing enrollment: ${fixture.email}`);
            continue;
        }
        const profile = {
            fullName: fixture.name, country: 'Nigeria', stateCity: 'Lagos', phone: '+2348000000000',
            academicInfo: { status: 'Recent Graduate', institution: 'Test University', fieldOfStudy: 'Finance', qualification: "Bachelor's Degree", gradYear: 2024 },
            programInterest: { primary: ['Islamic Banking Operations'] },
            skills: { relevantSkills: ['Financial Analysis'], tools: ['Excel'], hasPriorInternship: false, commSkillLevel: 'Advanced', availability: 'Immediately' },
            motivation: { whyApplying: 'Local transfer test.', careerGoals: 'Develop finance skills.' },
            levyAcknowledged: true, declaration: { confirmed: true, signature: fixture.name, date: new Date(now - 190 * day) }
        };
        const applicant = await Applicant.findOneAndUpdate(
            { email: fixture.email, cohortId: source._id },
            { $setOnInsert: { ...profile, email: fixture.email, cohortId: source._id, emailVerified: true, currentStep: 6, isPaid: true } },
            { upsert: true, returnDocument: 'after' }
        );
        const payment = await Payment.findOneAndUpdate(
            { providerRef: `LOCAL-TRANSFER-${fixture.email}` },
            { $setOnInsert: { applicantId: applicant._id, cohortId: source._id, provider: 'manual',
                amount: 2000000, currency: 'NGN', status: 'success', type: 'commitment_levy',
                paymentMethod: 'manual', manualPaymentNotes: 'Simulated local transfer test payment' } },
            { upsert: true, returnDocument: 'after' }
        );
        const app = await Application.create({
            ...profile, userId: user._id, cohortId: source._id, paymentId: payment._id,
            status: fixture.status, submittedAt: new Date(now - 190 * day)
        });
        await Payment.updateOne({ _id: payment._id }, { $set: { applicationId: app._id } });
        console.log(`Seeded ${fixture.email} in ${source.name}`);
    }
    console.log(`Transfer destination: ${destination.name}`);
} finally {
    await mongoose.disconnect();
}
