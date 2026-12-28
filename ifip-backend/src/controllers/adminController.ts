import type { ReminderPayload } from '../models/ReminderJob.js';
import crypto from 'node:crypto';
import { Request, Response } from 'express';
import { Types, type PipelineStage } from 'mongoose';
import cloudinary from '../config/cloudinary.js';
import { testCloudFolder } from '../utils/localTestMode.js';
import { Application } from '../models/Application.js';
import { Applicant } from '../models/Applicants.js';
import { User } from '../models/User.js';
import { Waitlist } from '../models/Waitlist.js';
import { Cohort } from '../models/Cohort.js';
import { getLevyAmounts } from '../models/LevyPricing.js';
import { Notification } from '../models/Notification.js';
import { Module } from '../models/Module.js';
import { AuditLog } from '../models/AuditLog.js';
import { Payment } from '../models/Payments.js';
import { Broadcast } from '../models/Broadcast.js';
import { CohortConfig } from '../models/CohortConfig.js';
import { AssessmentSubmission } from '../models/AssessmentSubmission.js';
import { Progress } from '../models/Progress.js';
import { Placement } from '../models/Placement.js';
import { PartnerInterest } from '../models/PartnerInterest.js';
import { JobOpening } from '../models/JobOpening.js';
import { JobApplication } from '../models/JobApplication.js';
import { ManualHire } from '../models/ManualHire.js';
import { PartnerOrganization } from '../models/PartnerOrganization.js';
import { notificationEmitter } from '../services/notificationBroadcast.js';
import { announcementPlainText } from '../utils/announcementMessage.js';
import { signSetPasswordToken, signApplicantSessionToken } from '../utils/jwt.js';
import { generateResumeToken } from '../services/tokenService.js';
import { renderCustomBroadcastEmail, sendAdminInvitationEmail, sendSetPasswordEmail, sendPendingReminderEmail } from '../services/emailService.js';
import { logAction, logRawAction } from '../utils/auditLogger.js';
import { executeApplicationSubmission } from './applicantController.js';
import { checkCohortCapacity, getActiveRegistrationCohort, verifyPaystackPaymentForAdmin } from './paymentController.js';
import { createCurrentCohortDraft, markSupersededPaymentForReconciliation } from '../services/applicantCohorts.js';
import { paymentReadySchema } from '../validators/applicantValidators.js';
import { validateWeekForCohort, countContentBeyondWeek, MAX_TOTAL_WEEKS } from '../utils/cohortWeeks.js';
import { CohortWaitlistDelivery } from '../models/CohortWaitlistDelivery.js';
import { beforeCohortRegistration, queueCohortWaitlistResend, retryCohortWaitlist } from '../services/cohortWaitlist.js';
import { updateContentVersion } from './contentVersionController.js';

// Step labels for the registration funnel
const REGISTRATION_STEP_LABELS: Record<number, string> = {
    1: 'Email Verified',
    2: 'Personal Info',
    3: 'Academic Background',
    4: 'Program Interest',
    5: 'Skills & Availability',
    6: 'Declaration & Review',
};

// ── GET /api/v1/admin/users ────────────────────────────────────────────────────
// Returns all platform users with optional ?role=&search=&page=&limit= filtering.
// Enriches each user with their linked Application status via a $lookup.
export const getAdminUsers = async (req: Request, res: Response) => {
    try {
        const { role, search, page = '1', limit = '50', cohortId } = req.query;

        if (cohortId && cohortId !== 'unassigned' && !Types.ObjectId.isValid(cohortId as string)) {
            res.status(400).json({ message: 'Invalid cohort ID.' });
            return;
        }

        const pageNum = Math.max(1, parseInt(page as string, 10));
        const limitNum = Math.min(100, Math.max(1, parseInt(limit as string, 10)));
        const skip = (pageNum - 1) * limitNum;

        const match: any = {};
        if (role && role !== 'all') {
            match.role = role;
        }
        if (search) {
            const regex = new RegExp(search as string, 'i');
            match.$or = [{ email: regex }, { fullName: regex }];
        }

        const cohortMatch = cohortId === 'unassigned'
            ? { $or: [
                { role: { $in: ['admin', 'superadmin'] } },
                { $and: [
                    { applications: { $not: { $elemMatch: { cohortId: { $exists: true, $ne: null } } } } },
                    { 'applicantRecord.cohortId': null },
                    { $or: [{ 'partnerOrganization.cohorts': { $size: 0 } }, { 'partnerOrganization.cohorts': null }] },
                ] },
            ] }
            : cohortId ? { $or: [
                { role: { $in: ['admin', 'superadmin'] } },
                { 'applications.cohortId': new Types.ObjectId(cohortId as string) },
                { 'applicantRecord.cohortId': new Types.ObjectId(cohortId as string) },
                { 'partnerOrganization.cohorts': new Types.ObjectId(cohortId as string) },
            ] } : undefined;

        const enrichPipeline: any[] = [
            { $match: match },
            {
                $lookup: {
                    from: 'applications',
                    localField: '_id',
                    foreignField: 'userId',
                    as: 'applications',
                    pipeline: [{ $project: { _id: 1, status: 1, submittedAt: 1, cohortId: 1, country: 1, stateCity: 1, fullName: 1, phone: 1, dob: 1, gender: 1, academicInfo: 1, programInterest: 1, skills: 1, motivation: 1, cvUrl: 1, avatarUrl: 1, linkedinUrl: 1, portfolioUrl: 1, leadSource: 1, declaration: 1 } }],
                }
            },
            { $addFields: { application: { $arrayElemAt: ['$applications', 0] } } },
            {
                $lookup: {
                    from: 'applicants',
                    localField: 'email',
                    foreignField: 'email',
                    as: 'applicantRecord',
                    pipeline: [{ $project: { cohortId: 1 } }],
                }
            },
            { $addFields: { applicantRecord: { $arrayElemAt: ['$applicantRecord', 0] } } },
            {
                $lookup: {
                    from: 'partnerorganizations',
                    localField: 'orgId',
                    foreignField: '_id',
                    as: 'partnerOrganizations',
                    pipeline: [{ $project: { cohorts: 1 } }],
                }
            },
            { $addFields: { partnerOrganization: { $arrayElemAt: ['$partnerOrganizations', 0] } } },
            ...(cohortMatch ? [{ $match: cohortMatch }] : []),
            {
                $addFields: {
                    isConfigured: {
                        $cond: {
                            if: { $gt: [{ $strLenCP: { $ifNull: ['$passwordHash', ''] } }, 0] },
                            then: true,
                            else: false
                        }
                    }
                }
            },
            { $project: { passwordHash: 0, applications: 0, partnerOrganizations: 0, partnerOrganization: 0 } },
            { $sort: { createdAt: -1 } },
        ];

        const [countResult, users, roleCounts] = await Promise.all([
            User.aggregate([...enrichPipeline.slice(0, cohortId ? 8 : 1), { $count: 'total' }]),
            User.aggregate([...enrichPipeline, { $skip: skip }, { $limit: limitNum }]),
            User.aggregate(cohortId
                ? [...enrichPipeline.slice(1, 8), { $group: { _id: '$role', count: { $sum: 1 } } }]
                : [{ $group: { _id: '$role', count: { $sum: 1 } } }]),
        ]);

        const total = countResult[0]?.total ?? 0;
        const roleBreakdown = Object.fromEntries(
            (roleCounts as any[]).map((r) => [r._id, r.count])
        );

        res.json({ users, total, page: pageNum, pages: Math.ceil(total / limitNum), roleBreakdown });
    } catch (e: any) {
        res.status(500).json({ message: 'Error retrieving users.', error: e.message });
    }
};


export const getDashboardStats = async (req: Request, res: Response) => {
    try {
        const { cohortId } = req.query;
        const filter: any = {};
        if (cohortId) {
            if (cohortId === 'unassigned') {
                filter.cohortId = null;
            } else {
                filter.cohortId = new Types.ObjectId(cohortId as string);
            }
        }

        const totalPaid = await Application.countDocuments({ ...filter, status: { $in: ['payment_confirmed', 'active', 'completed', 'placement_ready'] } });
        const activeParticipants = await Application.countDocuments({ ...filter, status: { $in: ['active', 'placement_ready'] } });
        const completedCount = await Application.countDocuments({ ...filter, status: 'completed' });
        let waitlistCount: number;
        if (cohortId && cohortId !== 'unassigned' && Types.ObjectId.isValid(cohortId as string)) {
            const cohortDoc = await Cohort.findById(cohortId).select('createdAt registrationStartDate').lean();
            waitlistCount = cohortDoc
                ? await Waitlist.countDocuments(beforeCohortRegistration(cohortDoc))
                : 0;
        } else {
            waitlistCount = await Waitlist.countDocuments();
        }

        // Lead source aggregation breakdown
        const rawLeadSources = await Application.aggregate([
            { $match: filter },
            { $group: { _id: '$leadSource', count: { $sum: 1 } } }
        ]);

        const leadSources = rawLeadSources.map((item: any) => ({
            source: item._id || 'Unknown',
            count: item.count
        }));

        // ── Registration Funnel Aggregation ──────────────────────────────────────
        // Aggregate over the Applicant collection (pre-payment pipeline).
        // No PII is included here — we only count documents per step.
        const [stepCounts, funnelMeta] = await Promise.all([
            // Group by currentStep to get per-step headcounts
            Applicant.aggregate([
                { $group: { _id: '$currentStep', count: { $sum: 1 } } },
                { $sort: { _id: 1 } },
            ]),
            // Single-pass counts for checkout & payment states
            Applicant.aggregate([
                {
                    $group: {
                        _id: null,
                        totalStarted: { $sum: 1 },
                        checkoutStarted: {
                            $sum: { $cond: [{ $ne: ['$checkoutStartedAt', null] }, 1, 0] },
                        },
                        paymentCompleted: {
                            $sum: { $cond: ['$isPaid', 1, 0] },
                        },
                    },
                },
            ]),
        ]);

        const meta = funnelMeta[0] ?? { totalStarted: 0, checkoutStarted: 0, paymentCompleted: 0 };

        // Build the byStep array with drop-off data
        const stepCountMap: Record<number, number> = {};
        for (const row of stepCounts) {
            stepCountMap[row._id as number] = row.count;
        }

        const byStep = Object.entries(REGISTRATION_STEP_LABELS).map(([stepStr, label]) => {
            const step = Number(stepStr);
            // Count includes anyone at this step OR beyond (waterfall view)
            const count = Object.entries(stepCountMap)
                .filter(([s]) => Number(s) >= step)
                .reduce((acc, [, c]) => acc + c, 0);
            return { step, label, count };
        });

        // Find the step with the greatest absolute drop-off (the step WHERE applicants dropped off)
        let dropOffStep: number | null = null;
        let maxDrop = 0;
        for (let i = 1; i < byStep.length; i++) {
            const drop = byStep[i - 1].count - byStep[i].count;
            if (drop > maxDrop) {
                maxDrop = drop;
                dropOffStep = byStep[i - 1].step; // The step where candidates abandoned
            }
        }

        // Conversion rate: completed Applications vs total Applicant starters
        // Uses Application total (post-payment) as the numerator for accuracy
        const totalApplications = await Application.countDocuments();
        const totalStarted = meta.totalStarted + totalApplications; // starters = in-flight + completed
        const conversionRate = totalStarted > 0
            ? parseFloat(((totalApplications / totalStarted) * 100).toFixed(1))
            : 0;

        // Accurate checkoutStarted count: applicants with actual Payment records OR at step 6 with checkoutStartedAt
        const paymentAttemptApplicantIds = await Payment.distinct('applicantId');
        const checkoutStartedCount = await Applicant.countDocuments({
            $or: [
                { _id: { $in: paymentAttemptApplicantIds } },
                { checkoutStartedAt: { $ne: null }, currentStep: { $gte: 6 } },
            ],
        });

        const registrationFunnel = {
            totalStarted,
            inProgress: meta.totalStarted,   // still in Applicant collection
            byStep,
            checkoutStarted: checkoutStartedCount,
            paymentCompleted: meta.paymentCompleted,
            fullyConverted: totalApplications,
            dropOffStep,
            conversionRate,
        };

        const [placementHires, jobHires, manualHires, applicationMetrics, draftMetrics] = await Promise.all([
            Placement.distinct('userId', { 'hiringOutcome.status': 'hire_confirmed' }),
            JobApplication.distinct('userId', { 'hiringOutcome.status': 'hire_confirmed' }),
            ManualHire.distinct('userId'),
            Application.aggregate<{ _id: Types.ObjectId | null; enrolled: number; completed: number; applications: number }>([
                { $group: {
                    _id: '$cohortId', applications: { $sum: 1 },
                    enrolled: { $sum: { $cond: [{ $in: ['$status', ['payment_confirmed', 'active', 'completed', 'placement_ready']] }, 1, 0] } },
                    completed: { $sum: { $cond: [{ $eq: ['$status', 'completed'] }, 1, 0] } },
                } },
            ]),
            Applicant.aggregate<{ _id: Types.ObjectId | null; drafts: number }>([
                { $group: { _id: '$cohortId', drafts: { $sum: 1 } } },
            ]),
        ]);
        const hireMetrics = await Application.aggregate<{ _id: Types.ObjectId | null; hires: number }>([
            { $match: { userId: { $in: [...new Set([...placementHires, ...jobHires, ...manualHires].map(id => id.toString()))].map(id => new Types.ObjectId(id)) } } },
            { $group: { _id: { cohort: '$cohortId', user: '$userId' } } },
            { $group: { _id: '$_id.cohort', hires: { $sum: 1 } } },
        ]);
        const hireUserIds = [...new Set([...placementHires, ...jobHires, ...manualHires].map(id => id.toString()))]
            .map(id => new Types.ObjectId(id));
        const totalHires = hireUserIds.length
            ? (await Application.distinct('userId', { userId: { $in: hireUserIds } })).length
            : 0;
        const cohortMetrics: Record<string, { applications: number; enrolled: number; completed: number; hires: number }> = {};
        for (const row of [...applicationMetrics, ...draftMetrics, ...hireMetrics]) {
            const key = String(row._id ?? 'unassigned');
            const metrics = cohortMetrics[key] ??= { applications: 0, enrolled: 0, completed: 0, hires: 0 };
            if ('applications' in row) {
                metrics.applications += row.applications;
                metrics.enrolled = row.enrolled;
                metrics.completed = row.completed;
            }
            if ('drafts' in row) metrics.applications += row.drafts;
            if ('hires' in row) metrics.hires = row.hires;
        }
        res.json({ totalPaid, activeParticipants, completedCount, waitlistCount, leadSources, registrationFunnel, cohortMetrics, totalHires });
    } catch (e: any) {
        res.status(500).json({ message: 'Error retrieving dashboard stats.', error: e.message });
    }
};

export const getManualHireOptions = async (req: Request, res: Response) => {
    const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';
    if (search.length < 2) {
        res.json({ participants: [] });
        return;
    }
    try {
        const expression = new RegExp(search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
        const users = await User.find({ role: 'participant', $or: [{ fullName: expression }, { email: expression }] })
            .select('fullName email').sort({ fullName: 1 }).limit(200).lean();
        const applications = await Application.find({ userId: { $in: users.map(user => user._id) }, status: { $in: ['active', 'completed', 'placement_ready'] } })
            .select('userId fullName cohortId status').sort({ submittedAt: -1 }).lean();
        const seen = new Set<string>();
        const participants = applications.flatMap(application => {
            const user = users.find(row => row._id.equals(application.userId));
            const id = application.userId.toString();
            if (!user || seen.has(id)) return [];
            seen.add(id);
            return [{ userId: id, fullName: application.fullName || user.fullName || '', email: user.email, cohortId: application.cohortId?.toString() }];
        }).slice(0, 100);
        res.json({ participants });
    } catch (error: any) {
        res.status(500).json({ message: 'Could not load participants for manual hire.', error: error.message });
    }
};

export const recordManualHire = async (req: Request, res: Response) => {
    const { userId, jobOpeningId } = req.body ?? {};
    if (!Types.ObjectId.isValid(userId) || !Types.ObjectId.isValid(jobOpeningId)) {
        res.status(400).json({ message: 'Select a participant and job opening.' });
        return;
    }
    try {
        const [application, opening] = await Promise.all([
            Application.findOne({ userId, status: { $ne: 'withdrawn' } }).select('_id'),
            JobOpening.findOne({ _id: jobOpeningId, status: { $in: ['open', 'closed'] } }).select('_id title partnerOrgId status'),
        ]);
        if (!application || !(await User.exists({ _id: userId, role: 'participant' }))) { res.status(404).json({ message: 'The selected participant is not currently enrolled.' }); return; }
        if (!opening) { res.status(404).json({ message: 'Select an open or closed job opening.' }); return; }
        const existing = await ManualHire.findOne({ userId, jobOpeningId: opening._id });
        if (existing) { res.json({ message: 'This participant is already recorded as hired for this job.', hire: existing }); return; }
        const hire = await ManualHire.create({ userId, jobOpeningId: opening._id, recordedBy: req.user!.id });
        await logAction(req, 'MANUAL_HIRE_RECORDED', `Recorded manual hire for participant on "${opening.title}"`, {
            targetId: String(hire?._id), targetType: 'ManualHire',
        });
        res.status(201).json({ message: 'Hire recorded.', hire });
    } catch (error: any) {
        if (error.code === 11000) { res.json({ message: 'This participant is already recorded as hired for this job.' }); return; }
        res.status(500).json({ message: 'Could not record the hire.', error: error.message });
    }
};

export const getAdminApplications = async (req: Request, res: Response) => {
    try {
        const { status, search, cohortId } = req.query;
        const filter: any = {};
        
        if (status) {
            filter.status = status;
        } else {
            filter.status = { $ne: 'withdrawn' };
        }

        if (cohortId) {
            if (cohortId === 'unassigned') {
                filter.cohortId = null;
            } else {
                filter.cohortId = new Types.ObjectId(cohortId as string);
            }
        }
        
        let applications = await Application.find(filter).populate('userId', 'email role').sort({ submittedAt: -1 });
        
        if (search) {
            const lowerSearch = (search as string).toLowerCase();
            applications = applications.filter(app => {
                const fullName = app.fullName?.toLowerCase() || '';
                const email = (app.userId as any)?.email?.toLowerCase() || '';
                return fullName.includes(lowerSearch) || email.includes(lowerSearch);
            });
        }
        
        res.json(applications);
    } catch (e: any) {
        res.status(500).json({ message: 'Error retrieving applications.', error: e.message });
    }
};

export const assignApplicationCohort = async (req: Request, res: Response) => {
    try {
        const { id } = req.params;
        const { cohortId } = req.body;
        
        if (!cohortId) {
            res.status(400).json({ message: 'cohortId is required in body.' });
            return;
        }
        
        const app = await Application.findById(id);
        if (!app) {
            res.status(404).json({ message: 'Application not found.' });
            return;
        }
        
        const cohort = await Cohort.findById(cohortId);
        if (!cohort) {
            res.status(404).json({ message: 'Cohort not found.' });
            return;
        }
        
        app.cohortId = cohort._id as any;
        app.lastCohortTransferId = undefined;
        app.status = 'active';
        await app.save();
        
        // Update linked user role to participant
        await User.findByIdAndUpdate(app.userId, { role: 'participant' });

        // Trigger in-app notification for the student
        const linkedUser = await User.findById(app.userId);
        if (linkedUser) {
            notificationEmitter.emit('cohort.assigned', { user: linkedUser, cohort });
        }
        
        res.json({ message: 'Cohort assigned successfully.', application: app });
    } catch (e: any) {
        res.status(500).json({ message: 'Error assigning cohort.', error: e.message });
    }
};

export const withdrawApplication = async (req: Request, res: Response) => {
    try {
        const { id } = req.params;
        
        const app = await Application.findById(id);
        if (!app) {
            res.status(404).json({ message: 'Application not found.' });
            return;
        }
        
        app.status = 'withdrawn';
        await app.save();
        
        // Update linked user role back to applicant to revoke LMS dashboard access
        await User.findByIdAndUpdate(app.userId, { role: 'applicant' });
        
        res.json({ message: 'Participant withdrawn successfully.', application: app });
    } catch (e: any) {
        res.status(500).json({ message: 'Error withdrawing application.', error: e.message });
    }
};

/**
 * PATCH /api/v1/admin/applications/:id/set-placement-ready
 *
 * Manual admin override to promote a candidate to placement_ready.
 * Useful for candidates who completed older cohorts before automation existed,
 * or where assessments were waived by the coordinator.
 *
 * Guards:
 *  - Cannot promote withdrawn candidates.
 *  - No-op if already placement_ready (returns 200 with existing state).
 */
export const setPlacementReady = async (req: Request, res: Response) => {
    try {
        const { id } = req.params;

        const app = await Application.findById(id);
        if (!app) {
            res.status(404).json({ message: 'Application not found.' });
            return;
        }

        if (app.status === 'withdrawn') {
            res.status(400).json({ message: 'Cannot promote a withdrawn participant to placement-ready.' });
            return;
        }

        if (app.status === 'placement_ready') {
            res.json({ message: 'Candidate is already placement-ready.', application: app });
            return;
        }

        const previousStatus = app.status;
        app.status = 'placement_ready';
        await app.save();

        // Fire in-app notification to candidate and admin digest
        notificationEmitter.emit('participant.placement_ready', { userId: app.userId });

        res.json({
            message: 'Candidate successfully promoted to placement-ready.',
            previousStatus,
            application: app,
        });
    } catch (e: any) {
        res.status(500).json({ message: 'Error setting placement-ready status.', error: e.message });
    }
};

// --- CRUD COHORTS ---
export const getCohorts = async (req: Request, res: Response) => {
    try {
        const cohorts = await Cohort.find().sort({ startDate: -1 });
        res.json(cohorts);
    } catch (e: any) {
        res.status(500).json({ message: 'Error retrieving cohorts.', error: e.message });
    }
};

export const createCohort = async (req: Request, res: Response) => {
    try {
        const { name, startDate, endDate, status, registrationStartDate, registrationEndDate, cohortCap, totalWeeks, notifyWaitlist } = req.body;
        if (typeof name !== 'string' || !name.trim() || name.trim().length > 120 || !registrationStartDate || !registrationEndDate) {
            res.status(400).json({ message: 'Enter a cohort name of up to 120 characters and both registration dates.' });
            return;
        }

        if (totalWeeks !== undefined) {
            const tw = Number(totalWeeks);
            if (!Number.isInteger(tw) || tw < 1 || tw > MAX_TOTAL_WEEKS) {
                res.status(400).json({ message: `totalWeeks must be a whole number between 1 and ${MAX_TOTAL_WEEKS}.` });
                return;
            }
        }
        
        const newCohort = new Cohort({ 
            name: name.trim(),
            startDate: startDate === undefined || startDate === null ? startDate : new Date(startDate),
            endDate: endDate === undefined || endDate === null ? endDate : new Date(endDate),
            status,
            registrationStartDate: registrationStartDate ? new Date(registrationStartDate) : undefined,
            registrationEndDate: registrationEndDate ? new Date(registrationEndDate) : undefined,
            cohortCap: cohortCap !== undefined ? Number(cohortCap) : undefined,
            totalWeeks: totalWeeks !== undefined ? Number(totalWeeks) : undefined,
            notifyWaitlist: notifyWaitlist === true && (!status || status === 'upcoming'),
        });
        if (!await validateCohortIntake(newCohort, res)) return;
        await newCohort.save();
        await updateContentVersion('cohort');
        
        logAction(req, 'COHORT_CREATE', `Created new cohort "${newCohort.name}"`, { targetId: newCohort.id, targetType: 'Cohort' });
        notificationEmitter.emit('cohort.created', { cohort: newCohort, createdBy: req.user!.id });
        
        res.status(201).json({ message: 'Cohort created successfully.', cohort: newCohort });
    } catch (e: any) {
        res.status(500).json({ message: 'Error creating cohort.', error: e.message });
    }
};

export const updateCohort = async (req: Request, res: Response) => {
    try {
        const { id } = req.params;
        const { name, startDate, endDate, status, registrationStartDate, registrationEndDate, cohortCap, totalWeeks } = req.body;
        
        const cohort = await Cohort.findById(id);
        if (!cohort) {
            res.status(404).json({ message: 'Cohort not found.' });
            return;
        }

        if (totalWeeks !== undefined) {
            const tw = Number(totalWeeks);
            if (!Number.isInteger(tw) || tw < 1 || tw > MAX_TOTAL_WEEKS) {
                res.status(400).json({ message: `totalWeeks must be a whole number between 1 and ${MAX_TOTAL_WEEKS}.` });
                return;
            }
            // Never allow removing weeks that still contain sessions or modules
            if (tw < (cohort.totalWeeks || 4)) {
                const { sessions, modules } = await countContentBeyondWeek(cohort._id as Types.ObjectId, tw);
                if (sessions > 0 || modules > 0) {
                    res.status(409).json({
                        message: `Cannot reduce programme to ${tw} weeks: ${sessions} session(s) and ${modules} module(s) are scheduled in later weeks. Move or delete them first.`
                    });
                    return;
                }
            }
            cohort.totalWeeks = tw;
        }
        
        if (typeof name === 'string' && name.trim()) cohort.name = name.trim();
        if (startDate !== undefined) cohort.startDate = startDate === null ? null : new Date(startDate);
        if (endDate !== undefined) cohort.endDate = endDate === null ? null : new Date(endDate);
        if (status) cohort.status = status;
        if (registrationStartDate) cohort.registrationStartDate = new Date(registrationStartDate);
        if (registrationEndDate) cohort.registrationEndDate = new Date(registrationEndDate);
        if (cohortCap !== undefined) cohort.cohortCap = Number(cohortCap);
        
        if (!await validateCohortIntake(cohort, res)) return;
        await cohort.save();
        await updateContentVersion('cohort');
        logAction(req, 'COHORT_UPDATE', `Updated cohort "${cohort.name}" settings`, { targetId: cohort.id, targetType: 'Cohort' });
        res.json({ message: 'Cohort updated successfully.', cohort });
    } catch (e: any) {
        res.status(500).json({ message: 'Error updating cohort.', error: e.message });
    }
};

async function validateCohortIntake(cohort: InstanceType<typeof Cohort>, res: Response) {
    try {
        await cohort.validate();
    } catch {
        res.status(400).json({ message: 'Enter a valid cohort name, dates, status, and capacity.' });
        return false;
    }
    const { startDate, endDate, registrationStartDate, registrationEndDate, cohortCap, name } = cohort;
    if (!Number.isSafeInteger(cohortCap) || cohortCap < 1 || name.length > 120 ||
        registrationEndDate < registrationStartDate ||
        (startDate && startDate < registrationEndDate) ||
        (endDate && endDate < (startDate ?? registrationEndDate))) {
        res.status(400).json({ message: 'Enter a positive whole-number capacity and dates in order: registration opens, registration closes, training starts, training ends.' });
        return false;
    }
    if (cohort.status === 'upcoming' && await Cohort.exists({
        _id: { $ne: cohort._id }, status: 'upcoming',
        registrationStartDate: { $lte: cohort.registrationEndDate },
        registrationEndDate: { $gte: cohort.registrationStartDate },
    })) {
        res.status(409).json({ message: 'Registration overlaps another upcoming cohort. Choose a different registration window.' });
        return false;
    }
    return true;
}

export const getCohortWaitlistStatus = async (req: Request, res: Response) => {
    const cohort = await Cohort.findById(req.params.id);
    if (!cohort) { res.status(404).json({ message: 'Cohort not found.' }); return; }
    const [counts, sent] = await Promise.all([
        Waitlist.aggregate<{ _id: string; count: number }>([
            { $match: beforeCohortRegistration(cohort) },
            { $project: { deliveryId: { $concat: [`${cohort._id}:`, { $toString: '$_id' }] } } },
            { $lookup: { from: CohortWaitlistDelivery.collection.name, localField: 'deliveryId', foreignField: '_id', as: 'delivery' } },
            { $group: { _id: { $ifNull: [{ $first: '$delivery.status' }, 'pending'] }, count: { $sum: 1 } } },
        ]),
        CohortWaitlistDelivery.countDocuments({ cohortId: cohort._id, status: 'sent' }),
    ]);
    const active = Object.fromEntries(counts.map(({ _id, count }) => [_id, count]));
    res.json({
        pending: active.pending ?? 0,
        queued: active.queued ?? 0,
        sending: active.sending ?? 0,
        sent,
        failed: active.failed ?? 0,
        readyToClear: active.sent ?? 0,
    });
};

export const retryCohortWaitlistDelivery = async (req: Request, res: Response) => {
    if (!await retryCohortWaitlist(String(req.params.id))) {
        res.status(409).json({ message: 'This cohort must be accepting applications with seats available to retry.' });
        return;
    }
    res.json({ message: 'Failed sends queued for retry.' });
};

export const resendCohortWaitlistAnnouncement = async (req: Request, res: Response) => {
    try {
        const cohort = await Cohort.findById(req.params.id);
        if (!cohort) { res.status(404).json({ message: 'Cohort not found.' }); return; }
        const queued = await queueCohortWaitlistResend(cohort, req.body?.includeSent === true);
        logAction(req, 'COHORT_WAITLIST_RESEND', `Queued ${queued} waitlist notices for "${cohort.name}".`);
        res.status(202).json({ message: `Waitlist notice queued for ${queued} recipient(s).`, queued });
    } catch (e: any) {
        res.status(500).json({ message: 'Failed to resend waitlist announcement.', error: e.message });
    }
};

export const clearConfirmedCohortWaitlist = async (req: Request, res: Response) => {
    try {
        const cohort = await Cohort.findById(req.params.id).select('name createdAt registrationStartDate').lean();
        if (!cohort) { res.status(404).json({ message: 'Cohort not found.' }); return; }
        const confirmed = await CohortWaitlistDelivery.distinct('waitlistId', { cohortId: cohort._id, status: 'sent' });
        const { deletedCount } = await Waitlist.deleteMany({ ...beforeCohortRegistration(cohort), _id: { $in: confirmed } });
        logAction(req, 'COHORT_WAITLIST_CLEAR_CONFIRMED', `Cleared ${deletedCount} confirmed waitlist recipients for "${cohort.name}".`);
        res.json({ cleared: deletedCount });
    } catch {
        res.status(500).json({ message: 'Could not clear confirmed recipients. Try again.' });
    }
};

export const deleteCohort = async (req: Request, res: Response) => {
    try {
        const { id } = req.params;
        const result = await Cohort.findByIdAndDelete(id);
        if (!result) {
            res.status(404).json({ message: 'Cohort not found.' });
            return;
        }
        await updateContentVersion('cohort');
        logAction(req, 'COHORT_DELETE', `Deleted cohort "${result.name}" (ID: ${id})`);
        res.json({ message: 'Cohort deleted successfully.' });
    } catch (e: any) {
        res.status(500).json({ message: 'Error deleting cohort.', error: e.message });
    }
};

// --- Module CRUD Operations ---
export const getAdminModules = async (req: Request, res: Response) => {
    try {
        const modules = await Module.find().populate('createdBy', 'fullName title').sort({ order: 1 });
        res.json(modules);
    } catch (e: any) {
        res.status(500).json({ message: 'Error retrieving modules for admin.', error: e.message });
    }
};

export const createModule = async (req: Request, res: Response) => {
    try {
        const { title, description, order, weekNumber, contentType, contentUrl, recordingUrl, pdfUrl, pdfFileName, body, outline, moduleTask, estimatedDuration, cohortId, status } = req.body;
        
        if (!title || !description || order === undefined || !contentType) {
            res.status(400).json({ message: 'title, description, order, and contentType are required.' });
            return;
        }
        
        const initialStatus = status && ['draft', 'published', 'archived'].includes(status) ? status : 'draft';

        if (weekNumber !== undefined) {
            const weekError = await validateWeekForCohort(cohortId, Number(weekNumber));
            if (weekError) {
                res.status(400).json({ message: weekError });
                return;
            }
        }

        const task = moduleTask ? { ...moduleTask } : {};
        if (task.dueDate && typeof task.dueDate === 'string' && !task.dueDate.endsWith('Z') && !task.dueDate.includes('+')) {
            const watDate = new Date(task.dueDate);
            task.dueDate = new Date(watDate.getTime() - 60 * 60 * 1000);
        }

        const newModule = new Module({
            title,
            description,
            order,
            weekNumber: weekNumber || order || 1,
            contentType,
            contentUrl,
            recordingUrl: recordingUrl || undefined,
            pdfUrl: pdfUrl || undefined,
            pdfFileName: pdfFileName || undefined,
            body,
            outline: outline || {},
            moduleTask: task,
            estimatedDuration: estimatedDuration || 0,
            cohortId: cohortId ? new Types.ObjectId(cohortId) : undefined,
            status: initialStatus,
            createdBy: req.user ? new Types.ObjectId(req.user.id) : undefined
        });
        
        await newModule.save();

        if (initialStatus === 'published') {
            notificationEmitter.emit('module.published', {
                moduleId: newModule._id,
                moduleTitle: newModule.title,
                moduleOrder: newModule.order,
                estimatedDuration: newModule.estimatedDuration,
                description: newModule.description,
                cohortId: newModule.cohortId,
            });
        }

        res.status(201).json({ message: 'LMS Module created successfully.', module: newModule });
    } catch (e: any) {
        res.status(500).json({ message: 'Error creating module.', error: e.message });
    }
};

export const updateModule = async (req: Request, res: Response) => {
    try {
        const { id } = req.params;
        const { title, description, order, weekNumber, contentType, contentUrl, recordingUrl, pdfUrl, pdfFileName, body, outline, moduleTask, estimatedDuration, cohortId, status } = req.body;
        
        const mod = await Module.findById(id);
        if (!mod) {
            res.status(404).json({ message: 'Module not found.' });
            return;
        }
        
        if (title !== undefined) mod.title = title;
        if (description !== undefined) mod.description = description;
        if (order !== undefined) mod.order = order;
        if (weekNumber !== undefined) mod.weekNumber = weekNumber;
        if (contentType !== undefined) mod.contentType = contentType;
        if (contentUrl !== undefined) mod.contentUrl = contentUrl;
        if (recordingUrl !== undefined) (mod as any).recordingUrl = recordingUrl || null;
        if (pdfUrl !== undefined) (mod as any).pdfUrl = pdfUrl || null;
        if (pdfFileName !== undefined) (mod as any).pdfFileName = pdfFileName || null;
        if (body !== undefined) mod.body = body;
        if (outline !== undefined) mod.outline = outline;
        if (moduleTask !== undefined) {
            const task = moduleTask || {};
            // Ensure dueDate is stored as UTC.
            // The admin UI is in WAT (UTC+1), so a naive date string (e.g. "2026-09-15T23:59")
            // is treated as local WAT and converted to UTC before DB storage.
            if (task.dueDate && typeof task.dueDate === 'string' && !task.dueDate.endsWith('Z') && !task.dueDate.includes('+')) {
                // Subtract 1 hour to convert WAT → UTC
                const watDate = new Date(task.dueDate);
                task.dueDate = new Date(watDate.getTime() - 60 * 60 * 1000);
            }
            mod.moduleTask = task;
        }
        if (estimatedDuration !== undefined) mod.estimatedDuration = estimatedDuration;
        if (cohortId !== undefined) {
            mod.cohortId = cohortId ? new Types.ObjectId(cohortId) : undefined;
        }
        if (status !== undefined && ['draft', 'published', 'archived'].includes(status)) {
            mod.status = status;
        }

        if (weekNumber !== undefined || cohortId !== undefined) {
            const weekError = await validateWeekForCohort(mod.cohortId, mod.weekNumber);
            if (weekError) {
                res.status(400).json({ message: weekError });
                return;
            }
        }
        
        await mod.save();
        res.json({ message: 'LMS Module updated successfully.', module: mod });
    } catch (e: any) {
        res.status(500).json({ message: 'Error updating module.', error: e.message });
    }
};

export const publishModule = async (req: Request, res: Response) => {
    try {
        const { id } = req.params;
        const mod = await Module.findById(id);
        if (!mod) {
            res.status(404).json({ message: 'Module not found.' });
            return;
        }

        const wasDraft = mod.status !== 'published';
        mod.status = 'published';
        await mod.save();

        if (wasDraft) {
            notificationEmitter.emit('module.published', {
                moduleId: mod._id,
                moduleTitle: mod.title,
                moduleOrder: mod.order,
                estimatedDuration: mod.estimatedDuration,
                description: mod.description,
                cohortId: mod.cohortId,
            });
        }

        logAction(req, 'MODULE_PUBLISH', `Published module "${mod.title}" (Order: ${mod.order})`);
        res.json({ message: 'Module published successfully.', module: mod });
    } catch (e: any) {
        res.status(500).json({ message: 'Error publishing module.', error: e.message });
    }
};

export const unpublishModule = async (req: Request, res: Response) => {
    try {
        const { id } = req.params;
        const mod = await Module.findById(id);
        if (!mod) {
            res.status(404).json({ message: 'Module not found.' });
            return;
        }

        mod.status = 'draft';
        await mod.save();

        logAction(req, 'MODULE_UNPUBLISH', `Unpublished module "${mod.title}" back to draft.`);
        res.json({ message: 'Module updated back to draft.', module: mod });
    } catch (e: any) {
        res.status(500).json({ message: 'Error unpublishing module.', error: e.message });
    }
};

export const getModuleOutline = async (req: Request, res: Response) => {
    try {
        const { id } = req.params;
        const mod = await Module.findById(id).select('title description order weekNumber estimatedDuration outline moduleTask');
        if (!mod) {
            res.status(404).json({ message: 'Module not found.' });
            return;
        }
        res.json({
            _id: mod._id,
            title: mod.title,
            description: mod.description,
            order: mod.order,
            weekNumber: mod.weekNumber || mod.order || 1,
            estimatedDuration: mod.estimatedDuration,
            outline: mod.outline || {},
            moduleTask: mod.moduleTask || null
        });
    } catch (e: any) {
        res.status(500).json({ message: 'Error fetching module outline.', error: e.message });
    }
};

export const updateModuleOutline = async (req: Request, res: Response) => {
    try {
        const { id } = req.params;
        const { outline } = req.body;
        const mod = await Module.findById(id);
        if (!mod) {
            res.status(404).json({ message: 'Module not found.' });
            return;
        }
        mod.outline = outline || {};
        await mod.save();
        res.json({ message: 'Module outline updated successfully.', outline: mod.outline });
    } catch (e: any) {
        res.status(500).json({ message: 'Error updating module outline.', error: e.message });
    }
};

export const deleteModule = async (req: Request, res: Response) => {
    try {
        const { id } = req.params;
        const result = await Module.findByIdAndDelete(id);
        if (!result) {
            res.status(404).json({ message: 'Module not found.' });
            return;
        }
        res.json({ message: 'Module deleted successfully.' });
    } catch (e: any) {
        res.status(500).json({ message: 'Error deleting module.', error: e.message });
    }
};

export const broadcastCustomNotification = async (req: Request, res: Response) => {
    try {
        const { targetType, targetCohortId, targetEmail, title, message, notificationType, link, expiresAt, cohortPhase } = req.body;
        const plainMessage = typeof message === 'string' ? announcementPlainText(message) : '';
        if (!title || !plainMessage) {
            res.status(400).json({ message: 'title and message are required.' });
            return;
        }
        if (!targetType) {
            res.status(400).json({ message: 'targetType is required.' });
            return;
        }
        if (targetType === 'individual' && !targetEmail) {
            res.status(400).json({ message: 'targetEmail is required for targetType: individual.' });
            return;
        }
        if (['paid', 'pending', 'all_applicants'].includes(targetType) && !targetCohortId) {
            res.status(400).json({ message: 'targetCohortId is required for cohort-based broadcasts.' });
            return;
        }

        let cohortName = undefined;
        if (targetCohortId && Types.ObjectId.isValid(targetCohortId)) {
            const cohort = await Cohort.findById(targetCohortId);
            if (cohort) {
                cohortName = cohort.name;
            }
        }

        // Fetch sender admin email from DB since JWT token only carries { sub, role }
        const adminUser = await User.findById((req as any).user?.id);
        const senderEmail = adminUser?.email || 'ifip.program@gmail.com';

        // Record the broadcast log
        await Broadcast.create({
            senderId: new Types.ObjectId((req as any).user.id),
            senderEmail,
            targetType,
            targetCohortId: targetCohortId && Types.ObjectId.isValid(targetCohortId) ? new Types.ObjectId(targetCohortId) : undefined,
            targetCohortName: cohortName,
            targetEmail,
            title,
            message: plainMessage,
            link,
            notificationType: notificationType || 'info',
            sentAt: new Date()
        });

        notificationEmitter.emit('admin.broadcast', {
            targetType,
            targetCohortId,
            targetEmail,
            title,
            message,
            notificationType,
            link,
            expiresAt: expiresAt ? new Date(expiresAt) : null,
            cohortPhase: cohortPhase || null,
        });

        logAction(req, 'BROADCAST_SENT', `Admin broadcast notification sent: "${title}" (target: ${targetType})`);

        res.json({ message: 'Notification broadcast queued successfully.' });
    } catch (e: any) {
        console.error('Broadcast notification error:', e);
        res.status(500).json({ message: 'Error broadcasting notification.', error: e.message });
    }
};

export const previewCustomNotification = (req: Request, res: Response) => {
    const { title, message } = req.body ?? {};
    if (typeof title !== 'string' || title.length > 250 || typeof message !== 'string' || message.length > 100_000) {
        res.status(400).json({ message: 'Enter a valid announcement title and message to preview.' }); return;
    }
    res.json({ html: renderCustomBroadcastEmail(title.trim() || 'Announcement title', message) });
};

export const getBroadcasts = async (req: Request, res: Response) => {
    try {
        const broadcasts = await Broadcast.find()
            .sort({ sentAt: -1 })
            .limit(50);
        res.json(broadcasts);
    } catch (e: any) {
        res.status(500).json({ message: 'Error retrieving broadcasts.', error: e.message });
    }
};

export const inviteAdmin = async (req: Request, res: Response) => {
    try {
        const { firstName, lastName, email, role, title } = req.body;

        if (!firstName || !lastName || !email || !role || !title) {
            res.status(400).json({ message: 'firstName, lastName, email, role, and title are required.' });
            return;
        }

        const roleLower = role.toLowerCase();
        if (roleLower !== 'admin' && roleLower !== 'superadmin') {
            res.status(400).json({ message: 'Invalid role. Must be admin or superadmin.' });
            return;
        }

        const existingUser = await User.findOne({ email: email.toLowerCase() });
        if (existingUser) {
            res.status(400).json({ message: 'A user with this email address already exists.' });
            return;
        }

        const fullName = `${firstName.trim()} ${lastName.trim()}`;
        const newUser = new User({
            email: email.toLowerCase(),
            role: roleLower,
            title: title.trim(),
            fullName,
            emailVerified: false,
        });

        await newUser.save();

        const token = signSetPasswordToken(newUser.id, newUser.email);
        await sendAdminInvitationEmail(newUser.email, fullName, roleLower, title.trim(), token);

        logAction(req, 'ADMIN_INVITE', `Invited new ${newUser.role} "${newUser.fullName}" (${newUser.email})`, { targetId: newUser.id, targetType: 'User' });

        res.status(201).json({ message: 'Administrator invited successfully.' });
    } catch (e: any) {
        res.status(500).json({ message: 'Error inviting administrator.', error: e.message });
    }
};

// ── POST /api/v1/admin/users/:id/resend-invite ────────────────────────────────
// Superadmin-only: generate a fresh set-password token and re-send the
// invitation email to an admin/superadmin who has not yet set their password.
export const resendSetPasswordLink = async (req: Request, res: Response) => {
    try {
        const { id } = req.params;

        const user = await User.findById(id);
        if (!user) {
            res.status(404).json({ message: 'User not found.' });
            return;
        }



        const token = signSetPasswordToken(user.id, user.email);

        if (user.role === 'admin' || user.role === 'superadmin') {
            await sendAdminInvitationEmail(
                user.email,
                user.fullName || user.email,
                user.role,
                user.title || user.role,
                token
            );
        } else {
            await sendSetPasswordEmail(user.email, token, user.country || 'Nigeria');
        }

        logAction(req, 'RESEND_INVITE', `Resent set-password link to ${user.role} "${user.fullName || user.email}" (${user.email})`, { targetId: user.id, targetType: 'User' });

        res.json({ message: 'Set-password link resent successfully.' });
    } catch (e: any) {
        res.status(500).json({ message: 'Error resending set-password link.', error: e.message });
    }
};

// ── GET /api/v1/admin/audit-logs ──────────────────────────────────────────────
export const getAuditLogs = async (req: Request, res: Response) => {
    try {
        const { search, page = '1', limit = '50', action, role } = req.query;

        const pageNum = Math.max(1, parseInt(page as string, 10));
        const limitNum = Math.min(100, Math.max(1, parseInt(limit as string, 10)));
        const skip = (pageNum - 1) * limitNum;

        const match: any = {};
        if (action && action !== 'all') {
            match.action = action;
        }
        if (role && role !== 'all') {
            if (role === 'admin') {
                match.userRole = { $in: ['admin', 'superadmin'] };
            } else {
                match.userRole = role;
            }
        }
        if (search) {
            const regex = new RegExp(search as string, 'i');
            match.$or = [
                { userEmail: regex },
                { userRole: regex },
                { action: regex },
                { description: regex },
                { targetType: regex },
            ];
        }

        const [logs, total] = await Promise.all([
            AuditLog.find(match)
                .sort({ createdAt: -1 })
                .skip(skip)
                .limit(limitNum),
            AuditLog.countDocuments(match)
        ]);

        res.json({
            logs,
            total,
            page: pageNum,
            pages: Math.ceil(total / limitNum)
        });
    } catch (e: any) {
        res.status(500).json({ message: 'Error retrieving audit logs.', error: e.message });
    }
};

// ── GET /api/v1/admin/registration-funnel/applicants ───────────────────────────
// Returns anonymised in-progress Applicant records for the funnel drill-down.
// ⚠ PRIVACY: email and fullName are NEVER included in this response.
//   Full identity is only available once the applicant graduates to an Application
//   (i.e., after successful payment).
export const getRegistrationApplicants = async (req: Request, res: Response) => {
    try {
        const { step, page = '1', limit = '50' } = req.query;

        const pageNum = Math.max(1, parseInt(page as string, 10));
        const limitNum = Math.min(100, Math.max(1, parseInt(limit as string, 10)));
        const skip = (pageNum - 1) * limitNum;

        const match: any = { isPaid: { $ne: true } }; // exclude anyone pending TTL cleanup after payment
        if (step) {
            const stepNum = parseInt(step as string, 10);
            if (!isNaN(stepNum)) {
                match.currentStep = stepNum;
            }
        }

        const [applicants, total] = await Promise.all([
            Applicant.find(match, {
                // ── Explicit PII exclusion ──────────────────────────
                email: 0,
                fullName: 0,
                phone: 0,
                resumeTokenHash: 0,
                dob: 0,
                // ── Include only what the admin needs ───────────────
                // _id, currentStep, checkoutStartedAt, isPaid, createdAt, updatedAt
                //   are returned by default after the exclusions above.
            })
                .sort({ updatedAt: -1 })
                .skip(skip)
                .limit(limitNum)
                .lean(),
            Applicant.countDocuments(match),
        ]);

        // Further sanitise: return only a short opaque token derived from the _id
        // so the UI can reference individual records without exposing MongoDB IDs.
        const sanitised = applicants.map((a: any) => ({
            ref: a._id.toString().slice(-8).toUpperCase(), // last 8 hex chars — opaque enough
            currentStep: a.currentStep,
            checkoutInitiated: !!a.checkoutStartedAt,
            createdAt: a.createdAt,
            updatedAt: a.updatedAt,
        }));

        res.json({ applicants: sanitised, total, page: pageNum, pages: Math.ceil(total / limitNum) });
    } catch (e: any) {
        res.status(500).json({ message: 'Error retrieving registration applicants.', error: e.message });
    }
};

const loadIntakeWindows = () =>
    Cohort.find().select('name registrationStartDate registrationEndDate').lean();

function pendingCohortFilter(cohortId: string | undefined, cohorts: Awaited<ReturnType<typeof loadIntakeWindows>>) {
    if (!cohortId) return {};

    const windows = cohorts
        .filter(cohort => cohort.registrationStartDate && cohort.registrationEndDate)
        .map(cohort => ({
            id: String(cohort._id),
            dates: { $gte: cohort.registrationStartDate, $lte: cohort.registrationEndDate },
        }));

    // An unstamped draft belongs to an intake only if its creation date matches one window.
    const uniqueWindow = (window: typeof windows[number]) => {
        const overlaps = windows.filter(other =>
            other.id !== window.id && other.dates.$gte <= window.dates.$lte && other.dates.$lte >= window.dates.$gte
        );
        return overlaps.length
            ? { createdAt: window.dates, $nor: overlaps.map(other => ({ createdAt: other.dates })) }
            : { createdAt: window.dates };
    };

    if (cohortId === 'unassigned') {
        return windows.length
            ? { cohortId: null, $nor: windows.map(uniqueWindow) }
            : { cohortId: null };
    }

    const assigned = { cohortId: new Types.ObjectId(cohortId) };
    const window = windows.find(item => assigned.cohortId.equals(item.id));
    return window ? { $or: [assigned, { cohortId: null, ...uniqueWindow(window) }] } : assigned;
}

const REMINDER_COOLDOWN_MS = 48 * 60 * 60 * 1000;

function pendingReminderFilter(status: unknown, threshold: Date) {
    switch (status) {
        case 'never': return { $or: [{ lastReminderSentAt: null }, { reminderCount: 0 }] };
        case 'cooldown_active': return { lastReminderSentAt: { $gte: threshold } };
        case 'eligible': return { $or: [{ lastReminderSentAt: null }, { lastReminderSentAt: { $lt: threshold } }] };
        default: return {};
    }
}

async function pendingWorkFilter(work: unknown, threshold: Date) {
    if (work === 'incomplete') return { currentStep: { $lt: 6 } };
    if (work !== 'payment_review' && work !== 'ready_for_reminder') return {};

    const transfers = await Payment.distinct('applicantId', { status: 'pending', ...(work === 'payment_review' ? { 'bankTransfer.review': { $exists: true } } : {}) });
    return work === 'payment_review'
        ? { _id: { $in: transfers } }
        : { _id: { $nin: transfers }, ...pendingReminderFilter('eligible', threshold) };
}

// ── GET /api/v1/admin/pending-applicants ────────────────────────────────────────
// Paginated list of pending (unpaid) applicants with full details, payment attempts,
// country/stage filters, and activity data.
export const getPendingApplicants = async (req: Request, res: Response) => {
    try {
        const {
            cohortId,
            search,
            country,
            step,
            hasPaymentAttempt,
            paymentStatus,
            programInterest,
            leadSource,
            reminderStatus,
            work,
            cooldownHours = '48',
            page = '1',
            limit = '50',
        } = req.query;

        const pageNum = Math.max(1, parseInt(page as string, 10));
        const limitNum = Math.min(1000, Math.max(1, parseInt(limit as string, 10)));
        const skip = (pageNum - 1) * limitNum;
        const cooldownMs = (parseInt(cooldownHours as string, 10) || 48) * 60 * 60 * 1000;
        const cooldownThreshold = new Date(Date.now() - cooldownMs);

        if (cohortId !== undefined && (typeof cohortId !== 'string' || (cohortId && cohortId !== 'unassigned' && !Types.ObjectId.isValid(cohortId)))) {
            res.status(400).json({ message: 'Invalid cohort.' });
            return;
        }
        const pendingMatch = {
            isPaid: { $ne: true },
            ...pendingCohortFilter(cohortId, cohortId ? await loadIntakeWindows() : []),
        };
        const match: any = { $and: [
            pendingReminderFilter(reminderStatus, cooldownThreshold),
            await pendingWorkFilter(work, cooldownThreshold),
        ] };

        if (step) {
            const stepNum = parseInt(step as string, 10);
            if (!isNaN(stepNum)) {
                match.currentStep = stepNum;
            }
        }

        if (country) {
            match.country = { $regex: new RegExp(country as string, 'i') };
        }

        if (search) {
            const searchRegex = new RegExp((search as string).trim(), 'i');
            const searchOr = [
                { fullName: searchRegex },
                { email: searchRegex },
                { phone: searchRegex },
            ];
            if (match.$or) {
                match.$and = match.$and || [];
                match.$and.push({ $or: match.$or }, { $or: searchOr });
                delete match.$or;
            } else {
                match.$or = searchOr;
            }
        }

        if (programInterest) {
            match['programInterest.primary'] = { $regex: new RegExp(programInterest as string, 'i') };
        }

        if (leadSource) {
            match.leadSource = { $regex: new RegExp(leadSource as string, 'i') };
        }

        // expiresAt filter removed — applicant data is now retained indefinitely.

        if (hasPaymentAttempt === 'true' || hasPaymentAttempt === 'false') {
            const attemptedApplicantIds = await Payment.distinct('applicantId');
            if (hasPaymentAttempt === 'true') {
                match._id = { $in: attemptedApplicantIds };
            } else {
                match._id = { $nin: attemptedApplicantIds };
            }
        }

        if (paymentStatus) {
            const matchingPaymentApplicantIds = await Payment.distinct('applicantId', { status: paymentStatus as any });
            if (match._id?.$in) {
                match._id.$in = match._id.$in.filter((id: any) =>
                    matchingPaymentApplicantIds.some((pId: any) => pId.toString() === id.toString())
                );
            } else {
                match._id = { $in: matchingPaymentApplicantIds };
            }
        }

        const [
            applicants,
            total,
            allPendingCount,
            attemptedCount,
            distinctCountries,
            stepAgg,
            neverRemindedCount,
            recentlyRemindedCount,
            inactiveDays30Count,
        ] = await Promise.all([
            Applicant.find({ $and: [pendingMatch, match] })
                .sort({ updatedAt: -1 })
                .skip(skip)
                .limit(limitNum)
                .lean(),
            Applicant.countDocuments({ $and: [pendingMatch, match] }),
            Applicant.countDocuments(pendingMatch),
            Payment.distinct('applicantId').then(ids => Applicant.countDocuments({ ...pendingMatch, _id: { $in: ids } })),
            Applicant.distinct('country', { ...pendingMatch, country: { $ne: null } }),
            Applicant.aggregate([
                { $match: pendingMatch },
                { $group: { _id: '$currentStep', count: { $sum: 1 } } }
            ]),
            Applicant.countDocuments({
                $and: [
                    pendingMatch,
                    { $or: [{ lastReminderSentAt: { $exists: false } }, { lastReminderSentAt: null }, { reminderCount: 0 }] },
                ],
            }),
            Applicant.countDocuments({
                ...pendingMatch,
                lastReminderSentAt: { $gte: cooldownThreshold },
            }),
            Applicant.countDocuments({
                ...pendingMatch,
                updatedAt: { $lte: new Date(Date.now() - 30 * 24 * 60 * 60 * 1000) },
            }),
        ]);

        const applicantIds = applicants.map((a: any) => a._id);
        const [payments, activeCohort] = await Promise.all([
            Payment.find({ applicantId: { $in: applicantIds } }).sort({ createdAt: -1 }).lean(),
            applicantIds.length ? getActiveRegistrationCohort() : null,
        ]);

        const paymentsByApplicant: Record<string, any[]> = {};
        payments.forEach((p: any) => {
            const k = p.applicantId.toString();
            if (!paymentsByApplicant[k]) paymentsByApplicant[k] = [];
            paymentsByApplicant[k].push({
                _id: p._id,
                provider: p.provider,
                providerRef: p.providerRef,
                amount: p.amount,
                currency: p.currency,
                status: p.status,
                webhookVerified: p.webhookVerified,
                bankTransferReview: p.bankTransfer?.review,
                createdAt: p.createdAt,
                updatedAt: p.updatedAt,
            });
        });

        const now = Date.now();
        const enrichedApplicants = applicants.map((a: any) => {
            const paymentAttempts = paymentsByApplicant[a._id.toString()] || [];

            // Days since last activity (based on updatedAt) — replaces the old expiresAt countdown.
            const updatedAtMs = a.updatedAt ? new Date(a.updatedAt).getTime() : now;
            const daysSinceActivity = Math.floor((now - updatedAtMs) / (1000 * 60 * 60 * 24));

            const lastRemindedMs = a.lastReminderSentAt ? new Date(a.lastReminderSentAt).getTime() : 0;
            const timeSinceLastRemindedMs = lastRemindedMs ? Math.max(0, now - lastRemindedMs) : null;
            const hoursSinceLastReminder = timeSinceLastRemindedMs !== null ? Math.floor(timeSinceLastRemindedMs / (1000 * 60 * 60)) : null;
            const daysSinceLastReminder = timeSinceLastRemindedMs !== null ? Math.floor(timeSinceLastRemindedMs / (1000 * 60 * 60 * 24)) : null;
            const cooldownActive = lastRemindedMs > 0 && (now - lastRemindedMs) < cooldownMs;

            return {
                ...a,
                daysSinceActivity,
                paymentAttemptsCount: paymentAttempts.length,
                paymentAttempts,
                manualPaymentCohortId: a.cohortId ?? activeCohort?._id ?? null,
                reminderCount: a.reminderCount || 0,
                lastReminderSentAt: a.lastReminderSentAt || null,
                reminderHistory: a.reminderHistory || [],
                hoursSinceLastReminder,
                daysSinceLastReminder,
                cooldownActive,
            };
        });

        const stepBreakdown: Record<number, number> = {};
        stepAgg.forEach((item: any) => {
            if (item._id) stepBreakdown[item._id] = item.count;
        });

        const eligibleRemindedCount = allPendingCount - recentlyRemindedCount;

        res.json({
            applicants: enrichedApplicants,
            total,
            page: pageNum,
            pages: Math.ceil(total / limitNum),
            summary: {
                totalPending: allPendingCount,
                attemptedPaymentCount: attemptedCount,
                noAttemptCount: allPendingCount - attemptedCount,
                inactiveDays30Count,
                neverRemindedCount,
                recentlyRemindedCount,
                eligibleRemindedCount,
                cooldownHours: parseInt(cooldownHours as string, 10) || 48,
                distinctCountries: distinctCountries.filter(Boolean).sort(),
                stepBreakdown,
            },
        });
    } catch (e: any) {
        res.status(500).json({ message: 'Error retrieving pending applicants.', error: e.message });
    }
};

type ReminderOutcome = { applicantId: string; status: 'accepted' | 'failed' | 'skipped'; reason?: string };

type ReminderContent = { subject?: string; message?: string; includeResumeLink: boolean };

async function sendOnePendingReminder(
    applicantId: string,
    scope: ReturnType<typeof pendingCohortFilter>,
    { subject, message, includeResumeLink }: ReminderContent,
    sentBy: string,
): Promise<ReminderOutcome> {
    const now = new Date();
    const claimUntil = new Date(now.getTime() + 60_000);
    const claim = { _id: applicantId, reminderClaimUntil: claimUntil };
    const recipient = await Applicant.findOneAndUpdate({
        _id: applicantId,
        isPaid: { $ne: true },
        $and: [
            scope,
            pendingReminderFilter('eligible', new Date(now.getTime() - REMINDER_COOLDOWN_MS)),
            { $or: [{ reminderClaimUntil: null }, { reminderClaimUntil: { $lte: now } }] },
        ],
    }, { $set: { reminderClaimUntil: claimUntil } }, { timestamps: false });
    if (!recipient) {
        const draft = await Applicant.findOne({ $and: [{ _id: applicantId }, scope] }).select('isPaid lastReminderSentAt');
        const reason = !draft ? 'Applicant is no longer in this cohort or no longer has a draft.'
            : draft.isPaid ? 'Payment has already been confirmed.'
            : draft.lastReminderSentAt && now.getTime() - draft.lastReminderSentAt.getTime() <= REMINDER_COOLDOWN_MS
                ? 'A reminder was accepted in the last 48 hours.'
                : 'A reminder is already being processed.';
        return { applicantId, status: 'skipped', reason };
    }

    const token = includeResumeLink ? generateResumeToken() : undefined;
    try {
        await sendPendingReminderEmail(recipient.email, recipient.fullName, recipient.currentStep,
            token?.raw, subject, message, includeResumeLink, true);
    } catch {
        await Applicant.updateOne(claim, { $unset: { reminderClaimUntil: 1 } }, { timestamps: false });
        return { applicantId, status: 'failed', reason: 'The email provider did not confirm acceptance.' };
    }

    const sentAt = new Date();
    await Applicant.updateOne(claim, {
        $set: { lastReminderSentAt: sentAt, ...(token ? { resumeTokenHash: token.hash } : {}) },
        $inc: { reminderCount: 1 },
        $push: { reminderHistory: { sentAt, sentBy, subject, includeResumeLink } },
        $unset: { reminderClaimUntil: 1 },
    }, { timestamps: false });
    return { applicantId, status: 'accepted' };
}

export async function deliverPendingReminderBatch(payload: ReminderPayload, sentBy: string): Promise<ReminderOutcome[]> {
    const scope = pendingCohortFilter(payload.cohortId, payload.cohortId ? await loadIntakeWindows() : []);
    return Promise.all(payload.applicantIds.map(id => sendOnePendingReminder(id, scope, payload, sentBy)));
}

async function sendApplicantReminders(req: Request, res: Response, ids: unknown) {
    const { cohortId, subject, message, includeResumeLink = true } = req.body ?? {};
    if (!Array.isArray(ids) || ids.length < 1 || ids.length > 1000 ||
        ids.some(id => typeof id !== 'string' || !Types.ObjectId.isValid(id)) ||
        (cohortId !== undefined && (typeof cohortId !== 'string' || (cohortId && cohortId !== 'unassigned' && !Types.ObjectId.isValid(cohortId)))) ||
        (subject !== undefined && typeof subject !== 'string') ||
        (message !== undefined && typeof message !== 'string') || typeof includeResumeLink !== 'boolean') {
        res.status(400).json({ message: 'Check the selected applicants, cohort and email content.' });
        return;
    }

    const scope = pendingCohortFilter(cohortId, cohortId ? await loadIntakeWindows() : []);
    const results: ReminderOutcome[] = [];
    const uniqueIds = [...new Set<string>(ids.map(id => new Types.ObjectId(id).toHexString()))];

    for (let i = 0; i < uniqueIds.length; i += 5) {
        const batch = uniqueIds.slice(i, i + 5);
        results.push(...await Promise.all(batch.map(id =>
            sendOnePendingReminder(id, scope, { subject, message, includeResumeLink }, req.userEmail || 'admin')
        )));
    }

    const sentCount = results.filter(result => result.status === 'accepted').length;
    const failCount = results.filter(result => result.status === 'failed').length;
    const skippedCount = results.length - sentCount - failCount;
    const summary = `${sentCount} accepted by provider · ${failCount} failed · ${skippedCount} skipped`;
    logAction(req, 'PENDING_REMINDERS_PROCESSED', summary, { targetType: 'Applicant' });
    res.json({ message: summary, sentCount, failCount, skippedCount, results });
}

export const sendPendingApplicantReminder = async (req: Request, res: Response) => {
    await sendApplicantReminders(req, res, [req.params.applicantId]);
};

export const sendBulkPendingApplicantReminders = async (req: Request, res: Response) => {
    await sendApplicantReminders(req, res, req.body?.applicantIds);
};

// ── GET /api/v1/admin/payments ─────────────────────────────────────────────────
// Bank transfers and new attempts retain the original intake. Legacy payments
// can use the enrolled application or the draft while it is still available.
const paymentCohortStages: PipelineStage[] = [
    {
        $lookup: {
            from: Application.collection.name, localField: 'applicationId', foreignField: '_id',
            pipeline: [{ $project: { cohortId: 1 } }], as: 'linkedApplication',
        },
    },
    {
        $lookup: {
            from: Applicant.collection.name, localField: 'applicantId', foreignField: '_id',
            pipeline: [{ $project: { cohortId: 1 } }], as: 'linkedApplicant',
        },
    },
    {
        $set: {
            paymentCohortId: {
                $ifNull: [
                    '$bankTransfer.cohortId', '$cohortId',
                    { $first: '$linkedApplication.cohortId' }, { $first: '$linkedApplicant.cohortId' }, null,
                ],
            },
        },
    },
];

async function getPaymentCohortId(id: Types.ObjectId) {
    const [payment] = await Payment.aggregate<{ paymentCohortId: Types.ObjectId | null }>([
        { $match: { _id: id } }, ...paymentCohortStages, { $project: { paymentCohortId: 1 } },
    ]);
    return payment?.paymentCohortId ?? null;
}

export const getAdminPayments = async (req: Request, res: Response) => {
    try {
        const { cohortId, status, provider, search, page = '1', limit = '50' } = req.query;
        if (cohortId !== undefined && (typeof cohortId !== 'string' ||
            (cohortId !== '' && cohortId !== 'unassigned' && !Types.ObjectId.isValid(cohortId)))) {
            res.status(400).json({ message: 'Invalid cohort.' });
            return;
        }

        const pageNum = Math.max(1, parseInt(page as string, 10) || 1);
        const limitNum = Math.min(100, Math.max(1, parseInt(limit as string, 10) || 50));
        const skip = (pageNum - 1) * limitNum;

        const match: Record<string, unknown> = {};
        if (typeof status === 'string' && status && status !== 'all') match.status = status;
        if (typeof provider === 'string' && provider && provider !== 'all') match.provider = provider;
        if (req.query.bankTransfer === 'true') match['bankTransfer.review'] = { $exists: true };

        // Search by providerRef text
        if (typeof search === 'string' && search) {
            match.providerRef = new RegExp(search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
        }

        const [{ rows, totals, stats }] = await Payment.aggregate<{
            rows: { _id: Types.ObjectId; paymentCohortId: Types.ObjectId | null }[];
            totals: { count: number }[];
            stats: { _id: { status: 'success' | 'pending' | 'failed'; currency: string }; count: number; amount: number }[];
        }>([
            { $project: { applicantId: 1, applicationId: 1, cohortId: 1, 'bankTransfer.cohortId': 1,
                'bankTransfer.review': 1, status: 1, provider: 1, providerRef: 1, createdAt: 1, amount: 1, currency: 1 } },
            ...paymentCohortStages,
            ...(cohortId ? [{ $match: { paymentCohortId: cohortId === 'unassigned' ? null : new Types.ObjectId(cohortId) } }] : []),
            {
                $facet: {
                    rows: [{ $match: match }, { $sort: { createdAt: -1, _id: -1 } }, { $skip: skip }, { $limit: limitNum },
                        { $project: { paymentCohortId: 1 } }],
                    totals: [{ $match: match }, { $count: 'count' }],
                    stats: [{ $group: { _id: { status: '$status', currency: { $ifNull: ['$currency', 'NGN'] } },
                        count: { $sum: 1 }, amount: { $sum: '$amount' } } }],
                },
            },
        ]);

        const records = await Payment.find({ _id: { $in: rows.map(row => row._id) } })
            .populate({ path: 'applicationId', select: 'fullName userId', populate: { path: 'userId', select: 'email' } })
            .lean();
        const byId = new Map(records.map(payment => [String(payment._id), payment]));
        const payments = rows.flatMap(({ _id, paymentCohortId }) => {
            const payment = byId.get(String(_id));
            return payment ? [{ ...payment, paymentCohortId }] : [];
        });
        const total = totals[0]?.count ?? 0;
        const summary = { pending: 0, success: 0, failed: 0, totalRevenue: 0,
            revenueByCurrency: [] as { currency: string; amount: number }[] };
        for (const { _id: { status, currency }, count, amount } of stats) {
            summary[status] += count;
            if (status === 'success') {
                summary.totalRevenue += amount;
                summary.revenueByCurrency.push({ currency, amount });
            }
        }
        summary.revenueByCurrency.sort((a, b) => a.currency.localeCompare(b.currency));

        res.json({ payments, total, page: pageNum, pages: Math.ceil(total / limitNum), summary });
    } catch (e: any) {
        res.status(500).json({ message: 'Error retrieving payments.', error: e.message });
    }
};

// ── GET /api/v1/admin/payments/:id ─────────────────────────────────────────────
// Full payment detail including raw provider verification blobs for debugging.
export const getAdminPaymentById = async (req: Request, res: Response) => {
    try {
        const { id } = req.params;
        const payment = await Payment.findById(id)
            .populate({
                path: 'applicationId',
                select: 'fullName userId status submittedAt',
                populate: { path: 'userId', select: 'email' },
            })
            .lean();

        if (!payment) {
            res.status(404).json({ message: 'Payment not found.' });
            return;
        }

        const [paymentCohortId, transferApplicant, transferCohort] = await Promise.all([
            getPaymentCohortId(payment._id),
            payment.bankTransfer ? Applicant.findById(payment.applicantId).select('fullName email').lean() : null,
            payment.bankTransfer ? Cohort.findById(payment.bankTransfer.cohortId).select('name').lean() : null,
        ]);
        const application = payment.status === 'success'
            ? await Application.findOne({ paymentId: payment._id }).select('userId').lean()
            : null;
        const account = application ? await User.findById(application.userId).select('passwordHash').lean() : null;
        res.json({ ...payment, paymentCohortId, transferApplicant, transferCohort: transferCohort?.name,
            handoff: {
                enrolled: Boolean(application),
                account: account ? (account.passwordHash ? 'ready' : 'setup_required') : 'unknown',
                setupEmail: payment.setupEmail?.status ?? 'unknown',
            },
        });
    } catch (e: any) {
        res.status(500).json({ message: 'Error retrieving payment.', error: e.message });
    }
};

export const verifyAdminPaystackPayment = async (req: Request, res: Response) => {
    const payment = await Payment.findById(req.params.id);
    if (!payment) {
        res.status(404).json({ message: 'Payment not found.' });
        return;
    }
    if (payment.provider !== 'paystack' || payment.bankTransfer || payment.status === 'failed') {
        res.status(409).json({ message: 'Only pending or successful Paystack payments can be checked here.' });
        return;
    }
    const expectedCohortId = req.body?.expectedCohortId;
    if (expectedCohortId !== ((await getPaymentCohortId(payment._id))?.toString() ?? 'unassigned')) {
        res.status(409).json({ message: 'The payment cohort changed. Reopen the payment before checking it.' });
        return;
    }
    try {
        const current = await verifyPaystackPaymentForAdmin(payment);
        await logAction(req, 'PAYMENT_PROVIDER_CHECKED',
            `Paystack verification checked a payment; result ${current.status}${current.reconciliationReason ? `, review ${current.reconciliationReason}` : ''}.`,
            { targetId: String(payment._id), targetType: 'Payment' });
        res.json({ status: current.status, reconciliationReason: current.reconciliationReason });
    } catch (error) {
        console.error('[AdminPayment] Paystack verification unavailable', error instanceof Error ? error.name : 'unknown error');
        res.status(502).json({ message: 'Paystack verification is unavailable. The payment was not manually resolved; try again later.' });
    }
};

// ── PATCH /api/v1/admin/payments/:id/resolve ───────────────────────────────────
// Admin override: set payment status to success or failed.
// When resolving to 'success', the downstream Application record is created/confirmed.
export const resolvePayment = async (req: Request, res: Response) => {
    try {
        const { id } = req.params;
        const { status, note, expectedCohortId } = req.body;

        if (!status || !['success', 'failed'].includes(status)) {
            res.status(400).json({ message: "status must be 'success' or 'failed'." });
            return;
        }

        const payment = await Payment.findById(id);
        if (!payment) {
            res.status(404).json({ message: 'Payment not found.' });
            return;
        }

        const previousStatus = payment.status;
        if (payment.bankTransfer) {
            res.status(409).json({ message: 'Use bank transfer review to confirm the settled credit.' });
            return;
        }
        if (payment.provider === 'paystack' && status === 'success' && payment.status !== 'success' &&
            (typeof note !== 'string' || note.trim().length < 10)) {
            res.status(400).json({ message: 'Explain the Paystack evidence before manually marking this payment successful (at least 10 characters).' });
            return;
        }
        if (expectedCohortId !== undefined &&
            expectedCohortId !== ((await getPaymentCohortId(payment._id))?.toString() ?? 'unassigned')) {
            res.status(409).json({ message: 'The payment cohort changed. Reopen the payment and review its cohort before resolving it.' });
            return;
        }
        if (status === 'success' && payment.cohortId) {
            const draft = await Applicant.findById(payment.applicantId).select('cohortId').lean();
            if (draft && !payment.cohortId.equals(draft.cohortId) && !await Application.exists({ paymentId: payment._id })) {
                res.status(409).json({ message: 'The applicant is now assigned to a different cohort. Review the enrollment before marking this payment successful.' });
                return;
            }
        }
        payment.status = status;
        await payment.save();

        // When resolving to success, run the full application submission flow —
        // this creates the User + Application, sets the participant role, sends the
        // set-password email, welcome/cohort emails, admin enrollment alert, and
        // cleans up the temporary Applicant record. Identical to the webhook path.
        if (status === 'success') {
            // Check whether an Application already exists to avoid double-processing
            const existingApp = await Application.exists({ paymentId: payment._id });
            if (await markSupersededPaymentForReconciliation(payment)) {
                payment.reconciliationReason = 'superseded_cohort';
            } else if (!existingApp) {
                try {
                    await executeApplicationSubmission(payment.applicantId, payment._id);
                    console.log(`[AdminResolve] executeApplicationSubmission completed for payment ${payment._id}`);
                } catch (submissionErr: any) {
                    // Non-fatal: payment is already saved as success. Log and continue.
                    console.error(`[AdminResolve] executeApplicationSubmission failed for payment ${payment._id}:`, submissionErr?.message);
                }
            } else {
                console.log(`[AdminResolve] Application already exists for payment ${payment._id} — skipping submission.`);
            }
        }

        // Audit log
        const adminUser = await User.findById(req.user!.id);
        await logRawAction({
            userId: req.user!.id,
            userEmail: adminUser?.email || 'N/A',
            userRole: req.user!.role,
            action: 'PAYMENT_RESOLVED',
            description: `Admin resolved payment "${payment.providerRef}" from "${previousStatus}" → "${status}"${note ? `. Note: ${note}` : ''}`,
            targetId: payment.id,
            targetType: 'Payment',
        });

        res.json({ message: 'Payment status resolved successfully.', payment });
    } catch (e: any) {
        res.status(500).json({ message: 'Error resolving payment.', error: e.message });
    }
};

// ── POST /api/v1/admin/pending-applicants/:applicantId/upload-cv ──────────────
export const uploadPendingApplicantCv = async (req: Request, res: Response) => {
    const { applicantId } = req.params;

    if (!req.file) {
        res.status(400).json({ message: 'No file uploaded' });
        return;
    }

    const allowedMimeTypes = [
        'application/pdf',
        'application/msword',
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    ];
    if (!allowedMimeTypes.includes(req.file.mimetype)) {
        res.status(400).json({ message: 'Only PDF, DOC, and DOCX files are accepted' });
        return;
    }

    try {
        const applicant = await Applicant.findById(applicantId);
        if (!applicant) {
            res.status(404).json({ message: 'Applicant record not found.' });
            return;
        }

        const uploadResult = await new Promise<{ secure_url: string }>((resolve, reject) => {
            const timer = setTimeout(() => {
                reject(new Error('Cloud storage upload timed out. Please try again.'));
            }, 45000);

            const stream = cloudinary.uploader.upload_stream(
                { resource_type: 'auto', folder: testCloudFolder('ifipp/cvs') },
                (error, result) => {
                    clearTimeout(timer);
                    if (error || !result) {
                        reject(error || new Error('Cloudinary upload returned empty result'));
                    } else {
                        resolve(result as { secure_url: string });
                    }
                }
            );
            stream.end(req.file!.buffer);
        });

        // ── Save the CV URL to the applicant record ───────────────────────────
        // This must happen unconditionally, before any optional email logic,
        // so the applicant sees their CV regardless of notification settings.
        applicant.cvUrl = uploadResult.secure_url;
        applicant.refreshExpiry();
        await applicant.save();

        const shouldNotify = req.body.notifyApplicant !== 'false' && req.body.notifyApplicant !== false;
        const notification = shouldNotify
            ? await sendOnePendingReminder(applicant.id, {}, {
                subject: 'Your CV has been uploaded to your IFIP application',
                message: 'Our support team has uploaded your CV. You can resume your application to review it and complete the remaining sections.',
                includeResumeLink: true,
            }, req.userEmail || 'admin')
            : undefined;
        const emailSent = notification?.status === 'accepted';

        await logAction(req, 'ADMIN_UPLOAD_CV', `Admin uploaded CV for applicant ${applicant.email || applicant._id}${emailSent ? ' (notification email sent)' : ''}`, {
            targetId: applicant._id.toString(),
            targetType: 'Applicant',
        });

        res.json({
            message: emailSent
                ? 'CV uploaded successfully and notification email with resume link sent to applicant'
                : notification ? `CV uploaded. ${notification.reason}` : 'CV uploaded successfully for applicant',
            applicantId: applicant._id,
            cvUrl: applicant.cvUrl,
            emailSent,
            applicant: await Applicant.findById(applicant._id),
        });
    } catch (err: any) {
        console.error('Admin CV upload error:', err);
        res.status(500).json({ message: err.message || 'Failed to upload CV for applicant' });
    }
};


// ── POST /api/v1/admin/pending-applicants/:applicantId/record-manual-payment ─
// Admin action: record an offline/manual payment, upload a receipt, and complete candidate enrollment.
class ManualPaymentConflict extends Error {}

export const prepareCurrentCohortApplicant = async (req: Request, res: Response) => {
    const source = await Applicant.findById(req.params.applicantId);
    if (!source || source.isPaid || !source.emailVerified) { res.status(409).json({ message: 'Refresh this pending applicant before preparing a new cohort draft.' }); return; }
    const cohort = await getActiveRegistrationCohort();
    if (!cohort || (await checkCohortCapacity(cohort.id)).isFull) { res.status(409).json({ message: 'The current cohort is not accepting applicants.' }); return; }
    if (String(source.cohortId) === String(cohort._id)) { res.status(409).json({ message: 'This draft already belongs to the current cohort.' }); return; }
    if (!source.declaration?.confirmed || !source.declaration.signature?.trim()) {
        res.status(409).json({ message: 'The applicant must sign their declaration before admin-assisted enrollment.' }); return;
    }
    if (!paymentReadySchema.safeParse(source.toObject()).success) {
        res.status(409).json({ message: 'Complete the applicant profile and declaration before preparing current-cohort enrollment.' }); return;
    }
    const currentDraft = await Applicant.findOne({ email: source.email, cohortId: cohort._id });
    if (currentDraft?.isPaid) { res.status(409).json({ message: 'The current-cohort draft is already paid.' }); return; }
    const account = await User.findOne({ email: source.email }).select('_id');
    if (account && await Application.exists({ userId: account._id, cohortId: cohort._id, status: { $ne: 'withdrawn' } })) {
        res.status(409).json({ message: 'This applicant already has a current-cohort application.' }); return;
    }
    const sourceIds = await Applicant.find({ email: source.email }).distinct('_id');
    if (await Payment.exists({ applicantId: { $in: sourceIds }, status: 'success' })) {
        res.status(409).json({ message: 'Review the existing successful payment for this email before preparing a current-cohort draft.' }); return;
    }
    const draft = currentDraft ?? await createCurrentCohortDraft(source, cohort._id as Types.ObjectId, true);
    if (!draft.declaration?.confirmed || !draft.declaration.signature?.trim()) {
        draft.declaration = source.declaration;
        draft.levyAcknowledged = source.levyAcknowledged;
        draft.currentStep = Math.max(draft.currentStep, source.currentStep);
        await draft.save();
    }
    await logAction(req, 'ADMIN_CURRENT_COHORT_DRAFT_PREPARED', 'Prepared a current-cohort draft from a verified prior draft; signed declaration retained and historical pending attempts left for reconciliation.', { targetId: String(draft._id), targetType: 'Applicant' });
    res.json({ applicantId: String(draft._id), cohortId: String(cohort._id), cohortName: cohort.name });
};

export const recordManualPaymentForApplicant = async (req: Request, res: Response) => {
    const { applicantId } = req.params;
    const { amount, currency, paymentMethod, reference, notes, requestId, expectedCohortId } = req.body;
    const idempotencyKey = typeof requestId === 'string' && /^[a-f0-9-]{36}$/i.test(requestId) ? requestId : crypto.randomUUID();
    const providerRef = (typeof reference === 'string' && reference.trim()) || `MANUAL-IFIP-${idempotencyKey}`;
    const existingPayment = { applicantId, provider: 'manual' as const, providerRef, status: 'success' as const };

    try {
        const recorded = await Payment.findOne(existingPayment);
        if (recorded?.applicationId) {
            const application = await Application.findById(recorded.applicationId).orFail();
            res.json({ message: 'This payment was already recorded and the applicant enrolled.', payment: recorded, application });
            return;
        }

        const applicant = await Applicant.findById(applicantId);
        if (!applicant || applicant.isPaid) throw new ManualPaymentConflict('This applicant is no longer pending. Refresh the list.');
        const activeIntake = await getActiveRegistrationCohort();
        if (activeIntake && applicant.cohortId && !applicant.cohortId.equals(activeIntake._id as Types.ObjectId)) {
            throw new ManualPaymentConflict('This draft belongs to an older cohort. Prepare a current-cohort draft before recording payment.');
        }
        if (!paymentReadySchema.safeParse(applicant.toObject()).success) {
            throw new ManualPaymentConflict('Complete the applicant profile and signed declaration before enrollment.');
        }
        const otherDraftIds = await Applicant.find({ email: applicant.email, _id: { $ne: applicant._id } }).distinct('_id');
        if (otherDraftIds.length && await Payment.exists({ applicantId: { $in: otherDraftIds }, status: 'success' })) {
            throw new ManualPaymentConflict('Review the existing successful payment for this email before recording another.');
        }
        if (!applicant.declaration?.confirmed || !applicant.declaration.signature?.trim()) {
            throw new ManualPaymentConflict('The applicant must sign their declaration before enrollment.');
        }
        const bankTransfer = { applicantId: applicant._id, status: 'pending' as const, 'bankTransfer.review': { $exists: true } };
        if (await Payment.exists(bankTransfer)) throw new ManualPaymentConflict('Review the existing bank transfer from Admin Payments.');

        const selectedCurrency: unknown = currency || (applicant.country === 'Nigeria' ? 'NGN' : 'USD');
        if (selectedCurrency !== 'NGN' && selectedCurrency !== 'USD') {
            res.status(400).json({ message: 'Choose NGN or USD.' });
            return;
        }
        const amountInSubunits = amount == null || amount === ''
            ? (await getLevyAmounts())[selectedCurrency]
            : Math.round(Number(amount) * 100);
        if (!Number.isSafeInteger(amountInSubunits) || amountInSubunits <= 0) {
            res.status(400).json({ message: 'Enter a positive payment amount.' });
            return;
        }

        // Upload receipt to Cloudinary if provided
        let receiptUrl: string | undefined = undefined;
        if (req.file) {
            const allowedMimeTypes = [
                'image/jpeg',
                'image/png',
                'image/webp',
                'application/pdf',
            ];
            if (!allowedMimeTypes.includes(req.file.mimetype)) {
                res.status(400).json({ message: 'Only JPEG, PNG, WEBP images and PDF receipts are accepted' });
                return;
            }

            receiptUrl = await new Promise<string>((resolve, reject) => {
                const timer = setTimeout(() => {
                    reject(new Error('Cloud storage receipt upload timed out. Please try again.'));
                }, 45000);

                const stream = cloudinary.uploader.upload_stream(
                { resource_type: 'auto', folder: testCloudFolder('ifipp/receipts') },
                    (error, result) => {
                        clearTimeout(timer);
                        if (error || !result) {
                            reject(error || new Error('Cloudinary receipt upload returned empty result'));
                        } else {
                            resolve(result.secure_url);
                        }
                    }
                );
                stream.end(req.file!.buffer);
            });
        }

        const submission = await executeApplicationSubmission(applicant._id, async session => {
            const previous = await Payment.findOne(existingPayment).session(session);
            if (previous?.applicationId) return previous._id;

            const current = await Applicant.findById(applicant._id).session(session);
            if (!current || current.isPaid || await Payment.exists({ applicantId, status: 'success' }).session(session)) {
                throw new ManualPaymentConflict('This applicant already has a verified payment or enrollment. Refresh the list.');
            }
            if (!current.declaration?.confirmed || !current.declaration.signature?.trim()) {
                throw new ManualPaymentConflict('The applicant must sign their declaration before enrollment.');
            }
            if (await Payment.exists({ applicantId, status: 'pending' }).session(session)) {
                throw new ManualPaymentConflict('Resolve the existing pending payment from Admin Payments before recording another.');
            }
            const historicalDraftIds = await Applicant.find({ email: current.email, _id: { $ne: current._id } }).distinct('_id').session(session);
            if (historicalDraftIds.length && await Payment.exists({ applicantId: { $in: historicalDraftIds }, status: 'success' }).session(session)) {
                throw new ManualPaymentConflict('Review the existing successful payment for this email before recording another.');
            }

            current.cohortId ??= (await getActiveRegistrationCohort(session))?._id;
            if (current.cohortId && (await checkCohortCapacity(current.cohortId, String(current._id), session)).isFull) {
                throw new ManualPaymentConflict('The destination cohort is full. Review its capacity before enrollment.');
            }
            if (expectedCohortId !== undefined && expectedCohortId !== (current.cohortId?.toString() ?? 'unassigned')) {
                throw new ManualPaymentConflict('The enrollment cohort changed. Refresh the list and review the destination again.');
            }
            current.isPaid = true;
            await current.save({ session });

            const [payment] = await Payment.create([{
                applicantId: current._id, provider: 'manual', providerRef,
                cohortId: current.cohortId,
                amount: amountInSubunits, currency: selectedCurrency, status: 'success',
                type: 'commitment_levy', webhookVerified: true, receiptUrl,
                paymentMethod: paymentMethod || 'Bank Transfer',
                manualPaymentNotes: notes || undefined,
                recordedByAdminId: req.user?.id,
            }], { session, ordered: true });
            if (current.cohortId) {
                await Applicant.updateMany({ _id: { $in: historicalDraftIds }, cohortId: { $ne: current.cohortId } },
                    { $set: { supersededByCohortId: current.cohortId } }, { session });
            }
            return payment._id;
        });

        const payment = await Payment.findById(submission.application.paymentId).orFail();
        await logAction(req, 'ADMIN_MANUAL_PAYMENT_RECORDED', 'Recorded an offline payment and completed enrollment.', {
            targetId: payment.id, targetType: 'Payment',
        });
        res.json({
            message: 'Manual payment recorded and applicant enrolled.',
            payment, application: submission.application, setPasswordToken: submission.setPasswordToken,
        });
    } catch (error) {
        if (error instanceof ManualPaymentConflict || (error as { code?: number }).code === 11000) {
            res.status(409).json({ message: error instanceof ManualPaymentConflict ? error.message : 'This payment reference is already in use. Check Admin Payments.' });
            return;
        }
        console.error('Admin manual payment could not be recorded.');
        res.status(500).json({ message: 'Could not record the manual payment. Retry with the same reference.' });
    }
};

// ── GET /api/v1/admin/waitlist ──────────────────────────────────────────────────
// Returns paginated list of waitlisted candidates with search and sorting.
export const getWaitlist = async (req: Request, res: Response) => {
    try {
        const { search, cohortId, page = '1', limit = '50' } = req.query;

        const pageNum = Math.max(1, parseInt(page as string, 10));
        const limitNum = Math.min(100, Math.max(1, parseInt(limit as string, 10)));
        const skip = (pageNum - 1) * limitNum;

        const query: any = {};
        if (cohortId && cohortId !== 'unassigned') {
            if (typeof cohortId !== 'string' || !Types.ObjectId.isValid(cohortId)) {
                res.status(400).json({ message: 'Invalid cohort.' });
                return;
            }
            const cohort = await Cohort.findById(cohortId).select('createdAt registrationStartDate').lean();
            if (!cohort) { res.status(404).json({ message: 'Cohort not found.' }); return; }
            Object.assign(query, beforeCohortRegistration(cohort));
        }
        if (search) {
            query.email = new RegExp((search as string).trim(), 'i');
        }

        const [items, total] = await Promise.all([
            Waitlist.find(query).sort({ createdAt: -1 }).skip(skip).limit(limitNum),
            Waitlist.countDocuments(query),
        ]);

        res.json({
            waitlist: items,
            total,
            page: pageNum,
            pages: Math.ceil(total / limitNum) || 1,
        });
    } catch (err: any) {
        console.error('Get waitlist error:', err);
        res.status(500).json({ message: 'Failed to retrieve waitlist entries.' });
    }
};

// ── DELETE /api/v1/admin/waitlist/:id ───────────────────────────────────────────
// Removes a waitlist entry.
export const deleteWaitlistEntry = async (req: Request, res: Response) => {
    try {
        const { id } = req.params;
        const entry = await Waitlist.findByIdAndDelete(id);
        if (!entry) {
            res.status(404).json({ message: 'Waitlist entry not found.' });
            return;
        }

        logAction(req, 'ADMIN_WAITLIST_ENTRY_DELETED', `Admin deleted waitlist entry: ${entry.email}`);

        res.json({ message: 'Waitlist entry removed successfully.' });
    } catch (err: any) {
        console.error('Delete waitlist entry error:', err);
        res.status(500).json({ message: 'Failed to remove waitlist entry.' });
    }
};

// ── GET /api/v1/admin/applicants/export-csv ─────────────────────────────────────
// Exports comprehensive applicants data insights in CSV format.
// Supports filtering by type ('all' | 'paid' | 'unpaid'), cohortId, status, step,
// country, track/programInterest, paymentStatus, hasPaymentAttempt, search, and date range.
export const exportApplicantsCSV = async (req: Request, res: Response) => {
    try {
        const {
            type = 'all',
            cohortId,
            status,
            step,
            hasPaymentAttempt,
            paymentStatus,
            reminderStatus,
            work,
            country,
            programInterest,
            leadSource,
            search,
            startDate,
            endDate,
        } = req.query;

        if (cohortId !== undefined && (typeof cohortId !== 'string' || (cohortId && cohortId !== 'unassigned' && !Types.ObjectId.isValid(cohortId)))) {
            res.status(400).json({ message: 'Invalid cohort.' });
            return;
        }

        const escapeCsv = (val: any): string => {
            if (val === null || val === undefined) return '""';
            let str = typeof val === 'object' ? (Array.isArray(val) ? val.join(', ') : JSON.stringify(val)) : String(val).trim();
            // Neutralize formula injection risk
            if (/^[=+\-@\t\r]/.test(str)) {
                str = `'${str}`;
            }
            str = str.replace(/"/g, '""');
            return `"${str}"`;
        };

        const formatDate = (d: any): string => {
            if (!d) return '';
            try {
                const dateObj = new Date(d);
                return isNaN(dateObj.getTime()) ? '' : dateObj.toISOString().split('T')[0];
            } catch {
                return '';
            }
        };

        const formatDateTime = (d: any): string => {
            if (!d) return '';
            try {
                const dateObj = new Date(d);
                return isNaN(dateObj.getTime()) ? '' : dateObj.toISOString().replace('T', ' ').substring(0, 19);
            } catch {
                return '';
            }
        };

        const headers = [
            'Applicant Type',
            'Full Name',
            'Email',
            'Phone',
            'Gender',
            'Date of Birth',
            'Country',
            'State / City',
            'Payment Status',
            'Registration Funnel Stage',
            'Admission Status',
            'Cohort',
            'Primary Tracks',
            'Secondary Track',
            'Academic Status',
            'Institution',
            'Field of Study',
            'Qualification / Degree',
            'Graduation Year',
            'Relevant Skills',
            'Tools Known',
            'Prior Internship Experience',
            'Prior Internship Details',
            'Communication Skill Level',
            'Availability',
            'Why Applying (Motivation)',
            'Career Goals',
            'Lead Source / Referral',
            'LinkedIn URL',
            'Portfolio URL',
            'CV / Resume URL',
            'Levy Acknowledged',
            'Declaration Confirmed',
            'Declaration Date',
            'Payment Amount',
            'Payment Currency',
            'Payment Provider',
            'Payment Reference',
            'Payment Method',
            'Date Paid / Submitted',
            'Date Registered / Created',
            'Last Activity Date',
            'Reminders Sent Count',
            'Last Reminder Sent Date',
        ];

        const rows: string[][] = [];

        // 1. Fetch Paid Applicants (Applications) if type is 'paid' or 'all'
        if (type === 'paid' || type === 'all') {
            const appMatch: any = {};

            if (cohortId) {
                if (cohortId === 'unassigned') {
                    appMatch.cohortId = null;
                } else {
                    appMatch.cohortId = new Types.ObjectId(cohortId as string);
                }
            }

            if (status && status !== 'all') {
                appMatch.status = status;
            }

            if (country) {
                appMatch.country = new RegExp((country as string).trim(), 'i');
            }

            if (programInterest) {
                appMatch['programInterest.primary'] = new RegExp((programInterest as string).trim(), 'i');
            }

            if (leadSource) {
                appMatch.leadSource = new RegExp((leadSource as string).trim(), 'i');
            }

            if (startDate || endDate) {
                appMatch.submittedAt = {};
                if (startDate) appMatch.submittedAt.$gte = new Date(startDate as string);
                if (endDate) {
                    const end = new Date(endDate as string);
                    end.setHours(23, 59, 59, 999);
                    appMatch.submittedAt.$lte = end;
                }
            }

            const applications = await Application.find(appMatch)
                .populate('userId', 'email fullName phone country')
                .populate('paymentId')
                .populate('cohortId', 'name')
                .sort({ submittedAt: -1 })
                .lean();

            for (const app of applications) {
                const user = (app.userId as any) || {};
                const payment = (app.paymentId as any) || {};
                const cohort = (app.cohortId as any) || {};

                const fullName = app.fullName || user.fullName || '';
                const email = user.email || '';
                const phone = app.phone || user.phone || '';

                if (search) {
                    const searchStr = (search as string).toLowerCase().trim();
                    const combined = `${fullName} ${email} ${phone}`.toLowerCase();
                    if (!combined.includes(searchStr)) continue;
                }

                // If paymentStatus filter was supplied and doesn't match
                if (paymentStatus && paymentStatus !== 'all' && payment.status !== paymentStatus) {
                    continue;
                }

                const academic = (app.academicInfo as any) || {};
                const skills = (app.skills as any) || {};
                const motivation = (app.motivation as any) || {};
                const declaration = (app.declaration as any) || {};
                const primaryTracks = app.programInterest?.primary || [];

                rows.push([
                    'Paid Applicant (Participant)',
                    fullName,
                    email,
                    phone,
                    app.gender || '',
                    formatDate(app.dob),
                    app.country || user.country || '',
                    app.stateCity || '',
                    payment.status ? payment.status.toUpperCase() : 'PAID',
                    'Completed & Submitted (Step 6)',
                    app.status || 'payment_confirmed',
                    cohort.name || 'Unassigned',
                    primaryTracks.join(', '),
                    app.programInterest?.secondary || '',
                    academic.status || '',
                    academic.institution || '',
                    academic.fieldOfStudy || '',
                    academic.qualification || '',
                    academic.gradYear ? String(academic.gradYear) : '',
                    Array.isArray(skills.relevantSkills) ? skills.relevantSkills.join(', ') : '',
                    Array.isArray(skills.tools) ? skills.tools.join(', ') : '',
                    skills.hasPriorInternship !== undefined ? (skills.hasPriorInternship ? 'Yes' : 'No') : '',
                    skills.priorInternshipDesc || '',
                    skills.commSkillLevel || '',
                    skills.availability || '',
                    motivation.whyApplying || '',
                    motivation.careerGoals || '',
                    app.leadSource || '',
                    app.linkedinUrl || '',
                    app.portfolioUrl || '',
                    app.cvUrl || '',
                    app.levyAcknowledged ? 'Yes' : 'No',
                    declaration.confirmed ? 'Yes' : 'No',
                    formatDateTime(declaration.date),
                    payment.amount !== undefined ? (payment.amount >= 1000 ? String(payment.amount / 100) : String(payment.amount)) : '',
                    payment.currency || '',
                    payment.provider || '',
                    payment.providerRef || '',
                    payment.paymentMethod || '',
                    formatDateTime(app.submittedAt || (app as any).createdAt),
                    formatDateTime((app as any).createdAt),
                    formatDateTime((app as any).updatedAt),
                    '0',
                    '',
                ]);
            }
        }

        // 2. Fetch Unpaid Applicants (Applicant collection) if type is 'unpaid' or 'all'
        if (type === 'unpaid' || type === 'all') {
            const cohorts = await loadIntakeWindows();
            const applicantMatch: any = { isPaid: { $ne: true } };

            if (step) {
                const stepNum = parseInt(step as string, 10);
                if (!isNaN(stepNum)) {
                    applicantMatch.currentStep = stepNum;
                }
            }

            if (country) {
                applicantMatch.country = new RegExp((country as string).trim(), 'i');
            }

            if (programInterest) {
                applicantMatch['programInterest.primary'] = new RegExp((programInterest as string).trim(), 'i');
            }

            if (leadSource) {
                applicantMatch.leadSource = new RegExp((leadSource as string).trim(), 'i');
            }

            if (startDate || endDate) {
                applicantMatch.createdAt = {};
                if (startDate) applicantMatch.createdAt.$gte = new Date(startDate as string);
                if (endDate) {
                    const end = new Date(endDate as string);
                    end.setHours(23, 59, 59, 999);
                    applicantMatch.createdAt.$lte = end;
                }
            }

            if (search) {
                const searchRegex = new RegExp((search as string).trim(), 'i');
                const searchOr = [
                    { fullName: searchRegex },
                    { email: searchRegex },
                    { phone: searchRegex },
                ];
                applicantMatch.$or = searchOr;
            }

            if (hasPaymentAttempt === 'true' || hasPaymentAttempt === 'false') {
                const attemptedApplicantIds = await Payment.distinct('applicantId');
                if (hasPaymentAttempt === 'true') {
                    applicantMatch._id = { $in: attemptedApplicantIds };
                } else {
                    applicantMatch._id = { $nin: attemptedApplicantIds };
                }
            }

            if (paymentStatus && paymentStatus !== 'all') {
                const matchingPaymentApplicantIds = await Payment.distinct('applicantId', { status: paymentStatus as any });
                if (applicantMatch._id?.$in) {
                    applicantMatch._id.$in = applicantMatch._id.$in.filter((id: any) =>
                        matchingPaymentApplicantIds.some((pId: any) => pId.toString() === id.toString())
                    );
                } else {
                    applicantMatch._id = { $in: matchingPaymentApplicantIds };
                }
            }

            const reminderThreshold = new Date(Date.now() - REMINDER_COOLDOWN_MS);
            const applicants = await Applicant.find({
                $and: [
                    applicantMatch,
                    pendingCohortFilter(cohortId, cohorts),
                    pendingReminderFilter(reminderStatus, reminderThreshold),
                    await pendingWorkFilter(work, reminderThreshold),
                ],
            })
                .sort({ updatedAt: -1 })
                .lean();

            const applicantIds = applicants.map((a: any) => a._id);
            const payments = await Payment.find({ applicantId: { $in: applicantIds } })
                .sort({ createdAt: -1 })
                .lean();

            const latestPaymentByApplicant: Record<string, any> = {};
            for (const p of payments) {
                const k = p.applicantId.toString();
                if (!latestPaymentByApplicant[k]) {
                    latestPaymentByApplicant[k] = p;
                }
            }

            for (const a of applicants) {
                const { createdAt } = a;
                const intakeMatches = a.cohortId
                    ? cohorts.filter(cohort => String(cohort._id) === String(a.cohortId))
                    : cohorts.filter(cohort =>
                        createdAt && createdAt >= cohort.registrationStartDate && createdAt <= cohort.registrationEndDate
                    );
                const cohortName = intakeMatches.length === 1 ? intakeMatches[0]?.name : undefined;
                const p = latestPaymentByApplicant[a._id.toString()];

                const academic = (a.academicInfo as any) || {};
                const skills = (a.skills as any) || {};
                const motivation = (a.motivation as any) || {};
                const declaration = (a.declaration as any) || {};
                const primaryTracks = a.programInterest?.primary || [];

                let paymentStateDesc = 'UNPAID (No Attempt)';
                if (p) {
                    paymentStateDesc = `ATTEMPTED (${p.status ? p.status.toUpperCase() : 'PENDING'})`;
                }

                const stepLabel = REGISTRATION_STEP_LABELS[a.currentStep]
                    ? `Step ${a.currentStep}: ${REGISTRATION_STEP_LABELS[a.currentStep]}`
                    : `Step ${a.currentStep}`;

                rows.push([
                    'Unpaid Applicant (In Funnel)',
                    a.fullName || '',
                    a.email || '',
                    a.phone || '',
                    a.gender || '',
                    formatDate(a.dob),
                    a.country || '',
                    a.stateCity || '',
                    paymentStateDesc,
                    stepLabel,
                    'In Funnel / Pre-Payment',
                    cohortName || 'Unassigned',
                    primaryTracks.join(', '),
                    a.programInterest?.secondary || '',
                    academic.status || '',
                    academic.institution || '',
                    academic.fieldOfStudy || '',
                    academic.qualification || '',
                    academic.gradYear ? String(academic.gradYear) : '',
                    Array.isArray(skills.relevantSkills) ? skills.relevantSkills.join(', ') : '',
                    Array.isArray(skills.tools) ? skills.tools.join(', ') : '',
                    skills.hasPriorInternship !== undefined ? (skills.hasPriorInternship ? 'Yes' : 'No') : '',
                    skills.priorInternshipDesc || '',
                    skills.commSkillLevel || '',
                    skills.availability || '',
                    motivation.whyApplying || '',
                    motivation.careerGoals || '',
                    a.leadSource || '',
                    a.linkedinUrl || '',
                    a.portfolioUrl || '',
                    a.cvUrl || '',
                    a.levyAcknowledged ? 'Yes' : 'No',
                    declaration.confirmed ? 'Yes' : 'No',
                    formatDateTime(declaration.date),
                    p?.amount !== undefined ? (p.amount >= 1000 ? String(p.amount / 100) : String(p.amount)) : '',
                    p?.currency || '',
                    p?.provider || '',
                    p?.providerRef || '',
                    p?.paymentMethod || '',
                    '',
                    formatDateTime(a.createdAt),
                    formatDateTime(a.updatedAt),
                    String(a.reminderCount || 0),
                    formatDateTime(a.lastReminderSentAt),
                ]);
            }
        }

        // Build CSV formatted string with UTF-8 BOM
        const csvLines = [
            headers.map(escapeCsv).join(','),
            ...rows.map(row => row.map(escapeCsv).join(',')),
        ];

        const csvContent = '\uFEFF' + csvLines.join('\r\n');
        const filename = `ifip-applicants-insights-${type}-${new Date().toISOString().split('T')[0]}.csv`;

        logRawAction({
            userId: (req as any).user?.id || 'admin',
            userEmail: (req as any).user?.email || 'admin',
            userRole: (req as any).user?.role || 'admin',
            action: 'APPLICANTS_CSV_EXPORT',
            description: `Exported ${rows.length} applicant records in CSV format (Type: ${type})`,
            targetType: 'Applicant',
        });

        res.setHeader('Content-Type', 'text/csv; charset=utf-8');
        res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
        res.status(200).send(csvContent);
    } catch (err: any) {
        console.error('Export applicants CSV error:', err);
        res.status(500).json({ message: 'Failed to export applicants CSV.', error: err.message });
    }
};

// ── GET /api/v1/admin/partner-pool-visibility ──────────────────────────────────
export const getPartnerPoolVisibility = async (req: Request, res: Response) => {
    try {
        let config = await CohortConfig.findOne();
        if (!config) {
            config = await CohortConfig.create({
                cohortStartDate: new Date(),
                cohortCap: 100,
                showAllApplicantsToPartners: false,
            });
        }
        res.json({ showAllApplicantsToPartners: config.showAllApplicantsToPartners ?? false });
    } catch (err: any) {
        res.status(500).json({ message: 'Error loading partner pool visibility setting.', error: err.message });
    }
};

// ── PATCH /api/v1/admin/partner-pool-visibility ────────────────────────────────
export const setPartnerPoolVisibility = async (req: Request, res: Response) => {
    try {
        const { showAll } = req.body;
        if (typeof showAll !== 'boolean') {
            res.status(400).json({ message: 'showAll must be a boolean.' });
            return;
        }

        let config = await CohortConfig.findOne();
        if (!config) {
            config = await CohortConfig.create({
                cohortStartDate: new Date(),
                cohortCap: 100,
                showAllApplicantsToPartners: showAll,
            });
        } else {
            config.showAllApplicantsToPartners = showAll;
            config.updatedAt = new Date();
            await config.save();
        }

        logRawAction({
            userId: (req as any).user?.id || 'admin',
            userEmail: (req as any).user?.email || 'admin',
            userRole: (req as any).user?.role || 'admin',
            action: 'PARTNER_POOL_VISIBILITY_UPDATED',
            description: `Admin updated partner pool visibility to: ${showAll ? 'Show All Enrolled Participants' : 'Placement-Ready Only'}`,
            targetType: 'SystemConfig',
        });

        res.json({
            message: `Partner pool visibility updated: ${showAll ? 'All enrolled participants visible' : 'Placement-ready participants only'}.`,
            showAllApplicantsToPartners: config.showAllApplicantsToPartners,
        });
    } catch (err: any) {
        res.status(500).json({ message: 'Error updating partner pool visibility.', error: err.message });
    }
};

// ── DELETE /api/v1/admin/users/:id ───────────────────────────────────────────
export const deleteAdminUser = async (req: Request, res: Response) => {
    try {
        const { id } = req.params;
        const currentUserId = req.user!.id;

        if (id === currentUserId) {
            res.status(400).json({ message: 'You cannot delete your own account.' });
            return;
        }

        const user = await User.findById(id);
        if (!user) {
            res.status(404).json({ message: 'User not found.' });
            return;
        }

        const targetUserObjId = new Types.ObjectId(id as string);

        // Clean up linked Application and progression records
        await Application.deleteMany({ userId: targetUserObjId });
        await AssessmentSubmission.deleteMany({ userId: targetUserObjId });
        await Progress.deleteMany({ userId: targetUserObjId });
        await Placement.deleteMany({ userId: targetUserObjId });
        await PartnerInterest.deleteMany({ userId: targetUserObjId });
        await Notification.deleteMany({ userId: targetUserObjId });

        await User.findByIdAndDelete(id);

        logRawAction({
            userId: req.user!.id,
            userEmail: (req.user as any)?.email || 'admin',
            userRole: req.user!.role,
            action: 'USER_DELETED',
            description: `Admin deleted user ${user.fullName || user.email} (${user.email}, role: ${user.role}).`,
            targetType: 'User',
            targetId: user._id.toString(),
        });

        res.json({ message: `User ${user.fullName || user.email} deleted successfully.` });
    } catch (err: any) {
        res.status(500).json({ message: 'Error deleting user.', error: err.message });
    }
};

// ═══════════════════════════════════════════════════════════════════════════════
// JOB OPENINGS — Admin approval flow
// ═══════════════════════════════════════════════════════════════════════════════

// ─── GET /api/v1/admin/job-openings ───────────────────────────────────────────
export const getAdminJobOpenings = async (req: Request, res: Response) => {
    try {
        const { status } = req.query;
        const filter: any = {};
        if (status && ['pending_review', 'open', 'closed', 'rejected'].includes(status as string)) {
            filter.status = status;
        }

        const openings = await JobOpening.find(filter)
            .sort({ createdAt: -1 })
            .lean();

        // Enrich with partner org info
        const orgIds = [...new Set(openings.map(o => o.partnerOrgId.toString()))];
        const orgs = await PartnerOrganization.find({ _id: { $in: orgIds } })
            .select('name logoUrl contactPerson contactEmail')
            .lean();
        const orgMap = new Map(orgs.map(o => [(o as any)._id.toString(), o]));

        // Get application counts
        const openingIds = openings.map(o => (o as any)._id);
        const appCounts = await JobApplication.aggregate([
            { $match: { jobOpeningId: { $in: openingIds } } },
            { $group: { _id: '$jobOpeningId', count: { $sum: 1 } } },
        ]);
        const countMap = new Map(appCounts.map(a => [a._id.toString(), a.count]));

        const enriched = openings.map(o => {
            const org = orgMap.get(o.partnerOrgId.toString());
            return {
                ...o,
                partner: org ? { name: (org as any).name, logoUrl: (org as any).logoUrl, contactPerson: (org as any).contactPerson } : null,
                applicationCount: countMap.get((o as any)._id.toString()) || 0,
                isMigrated: !!o.migratedFromOpeningId,
            };
        });

        res.json({ openings: enriched, total: enriched.length });
    } catch (err: any) {
        res.status(500).json({ message: 'Error loading job openings.', error: err.message });
    }
};

// Helper to enrich job applications with user and profile data for admins
const enrichAdminJobApplications = async (applications: any[]) => {
    if (!applications || applications.length === 0) return [];

    const userIds = applications.map(a => a.userId);
    const users = await User.find({ _id: { $in: userIds } })
        .select('fullName avatarUrl email phone country')
        .lean();
    const userMap = new Map(users.map(u => [(u as any)._id.toString(), u]));

    const appRecords = await Application.find({ userId: { $in: userIds } })
        .select('userId programInterest skills motivation academicInfo cvUrl')
        .lean();
    const appRecordMap = new Map(appRecords.map(a => [a.userId.toString(), a]));

    return applications.map(app => {
        const user = userMap.get(app.userId.toString()) as any;
        const appRecord = appRecordMap.get(app.userId.toString()) as any;
        return {
            ...app,
            applicant: {
                fullName: user?.fullName || 'Applicant',
                avatarUrl: user?.avatarUrl,
                country: user?.country,
                email: user?.email,
                phone: user?.phone,
            },
            programInterests: appRecord?.programInterest,
            profile: {
                programInterest: appRecord?.programInterest,
                skills: appRecord?.skills,
                academic: appRecord?.academicInfo,
                programCvUrl: appRecord?.cvUrl,
            },
        };
    });
};

// ─── GET /api/v1/admin/job-openings/:id ───────────────────────────────────────
export const getAdminJobOpeningById = async (req: Request, res: Response) => {
    try {
        const opening = await JobOpening.findById(req.params.id).lean();
        if (!opening) {
            res.status(404).json({ message: 'Job opening not found.' });
            return;
        }

        const org = await PartnerOrganization.findById(opening.partnerOrgId)
            .select('name logoUrl contactPerson contactEmail sectorTags')
            .lean();

        const applications = await JobApplication.find({ jobOpeningId: opening._id })
            .sort({ submittedAt: -1 })
            .lean();

        const enrichedApplications = await enrichAdminJobApplications(applications);

        res.json({
            ...opening,
            partner: org,
            applicationCount: applications.length,
            applications: enrichedApplications,
            isMigrated: !!opening.migratedFromOpeningId,
        });
    } catch (err: any) {
        res.status(500).json({ message: 'Error loading job opening.', error: err.message });
    }
};

// ─── GET /api/v1/admin/job-openings/:id/applications ───────────────────────────
export const getAdminJobOpeningApplications = async (req: Request, res: Response) => {
    try {
        const opening = await JobOpening.findById(req.params.id).lean();
        if (!opening) {
            res.status(404).json({ message: 'Job opening not found.' });
            return;
        }

        const applications = await JobApplication.find({ jobOpeningId: opening._id })
            .sort({ submittedAt: -1 })
            .lean();

        const enriched = await enrichAdminJobApplications(applications);

        res.json({ applications: enriched, total: enriched.length });
    } catch (err: any) {
        res.status(500).json({ message: 'Error loading job opening applications.', error: err.message });
    }
};

// ─── GET /api/v1/admin/job-applications ────────────────────────────────────────
export const getAllAdminJobApplications = async (req: Request, res: Response) => {
    try {
        const applications = await JobApplication.find()
            .sort({ submittedAt: -1 })
            .lean();

        const enriched = await enrichAdminJobApplications(applications);

        // Fetch opening titles and partner names for global admin view
        const openingIds = [...new Set(applications.map(a => a.jobOpeningId?.toString()).filter(Boolean))];
        const openings = await JobOpening.find({ _id: { $in: openingIds } })
            .select('title partnerOrgId workMode location')
            .lean();
        const openingMap = new Map(openings.map(o => [(o as any)._id.toString(), o]));

        const partnerOrgIds = [...new Set(openings.map(o => (o as any).partnerOrgId?.toString()).filter(Boolean))];
        const partnerOrgs = await PartnerOrganization.find({ _id: { $in: partnerOrgIds } })
            .select('name logoUrl')
            .lean();
        const partnerMap = new Map(partnerOrgs.map(p => [(p as any)._id.toString(), p]));

        const fullEnriched = enriched.map(app => {
            const op = openingMap.get(app.jobOpeningId?.toString()) as any;
            const pt = op ? partnerMap.get(op.partnerOrgId?.toString()) as any : null;
            return {
                ...app,
                openingTitle: op?.title || 'Unknown Opening',
                workMode: op?.workMode,
                location: op?.location,
                partnerName: pt?.name || 'Partner Organisation',
                partnerLogoUrl: pt?.logoUrl,
            };
        });

        res.json({ applications: fullEnriched, total: fullEnriched.length });
    } catch (err: any) {
        res.status(500).json({ message: 'Error loading all job applications.', error: err.message });
    }
};

// ─── PATCH /api/v1/admin/job-openings/:id/review ──────────────────────────────
export const reviewJobOpening = async (req: Request, res: Response) => {
    try {
        const { action, adminNotes, adminRequirements } = req.body;
        if (!action || !['approve', 'reject'].includes(action)) {
            res.status(400).json({ message: 'Action must be "approve" or "reject".' });
            return;
        }

        const opening = await JobOpening.findOneAndUpdate(
            { _id: req.params.id, status: 'pending_review' },
            { $set: {
                status: action === 'approve' ? 'open' : 'rejected',
                ...(action === 'approve' && { openedAt: new Date() }),
                ...(adminNotes !== undefined && { adminNotes }),
                ...(Array.isArray(adminRequirements) && { adminRequirements: adminRequirements.filter((r: string) => r.trim()) }),
            } },
            { returnDocument: 'after', runValidators: true },
        );
        if (!opening) {
            if (await JobOpening.exists({ _id: req.params.id })) {
                res.status(409).json({ message: 'Only openings with status "pending_review" can be reviewed.' });
            } else {
                res.status(404).json({ message: 'Job opening not found.' });
            }
            return;
        }

        const org = await PartnerOrganization.findById(opening.partnerOrgId).select('name').lean();

        if (action === 'approve') {
            // Notify participants + partner
            notificationEmitter.emit('jobOpening.opened', {
                openingId: opening._id.toString(),
                title: opening.title,
                orgName: (org as any)?.name || 'Partner',
                partnerOrgId: opening.partnerOrgId.toString(),
                createdByUserId: opening.createdByUserId?.toString(),
                workMode: opening.workMode,
                location: opening.location,
                slots: opening.slots,
            });

            await logAction(
                req,
                'ADMIN_JOB_OPENING_APPROVE',
                `Approved job opening "${opening.title}" from ${(org as any)?.name || 'Partner'} — now live`,
                { targetId: opening._id.toString(), targetType: 'JobOpening' }
            );

            res.json({ message: 'Job opening approved and now open.', opening });
        } else {
            notificationEmitter.emit('jobOpening.rejected', {
                openingId: opening._id.toString(),
                title: opening.title,
                orgName: (org as any)?.name || 'Partner',
                partnerOrgId: opening.partnerOrgId.toString(),
                createdByUserId: opening.createdByUserId?.toString(),
                adminNotes: opening.adminNotes,
            });

            await logAction(
                req,
                'ADMIN_JOB_OPENING_REJECT',
                `Rejected job opening "${opening.title}" from ${(org as any)?.name || 'Partner'}`,
                { targetId: opening._id.toString(), targetType: 'JobOpening' }
            );

            res.json({ message: 'Job opening rejected.', opening });
        }
    } catch (err: any) {
        res.status(500).json({ message: 'Error reviewing job opening.', error: err.message });
    }
};

