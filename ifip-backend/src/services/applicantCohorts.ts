import type { ClientSession, Types } from 'mongoose';
import { Applicant, type IApplicant } from '../models/Applicants.js';
import { Payment, type IPayment } from '../models/Payments.js';
import { logRawAction } from '../utils/auditLogger.js';

export async function pendingPaymentOnAnotherDraft(email: string, currentApplicantId: Types.ObjectId | string, session: ClientSession | null = null) {
    const otherIds = await Applicant.find({ email, _id: { $ne: currentApplicantId } }).distinct('_id').session(session);
    return otherIds.length ? Payment.exists({ applicantId: { $in: otherIds }, status: 'pending' }).session(session) : null;
}

export async function markSupersededPaymentForReconciliation(payment: IPayment) {
    if (payment.status !== 'success') return false;
    const draft = await Applicant.findById(payment.applicantId).select('email supersededByCohortId');
    if (!draft?.supersededByCohortId) return false;
    const marked = await Payment.updateOne({ _id: payment._id, status: 'success', reconciliationReason: { $ne: 'superseded_cohort' } },
        { $set: { reconciliationReason: 'superseded_cohort' } });
    if (marked.modifiedCount) await logRawAction({
        userId: String(draft._id), userEmail: draft.email, userRole: 'applicant',
        action: 'PAYMENT_RECONCILIATION_REQUIRED',
        description: 'An older-cohort payment was confirmed after current-cohort enrollment; review the additional credit before taking further action.',
        targetId: String(payment._id), targetType: 'Payment',
    });
    return true;
}

export async function createCurrentCohortDraft(source: IApplicant, cohortId: Types.ObjectId, keepDeclaration: boolean) {
    const existing = await Applicant.findOne({ email: source.email, cohortId });
    if (existing) return existing;
    const draft = new Applicant({
        email: source.email, emailVerified: source.emailVerified,
        marketingConsent: source.marketingConsent, marketingConsentAt: source.marketingConsentAt,
        fullName: source.fullName, phone: source.phone, dob: source.dob, gender: source.gender,
        country: source.country, stateCity: source.stateCity, academicInfo: source.academicInfo,
        programInterest: source.programInterest, skills: source.skills, motivation: source.motivation,
        cvUrl: source.cvUrl, linkedinUrl: source.linkedinUrl, portfolioUrl: source.portfolioUrl,
        leadSource: source.leadSource, cohortId,
        levyAcknowledged: keepDeclaration ? source.levyAcknowledged : false,
        declaration: keepDeclaration ? source.declaration : undefined,
        currentStep: keepDeclaration ? source.currentStep : Math.min(source.currentStep, 5),
    });
    try { await draft.save(); return draft; }
    catch (error) {
        if ((error as { code?: number }).code !== 11000) throw error;
        const concurrent = await Applicant.findOne({ email: source.email, cohortId });
        if (!concurrent) throw error;
        return concurrent;
    }
}
