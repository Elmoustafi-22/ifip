import mongoose from 'mongoose';
import bcrypt from 'bcryptjs';
import { loadLocalTestConfig } from './localTestConfig.js';
import { User, type UserRole } from '../models/User.js';
import { Cohort } from '../models/Cohort.js';
import { Applicant } from '../models/Applicants.js';
import { Application } from '../models/Application.js';
import { Payment } from '../models/Payments.js';
import { PartnerOrganization } from '../models/PartnerOrganization.js';

const accounts: Array<{ email: string; name: string; role: UserRole; passwordKey: string; enrolled?: boolean }> = [
    { email: 'abdulqadirmustopha@gmail.com', name: 'Abdul Qadir Mustopha', role: 'superadmin', passwordKey: 'SEED_SUPERADMIN_PASSWORD' },
    { email: 'admin@example.com', name: 'IFIP Test Admin', role: 'admin', passwordKey: 'SEED_ADMIN_PASSWORD' },
    { email: 'elmoustafi97@gmail.com', name: 'IFIP Test Partner', role: 'partner', passwordKey: 'SEED_PARTNER_PASSWORD' },
    { email: 'partner@example.com', name: 'Additional Test Partner', role: 'partner', passwordKey: 'SEED_EXTRA_PASSWORD' },
    { email: 'mustophaqadir@gmail.com', name: 'Mustopha Qadir', role: 'participant', passwordKey: 'SEED_PARTICIPANT_PASSWORD', enrolled: true },
    { email: 'learner@example.com', name: 'Test Learner', role: 'participant', passwordKey: 'SEED_EXTRA_PASSWORD', enrolled: true }
];

async function run() {
    const config = loadLocalTestConfig();
    for (const account of accounts) {
        if (!config[account.passwordKey] || config[account.passwordKey].length < 12) {
            throw new Error(`Missing or short password: ${account.passwordKey}`);
        }
    }
    await mongoose.connect(config.MONGO_URI, { serverSelectionTimeoutMS: 10000 });
    try {
        const now = Date.now();
        const day = 86400000;
        const cohort = await Cohort.findOneAndUpdate(
            { name: 'IFIP Local Test Cohort' },
            { $setOnInsert: {
                status: 'active', startDate: new Date(now - 30 * day), endDate: new Date(now + 54 * day),
                registrationStartDate: new Date(now - 60 * day), registrationEndDate: new Date(now - 31 * day),
                cohortCap: 100, totalWeeks: 12
            } },
            { upsert: true, returnDocument: 'after' }
        );
        await Cohort.updateOne(
            { name: 'IFIP Local Registration Test Cohort' },
            { $setOnInsert: {
                status: 'upcoming', startDate: new Date(now + 45 * day), endDate: new Date(now + 129 * day),
                registrationStartDate: new Date(now - 7 * day), registrationEndDate: new Date(now + 30 * day),
                cohortCap: 100, totalWeeks: 12
            } }, { upsert: true }
        );
        for (const account of accounts) {
            const existing = await User.findOne({ email: account.email });
            if (existing && existing.role !== account.role) {
                throw new Error(`Role conflict for ${account.email}; existing account left unchanged.`);
            }
            let orgId;
            if (account.role === 'partner') {
                const org = await PartnerOrganization.findOneAndUpdate(
                    { contactEmail: account.email },
                    { $setOnInsert: {
                        name: `${account.name} Organization`, contactPerson: account.name,
                        sectorTags: ['Islamic Banking'], status: 'active', portalEnabled: true,
                        activeSlots: 3, cohorts: [cohort._id], hasOpenings: true,
                        openings: [{ role: 'Finance Analyst', mode: 'Hybrid', location: 'Lagos', count: 2 }]
                    } }, { upsert: true, returnDocument: 'after' }
                );
                orgId = org._id;
                if (existing && String(existing.orgId) !== String(orgId)) {
                    throw new Error(`Partner organization conflict for ${account.email}.`);
                }
            }
            const user = existing ?? await User.create({
                email: account.email, fullName: account.name, role: account.role,
                passwordHash: await bcrypt.hash(config[account.passwordKey], 12),
                emailVerified: true, mfaEnabled: false, ...(orgId ? { orgId } : {})
            });
            if (account.enrolled) {
                const profile = {
                    fullName: account.name, phone: '+2348000000000', country: 'Nigeria', stateCity: 'Lagos',
                    academicInfo: { status: 'Recent Graduate', institution: 'Test University', fieldOfStudy: 'Finance', qualification: "Bachelor's Degree", gradYear: 2024 },
                    programInterest: { primary: ['Islamic Banking Operations'] },
                    skills: { relevantSkills: ['Financial Analysis'], tools: ['Excel'], hasPriorInternship: false, commSkillLevel: 'Advanced', availability: 'Immediately' },
                    motivation: { whyApplying: 'Local test application.', careerGoals: 'Develop finance skills.' },
                    levyAcknowledged: true,
                    declaration: { confirmed: true, signature: account.name, date: new Date(now - 31 * day) }
                };
                const applicant = await Applicant.findOneAndUpdate(
                    { email: account.email, cohortId: cohort._id },
                    { $setOnInsert: { ...profile, email: account.email, emailVerified: true, cohortId: cohort._id, currentStep: 6, isPaid: true } },
                    { upsert: true, returnDocument: 'after' }
                );
                const payment = await Payment.findOneAndUpdate(
                    { providerRef: `LOCAL-TEST-${account.email}` },
                    { $setOnInsert: {
                        applicantId: applicant._id, cohortId: cohort._id, provider: 'manual', amount: 2000000,
                        currency: 'NGN', status: 'success', type: 'commitment_levy',
                        paymentMethod: 'manual', manualPaymentNotes: 'Simulated local test payment'
                    } }, { upsert: true, returnDocument: 'after' }
                );
                const application = await Application.findOneAndUpdate(
                    { userId: user._id, cohortId: cohort._id },
                    { $setOnInsert: { ...profile, paymentId: payment._id, status: 'active', submittedAt: new Date(now - 31 * day) } },
                    { upsert: true, returnDocument: 'after' }
                );
                await Payment.updateOne({ _id: payment._id, applicationId: { $exists: false } }, { $set: { applicationId: application._id } });
            }
            console.log(`Ready: ${account.role} ${account.email}`);
        }
    } finally {
        await mongoose.disconnect();
    }
}
run().catch(error => { console.error(error.message); process.exitCode = 1; });
