import type { Request, Response } from 'express';
import mongoose, { Types } from 'mongoose';
import { Applicant } from '../models/Applicants.js';
import { generateOtp } from '../services/otpServices.js';
import { storeApplicantOtp, hasApplicantOtp, clearApplicantOtp } from '../services/applicantOtpStore.js';
import { generateResumeToken, hashToken } from '../services/tokenService.js';
import { notificationEmitter } from '../services/notificationBroadcast.js';
import { signApplicantSessionToken, signSetPasswordToken } from '../utils/jwt.js';
import { User } from '../models/User.js';
import { Application } from '../models/Application.js';
import { Payment } from '../models/Payments.js';
import { Cohort } from '../models/Cohort.js';
import { paymentReadySchema } from '../validators/applicantValidators.js';
import { env } from '../config/env.js';
import { CohortConfig } from '../models/CohortConfig.js';
import { logRawAction } from '../utils/auditLogger.js';
import { getActiveRegistrationCohort, checkCohortCapacity } from '../services/registrationAvailability.js';
import { RegistrationNotice } from '../models/RegistrationNotice.js';
import { MarketingSubscriber } from '../models/MarketingSubscriber.js';
import { createCurrentCohortDraft } from '../services/applicantCohorts.js';


export const getCohortStatus = async (req: Request, res: Response) => {
    try {
        const count = await Application.countDocuments({ status: { $ne: 'withdrawn' } });
        let cap = Number(env.COHORT_CAP || 100);
        const config = await CohortConfig.findOne();
        if (config && config.cohortCap !== undefined) {
            cap = config.cohortCap;
        }
        res.json({ count, cap, full: count >= cap });
    } catch {
        res.status(500).json({ message: 'Failed to fetch cohort status.' });
    }
};

export const startApplication = async (req: Request, res: Response) => {
    const rawEmail = req.body.email || '';
    const email = rawEmail.trim().toLowerCase();
    const requestId = res.getHeader('X-Request-Id');

    console.info(JSON.stringify({ event: 'otp_request_initiated', requestId, email }));
    await logRawAction({
        userId: '000000000000000000000000',
        userEmail: email,
        userRole: 'applicant',
        action: 'OTP_REQUEST_INITIATED',
        description: 'Verification code requested; delivery not yet confirmed.',
        ipAddress: req.ip,
        userAgent: req.headers['user-agent'],
    });

    // A saved applicant may regain access by email even after intake closes.
    // Checkout still validates the current cohort and its remaining capacity.
    try {
        const existingUser = await User.findOne({ email });
        if (existingUser) {
            if (existingUser.role !== 'participant') {
                res.status(400).json({
                    code: 'EMAIL_ALREADY_REGISTERED',
                    message: 'This email is already registered. Please log in to your account.',
                });
                return;
            }

            const notice = await RegistrationNotice.findOne({ key: 'registration', expiresAt: { $gt: new Date() } });
            if (notice) {
                res.status(403).json({ code: 'REGISTRATION_PAUSED', message: notice.message });
                return;
            }

            const cohort = await getActiveRegistrationCohort();
            if (!cohort) {
                res.status(403).json({ code: 'REGISTRATION_CLOSED', message: 'Registration is currently closed. Join the waitlist for updates.' });
                return;
            }
            const { isFull } = await checkCohortCapacity(cohort._id);
            if (isFull) {
                res.status(403).json({ code: 'COHORT_FULL', message: cohort.name + ' is now full. Please join the waitlist.' });
                return;
            }

            const priorEnrollment = await Application.exists({
                userId: existingUser._id,
                cohortId: { $exists: true, $ne: cohort._id },
                status: { $ne: 'withdrawn' },
            });
            if (!priorEnrollment) {
                res.status(400).json({ code: 'EMAIL_ALREADY_REGISTERED', message: 'This email is already registered. Please log in to your dashboard.' });
                return;
            }
            const currentEnrollment = await Application.exists({
                userId: existingUser._id,
                cohortId: cohort._id,
                status: { $ne: 'withdrawn' },
            });
            if (currentEnrollment) {
                res.status(409).json({ code: 'APPLICATION_ALREADY_EXISTS', message: 'You already have an application for this cohort. Sign in to check its status.' });
                return;
            }
        }
        const activeCohort = await getActiveRegistrationCohort();
        const existingApplicant = activeCohort
            ? await Applicant.findOne({ email, cohortId: activeCohort._id })
            : await Applicant.findOne({ email }).sort({ updatedAt: -1 });
        if (!existingApplicant) {
            const notice = await RegistrationNotice.findOne({ key: 'registration', expiresAt: { $gt: new Date() } });
            if (notice) {
                res.status(403).json({ code: 'REGISTRATION_PAUSED', message: notice.message });
                return;
            }
            const cohort = await getActiveRegistrationCohort();
            if (!cohort) {
                res.status(403).json({
                    code: 'REGISTRATION_CLOSED',
                    message: 'Registration is currently closed. Join the waitlist for updates.',
                });
                return;
            }
            const { isFull } = await checkCohortCapacity(cohort._id);
            if (isFull) {
                res.status(403).json({
                    code: 'COHORT_FULL',
                    message: cohort.name + ' is now full. Please join the waitlist.',
                });
                return;
            }
        }
    } catch {
        res.status(503).json({
            message: 'Unable to start your application right now. Try sending the code again in a moment.',
        });
        return;
    }

    // Rate enforcement is handled upstream by otpIpLimiter + otpEmailLimiter middleware.
    // Controller is pure business logic from here.

    const { code, hash } = generateOtp();
    const otpExpiryMinutes = Number(env.OTP_EXPIRY_MINUTES || 10);

    // Store OTP hash in Redis — if this fails, we must NOT tell the user the code was sent
    try {
        await storeApplicantOtp(email, hash, otpExpiryMinutes * 60);
        console.info(JSON.stringify({ event: 'otp_redis_stored', requestId, email, expiresInSeconds: otpExpiryMinutes * 60 }));
    } catch (redisErr: any) {
        console.error(JSON.stringify({ event: 'otp_redis_store_failed', requestId, email, reason: redisErr?.message ?? String(redisErr) }));
        res.status(503).json({ message: 'Verification service temporarily unavailable. Please try again in a moment.' });
        return;
    }

    let providerMessageId: string | undefined;
    try {
        const providerResult = await new Promise<{ messageId?: string; status?: string }>((resolve, reject) => {
            const handled = notificationEmitter.emit('otp.requested', {
                email, otp: code, requestId,
                completed: (error?: unknown, messageId?: string, status?: string) =>
                    error ? reject(error) : resolve({ messageId, status }),
            });
            if (!handled) reject(new Error('OTP delivery handler unavailable'));
        });
        providerMessageId = providerResult.messageId;
        if (providerResult.status === 'suppressed' || providerResult.status === 'failed') {
            await logRawAction({
                userId: '000000000000000000000000', userEmail: email, userRole: 'applicant',
                action: providerResult.status === 'suppressed' ? 'OTP_EMAIL_SUPPRESSED' : 'OTP_EMAIL_FAILED',
                description: `Outbox message ${providerMessageId ?? 'unknown'}: ${providerResult.status}`,
                ipAddress: req.ip, userAgent: req.headers['user-agent'],
            });
            throw new Error(`OTP email ${providerResult.status}`);
        }
        console.info(JSON.stringify({ event: 'otp_email_queued', requestId, email, providerMessageId }));
    } catch {
        console.error(JSON.stringify({ event: 'otp_email_queue_failed', requestId, email }));
        res.status(502).json({ message: 'We could not send your verification code. Please try again later or contact IFIP support.' });
        return;
    }

    // Audit — APPLICATION_START (fire-and-forget)
    // req.ip is now the real client IP thanks to app.set('trust proxy', 1)
    const SYSTEM_USER_ID = '000000000000000000000000';
    logRawAction({
        userId: SYSTEM_USER_ID,
        userEmail: email,
        userRole: 'applicant',
        action: 'APPLICATION_START',
        description: `Verification email queued for "${email}"${providerMessageId ? ` (Outbox message ${providerMessageId})` : ''}`,
        ipAddress: req.ip,
        userAgent: req.headers['user-agent'],
    });

    res.json({ message: 'Verification code sent. Please check your email.' });
};

export const verifyApplicantOtp = async (req: Request, res: Response) => {
    const rawEmail = req.body.email || '';
    const email = rawEmail.trim().toLowerCase();
    const { otp, marketingConsent = false } = req.body;

    const otpStatus = await hasApplicantOtp(email, otp);
    if (otpStatus === 'expired') {
        res.status(400).json({ message: 'No verification pending or code expired. Please request a new one.' });
        return;
    }

    if (otpStatus !== 'valid') {
        res.status(400).json({ message: 'Incorrect verification code.' });
        return;
    }

    const existingUser = await User.findOne({ email });
    if (existingUser) {
        if (existingUser.role !== 'participant') {
            res.status(400).json({ code: 'EMAIL_ALREADY_REGISTERED', message: 'This email is already registered. Please log in to your account.' });
            return;
        }
        const notice = await RegistrationNotice.findOne({ key: 'registration', expiresAt: { $gt: new Date() } });
        if (notice) {
            res.status(403).json({ code: 'REGISTRATION_PAUSED', message: notice.message });
            return;
        }
        const cohort = await getActiveRegistrationCohort();
        if (!cohort) {
            res.status(403).json({ code: 'REGISTRATION_CLOSED', message: 'Registration is currently closed. Join the waitlist for updates.' });
            return;
        }
        const [priorEnrollment, currentEnrollment, capacity] = await Promise.all([
            Application.exists({ userId: existingUser._id, cohortId: { $exists: true, $ne: cohort._id }, status: { $ne: 'withdrawn' } }),
            Application.exists({ userId: existingUser._id, cohortId: cohort._id, status: { $ne: 'withdrawn' } }),
            checkCohortCapacity(cohort._id),
        ]);
        if (!priorEnrollment) {
            res.status(400).json({ code: 'EMAIL_ALREADY_REGISTERED', message: 'This email is already registered. Please log in to your dashboard.' });
            return;
        }
        if (currentEnrollment) {
            res.status(409).json({ code: 'APPLICATION_ALREADY_EXISTS', message: 'You already have an application for this cohort. Sign in to check its status.' });
            return;
        }
        if (capacity.isFull) {
            res.status(403).json({ code: 'COHORT_FULL', message: cohort.name + ' is now full. Please join the waitlist.' });
            return;
        }
    }

    // Create or update Applicant document in MongoDB upon verification
    const activeCohort = await getActiveRegistrationCohort();
    let applicant = activeCohort
        ? await Applicant.findOne({ email, cohortId: activeCohort._id })
        : await Applicant.findOne({ email }).sort({ updatedAt: -1 });
    if (!applicant) {
        const priorDraft = activeCohort ? await Applicant.findOne({ email }).sort({ updatedAt: -1 }) : null;
        applicant = priorDraft && activeCohort
            ? await createCurrentCohortDraft(priorDraft, activeCohort._id as Types.ObjectId, false)
            : new Applicant({
            email,
            emailVerified: true,
            cohortId: activeCohort?._id,
            ...(existingUser ? {
                fullName: existingUser.fullName,
                phone: existingUser.phone,
                dob: existingUser.dob,
                gender: existingUser.gender,
                country: existingUser.country,
                stateCity: existingUser.stateCity,
            } : {}),
        });
    } else {
        applicant.emailVerified = true;
    }
    // Save the optional choice only after email ownership has been verified.
    const priorMarketingPreference = await MarketingSubscriber.findOne({ email }).select('status changedAt campaignOnlyFor');
    applicant.marketingConsent = marketingConsent === true || (priorMarketingPreference?.status === 'subscribed' && !priorMarketingPreference.campaignOnlyFor?.length);
    applicant.marketingConsentAt = marketingConsent === true ? new Date() : priorMarketingPreference?.changedAt ?? new Date();
    if (marketingConsent || !priorMarketingPreference || priorMarketingPreference.status === 'unknown') {
        await MarketingSubscriber.findOneAndUpdate({ email }, {
            $set: { status: marketingConsent ? 'subscribed' : 'declined', source: 'registration', ...(marketingConsent ? { consentSource: 'registration', consentDate: applicant.marketingConsentAt } : {}), changedAt: applicant.marketingConsentAt },
        }, { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true });
    }

    const { raw: resumeTokenRaw, hash: resumeTokenHash } = generateResumeToken();
    applicant.resumeTokenHash = resumeTokenHash;
    applicant.refreshExpiry();
    await applicant.save();

    // Clean up OTP key in Redis
    await clearApplicantOtp(email);

    notificationEmitter.emit('applicant.resume', { email, token: resumeTokenRaw, isPaid: applicant.isPaid });

    const sessionToken = signApplicantSessionToken(applicant.id);

    // Audit — OTP_VERIFIED (fire-and-forget)
    const rawIpV = req.headers['x-forwarded-for'] || req.socket.remoteAddress || req.ip;
    const ipAddressV = Array.isArray(rawIpV) ? rawIpV[0] : (typeof rawIpV === 'string' ? rawIpV.split(',')[0].trim() : undefined);
    logRawAction({
        userId: applicant.id,
        userEmail: applicant.email,
        userRole: 'applicant',
        action: 'OTP_VERIFIED',
        description: `Email OTP verified for "${applicant.email}" — application session started`,
        ipAddress: ipAddressV,
        userAgent: req.headers['user-agent'],
        targetId: applicant.id,
        targetType: 'Applicant',
    });

    res.json({ sessionToken, applicant });
};

async function registrationContext(applicant: { cohortId?: Types.ObjectId; isPaid?: boolean; transferHoldUntil?: Date }) {
    if (applicant.isPaid || applicant.transferHoldUntil) return undefined;
    const active = await getActiveRegistrationCohort();
    if (!active || String(applicant.cohortId ?? '') === String(active._id)) return undefined;
    return { previousCohort: true, currentCohortName: active.name };
}

export const resumeApplication = async (req: Request, res: Response) => {
    const { token } = req.body;
    const tokenHash = hashToken(token);

    const applicant = await Applicant.findOne({ resumeTokenHash: tokenHash });
    if (!applicant) {
        res.status(404).json({ message: 'This resume link is invalid or has expired.' });
        return;
    }

    applicant.refreshExpiry();
    await applicant.save();

    const sessionToken = signApplicantSessionToken(applicant.id);
    res.json({ sessionToken, applicant, registrationContext: await registrationContext(applicant) });
};

export const getMyApplicant = async (req: Request, res: Response) => {
    const applicant = await Applicant.findById(req.applicant!.id);
    if (!applicant) {
        res.status(404).json({ message: 'Session expired — please resume via your email link.' });
        return;
    }
    res.json({ ...applicant.toObject(), registrationContext: await registrationContext(applicant) });
};

export const updateMyApplicant = async (req: Request, res: Response) => {
    const applicant = await Applicant.findById(req.applicant!.id);
    if (!applicant) {
        res.status(404).json({ message: 'Session expired — please resume via your email link.' });
        return;
    }

    // --- Strict field whitelist (mass-assignment protection) ---
    // Only form-step fields may be written via this endpoint.
    // System-controlled fields (isPaid, cohortId, checkoutStartedAt, expiresAt,
    // emailVerified, resumeTokenHash, email) are never
    // accepted from the request body — any attempt to send them is silently ignored.
    const ALLOWED_FIELDS = [
        'fullName', 'phone', 'dob', 'gender', 'country', 'stateCity',
        'academicInfo', 'programInterest', 'skills', 'motivation',
        'linkedinUrl', 'portfolioUrl', 'leadSource',
        'levyAcknowledged', 'declaration', 'currentStep',
    ] as const;

    for (const field of ALLOWED_FIELDS) {
        if (req.body[field] !== undefined) {
            (applicant as any)[field] = req.body[field];
        }
    }

    applicant.refreshExpiry();
    await applicant.save();
    if (applicant.fullName) {
        await MarketingSubscriber.updateOne(
            { email: applicant.email, status: 'subscribed', $or: [{ name: { $exists: false } }, { name: '' }] },
            { $set: { name: applicant.fullName } },
        );
    }

    res.json(applicant);
};

export const executeApplicationSubmission = async (
    applicantId: Types.ObjectId | string,
    paymentSource: Types.ObjectId | string | ((session: mongoose.ClientSession) => Promise<Types.ObjectId>),
) => {
    const result = await mongoose.connection.transaction(async (session) => {
        const paymentId = typeof paymentSource === 'function' ? await paymentSource(session) : paymentSource;
        const payment = await Payment.findOne({ _id: paymentId, applicantId, status: 'success' }).session(session);
        if (!payment) throw new Error('Payment verification is required.');

        const existing = await Application.findOne({ paymentId }).session(session);
        if (existing) {
            const user = await User.findById(existing.userId).session(session).orFail();
            const draft = await Applicant.findById(applicantId).session(session);
            if (draft) {
                user.role = 'participant';
                await user.save({ session });
                await Applicant.deleteOne({ _id: draft._id }).session(session);
            }
            if (!payment.applicationId) {
                payment.applicationId = existing._id as Types.ObjectId;
                await payment.save({ session });
            }
            return { application: existing, user, applicant: null };
        }

        const applicant = await Applicant.findById(applicantId).session(session);
        if (!applicant) {
            throw new Error('Applicant not found.');
        }

        let user = await User.findOne({ email: applicant.email }).session(session);
        if (!user) {
            [user] = await User.create([{
                email: applicant.email,
                fullName: applicant.fullName,
                phone: applicant.phone,
                dob: applicant.dob,
                gender: applicant.gender,
                country: applicant.country,
                stateCity: applicant.stateCity
            }], { session });
        }
        if (applicant.cohortId && await Application.exists({ userId: user._id, cohortId: applicant.cohortId, status: { $ne: 'withdrawn' } }).session(session)) {
            throw new Error('An application already exists for this cohort.');
        }

        const [application] = await Application.create([{
            userId: user._id,
            paymentId: payment._id,
            fullName: applicant.fullName,
            phone: applicant.phone,
            dob: applicant.dob,
            gender: applicant.gender,
            country: applicant.country,
            stateCity: applicant.stateCity,
            academicInfo: applicant.academicInfo,
            programInterest: applicant.programInterest,
            skills: applicant.skills,
            motivation: applicant.motivation,
            cvUrl: applicant.cvUrl,
            linkedinUrl: applicant.linkedinUrl,
            portfolioUrl: applicant.portfolioUrl,
            leadSource: applicant.leadSource,
            levyAcknowledged: applicant.levyAcknowledged,
            declaration: applicant.declaration,
            cohortId: applicant.cohortId,
            status: 'active',
        }], { session });

        user.role = 'participant';
        await user.save({ session });

        payment.applicationId = application._id as any;
        if (!user.passwordHash) payment.setupEmail = { status: 'pending', attemptedAt: new Date() };
        await payment.save({ session });

        await Applicant.deleteOne({ _id: applicant._id }).session(session);
        return { application, user, applicant };
    });

    const { application, user, applicant } = result;
    const setPasswordToken = !user.passwordHash ? signSetPasswordToken(user.id, user.email) : undefined;
    if (applicant && setPasswordToken) {
        notificationEmitter.emit('application.submitted', { email: applicant.email, setPasswordToken, country: applicant.country, paymentId: application.paymentId });
    }
    if (applicant) {
        if (applicant.cohortId) {
            void Cohort.findById(applicant.cohortId).then((cohort) => {
                if (cohort) notificationEmitter.emit('cohort.assigned', { user, cohort, skipEmail: true });
            }).catch((error: unknown) => console.error('[Enrollment] Could not notify cohort assignment', error));
        }
        notificationEmitter.emit('application.enrolled', { user, application });
    }
    return { application, setPasswordToken };
};

export const submitApplication = async (req: Request, res: Response) => {
    const applicantId = req.applicant!.id;
    const applicant = await Applicant.findById(applicantId);
    if (!applicant) {
        const payment = await Payment.findOne({
            applicantId,
            status: 'success',
            applicationId: { $ne: null },
        });
        if (payment) {
            const { application, setPasswordToken } = await executeApplicationSubmission(applicantId, payment._id);
            res.json({ message: setPasswordToken ? 'Application submitted successfully. Please check your email to set your password.' : 'Application submitted successfully. Sign in to your account to continue.', application, setPasswordToken });
            return;
        }
        res.status(404).json({ message: 'Session expired — please resume via your email link.' });
        return;
    }

    const validation = paymentReadySchema.safeParse(applicant.toObject());
    if (!validation.success) {
        res.status(400).json({
            message: 'Application is incomplete. Please finish all sections before submitting.',
            errors: validation.error.flatten(),
        });
        return;
    }

    const payment = await Payment.findOne({ applicantId: applicant._id, status: 'success' });
    if (!payment) {
        res.status(402).json({
            message: 'Payment not found or is still pending verification. Please make the payment first.',
        });
        return;
    }

    try {
        const { application, setPasswordToken } = await executeApplicationSubmission(
            applicant._id,
            payment._id
        );

        // Audit — APPLICATION_SUBMIT (fire-and-forget)
        const rawIpS = req.headers['x-forwarded-for'] || req.socket.remoteAddress || req.ip;
        const ipAddressS = Array.isArray(rawIpS) ? rawIpS[0] : (typeof rawIpS === 'string' ? rawIpS.split(',')[0].trim() : undefined);
        logRawAction({
            userId: application.userId.toString(),
            userEmail: applicant.email,
            userRole: 'applicant',
            action: 'APPLICATION_SUBMIT',
            description: `Application submitted for "${applicant.email}" — payment confirmed, account created`,
            ipAddress: ipAddressS,
            userAgent: req.headers['user-agent'],
            targetId: application.id,
            targetType: 'Application',
        });

        res.json({
            message: setPasswordToken ? 'Application submitted successfully. Please check your email to set your password.' : 'Application submitted successfully. Sign in to your account to continue.',
            application,
            setPasswordToken
        });
    } catch (err: any) {
        res.status(500).json({ message: err.message || 'An error occurred during submission.' });
    }
};
