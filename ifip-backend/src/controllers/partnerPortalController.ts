import { Request, Response } from 'express';
import { Types } from 'mongoose';
import { User } from '../models/User.js';
import { formatInterviewDate, parseProgrammeDate } from '../utils/dateFormat.js';
import { Application, ApplicationStatus } from '../models/Application.js';
import { Applicant } from '../models/Applicants.js';
import { Payment } from '../models/Payments.js';
import { AssessmentSubmission } from '../models/AssessmentSubmission.js';
import { Placement } from '../models/Placement.js';
import { PartnerOrganization } from '../models/PartnerOrganization.js';
import { PartnerInterest } from '../models/PartnerInterest.js';
import { Notification } from '../models/Notification.js';
import { CohortConfig } from '../models/CohortConfig.js';
import { JobOpening } from '../models/JobOpening.js';
import { JobApplication, JobApplicationStatus } from '../models/JobApplication.js';
import { notificationEmitter } from '../services/notificationBroadcast.js';
import { logAction } from '../utils/auditLogger.js';
import { env } from '../config/env.js';
import { verifyPartnerUnsubscribeToken } from '../utils/partnerUnsubscribeToken.js';
import { sendParticipantCvRequestedEmail } from '../services/emailService.js';

/** Helper to retrieve candidate statuses that should be visible to partners */
export const getAllowedPoolStatuses = async (): Promise<ApplicationStatus[]> => {
    const config = await CohortConfig.findOne();
    if (config?.showAllApplicantsToPartners) {
        return ['payment_confirmed', 'active', 'completed', 'placement_ready'];
    }
    return ['placement_ready', 'completed'];
};

const findVisibleCandidateApplication = async (userId: string) => {
    const allowedStatuses = await getAllowedPoolStatuses();
    return Application.findOne({ userId, status: { $in: allowedStatuses } }).lean();
};

const viewableCvUrl = (value?: string) => {
    if (!value) return undefined;
    try {
        const url = new URL(value);
        if (url.protocol === 'https:' || url.protocol === 'http:') return url.href;
    } catch {
        return undefined;
    }
};

/** Helper — get the requesting partner's org, 403 if not linked */
const getPartnerOrg = async (req: Request, res: Response) => {
    const user = await User.findById(req.user!.id);
    if (!user || !user.orgId) {
        res.status(403).json({ message: 'No partner organisation linked to this account.' });
        return null;
    }
    const org = await PartnerOrganization.findById(user.orgId);
    if (!org) {
        res.status(404).json({ message: 'Partner organisation not found.' });
        return null;
    }
    if (org.portalEnabled === undefined || org.portalEnabled === null) {
        org.portalEnabled = true;
        await org.save();
    }
    if (org.portalEnabled === false) {
        res.status(403).json({ message: 'Portal access has been suspended for this organisation. Please contact IFIP.' });
        return null;
    }
    return org;
};

// ─── GET /api/v1/partner/me ────────────────────────────────────────────────────
export const getPartnerMe = async (req: Request, res: Response) => {
    try {
        const org = await getPartnerOrg(req, res);
        if (!org) return;

        const allowedStatuses = await getAllowedPoolStatuses();
        const openings = await JobOpening.find({ partnerOrgId: org._id }).select('_id');
        const openingIds = openings.map((o) => o._id);

        const [availableInterns, pendingRequests, usedSlots, scheduledJobInterviews, scheduledPlacementInterviews, placementHires, jobHires] = await Promise.all([
            Application.countDocuments({ status: { $in: allowedStatuses } }),
            PartnerInterest.countDocuments({ partnerOrgId: org._id, status: 'pending' }),
            Placement.countDocuments({ partnerOrgId: org._id, status: { $in: ['matched', 'interviewing', 'placed'] } }),
            JobApplication.countDocuments({
                jobOpeningId: { $in: openingIds },
                status: 'interview_scheduled',
                'hiringOutcome.status': { $ne: 'hire_confirmed' },
                interviewScheduledAt: { $exists: true, $ne: null },
            }),
            Placement.countDocuments({
                partnerOrgId: org._id,
                status: 'interviewing',
                'hiringOutcome.status': { $ne: 'hire_confirmed' },
                interviewScheduledAt: { $exists: true, $ne: null },
                partnerOutcome: { $exists: false },
            }),
            Placement.distinct('userId', { partnerOrgId: org._id, 'hiringOutcome.status': 'hire_confirmed' }),
            JobApplication.distinct('userId', { jobOpeningId: { $in: openingIds }, 'hiringOutcome.status': 'hire_confirmed' }),
        ]);

        const totalSlots = org.activeSlots;
        const scheduledInterviews = scheduledJobInterviews + scheduledPlacementInterviews;
        const confirmedHires = new Set([...placementHires, ...jobHires].map(String)).size;

        res.json({
            org: {
                id: org._id,
                name: org.name,
                logoUrl: org.logoUrl,
                description: org.description,
                sectorTags: org.sectorTags,
                website: org.website,
                contactPerson: org.contactPerson,
                contactEmail: org.contactEmail,
                contactPhone: org.contactPhone,
                activeSlots: totalSlots,
                openings: org.openings,
                portalEnabled: org.portalEnabled,
                emailNotificationsEnabled: org.emailNotificationsEnabled ?? true,
            },
            stats: {
                availableInterns,
                pendingRequests,
                confirmedPlacements: usedSlots,
                confirmedHires,
                slotsRemaining: Math.max(0, totalSlots - usedSlots),
                scheduledInterviews,
            },
        });
    } catch (err: any) {
        res.status(500).json({ message: 'Error loading partner dashboard.', error: err.message });
    }
};

// ─── GET /api/v1/partner/interns ──────────────────────────────────────────────
// Helper to extract all candidate interest strings
const extractInterests = (app: any): string[] => {
    const raw = [
        ...(Array.isArray(app.programInterest?.primary) ? app.programInterest.primary : app.programInterest?.primary ? [app.programInterest.primary] : []),
        ...(Array.isArray(app.programInterest?.areasOfInterest) ? app.programInterest.areasOfInterest : app.programInterest?.areasOfInterest ? [app.programInterest.areasOfInterest] : []),
        ...(Array.isArray(app.programInterest?.secondary) ? app.programInterest.secondary : app.programInterest?.secondary ? [app.programInterest.secondary] : []),
    ];
    return Array.from(new Set(raw.filter((i): i is string => typeof i === 'string' && i.trim().length > 0)));
};

const normalizeText = (text: string): string =>
    text.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

/** Smart interest matching supporting partial keywords, tokens, and domain synonyms */
export const isInterestMatchFilter = (candidateInterests: string[], filter: string): boolean => {
    const cleanFilter = normalizeText(filter);
    if (!cleanFilter || cleanFilter === 'all') return true;

    const stopWords = new Set(['and', 'the', 'for', 'with', 'other', 'specify', 'all', 'operations']);
    const filterTokens = cleanFilter.split(/\s+/).filter(w => w.length > 2 && !stopWords.has(w));

    return candidateInterests.some(ci => {
        const cleanCi = normalizeText(ci);
        if (cleanCi.includes(cleanFilter) || cleanFilter.includes(cleanCi)) {
            return true;
        }

        const ciTokens = cleanCi.split(/\s+/).filter(w => w.length > 2 && !stopWords.has(w));
        const hasTokenOverlap = filterTokens.some(ft =>
            ciTokens.some(ct => ct.includes(ft) || ft.includes(ct))
        );
        if (hasTokenOverlap) return true;

        // Domain clusters
        if (
            (cleanFilter.includes('sukuk') || cleanFilter.includes('capital market')) &&
            (cleanCi.includes('sukuk') || cleanCi.includes('capital market') || cleanCi.includes('structured finance'))
        ) return true;

        if (
            (cleanFilter.includes('fintech') || cleanFilter.includes('takaful')) &&
            (cleanCi.includes('fintech') || cleanCi.includes('takaful'))
        ) return true;

        if (
            (cleanFilter.includes('governance') || cleanFilter.includes('compliance') || cleanFilter.includes('shariah')) &&
            (cleanCi.includes('governance') || cleanCi.includes('compliance') || cleanCi.includes('shariah') || cleanCi.includes('advisory'))
        ) return true;

        if (
            (cleanFilter.includes('wealth') || cleanFilter.includes('asset') || cleanFilter.includes('investment')) &&
            (cleanCi.includes('wealth') || cleanCi.includes('asset') || cleanCi.includes('investment'))
        ) return true;

        if (
            cleanFilter.includes('banking') && cleanCi.includes('banking')
        ) return true;

        if (
            (cleanFilter.includes('esg') || cleanFilter.includes('sustainable') || cleanFilter.includes('impact')) &&
            (cleanCi.includes('esg') || cleanCi.includes('sustainable') || cleanCi.includes('impact'))
        ) return true;

        return false;
    });
};

// ─── GET /api/v1/partner/interns ──────────────────────────────────────────────
// Returns placement-ready interns. Automatically matches & filters based on partner sector interests.
export const getInternPool = async (req: Request, res: Response) => {
    try {
        const org = await getPartnerOrg(req, res);
        if (!org) return;

        const { interest, skills, assessment, sort, search } = req.query;

        // Fetch all eligible applications based on portal visibility settings
        const allowedStatuses = await getAllowedPoolStatuses();
        let applications = await Application.find({ status: { $in: allowedStatuses } })
            .populate('userId', 'email fullName avatarUrl country')
            .lean();

        // Exclude orphaned apps or interns who are already finally placed (accepted by a partner)
        const finallyPlacedUserIds = await Placement.find({ status: 'placed' }).distinct('userId');
        const finallyPlacedSet = new Set(finallyPlacedUserIds.map(id => id.toString()));
        applications = applications.filter((app: any) => {
            const userId = (app.userId as any)?._id?.toString() || app.userId?.toString();
            return userId && app.userId?.email && !finallyPlacedSet.has(userId);
        });

        // Search filter (matches name, academic background, country, interests, and skills)
        if (search) {
            const searchLower = (search as string).toLowerCase().trim();
            applications = applications.filter((app: any) => {
                const name = ((app.userId as any)?.fullName || '').toLowerCase();
                const institution = (app.academic?.institution || '').toLowerCase();
                const field = (app.academic?.fieldOfStudy || '').toLowerCase();
                const country = (app.personal?.country || '').toLowerCase();
                const interests: string[] = extractInterests(app).map((i: string) => i.toLowerCase());
                const tools: string[] = (app.skills?.tools || []).map((t: string) => (t || '').toLowerCase());
                const langs: string[] = (app.skills?.programmingLanguages || []).map((l: string) => (l || '').toLowerCase());

                return (
                    name.includes(searchLower) ||
                    institution.includes(searchLower) ||
                    field.includes(searchLower) ||
                    country.includes(searchLower) ||
                    interests.some((i: string) => i.includes(searchLower)) ||
                    tools.some((t: string) => t.includes(searchLower)) ||
                    langs.some((l: string) => l.includes(searchLower))
                );
            });
        }

        // Enrich with assessment submission data
        const userIds = applications.map((a: any) => (a.userId as any)?._id).filter(Boolean);
        const userObjectIds = userIds.map((id: any) => new Types.ObjectId(id.toString()));
        const submissions = await AssessmentSubmission.find({
            userId: { $in: userObjectIds },
            status: { $in: ['submitted', 'passed', 'failed', 'pending_review'] },
        }).sort({ submittedAt: -1 }).lean();

        const submissionMap = new Map<string, any>();
        for (const sub of submissions) {
            const uid = sub.userId.toString();
            if (!submissionMap.has(uid)) submissionMap.set(uid, sub);
        }

        // Get this partner's expressed interests
        const myInterests = await PartnerInterest.find({ partnerOrgId: org._id }).lean();
        const interestMap = new Map(myInterests.map(i => [i.userId.toString(), i.status]));

        // Get confirmed placements to mark placed interns
        const placedUserIds = await Placement.find({ status: { $in: ['matched', 'interviewing', 'placed'] } }).distinct('userId');
        const placedSet = new Set(placedUserIds.map(id => id.toString()));

        // Partner organization sector tags & openings for interest similarity matching
        const partnerSectors = (org.sectorTags || []).map((s: string) => s.toLowerCase());
        const openingRoles = (org.openings || []).map((o: any) => o.role.toLowerCase());
        const targetKeywords = [...partnerSectors, ...openingRoles];

        // Map candidates and calculate interest matching
        let pool = applications.map((app: any) => {
            const userId = (app.userId as any)?._id?.toString();
            const sub = submissionMap.get(userId);
            const isPending = !sub || sub.status === 'pending_review' || sub.passed === null;
            const assessmentStatus = isPending ? 'pending' : (sub.status === 'passed' ? 'passed' : 'graded');
            const score = isPending ? (sub?.passed === null ? null : (sub?.score ?? null)) : (sub?.score ?? null);

            const candidateInterests = extractInterests(app);
            const matchedInterests = candidateInterests.filter(ci => {
                const ciLower = ci.toLowerCase();
                return targetKeywords.some(tk =>
                    tk.includes(ciLower) || ciLower.includes(tk) ||
                    tk.split(/\s+/).some((w: string) => w.length > 3 && ciLower.includes(w))
                );
            });
            const isInterestMatch = matchedInterests.length > 0;

            return {
                userId,
                fullName: (app.userId as any)?.fullName || '',
                avatarUrl: (app.userId as any)?.avatarUrl || app.avatarUrl,
                country: (app.userId as any)?.country || app.personalInfo?.country,
                programInterests: candidateInterests,
                matchedInterests,
                isInterestMatch,
                skills: {
                    tools: app.skills?.tools || [],
                    languages: app.skills?.programmingLanguages || [],
                },
                assessmentStatus,
                assessmentScore: score,
                interestStatus: interestMap.get(userId) || null,
                isPlaced: placedSet.has(userId),
            };
        });

        if (assessment) {
            pool = pool.filter(p => p.assessmentStatus === assessment);
        }

        // Apply Interest Filter:
        // Default behavior (no interest param or interest === 'default'):
        // Return sector-matched candidates by default if partner has sectorTags & matches exist!
        const selectedInterest = (interest as string || '').trim();
        if (selectedInterest && selectedInterest.toLowerCase() !== 'all') {
            if (selectedInterest.toLowerCase() === 'matched') {
                pool = pool.filter(p => p.isInterestMatch);
            } else {
                pool = pool.filter(p => isInterestMatchFilter(p.programInterests, selectedInterest));
            }
        } else if (!selectedInterest) {
            // Default view: filter to candidates whose interests match partner org
            const matchedCandidates = pool.filter(p => p.isInterestMatch);
            if (partnerSectors.length > 0 && matchedCandidates.length > 0) {
                pool = matchedCandidates;
            }
        }

        // Sort
        if (sort === 'score') {
            pool.sort((a, b) => (b.assessmentScore ?? -1) - (a.assessmentScore ?? -1));
        } else if (sort === 'name') {
            pool.sort((a, b) => a.fullName.localeCompare(b.fullName));
        } else {
            // Default sort: prioritize matches, then assessment score, then name
            pool.sort((a, b) => {
                if (a.isInterestMatch !== b.isInterestMatch) {
                    return a.isInterestMatch ? -1 : 1;
                }
                return (b.assessmentScore ?? -1) - (a.assessmentScore ?? -1);
            });
        }

        res.json({
            interns: pool,
            total: pool.length,
            partnerSectorTags: org.sectorTags || []
        });
    } catch (err: any) {
        res.status(500).json({ message: 'Error loading intern pool.', error: err.message });
    }
};

// ─── GET /api/v1/partner/interns/:userId ──────────────────────────────────────
// Full intern profile. Contact details revealed only if there is an approved Placement.
export const getInternById = async (req: Request, res: Response) => {
    try {
        const org = await getPartnerOrg(req, res);
        if (!org) return;

        const userId = req.params.userId as string;
        if (!Types.ObjectId.isValid(userId)) {
            res.status(404).json({ message: 'Intern not found or not available in the talent pool.' });
            return;
        }
        const [user, app, submission] = await Promise.all([
            User.findOne({ _id: userId, role: 'participant' }).lean(),
            findVisibleCandidateApplication(userId),
            AssessmentSubmission.findOne({ userId: new Types.ObjectId(userId), status: { $in: ['submitted', 'passed', 'failed', 'pending_review'] } })
                .sort({ submittedAt: -1 }).lean(),
        ]);

        if (!user || !app) {
            res.status(404).json({ message: 'Intern not found or not available in the talent pool.' });
            return;
        }

        let cvUrl = viewableCvUrl(app.cvUrl);
        if (app.cvUrl === undefined && app.paymentId) {
            const payment = await Payment.findOne({ _id: app.paymentId, status: 'success' }).select('applicantId').lean();
            if (payment) {
                const applicant = await Applicant.findById(payment.applicantId).select('cvUrl').lean();
                cvUrl = viewableCvUrl(applicant?.cvUrl);
            }
        }

        // Check if this partner has an approved placement for this intern
        const approvedPlacement = await Placement.findOne({
            userId,
            partnerOrgId: org._id,
            status: { $in: ['matched', 'interviewing', 'placed'] },
        });

        // Check interest status
        const myInterest = await PartnerInterest.findOne({ partnerOrgId: org._id, userId });

        // Check if intern is already placed elsewhere
        const alreadyPlaced = await Placement.findOne({
            userId,
            status: { $in: ['matched', 'interviewing', 'placed'] },
        });

        const candidateInterests = extractInterests(app);
        const partnerSectors = (org.sectorTags || []).map((s: string) => s.toLowerCase());
        const openingRoles = (org.openings || []).map((o: any) => o.role.toLowerCase());
        const targetKeywords = [...partnerSectors, ...openingRoles];

        const matchedInterests = candidateInterests.filter(ci => {
            const ciLower = ci.toLowerCase();
            return targetKeywords.some(tk =>
                tk.includes(ciLower) || ciLower.includes(tk) ||
                tk.split(/\s+/).some((w: string) => w.length > 3 && ciLower.includes(w))
            );
        });

        const isPending = !submission || submission.status === 'pending_review' || submission.passed === null;
        const assessmentStatus = isPending ? 'pending' : (submission.status === 'passed' ? 'passed' : 'graded');
        const assessmentScore = isPending ? (submission?.passed === null ? null : (submission?.score ?? null)) : (submission?.score ?? null);

        const profile: any = {
            userId,
            fullName: user.fullName,
            avatarUrl: user.avatarUrl || (app as any).avatarUrl,
            country: user.country || (app as any).personalInfo?.country,
            programInterests: candidateInterests,
            matchedInterests,
            isInterestMatch: matchedInterests.length > 0,
            motivation: {
                whyApplying: (app as any).motivation?.whyApplying,
                careerGoals: (app as any).motivation?.careerGoals,
            },
            academic: (app as any).academicInfo,
            skills: (app as any).skills,
            assessment: {
                status: assessmentStatus,
                score: assessmentScore,
            },
            // Professional docs — visible to all partners
            cvUrl,
            linkedinUrl: (app as any).linkedinUrl,
            portfolioUrl: (app as any).portfolioUrl,
            // Interest & placement state
            interestStatus: myInterest?.status || null,
            interestId: myInterest?._id || null,
            isPlaced: !!alreadyPlaced,
        };

        // Contact details — only after admin-approved placement
        if (approvedPlacement) {
            profile.email = user.email;
            profile.phone = user.phone;
        }

        res.json(profile);
    } catch (err: any) {
        res.status(500).json({ message: 'Error loading intern profile.', error: err.message });
    }
};

// ─── POST /api/v1/partners/interns/:userId/cv-request ───────────────────────────
export const requestInternCv = async (req: Request, res: Response) => {
    try {
        const org = await getPartnerOrg(req, res);
        if (!org) return;

        const userId = req.params.userId as string;
        if (!Types.ObjectId.isValid(userId)) {
            res.status(404).json({ message: 'Intern not found or not available in the talent pool.' });
            return;
        }
        const [participant, application] = await Promise.all([
            User.findOne({ _id: userId, role: 'participant' })
                .select('email emailNotificationsEnabled').lean(),
            findVisibleCandidateApplication(userId),
        ]);
        if (!participant || !application) {
            res.status(404).json({ message: 'Intern not found or not available in the talent pool.' });
            return;
        }

        const filter = { userId, cvRequestOrgId: org._id, read: false };
        const documentsPath = '/dashboard/settings#documents';
        const result = await Notification.updateOne(filter, {
            $setOnInsert: {
                title: 'CV requested',
                message: `${org.name} is requesting your CV. Open this request to see the company details and update your CV.`,
                type: 'info',
                link: documentsPath,
            },
        }, { upsert: true });
        const alreadyRequested = result.upsertedCount === 0;
        const statusCode = alreadyRequested ? 200 : 201;
        if (!participant.email || participant.emailNotificationsEnabled === false) {
            res.status(statusCode).json({ alreadyRequested, emailStatus: 'in_app' });
            return;
        }

        // Claim the email separately so concurrent requests send once and a failed send can be retried.
        const now = new Date();
        const claimUntil = new Date(now.getTime() + 30_000);
        const request = await Notification.findOneAndUpdate({
            ...filter,
            cvRequestEmailSentAt: { $exists: false },
            $or: [{ cvRequestEmailClaimUntil: { $exists: false } }, { cvRequestEmailClaimUntil: { $lte: now } }],
        }, { $set: { cvRequestEmailClaimUntil: claimUntil } });
        if (!request) {
            res.status(statusCode).json({ alreadyRequested, emailStatus: 'already_requested' });
            return;
        }

        const claim = { _id: request._id, cvRequestEmailClaimUntil: claimUntil };
        try {
            await sendParticipantCvRequestedEmail(participant.email, org, `/dashboard/cv-requests/${request.id}`);
        } catch {
            await Notification.updateOne(claim, { $unset: { cvRequestEmailClaimUntil: 1 } });
            res.status(statusCode).json({ alreadyRequested, emailStatus: 'failed' });
            return;
        }
        await Notification.updateOne(claim, {
            $set: { cvRequestEmailSentAt: new Date() },
            $unset: { cvRequestEmailClaimUntil: 1 },
        });
        res.status(statusCode).json({ alreadyRequested, emailStatus: 'sent' });
    } catch (err) {
        if (typeof err === 'object' && err !== null && 'code' in err && err.code === 11000) {
            res.json({ alreadyRequested: true, emailStatus: 'already_requested' });
            return;
        }
        res.status(500).json({ message: 'Could not send the CV request. Please try again.' });
    }
};

// ─── POST /api/v1/partner/interests ───────────────────────────────────────────
export const expressInterest = async (req: Request, res: Response) => {
    try {
        const org = await getPartnerOrg(req, res);
        if (!org) return;

        const { userId, role, workType, interestArea, note } = req.body;
        if (!userId) {
            res.status(400).json({ message: 'userId is required.' });
            return;
        }

        // Guard: intern must be eligible
        const allowedStatuses = await getAllowedPoolStatuses();
        const app = await Application.findOne({ userId: new Types.ObjectId(userId), status: { $in: allowedStatuses } });
        if (!app) {
            res.status(400).json({ message: 'This intern is not currently available for selection.' });
            return;
        }

        // Guard: intern must not already be placed
        const existing = await Placement.findOne({ userId, status: { $in: ['matched', 'interviewing', 'placed'] } });
        if (existing) {
            res.status(409).json({ message: 'This intern has already been placed.' });
            return;
        }

        // Guard: no duplicate pending/approved request
        const duplicate = await PartnerInterest.findOne({
            partnerOrgId: org._id,
            userId,
            status: { $in: ['pending', 'approved'] },
        });
        if (duplicate) {
            res.status(409).json({ message: 'You have already submitted a request for this intern.' });
            return;
        }

        const intern = await User.findById(userId).select('fullName email');
        const interest = await PartnerInterest.create({
            partnerOrgId: org._id,
            userId,
            role: role || undefined,
            workType: workType || undefined,
            interestArea: interestArea || undefined,
            note: note || undefined,
            status: 'pending',
            requestedAt: new Date(),
        });

        // Fire notification event (non-blocking)
        notificationEmitter.emit('partner.interest_expressed', {
            opsEmail: env.OPS_EMAIL || env.EMAIL_REPLY_TO,
            orgName: org.name,
            internName: intern?.fullName || 'Intern',
            role,
            workType,
            interestArea,
            note,
        });

        await logAction(
            req,
            'PARTNER_INTEREST_EXPRESS',
            `Expressed interest in intern candidate "${intern?.fullName || 'Intern'}" (${role || 'General'}, ${workType || 'Standard'})`,
            { targetId: interest._id.toString(), targetType: 'PartnerInterest' }
        );

        res.status(201).json({ message: 'Interest request submitted.', interest });
    } catch (err: any) {
        res.status(500).json({ message: 'Error submitting interest request.', error: err.message });
    }
};

// ─── GET /api/v1/partner/interests ────────────────────────────────────────────
export const getMyInterests = async (req: Request, res: Response) => {
    try {
        const org = await getPartnerOrg(req, res);
        if (!org) return;

        const interests = await PartnerInterest.find({ partnerOrgId: org._id })
            .sort({ requestedAt: -1 })
            .lean();

        // Enrich with intern names
        const userIds = interests.map(i => i.userId);
        const users = await User.find({ _id: { $in: userIds } }).select('fullName avatarUrl').lean();
        const userMap = new Map(users.map(u => [(u as any)._id.toString(), u]));

        const enriched = interests.map(i => ({
            ...i,
            intern: userMap.get(i.userId.toString()) || null,
        }));

        res.json({ interests: enriched });
    } catch (err: any) {
        res.status(500).json({ message: 'Error loading interest requests.', error: err.message });
    }
};

// ─── DELETE /api/v1/partner/interests/:id ─────────────────────────────────────
export const withdrawInterest = async (req: Request, res: Response) => {
    try {
        const org = await getPartnerOrg(req, res);
        if (!org) return;

        const interest = await PartnerInterest.findOne({ _id: req.params.id, partnerOrgId: org._id });
        if (!interest) {
            res.status(404).json({ message: 'Interest request not found.' });
            return;
        }
        if (interest.status !== 'pending') {
            res.status(409).json({ message: 'Only pending requests can be withdrawn.' });
            return;
        }

        await interest.deleteOne();

        await logAction(
            req,
            'PARTNER_INTEREST_WITHDRAW',
            `Withdrew pending interest request for intern (${interest.userId})`,
            { targetId: interest._id.toString(), targetType: 'PartnerInterest' }
        );

        res.json({ message: 'Interest request withdrawn.' });
    } catch (err: any) {
        res.status(500).json({ message: 'Error withdrawing request.', error: err.message });
    }
};

// ─── GET /api/v1/partner/placements ───────────────────────────────────────────
export const getMyPlacements = async (req: Request, res: Response) => {
    try {
        const org = await getPartnerOrg(req, res);
        if (!org) return;

        const placements = await Placement.find({ partnerOrgId: org._id }).sort({ createdAt: -1 }).lean();

        const userIds = placements.map(p => p.userId);
        const users = await User.find({ _id: { $in: userIds } }).select('fullName avatarUrl email phone').lean();
        const userMap = new Map(users.map(u => [(u as any)._id.toString(), u]));

        const enriched = placements.map(p => {
            const intern = userMap.get(p.userId.toString()) as any;
            const status = p.hiringOutcome?.status === 'hire_confirmed' ? 'placed' : p.status;
            const isContactVisible = ['matched', 'interviewing', 'placed'].includes(status);
            return {
                ...p,
                status,
                intern: {
                    fullName: intern?.fullName,
                    avatarUrl: intern?.avatarUrl,
                    // Contact gated — always visible since placement IS the approval
                    email: isContactVisible ? intern?.email : undefined,
                    phone: isContactVisible ? intern?.phone : undefined,
                },
            };
        });

        res.json({ placements: enriched });
    } catch (err: any) {
        res.status(500).json({ message: 'Error loading placements.', error: err.message });
    }
};

// ─── PATCH /api/v1/partner/placements/:id/interview ───────────────────────────
export const logInterview = async (req: Request, res: Response) => {
    try {
        const org = await getPartnerOrg(req, res);
        if (!org) return;

        const { interviewScheduledAt, interviewFormat, interviewLink, interviewLocation } = req.body;
        if (!interviewScheduledAt || !interviewFormat) {
            res.status(400).json({ message: 'interviewScheduledAt and interviewFormat are required.' });
            return;
        }
        if (!['Video', 'Call', 'In-person'].includes(interviewFormat)) {
            res.status(400).json({ message: 'interviewFormat must be Video, Call, or In-person.' });
            return;
        }

        const placement = await Placement.findOne({ _id: req.params.id, partnerOrgId: org._id });
        if (!placement) {
            res.status(404).json({ message: 'Placement not found.' });
            return;
        }

        const isReschedule = !!placement.interviewScheduledAt;

        const scheduledAt = parseProgrammeDate(interviewScheduledAt);
        if (!scheduledAt) {
            res.status(400).json({ message: 'Enter a valid interview date and time.' });
            return;
        }
        placement.interviewScheduledAt = scheduledAt;
        placement.interviewFormat = interviewFormat;
        placement.interviewLink = interviewLink ? String(interviewLink).trim() : undefined;
        placement.interviewLocation = interviewLocation ? String(interviewLocation).trim() : undefined;
        placement.status = 'interviewing';
        placement.reminder24hSent = false;
        placement.reminder1hSent = false;
        await placement.save();

        const intern = await User.findById(placement.userId).select('fullName email timezone');
        const formattedDate = formatInterviewDate(scheduledAt);

        notificationEmitter.emit('partner.interview_logged', {
            opsEmail: env.OPS_EMAIL || env.EMAIL_REPLY_TO,
            orgName: org.name,
            internUserId: placement.userId,
            internEmail: intern?.email,
            internName: intern?.fullName || 'Intern',
            interviewDate: formattedDate,
            format: interviewFormat,
            interviewLink: placement.interviewLink,
            interviewLocation: placement.interviewLocation,
            isReschedule,
        });

        await logAction(
            req,
            isReschedule ? 'PARTNER_INTERVIEW_RESCHEDULE' : 'PARTNER_INTERVIEW_SCHEDULE',
            `${isReschedule ? 'Rescheduled' : 'Scheduled'} ${interviewFormat} interview with intern "${intern?.fullName || 'Intern'}" for ${formattedDate}`,
            { targetId: placement._id.toString(), targetType: 'Placement' }
        );

        res.json({ message: 'Interview logged.', placement });
    } catch (err: any) {
        res.status(500).json({ message: 'Error logging interview.', error: err.message });
    }
};

// ─── PATCH /api/v1/partner/placements/:id/outcome ─────────────────────────────
export const logOutcome = async (req: Request, res: Response) => {
    try {
        const org = await getPartnerOrg(req, res);
        if (!org) return;

        const { partnerOutcome } = req.body;
        if (!partnerOutcome || !['offer_extended', 'not_selected'].includes(partnerOutcome)) {
            res.status(400).json({ message: 'partnerOutcome must be offer_extended or not_selected.' });
            return;
        }

        const placement = await Placement.findOne({ _id: req.params.id, partnerOrgId: org._id });
        if (!placement) {
            res.status(404).json({ message: 'Placement not found.' });
            return;
        }

        placement.partnerOutcome = partnerOutcome;
        if (partnerOutcome === 'offer_extended') {
            placement.status = 'placed';
            placement.hiringOutcome = {
                status: 'hire_confirmed',
                note: 'Partner extended an offer for this placement.',
                recordedBy: new Types.ObjectId(req.user!.id),
                recordedAt: new Date(),
            };
        } else {
            placement.hiringOutcome = undefined;
        }
        await placement.save();

        const intern = await User.findById(placement.userId).select('fullName email');
        notificationEmitter.emit('partner.outcome_logged', {
            opsEmail: env.OPS_EMAIL || env.EMAIL_REPLY_TO,
            orgName: org.name,
            internUserId: placement.userId.toString(),
            internEmail: intern?.email,
            internName: intern?.fullName || 'Intern',
            outcome: partnerOutcome,
        });

        await logAction(
            req,
            'PARTNER_OUTCOME_LOG',
            `Recorded placement outcome "${partnerOutcome}" for intern "${intern?.fullName || 'Intern'}"`,
            { targetId: placement._id.toString(), targetType: 'Placement' }
        );

        res.json({ message: 'Outcome recorded.', placement });
    } catch (err: any) {
        res.status(500).json({ message: 'Error logging outcome.', error: err.message });
    }
};

// ─── PATCH /api/v1/partner/placements/:id/notes ───────────────────────────────
export const savePlacementNotes = async (req: Request, res: Response) => {
    try {
        const org = await getPartnerOrg(req, res);
        if (!org) return;

        const placement = await Placement.findOne({ _id: req.params.id, partnerOrgId: org._id });
        if (!placement) {
            res.status(404).json({ message: 'Placement not found.' });
            return;
        }

        placement.partnerNotes = req.body.notes ?? '';
        await placement.save();

        await logAction(
            req,
            'PARTNER_NOTES_UPDATE',
            `Updated internal review notes for placement candidate`,
            { targetId: placement._id.toString(), targetType: 'Placement' }
        );

        res.json({ message: 'Notes saved.' });
    } catch (err: any) {
        res.status(500).json({ message: 'Error saving notes.', error: err.message });
    }
};

// ─── GET /api/v1/partner/openings ─────────────────────────────────────────────
export const getMyOpenings = async (req: Request, res: Response) => {
    try {
        const org = await getPartnerOrg(req, res);
        if (!org) return;
        res.json({ openings: org.openings, activeSlots: org.activeSlots });
    } catch (err: any) {
        res.status(500).json({ message: 'Error loading openings.', error: err.message });
    }
};

// ─── POST /api/v1/partner/openings ────────────────────────────────────────────
export const addOpening = async (req: Request, res: Response) => {
    try {
        const org = await getPartnerOrg(req, res);
        if (!org) return;

        const { role, mode, location, count } = req.body;
        if (!role || !mode) {
            res.status(400).json({ message: 'role and mode are required.' });
            return;
        }
        if (!['Remote', 'Hybrid', 'On-site'].includes(mode)) {
            res.status(400).json({ message: 'mode must be Remote, Hybrid, or On-site.' });
            return;
        }
        if (['Hybrid', 'On-site'].includes(mode) && !location) {
            res.status(400).json({ message: `location is required for ${mode} openings.` });
            return;
        }

        org.openings.push({ role: role.trim(), mode, location: location?.trim(), count: Number(count) || 1 } as any);
        org.hasOpenings = true;
        await org.save();

        await logAction(
            req,
            'PARTNER_OPENING_CREATE',
            `Created internship opening "${role.trim()}" (${mode}, ${Number(count) || 1} slot(s))`,
            { targetId: org._id.toString(), targetType: 'PartnerOrganization' }
        );

        res.status(201).json({ message: 'Opening added.', openings: org.openings });
    } catch (err: any) {
        res.status(500).json({ message: 'Error adding opening.', error: err.message });
    }
};

// ─── PATCH /api/v1/partner/openings/:openingId ────────────────────────────────
export const updateOpening = async (req: Request, res: Response) => {
    try {
        const org = await getPartnerOrg(req, res);
        if (!org) return;

        const opening = (org.openings as any).id(req.params.openingId);
        if (!opening) {
            res.status(404).json({ message: 'Opening not found.' });
            return;
        }

        const { role, mode, location, count } = req.body;
        if (role !== undefined) opening.role = role.trim();
        if (mode !== undefined) opening.mode = mode;
        if (location !== undefined) opening.location = location;
        if (count !== undefined) opening.count = Number(count);

        await org.save();

        await logAction(
            req,
            'PARTNER_OPENING_UPDATE',
            `Updated internship opening "${opening.role}"`,
            { targetId: org._id.toString(), targetType: 'PartnerOrganization' }
        );

        res.json({ message: 'Opening updated.', openings: org.openings });
    } catch (err: any) {
        res.status(500).json({ message: 'Error updating opening.', error: err.message });
    }
};

// ─── DELETE /api/v1/partner/openings/:openingId ───────────────────────────────
export const deleteOpening = async (req: Request, res: Response) => {
    try {
        const org = await getPartnerOrg(req, res);
        if (!org) return;

        const opening = (org.openings as any).id(req.params.openingId);
        const openingRole = opening?.role || 'Opening';

        (org.openings as any).pull({ _id: req.params.openingId });
        if (org.openings.length === 0) org.hasOpenings = false;
        await org.save();

        await logAction(
            req,
            'PARTNER_OPENING_DELETE',
            `Deleted internship opening "${openingRole}"`,
            { targetId: org._id.toString(), targetType: 'PartnerOrganization' }
        );

        res.json({ message: 'Opening removed.', openings: org.openings });
    } catch (err: any) {
        res.status(500).json({ message: 'Error removing opening.', error: err.message });
    }
};

// ─── GET /api/v1/partner/notifications ────────────────────────────────────────
export const getPartnerNotifications = async (req: Request, res: Response) => {
    try {
        const notifications = await Notification.find({ userId: req.user!.id })
            .sort({ createdAt: -1 })
            .limit(50)
            .lean();
        const unreadCount = notifications.filter(n => !n.read).length;
        res.json({ notifications, unreadCount });
    } catch (err: any) {
        res.status(500).json({ message: 'Error loading notifications.', error: err.message });
    }
};

// ─── PATCH /api/v1/partner/notifications/:id/read ────────────────────────────
export const markNotificationRead = async (req: Request, res: Response) => {
    try {
        await Notification.updateOne(
            { _id: req.params.id, userId: req.user!.id },
            { $set: { read: true } }
        );
        res.json({ message: 'Notification marked as read.' });
    } catch (err: any) {
        res.status(500).json({ message: 'Error updating notification.', error: err.message });
    }
};

// ─── PATCH /api/v1/partner/settings ───────────────────────────────────────────
export const updatePartnerSettings = async (req: Request, res: Response) => {
    try {
        const org = await getPartnerOrg(req, res);
        if (!org) return;

        const { contactPerson, contactPhone, contactEmail, website, description, sectorTags, logoUrl, emailNotificationsEnabled } = req.body;

        if (contactPerson  !== undefined) org.contactPerson  = contactPerson;
        if (contactPhone   !== undefined) org.contactPhone   = contactPhone;
        
        if (contactEmail   !== undefined) {
            if (!contactEmail || !contactEmail.trim()) {
                res.status(400).json({ message: 'contactEmail is required.' });
                return;
            }
            const normalizedEmail = contactEmail.trim().toLowerCase();
            if (normalizedEmail !== org.contactEmail) {
                const existingUser = await User.findOne({ email: normalizedEmail });
                if (existingUser && String(existingUser.orgId) !== String(org._id)) {
                    res.status(400).json({ message: `The email ${normalizedEmail} is already taken.` });
                    return;
                }
            }
            org.contactEmail = normalizedEmail;
        }

        if (website        !== undefined) org.website        = website;
        if (description    !== undefined) org.description    = description;
        if (sectorTags     !== undefined) org.sectorTags     = Array.isArray(sectorTags) ? sectorTags : [];
        if (logoUrl        !== undefined) org.logoUrl        = logoUrl;
        if (typeof emailNotificationsEnabled === 'boolean') org.emailNotificationsEnabled = emailNotificationsEnabled;

        await org.save();

        // Sync with associated User if it exists
        const user = await User.findOne({ orgId: org._id, role: 'partner' });
        if (user) {
            let userChanged = false;
            if (org.contactEmail && org.contactEmail !== user.email) {
                user.email = org.contactEmail;
                userChanged = true;
            }
            if (org.contactPerson && org.contactPerson !== user.fullName) {
                user.fullName = org.contactPerson;
                userChanged = true;
            }
            if (userChanged) {
                await user.save();
            }
        }

        await logAction(
            req,
            'PARTNER_SETTINGS_UPDATE',
            `Updated organization profile and contact settings for "${org.name}"`,
            { targetId: org._id.toString(), targetType: 'PartnerOrganization' }
        );

        res.json({ message: 'Settings updated.', org });
    } catch (err: any) {
        res.status(500).json({ message: 'Error updating settings.', error: err.message });
    }
};

// ═══════════════════════════════════════════════════════════════════════════════
// JOB OPENINGS — Partner-managed job announcement flow
// ═══════════════════════════════════════════════════════════════════════════════

// ─── POST /api/v1/partners/job-openings ───────────────────────────────────────
export const createJobOpening = async (req: Request, res: Response) => {
    try {
        const org = await getPartnerOrg(req, res);
        if (!org) return;

        const { title, description, department, remuneration, workMode, location, slots, requirements, qualifications, applicationDeadline } = req.body;
        if (!title || !workMode) {
            res.status(400).json({ message: 'Title and work mode are required.' });
            return;
        }
        if (!['Remote', 'Hybrid', 'On-site'].includes(workMode)) {
            res.status(400).json({ message: 'Work mode must be Remote, Hybrid, or On-site.' });
            return;
        }
        if (remuneration !== undefined && (typeof remuneration !== 'string' || remuneration.length > 200)) {
            res.status(400).json({ message: 'Salary or remuneration must be 200 characters or fewer.' });
            return;
        }
        if (['Hybrid', 'On-site'].includes(workMode) && !location) {
            res.status(400).json({ message: `Location is required for ${workMode} openings.` });
            return;
        }

        const opening = await JobOpening.create({
            partnerOrgId: org._id,
            createdByUserId: req.user!.id,
            title: title.trim(),
            description: description || '',
            department: department?.trim(),
            remuneration: remuneration?.trim() || undefined,
            workMode,
            location: location?.trim(),
            slots: Number(slots) || 1,
            requirements: Array.isArray(requirements) ? requirements.filter((r: string) => r.trim()) : [],
            qualifications: qualifications?.trim(),
            applicationDeadline: applicationDeadline ? new Date(applicationDeadline) : undefined,
            status: 'pending_review',
        });

        // Notify admins
        notificationEmitter.emit('jobOpening.created', {
            openingId: opening._id.toString(),
            orgName: org.name,
            title: opening.title,
            workMode: opening.workMode,
            slots: opening.slots,
        });

        await logAction(
            req,
            'PARTNER_JOB_OPENING_CREATE',
            `Created job opening "${opening.title}" (${workMode}, ${opening.slots} slot(s))`,
            { targetId: opening._id.toString(), targetType: 'JobOpening' }
        );

        res.status(201).json({ message: 'Job opening submitted for review.', opening });
    } catch (err: any) {
        res.status(500).json({ message: 'Error creating job opening.', error: err.message });
    }
};

// ─── GET /api/v1/partners/job-openings ────────────────────────────────────────
export const getPartnerJobOpenings = async (req: Request, res: Response) => {
    try {
        const org = await getPartnerOrg(req, res);
        if (!org) return;

        const openings = await JobOpening.find({ partnerOrgId: org._id })
            .sort({ createdAt: -1 })
            .lean();

        // Get application counts
        const openingIds = openings.map(o => (o as any)._id);
        const appCounts = await JobApplication.aggregate([
            { $match: { jobOpeningId: { $in: openingIds } } },
            { $group: { _id: '$jobOpeningId', count: { $sum: 1 } } },
        ]);
        const countMap = new Map(appCounts.map(a => [a._id.toString(), a.count]));

        const enriched = openings.map(o => ({
            ...o,
            applicationCount: countMap.get((o as any)._id.toString()) || 0,
        }));

        res.json({ openings: enriched });
    } catch (err: any) {
        res.status(500).json({ message: 'Error loading job openings.', error: err.message });
    }
};

// ─── GET /api/v1/partners/job-openings/:id ────────────────────────────────────
export const getPartnerJobOpeningById = async (req: Request, res: Response) => {
    try {
        const org = await getPartnerOrg(req, res);
        if (!org) return;

        const opening = await JobOpening.findOne({
            _id: req.params.id,
            partnerOrgId: org._id,
        }).lean();

        if (!opening) {
            res.status(404).json({ message: 'Job opening not found.' });
            return;
        }

        const appCount = await JobApplication.countDocuments({ jobOpeningId: opening._id });

        res.json({ ...opening, applicationCount: appCount });
    } catch (err: any) {
        res.status(500).json({ message: 'Error loading job opening.', error: err.message });
    }
};

// ─── PATCH /api/v1/partners/job-openings/:id ──────────────────────────────────
export const updateJobOpening = async (req: Request, res: Response) => {
    try {
        const org = await getPartnerOrg(req, res);
        if (!org) return;

        const opening = await JobOpening.findOne({
            _id: req.params.id,
            partnerOrgId: org._id,
        });

        if (!opening) {
            res.status(404).json({ message: 'Job opening not found.' });
            return;
        }
        if (opening.status !== 'pending_review') {
            res.status(409).json({ message: 'Only openings that are pending review can be edited.' });
            return;
        }

        const { title, description, department, remuneration, workMode, location, slots, requirements, qualifications, applicationDeadline } = req.body;

        if (remuneration !== undefined && (typeof remuneration !== 'string' || remuneration.length > 200)) {
            res.status(400).json({ message: 'Salary or remuneration must be 200 characters or fewer.' });
            return;
        }

        if (title !== undefined) opening.title = title.trim();
        if (description !== undefined) opening.description = description;
        if (department !== undefined) opening.department = department?.trim();
        if (remuneration !== undefined) opening.remuneration = remuneration?.trim() || undefined;
        if (workMode !== undefined) opening.workMode = workMode;
        if (location !== undefined) opening.location = location?.trim();
        if (slots !== undefined) opening.slots = Number(slots) || 1;
        if (requirements !== undefined) opening.requirements = Array.isArray(requirements) ? requirements.filter((r: string) => r.trim()) : [];
        if (qualifications !== undefined) opening.qualifications = qualifications?.trim();
        if (applicationDeadline !== undefined) opening.applicationDeadline = applicationDeadline ? new Date(applicationDeadline) : undefined;

        await opening.save();

        await logAction(
            req,
            'PARTNER_JOB_OPENING_UPDATE',
            `Updated job opening "${opening.title}"`,
            { targetId: opening._id.toString(), targetType: 'JobOpening' }
        );

        res.json({ message: 'Job opening updated.', opening });
    } catch (err: any) {
        res.status(500).json({ message: 'Error updating job opening.', error: err.message });
    }
};

// ─── DELETE /api/v1/partners/job-openings/:id ─────────────────────────────────
export const deleteJobOpening = async (req: Request, res: Response) => {
    try {
        const org = await getPartnerOrg(req, res);
        if (!org) return;

        const opening = await JobOpening.findOne({
            _id: req.params.id,
            partnerOrgId: org._id,
        });

        if (!opening) {
            res.status(404).json({ message: 'Job opening not found.' });
            return;
        }
        if (opening.status !== 'pending_review') {
            res.status(409).json({ message: 'Only openings that are pending review can be withdrawn.' });
            return;
        }

        await opening.deleteOne();

        await logAction(
            req,
            'PARTNER_JOB_OPENING_DELETE',
            `Withdrew job opening "${opening.title}"`,
            { targetId: (opening._id as Types.ObjectId).toString(), targetType: 'JobOpening' }
        );

        res.json({ message: 'Job opening withdrawn.' });
    } catch (err: any) {
        res.status(500).json({ message: 'Error withdrawing job opening.', error: err.message });
    }
};

// ─── GET /api/v1/partners/job-openings/:id/applications ───────────────────────
export const getJobOpeningApplications = async (req: Request, res: Response) => {
    try {
        const org = await getPartnerOrg(req, res);
        if (!org) return;

        const opening = await JobOpening.findOne({
            _id: req.params.id,
            partnerOrgId: org._id,
        });

        if (!opening) {
            res.status(404).json({ message: 'Job opening not found.' });
            return;
        }

        const applications = await JobApplication.find({ jobOpeningId: opening._id })
            .sort({ submittedAt: -1 })
            .lean();

        // Enrich with user info
        const userIds = applications.map(a => a.userId);
        const users = await User.find({ _id: { $in: userIds } })
            .select('fullName avatarUrl email phone country')
            .lean();
        const userMap = new Map(users.map(u => [(u as any)._id.toString(), u]));

        // Get programme profile from Application model
        const appRecords = await Application.find({ userId: { $in: userIds } })
            .select('userId programInterest skills motivation academicInfo cvUrl')
            .lean();
        const appRecordMap = new Map(appRecords.map(a => [a.userId.toString(), a]));

        const enriched = applications.map(app => {
            const user = userMap.get(app.userId.toString()) as any;
            const appRecord = appRecordMap.get(app.userId.toString()) as any;
            const isContactVisible = ['shortlisted', 'interview_scheduled'].includes(app.status);
            return {
                ...app,
                status: app.hiringOutcome?.status === 'hire_confirmed' ? 'hired' : app.status,
                applicant: {
                    fullName: user?.fullName,
                    avatarUrl: user?.avatarUrl,
                    country: user?.country,
                    email: isContactVisible ? user?.email : undefined,
                    phone: isContactVisible ? user?.phone : undefined,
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

        res.json({ applications: enriched, total: enriched.length });
    } catch (err: any) {
        res.status(500).json({ message: 'Error loading applications.', error: err.message });
    }
};

// ─── GET /api/v1/partners/job-openings/:id/applications/:appId ────────────────
export const getJobApplicationById = async (req: Request, res: Response) => {
    try {
        const org = await getPartnerOrg(req, res);
        if (!org) return;

        const opening = await JobOpening.findOne({
            _id: req.params.id,
            partnerOrgId: org._id,
        });
        if (!opening) {
            res.status(404).json({ message: 'Job opening not found.' });
            return;
        }

        const application = await JobApplication.findOne({
            _id: req.params.appId,
            jobOpeningId: opening._id,
        }).lean();

        if (!application) {
            res.status(404).json({ message: 'Application not found.' });
            return;
        }

        const user = await User.findById(application.userId)
            .select('fullName avatarUrl email phone country')
            .lean() as any;

        const appRecord = await Application.findOne({ userId: application.userId })
            .select('programInterest skills motivation academicInfo cvUrl')
            .lean();

        const isContactVisible = ['shortlisted', 'interview_scheduled'].includes(application.status);

        res.json({
            ...application,
            status: application.hiringOutcome?.status === 'hire_confirmed' ? 'hired' : application.status,
            applicant: {
                fullName: user?.fullName,
                avatarUrl: user?.avatarUrl,
                country: user?.country,
                email: isContactVisible ? user?.email : undefined,
                phone: isContactVisible ? user?.phone : undefined,
            },
            profile: {
                programInterest: appRecord?.programInterest,
                skills: appRecord?.skills,
                academic: appRecord?.academicInfo,
                programCvUrl: appRecord?.cvUrl,
            },
        });
    } catch (err: any) {
        res.status(500).json({ message: 'Error loading application.', error: err.message });
    }
};

// ─── PATCH /api/v1/partners/job-openings/:id/applications/:appId/review ───────
export const reviewJobApplication = async (req: Request, res: Response) => {
    try {
        const org = await getPartnerOrg(req, res);
        if (!org) return;

        const opening = await JobOpening.findOne({
            _id: req.params.id,
            partnerOrgId: org._id,
        });
        if (!opening) {
            res.status(404).json({ message: 'Job opening not found.' });
            return;
        }

        const { action, partnerNotes } = req.body;
        if (!action || !['shortlisted', 'not_selected'].includes(action)) {
            res.status(400).json({ message: 'Action must be "shortlisted" or "not_selected".' });
            return;
        }

        const application = await JobApplication.findOne({
            _id: req.params.appId,
            jobOpeningId: opening._id,
        });
        if (!application) {
            res.status(404).json({ message: 'Application not found.' });
            return;
        }

        application.status = action;
        application.reviewedAt = new Date();
        if (partnerNotes !== undefined) application.partnerNotes = partnerNotes;
        await application.save();

        const user = await User.findById(application.userId).select('fullName').lean();

        if (action === 'not_selected') {
            notificationEmitter.emit('jobApplication.reviewed', {
                userId: application.userId.toString(),
                jobTitle: opening.title,
                partnerOrgName: org.name,
            });
        }

        await logAction(
            req,
            'PARTNER_JOB_APPLICATION_REVIEW',
            `${action === 'shortlisted' ? 'Shortlisted' : 'Rejected'} applicant "${(user as any)?.fullName || 'Participant'}" for "${opening.title}"`,
            { targetId: application._id.toString(), targetType: 'JobApplication' }
        );

        res.json({ message: `Applicant ${action === 'shortlisted' ? 'shortlisted' : 'not selected'}.`, application });
    } catch (err: any) {
        res.status(500).json({ message: 'Error reviewing application.', error: err.message });
    }
};

// ─── PATCH /api/v1/partners/job-openings/:id/applications/:appId/interview ────
export const scheduleJobInterview = async (req: Request, res: Response) => {
    try {
        const org = await getPartnerOrg(req, res);
        if (!org) return;

        const opening = await JobOpening.findOne({
            _id: req.params.id,
            partnerOrgId: org._id,
        });
        if (!opening) {
            res.status(404).json({ message: 'Job opening not found.' });
            return;
        }

        const { interviewScheduledAt, interviewFormat, interviewLink, interviewLocation } = req.body;
        if (!interviewScheduledAt || !interviewFormat) {
            res.status(400).json({ message: 'Interview date and format are required.' });
            return;
        }
        if (!['Video', 'Call', 'In-person'].includes(interviewFormat)) {
            res.status(400).json({ message: 'Interview format must be Video, Call, or In-person.' });
            return;
        }

        const application = await JobApplication.findOne({
            _id: req.params.appId,
            jobOpeningId: opening._id,
        });
        if (!application) {
            res.status(404).json({ message: 'Application not found.' });
            return;
        }

        const isReschedule = !!application.interviewScheduledAt;

        const scheduledAt = parseProgrammeDate(interviewScheduledAt);
        if (!scheduledAt) {
            res.status(400).json({ message: 'Enter a valid interview date and time.' });
            return;
        }
        application.interviewScheduledAt = scheduledAt;
        application.interviewFormat = interviewFormat;
        application.interviewLink = interviewLink ? String(interviewLink).trim() : undefined;
        application.interviewLocation = interviewLocation ? String(interviewLocation).trim() : undefined;
        application.status = 'interview_scheduled';
        application.reminder24hSent = false;
        application.reminder1hSent = false;
        await application.save();

        const user = await User.findById(application.userId).select('fullName email timezone').lean();
        const formattedDate = formatInterviewDate(scheduledAt);

        notificationEmitter.emit('jobApplication.interview_scheduled', {
            opsEmail: env.OPS_EMAIL || env.EMAIL_REPLY_TO,
            userId: application.userId.toString(),
            userEmail: (user as any)?.email,
            userName: (user as any)?.fullName || 'Participant',
            jobTitle: opening.title,
            partnerOrgName: org.name,
            interviewDate: formattedDate,
            format: interviewFormat,
            interviewLink: application.interviewLink,
            interviewLocation: application.interviewLocation,
            isReschedule,
        });

        await logAction(
            req,
            isReschedule ? 'PARTNER_JOB_INTERVIEW_RESCHEDULE' : 'PARTNER_JOB_INTERVIEW_SCHEDULE',
            `${isReschedule ? 'Rescheduled' : 'Scheduled'} ${interviewFormat} interview with "${(user as any)?.fullName || 'Participant'}" for "${opening.title}" on ${formattedDate}`,
            { targetId: application._id.toString(), targetType: 'JobApplication' }
        );

        res.json({ message: 'Interview scheduled.', application });
    } catch (err: any) {
        res.status(500).json({ message: 'Error scheduling interview.', error: err.message });
    }
};

// ─── GET /api/v1/partner/tasks ─────────────────────────────────────────────
export const getPartnerTasks = async (req: Request, res: Response) => {
    try {
        const org = await getPartnerOrg(req, res);
        if (!org) return;

        // 1. Fetch partner's openings
        const openings = await JobOpening.find({ partnerOrgId: org._id }).select('_id title department').lean();
        const openingIds = openings.map((o) => o._id);
        const openingMap = new Map<string, any>(openings.map((o) => [o._id.toString(), o]));

        // 2. Fetch Job Applications with scheduled interviews pending outcome
        const jobApps = await JobApplication.find({
            jobOpeningId: { $in: openingIds },
            status: 'interview_scheduled',
            'hiringOutcome.status': { $ne: 'hire_confirmed' },
            interviewScheduledAt: { $exists: true, $ne: null },
        })
            .populate('userId', 'fullName email phone avatarUrl')
            .sort({ interviewScheduledAt: 1 })
            .lean();

        // 3. Fetch Placements in 'interviewing' status pending outcome
        const placements = await Placement.find({
            partnerOrgId: org._id,
            status: 'interviewing',
            'hiringOutcome.status': { $ne: 'hire_confirmed' },
            interviewScheduledAt: { $exists: true, $ne: null },
            partnerOutcome: { $exists: false },
        })
            .populate('userId', 'fullName email phone avatarUrl')
            .sort({ interviewScheduledAt: 1 })
            .lean();

        // 4. Fetch count of new job applications awaiting review
        const pendingReviewCount = await JobApplication.countDocuments({
            jobOpeningId: { $in: openingIds },
            status: 'submitted',
        });

        // 5. Normalize interviews list
        const now = new Date();
        const interviews = [
            ...jobApps.map((app: any) => {
                const op = openingMap.get(app.jobOpeningId?.toString()) || {};
                const u = app.userId || {};
                const scheduledTime = new Date(app.interviewScheduledAt);
                const estimatedEndTime = new Date(scheduledTime.getTime() + 45 * 60 * 1000);
                return {
                    id: app._id.toString(),
                    type: 'job_application' as const,
                    sourceId: app.jobOpeningId?.toString() || '',
                    candidateName: u.fullName || 'Candidate',
                    candidateEmail: u.email || '',
                    candidatePhone: u.phone || '',
                    candidateAvatar: u.avatarUrl || null,
                    role: op.title || 'Job Opening',
                    department: op.department || '',
                    interviewDate: scheduledTime.toISOString(),
                    interviewFormat: app.interviewFormat || 'Video',
                    interviewLink: app.interviewLink || '',
                    interviewLocation: app.interviewLocation || '',
                    partnerNotes: app.partnerNotes || '',
                    isOverdue: estimatedEndTime < now,
                };
            }),
            ...placements.map((p: any) => {
                const u = p.userId || {};
                const scheduledTime = new Date(p.interviewScheduledAt);
                const estimatedEndTime = new Date(scheduledTime.getTime() + 45 * 60 * 1000);
                return {
                    id: p._id.toString(),
                    type: 'placement' as const,
                    sourceId: p._id.toString(),
                    candidateName: u.fullName || 'Candidate',
                    candidateEmail: u.email || '',
                    candidatePhone: u.phone || '',
                    candidateAvatar: u.avatarUrl || null,
                    role: p.role || 'Placement Candidate',
                    department: p.workType || '',
                    interviewDate: scheduledTime.toISOString(),
                    interviewFormat: p.interviewFormat || 'Video',
                    interviewLink: p.interviewLink || '',
                    interviewLocation: p.interviewLocation || '',
                    partnerNotes: p.partnerNotes || '',
                    isOverdue: estimatedEndTime < now,
                };
            }),
        ].sort((a, b) => new Date(a.interviewDate).getTime() - new Date(b.interviewDate).getTime());

        res.json({
            tasks: {
                interviews,
                pendingInterviewsCount: interviews.length,
                pendingReviewCount,
            },
        });
    } catch (err: any) {
        res.status(500).json({ message: 'Error retrieving partner tasks.', error: err.message });
    }
};

// ─── PATCH /api/v1/partners/job-openings/:id/applications/:appId/outcome ─────
export const logJobInterviewOutcome = async (req: Request, res: Response) => {
    try {
        const org = await getPartnerOrg(req, res);
        if (!org) return;

        const { outcome, partnerNotes } = req.body;
        // outcome: 'offer_extended' | 'not_selected' | 'completed'
        if (!outcome || !['offer_extended', 'not_selected', 'completed'].includes(outcome)) {
            res.status(400).json({ message: 'Valid outcome is required: offer_extended, not_selected, or completed.' });
            return;
        }

        const opening = await JobOpening.findOne({ _id: req.params.id, partnerOrgId: org._id });
        if (!opening) {
            res.status(404).json({ message: 'Job opening not found.' });
            return;
        }

        const application = await JobApplication.findOne({ _id: req.params.appId, jobOpeningId: opening._id });
        if (!application) {
            res.status(404).json({ message: 'Application not found.' });
            return;
        }

        application.interviewCompletedAt = new Date();
        if (partnerNotes !== undefined) application.partnerNotes = partnerNotes;

        if (outcome === 'offer_extended') {
            application.status = 'offered';
            application.partnerOutcome = 'offer_extended';
            application.hiringOutcome = {
                status: 'hire_confirmed',
                note: `Partner offer extended for ${opening.title}.`,
                recordedBy: new Types.ObjectId(req.user!.id),
                recordedAt: new Date(),
            };
        } else if (outcome === 'not_selected') {
            application.status = 'not_selected';
            application.partnerOutcome = 'not_selected';
            application.hiringOutcome = undefined;
        } else {
            application.status = 'interview_completed';
        }

        await application.save();

        const user = await User.findById(application.userId).select('fullName email').lean();

        notificationEmitter.emit('jobApplication.outcome_logged', {
            opsEmail: env.OPS_EMAIL || env.EMAIL_REPLY_TO,
            orgName: org.name,
            jobTitle: opening.title,
            userId: application.userId.toString(),
            userEmail: (user as any)?.email,
            userName: (user as any)?.fullName || 'Participant',
            outcome,
        });

        await logAction(
            req,
            'PARTNER_JOB_INTERVIEW_OUTCOME',
            `Recorded interview outcome "${outcome}" for "${(user as any)?.fullName || 'Participant'}" (${opening.title})`,
            { targetId: application._id.toString(), targetType: 'JobApplication' }
        );

        res.json({ message: 'Interview outcome recorded.', application });
    } catch (err: any) {
        res.status(500).json({ message: 'Error recording interview outcome.', error: err.message });
    }
};

// ─── PATCH /api/v1/partners/job-openings/:id/close ────────────────────────────
/**
 * Allows a partner to close one of their own job openings.
 * - Sets status to 'closed' and stamps closedAt.
 * - Marks all applicants still in an active (non-terminal) state as 'not_selected'.
 * - Fires the 'jobOpening.closed' event, which emails affected applicants who
 *   were not shortlisted and alerts admins and applicants in-app.
 */
export const closeJobOpening = async (req: Request, res: Response) => {
    try {
        const org = await getPartnerOrg(req, res);
        if (!org) return;

        const opening = await JobOpening.findOne({
            _id: req.params.id,
            partnerOrgId: org._id,
        });

        if (!opening) {
            res.status(404).json({ message: 'Job opening not found.' });
            return;
        }

        if (opening.status === 'closed') {
            res.status(400).json({ message: 'This job opening is already closed.' });
            return;
        }

        // ── 1. Close the opening ───────────────────────────────────────────────
        opening.status = 'closed';
        opening.closedAt = new Date();
        await opening.save();

        // ── 2. Identify applicants who are still in-flight (not yet terminal) ─
        const activeStatuses: JobApplicationStatus[] = ['submitted', 'under_review', 'shortlisted', 'interview_scheduled', 'interview_completed'];
        const affectedApps = await JobApplication.find({
            jobOpeningId: opening._id,
            status: { $in: activeStatuses },
        });

        // Mark them all as not_selected
        const affectedIds = affectedApps.map(a => a._id);
        await JobApplication.updateMany(
            { _id: { $in: affectedIds } },
            { $set: { status: 'not_selected', partnerOutcome: 'not_selected' } }
        );

        // ── 3. Collect emails for the closure notification ─────────────────────
        const userIds = affectedApps.map(a => a.userId);
        const users = await User.find({ _id: { $in: userIds } })
            .select('_id fullName email')
            .lean();

        const applicants = users.map(u => ({
            userId: (u as any)._id.toString(),
            fullName: (u as any).fullName || 'Participant',
            email: (u as any).email,
        }));
        const shortlistedUserIds = new Set(affectedApps
            .filter(application => application.status === 'shortlisted')
            .map(application => application.userId.toString()));
        const emailApplicants = applicants.filter(applicant => !shortlistedUserIds.has(applicant.userId));

        // ── 4. Emit closure event ──────────────────────────────────────────────
        notificationEmitter.emit('jobOpening.closed', {
            openingId: opening._id.toString(),
            title: opening.title,
            orgName: org.name,
            partnerOrgId: org._id.toString(),
            applicants,
            emailApplicants,
            opsEmail: env.OPS_EMAIL || env.EMAIL_REPLY_TO,
        });

        await logAction(
            req,
            'PARTNER_JOB_OPENING_CLOSE',
            `Closed job opening "${opening.title}" — ${applicants.length} applicant(s) notified.`,
            { targetId: opening._id.toString(), targetType: 'JobOpening' }
        );

        res.json({ message: 'Job opening closed successfully.', opening, notified: applicants.length });
    } catch (err: any) {
        res.status(500).json({ message: 'Error closing job opening.', error: err.message });
    }
};

// ─── GET /api/v1/partners/unsubscribe?token= (PUBLIC) ─────────────────────────
/**
 * One-click email unsubscribe handler.
 * Linked from the footer of all partner notification emails.
 * No authentication required — the HMAC-signed token is the credential.
 */
export const unsubscribeFromEmails = async (req: Request, res: Response) => {
    const rawToken = req.query.token ?? req.body?.token;
    const token = typeof rawToken === 'string' ? rawToken : '';
    const wantsJson = req.query.format === 'json' || req.headers.accept?.includes('application/json');

    const respond = (success: boolean, alreadyOff = false) => {
        if (wantsJson) {
            return res.status(success ? 200 : 400).json({
                success,
                alreadyUnsubscribed: alreadyOff,
                message: success
                    ? alreadyOff
                        ? 'Email notifications were already disabled for your organisation.'
                        : 'Email notifications disabled successfully.'
                    : 'The unsubscribe link is invalid or has expired.',
            });
        }

        const title = success
            ? alreadyOff ? 'Already Unsubscribed' : 'Unsubscribed Successfully'
            : 'Invalid Link';
        const icon = success ? (alreadyOff ? '☑️' : '✅') : '❌';
        const heading = success
            ? alreadyOff ? 'You are already unsubscribed' : 'You have been unsubscribed'
            : 'This link is invalid or has expired';
        const body = success
            ? `Email notifications for your organisation have been turned off. You will still receive all in-app alerts on your partner portal. <br><br>You can re-enable email notifications at any time from <strong>Settings → Notification Preferences</strong> in your partner portal.`
            : `The unsubscribe link could not be verified. Please use the <strong>Settings → Notification Preferences</strong> page in your partner portal to manage email preferences.`;

        res.set('Content-Type', 'text/html').send(`<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${title} — IFIP</title>
  <style>
    body { margin: 0; font-family: Arial, sans-serif; background: #f8f9fa; display: flex; align-items: center; justify-content: center; min-height: 100vh; }
    .card { background: #fff; border: 1px solid #e7e2d8; border-radius: 10px; max-width: 480px; width: 90%; padding: 40px 32px; text-align: center; box-shadow: 0 2px 12px rgba(0,0,0,0.06); }
    .icon { font-size: 48px; margin-bottom: 16px; }
    h1 { font-size: 22px; font-weight: 700; color: #0f172a; margin: 0 0 14px 0; }
    p { font-size: 14px; color: #475569; line-height: 1.7; margin: 0 0 24px 0; }
    a.btn { display: inline-block; background: #000666; color: #fff; text-decoration: none; padding: 11px 28px; border-radius: 6px; font-size: 14px; font-weight: bold; }
    .footer { margin-top: 28px; font-size: 11px; color: #94a3b8; }
  </style>
</head>
<body>
  <div class="card">
    <div class="icon">${icon}</div>
    <h1>${heading}</h1>
    <p>${body}</p>
    <a class="btn" href="${env.CLIENT_URL}/partner-portal/settings">Go to Settings</a>
    <div class="footer">Islamic Finance Internship Program &copy; ${new Date().getFullYear()}</div>
  </div>
</body>
</html>`);
    };

    if (!token) {
        return respond(false);
    }

    const orgId = verifyPartnerUnsubscribeToken(token);
    if (!orgId) {
        return respond(false);
    }

    try {
        const org = await PartnerOrganization.findById(orgId);
        if (!org) return respond(false);

        if (org.emailNotificationsEnabled === false) {
            return respond(true, true); // already unsubscribed
        }

        org.emailNotificationsEnabled = false;
        await org.save();

        console.log(`[Unsubscribe] Partner org "${org.name}" (${orgId}) unsubscribed via email link.`);
        return respond(true);
    } catch (err: any) {
        console.error('[Unsubscribe] Error:', err.message);
        return respond(false);
    }
};
