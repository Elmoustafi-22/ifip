import { EventEmitter } from 'events';
import { announcementPlainText } from '../utils/announcementMessage.js';
import { Types } from 'mongoose';
import { Notification } from '../models/Notification.js';
import { User } from '../models/User.js';
import { Application } from '../models/Application.js';
import { Applicant } from '../models/Applicants.js';
import { Payment } from '../models/Payments.js';
import { Module } from '../models/Module.js';
import type { ICohort } from '../models/Cohort.js';
import { Cohort } from '../models/Cohort.js';
import { JobApplication } from '../models/JobApplication.js';
import { Placement } from '../models/Placement.js';
import { checkThresholdAndSendDigest } from './jobApplicationDigestCron.js';
import {
    sendOtpEmail,
    sendResumeLinkEmail,
    sendPaymentSuccessEmail,
    sendSetPasswordEmail,
    sendPasswordChangedAlert,
    sendAdminEnrollmentDigest,
    sendAdminTransferProofSubmittedEmail,
    sendCohortWelcomeEmail,
    sendAdminCohortCreatedEmail,
    sendAssessmentGradedEmail,
    sendPlacementMatchedEmail,
    sendPartnerApplicationReceived,
    sendAdminPartnerApplicationReceived,
    sendPartnerApplicationApproved,
    sendPartnerApplicationDeclined,
    sendCustomBroadcastEmail,
    sendInterestExpressedAlert,
    sendInterestApprovedToPartner,
    sendPlacementMatchedToIntern,
    sendInterestDeclinedToPartner,
    sendInterviewLoggedAlert,
    sendInterviewScheduledToIntern,
    sendOutcomeLoggedAlert,
    sendOfferExtendedToIntern,
    sendAccountActivatedWelcomeEmail,
    sendPartnerActivatedWelcomeEmail,
    sendNewModuleNotificationEmail,
    sendNewAssessmentNotificationEmail,
    sendNewResourceNotificationEmail,
    sendModuleTaskReviewedEmail,
    sendAdminJobOpeningCreatedEmail,
    sendPartnerJobOpeningOpenedEmail,
    sendPartnerJobOpeningRejectedEmail,
    sendParticipantJobOpeningAnnouncedEmail,
    sendPartnerNewJobApplicationAlertEmail,
    sendJobApplicationSubmittedEmail,
    sendJobApplicationInterviewScheduledEmail,
    sendAdminJobApplicationInterviewScheduledAlert,
    sendJobOpeningClosedEmail,
} from './emailService.js';
import { PartnerOrganization } from '../models/PartnerOrganization.js';
import { generatePartnerUnsubscribeToken } from '../utils/partnerUnsubscribeToken.js';
import { env } from '../config/env.js';

export const notificationEmitter = new EventEmitter();

// ─── Helper: check partner email opt-out preference ───────────────────────────
/**
 * Returns true if the partner org has email notifications enabled.
 * Defaults to true when the field is missing (backwards-compatible).
 * Accepts either a partnerOrgId string/ObjectId or a partner userId string
 * (in which case we resolve via the User's orgId).
 */
async function isPartnerEmailEnabled(partnerOrgId: string | Types.ObjectId): Promise<boolean> {
    try {
        const org = await PartnerOrganization.findById(partnerOrgId)
            .select('emailNotificationsEnabled')
            .lean();
        return (org as any)?.emailNotificationsEnabled !== false;
    } catch {
        return true; // fail-open: send the email if the lookup errors
    }
}

/**
 * Resolves a partner org's emailNotificationsEnabled flag from a partner user ID.
 */
async function isPartnerEmailEnabledByUserId(partnerUserId: string | Types.ObjectId): Promise<boolean> {
    try {
        const user = await User.findById(partnerUserId).select('orgId').lean();
        if (!(user as any)?.orgId) return true;
        return isPartnerEmailEnabled((user as any).orgId);
    } catch {
        return true;
    }
}

/**
 * Returns true if a user (participant or admin) has email notifications enabled.
 * Defaults to true when the field is missing (backwards-compatible).
 */
export async function isUserEmailEnabled(userId: string | Types.ObjectId): Promise<boolean> {
    try {
        const user = await User.findById(userId).select('emailNotificationsEnabled').lean();
        return (user as any)?.emailNotificationsEnabled !== false;
    } catch {
        return true; // fail-open
    }
}

/**
 * Returns true if a user by email has email notifications enabled.
 */
export async function isUserEmailEnabledByEmail(email: string): Promise<boolean> {
    try {
        const user = await User.findOne({ email: email.toLowerCase().trim() }).select('emailNotificationsEnabled').lean();
        return (user as any)?.emailNotificationsEnabled !== false;
    } catch {
        return true;
    }
}

// Define listener contracts

notificationEmitter.on('otp.requested', async ({ email, otp, requestId, completed }) => {
    try {
        const result = await sendOtpEmail(email, otp, requestId);
        completed(undefined, result?.id, result?.status);
    } catch (err) {
        console.error('[Event:otp.requested] Error:', err);
        completed(err);
    }
});

notificationEmitter.on('applicant.resume', async ({ email, token, isPaid }) => {
    try {
        await sendResumeLinkEmail(email, token, isPaid);
    } catch (err) {
        console.error('[Event:applicant.resume] Error:', err);
    }
});

notificationEmitter.on('payment.success', async ({ email, resumeToken, country }) => {
    try {
        await sendPaymentSuccessEmail(email, resumeToken, country);
    } catch (err) {
        console.error('[Event:payment.success] Error:', err);
    }
});

notificationEmitter.on('application.submitted', async ({ email, setPasswordToken, country, paymentId }) => {
    let status: 'queued' | 'failed' = 'queued';
    try {
        await sendSetPasswordEmail(email, setPasswordToken, country, true);
    } catch (err) {
        status = 'failed';
        console.error('[Event:application.submitted] Error:', err);
    }
    if (paymentId) await Payment.updateOne({ _id: paymentId }, { $set: { setupEmail: { status, attemptedAt: new Date() } } })
        .catch(error => console.error('[Event:application.submitted] Could not record email acceptance', error instanceof Error ? error.name : 'unknown error'));
});

notificationEmitter.on('application.enrolled', async ({ user, application }) => {
    try {
        // 1. In-app alerts for all admins and superadmins
        const admins = await User.find({ role: { $in: ['admin', 'superadmin'] } });
        const notifications = admins.map(admin => ({
            userId: admin._id,
            title: 'New Student Enrollment',
            message: `Candidate "${user.fullName || user.email}" has successfully paid the commitment levy and submitted their application.`,
            type: 'info',
            link: `/admin/applications`
        }));
        if (notifications.length > 0) {
            await Notification.insertMany(notifications);
        }

        // 2. Email alert digest — superadmins only to avoid inbox flooding on every enrolment.
        // Regular admins see the in-app notification above; only superadmins need the email ping.
        const superadminRecipients = admins.filter(a => a.role === 'superadmin' && (a as any).emailNotificationsEnabled !== false);
        for (const admin of superadminRecipients) {
            try {
                await sendAdminEnrollmentDigest(admin.email, 1);
            } catch (err) {
                console.error('[Event:application.enrolled] Admin email fail:', err);
            }
        }
    } catch (err) {
        console.error('[Event:application.enrolled] Error:', err);
    }
});

notificationEmitter.on('bankTransfer.proof_submitted', async ({ reference }: { reference: string }) => {
    try {
        const admins = await User.find({ role: { $in: ['admin', 'superadmin'] } })
            .select('_id email emailNotificationsEnabled');
        if (admins.length === 0) return;

        try {
            await Notification.insertMany(admins.map(admin => ({
                userId: admin._id,
                title: 'Bank Transfer Proof Submitted',
                message: `Payment proof for IFIP reference ${reference} is ready for review. Confirm the bank credit before approval.`,
                type: 'info',
                link: '/admin/payments',
            })));
        } catch (error) {
            console.error('[Event:bankTransfer.proof_submitted] In-app notification failed:', error instanceof Error ? error.name : 'unknown error');
        }

        const emailResults = await Promise.allSettled(admins
            .filter(admin => admin.email && admin.emailNotificationsEnabled !== false)
            .map(admin => sendAdminTransferProofSubmittedEmail(admin.email, reference)));
        for (const result of emailResults) {
            if (result.status === 'rejected') {
                console.error('[Event:bankTransfer.proof_submitted] Admin email failed:', result.reason instanceof Error ? result.reason.name : 'unknown error');
            }
        }
    } catch (error) {
        console.error('[Event:bankTransfer.proof_submitted] Alert failed:', error instanceof Error ? error.name : 'unknown error');
    }
});

notificationEmitter.on('auth.password_set', async ({ user }) => {
    try {
        if (user.role === 'partner') {
            // In-app Welcome Notification
            await Notification.create({
                userId: user._id,
                title: 'Welcome to the IFIP Partner Portal!',
                message: `Welcome, ${user.fullName || 'Partner'}! Your account has been activated and your password is set. You now have full access to your partner portal.`,
                type: 'success',
                link: '/partner-portal',
            });
            // Welcome Email
            if (user.email) {
                await sendPartnerActivatedWelcomeEmail(user.email, user.fullName || '');
            }
        } else {
            // In-app Welcome Notification
            await Notification.create({
                userId: user._id,
                title: 'Welcome to IFIP!',
                message: `Welcome, ${user.fullName || 'Candidate'}! Your account has been activated and your password is set. You now have full access to your participant dashboard.`,
                type: 'success',
                link: '/dashboard',
            });
        }
    } catch (err) {
        console.error('[Event:auth.password_set] Error:', err);
    }
});

notificationEmitter.on('auth.password_changed', async ({ user }) => {
    try {
        // In-app
        await Notification.create({
            userId: user._id,
            title: 'Password Updated',
            message: 'Your account security credentials have been updated successfully.',
            type: 'warning',
            link: '/dashboard/settings'
        });
        // Email
        await sendPasswordChangedAlert(user.email, user.email);
    } catch (err) {
        console.error('[Event:auth.password_changed] Error:', err);
    }
});

notificationEmitter.on('cohort.created', async ({ cohort, createdBy }: { cohort: ICohort; createdBy: string }) => {
    try {
        const recipients = await User.find({
            _id: { $ne: createdBy },
            role: { $in: ['admin', 'superadmin'] },
            emailNotificationsEnabled: { $ne: false },
        }).select('email').lean();

        const deliveries = await Promise.allSettled(recipients.map(({ email }) => sendAdminCohortCreatedEmail(email, cohort)));
        const failed = deliveries.filter(({ status }) => status === 'rejected').length;
        if (failed) console.error(`[Event:cohort.created] ${failed} admin email delivery attempt(s) failed`);
    } catch {
        console.error('[Event:cohort.created] Could not load admin recipients');
    }
});

notificationEmitter.on('cohort.assigned', async ({ user, cohort, skipEmail }: { user: any; cohort: any; skipEmail?: boolean }) => {
    try {
        // In-app
        await Notification.create({
            userId: user._id,
            title: 'Cohort Intake Assigned',
            message: `Congratulations! You have been assigned to cohort "${cohort.name}". The learning platform is now active.`,
            type: 'success',
            link: '/dashboard/modules'
        });
        // Email (sent on admin assignment/transfer, skipped during initial self-registration to avoid duplicate welcome emails)
        if (!skipEmail) {
            await sendCohortWelcomeEmail(
                user.email,
                user.fullName || 'Participant',
                cohort.name,
                cohort.startDate
            );
        }
    } catch (err) {
        console.error('[Event:cohort.assigned] Error:', err);
    }
});

notificationEmitter.on('cohort.override_changed', async ({ override }) => {
    try {
        // Alert active participants
        const activeApplications = await Application.find({ status: 'active' });
        const userIds = activeApplications.map(app => app.userId);
        const notifications = userIds.map(uid => ({
            userId: uid,
            title: 'Platform Access Updated',
            message: `An administrator has updated the platform launch configuration bounds. Mode: ${override}.`,
            type: 'info',
            link: '/dashboard'
        }));
        if (notifications.length > 0) {
            await Notification.insertMany(notifications);
        }
    } catch (err) {
        console.error('[Event:cohort.override_changed] Error:', err);
    }
});

notificationEmitter.on('assessment.submitted', async ({ submission, assessment, moduleName, user }) => {
    try {
        let message = `Assessment submitted successfully. Score: ${submission.score}%. Status: ${submission.status}.`;
        if (submission.status === 'failed') {
            const attemptsRemaining = Math.max(0, assessment.maxAttempts - submission.attemptNumber);
            message = `You scored ${submission.score}% on "${assessment.title}". A minimum of ${assessment.passMark}% is required to pass. You have ${attemptsRemaining} attempt(s) remaining.`;
        } else if (submission.status === 'pending_review') {
            message = `Your submission for "${assessment.title}" has been received and is awaiting coordinator review for open-ended answers.`;
        } else if (submission.status === 'passed') {
            message = `Congratulations! You scored ${submission.score}% and passed the assessment for "${assessment.title}".`;
        }

        await Notification.create({
            userId: user._id,
            title: 'Assessment Attempt Completed',
            message,
            type: submission.status === 'passed' ? 'success' : submission.status === 'pending_review' ? 'info' : 'warning',
            link: `/dashboard/modules/${submission.moduleId}`
        });

        // In-app for admins if needs manual review
        if (submission.status === 'pending_review') {
            const admins = await User.find({ role: { $in: ['admin', 'superadmin'] } });
            const adminAlerts = admins.map(admin => ({
                userId: admin._id,
                title: 'Manual Grading Required',
                message: `Student "${user.fullName || user.email}" submitted answers requiring manual review for module "${moduleName}".`,
                type: 'alert',
                link: `/admin/assessments/${assessment._id}`
            }));
            if (adminAlerts.length > 0) {
                await Notification.insertMany(adminAlerts);
            }
        }
    } catch (err) {
        console.error('[Event:assessment.submitted] Error:', err);
    }
});

notificationEmitter.on('assessment.graded', async ({ submission, assessment, user, attemptsRemaining }) => {
    try {
        // In-app
        await Notification.create({
            userId: user._id,
            title: 'Assessment Result Graded',
            message: `Your assessment attempt for "${assessment.title}" has been graded. Result: ${submission.status} with ${submission.score}%.`,
            type: submission.status === 'passed' ? 'success' : 'warning',
            link: `/dashboard/modules/${submission.moduleId}`
        });
        // Email
        if (await isUserEmailEnabled(user._id)) {
            await sendAssessmentGradedEmail(
                user.email,
                user.fullName || 'Participant',
                assessment.title,
                submission.score,
                submission.passed,
                attemptsRemaining
            );
        }
    } catch (err) {
        console.error('[Event:assessment.graded] Error:', err);
    }
});

notificationEmitter.on('module_task.reviewed', async ({ submission, user, moduleTitle, moduleId }) => {
    try {
        const statusMap: Record<string, { title: string; type: 'success' | 'warning' | 'info' }> = {
            approved: { title: 'Module Task Approved! 🎉', type: 'success' },
            needs_resubmission: { title: 'A Little More Needed — We\'ve Left Some Guidance 📝', type: 'warning' },
            rejected: { title: 'Submission Feedback Available 📋', type: 'warning' },
            pending_review: { title: 'Submission Received — Under Review 🕐', type: 'info' },
        };

        const config = statusMap[submission.status] || { title: 'Module Task Reviewed', type: 'info' };

        let message: string;
        switch (submission.status) {
            case 'approved':
                message = `Great work! Your submission for "${moduleTitle}" has been approved.`;
                if (submission.pointsAwarded > 0) {
                    message += ` You've been awarded ${submission.pointsAwarded} point${submission.pointsAwarded > 1 ? 's' : ''} — keep it up!`;
                }
                break;
            case 'pending_review':
                message = `Your submission for "${moduleTitle}" has been received and is currently being reviewed by our team. We'll notify you as soon as a decision is made — hang tight!`;
                break;
            case 'needs_resubmission':
                message = `Our team has reviewed your submission for "${moduleTitle}" and left some guidance. Please check the feedback and resubmit when ready — you're on the right track!`;
                if (submission.adminFeedback) {
                    const trimmed = submission.adminFeedback.length > 80
                        ? submission.adminFeedback.slice(0, 77) + '...'
                        : submission.adminFeedback;
                    message += ` Feedback: "${trimmed}"`;
                }
                break;
            case 'rejected':
            default:
                message = `Our team has reviewed your submission for "${moduleTitle}". Please check the feedback in your dashboard and feel free to reach out if you have any questions.`;
                if (submission.adminFeedback) {
                    const trimmed = submission.adminFeedback.length > 80
                        ? submission.adminFeedback.slice(0, 77) + '...'
                        : submission.adminFeedback;
                    message += ` Feedback: "${trimmed}"`;
                }
                break;
        }

        // 1. In-app Notification
        await Notification.create({
            userId: user._id,
            title: config.title,
            message,
            type: config.type,
            link: `/dashboard/modules/${moduleId}`,
        });

        // 2. Email Notification
        if (user.email && await isUserEmailEnabled(user._id)) {
            await sendModuleTaskReviewedEmail({
                to: user.email,
                fullName: user.fullName || 'Participant',
                moduleTitle,
                status: submission.status,
                pointsAwarded: submission.pointsAwarded,
                adminFeedback: submission.adminFeedback,
                moduleId: String(moduleId),
            });
        }
    } catch (err) {
        console.error('[Event:module_task.reviewed] Error:', err);
    }
});


notificationEmitter.on('placement.matched', async ({ userId, userEmail, userFullName, partner, area, notes }) => {
    try {
        // In-app
        await Notification.create({
            userId: new Types.ObjectId(userId as string),
            title: 'Internship Placement Matched',
            message: `Congratulations! You have been matched with "${partner.name}" for your internship placement. Check your placement workspace for onboarding steps.`,
            type: 'success',
            link: '/dashboard/placement'
        });
        // Email
        if (await isUserEmailEnabled(userId as string)) {
            await sendPlacementMatchedEmail(
                userEmail,
                userFullName || 'Participant',
                partner.name,
                area,
                notes
            );
        }
    } catch (err) {
        console.error('[Event:placement.matched] Error:', err);
    }
});

notificationEmitter.on('placement.status_updated', async ({ userId, userEmail, userFullName, partnerName, status }) => {
    try {
        // In-app
        await Notification.create({
            userId: new Types.ObjectId(userId as string),
            title: 'Placement Status Updated',
            message: `Your internship placement status with "${partnerName}" has been updated to "${status}".`,
            type: 'info',
            link: '/dashboard/placement'
        });
    } catch (err) {
        console.error('[Event:placement.status_updated] Error:', err);
    }
});

notificationEmitter.on('partner.applied', async ({ email, companyName, contactPerson, hasOpenings, openings }) => {
    try {
        // 1. Send confirmation email to the applicant (partner)
        await sendPartnerApplicationReceived(email, companyName, contactPerson, hasOpenings, openings);

        // 2. Fetch all administrators from DB
        const admins = await User.find({ role: { $in: ['admin', 'superadmin'] } });

        // 3. Create in-app notifications and send alert emails for admins
        for (const admin of admins) {
            try {
                // Create in-app notification
                await Notification.create({
                    userId: admin._id,
                    title: 'New Partner Application',
                    message: `A new partnership application has been submitted by "${companyName}" (${contactPerson}).`,
                    type: 'info',
                    link: '/admin/partners?tab=applications'
                });

                // Send notification email to the admin
                if ((admin as any).emailNotificationsEnabled !== false) {
                    await sendAdminPartnerApplicationReceived(
                        admin.email,
                        companyName,
                        contactPerson,
                        email,
                        hasOpenings,
                        openings
                    );
                }
            } catch (adminErr) {
                console.error(`[Event:partner.applied] Error alerting admin ${admin.email}:`, adminErr);
            }
        }
    } catch (err) {
        console.error('[Event:partner.applied] Error:', err);
    }
});

notificationEmitter.on('partner.reviewed', async ({ email, companyName, contactPerson, status, adminNotes }) => {
    try {
        if (status === 'approved') {
            await sendPartnerApplicationApproved(email, companyName, contactPerson);
        } else {
            await sendPartnerApplicationDeclined(email, companyName, contactPerson, adminNotes);
        }
    } catch (err) {
        console.error('[Event:partner.reviewed] Error:', err);
    }
});

notificationEmitter.on('admin.broadcast', async ({ targetType, targetCohortId, targetEmail, title, message, notificationType, link, expiresAt, cohortPhase }) => {
    try {
        const notificationMessage = announcementPlainText(message);
        if (targetType === 'individual') {
            if (!targetEmail) return;
            const emailLower = targetEmail.trim().toLowerCase();

            // Look up User
            const user = await User.findOne({ email: emailLower });
            if (user) {
                // Paid user / Admin / Participant
                await Notification.create({
                    userId: user._id,
                    title,
                    message: notificationMessage,
                    type: notificationType || 'info',
                    link: link || '/dashboard',
                    expiresAt: expiresAt || null,
                    cohortPhase: cohortPhase || null,
                });
                await sendCustomBroadcastEmail(user.email, title, message);
            } else {
                // Not a user, check if Applicant
                const applicant = await Applicant.findOne({ email: emailLower });
                if (applicant) {
                    await sendCustomBroadcastEmail(applicant.email, title, message);
                } else {
                    // Send directly to the email
                    await sendCustomBroadcastEmail(emailLower, title, message);
                }
            }
        } else {
            // Target is cohort-based.
            let cohortFilter: any = {};
            if (targetCohortId && Types.ObjectId.isValid(targetCohortId as string)) {
                cohortFilter = { cohortId: new Types.ObjectId(targetCohortId as string) };
            }

            let recipientUserIds: Types.ObjectId[] = [];
            let recipientEmails: string[] = [];

            if (targetType === 'paid') {
                const apps = await Application.find({
                    ...cohortFilter,
                    status: { $in: ['payment_confirmed', 'active', 'completed', 'placement_ready'] }
                });
                recipientUserIds = apps.map((app: any) => app.userId);
            } else if (targetType === 'pending') {
                const applicants = await Applicant.find({
                    ...cohortFilter,
                    isPaid: { $ne: true }
                });
                recipientEmails = applicants.map((app: any) => app.email);
            } else if (targetType === 'all_applicants') {
                const apps = await Application.find({
                    ...cohortFilter,
                    status: { $in: ['payment_confirmed', 'active', 'completed', 'placement_ready'] }
                });
                recipientUserIds = apps.map((app: any) => app.userId);

                const applicants = await Applicant.find({
                    ...cohortFilter,
                    isPaid: { $ne: true }
                });
                recipientEmails = applicants.map((app: any) => app.email);
            }

            // A. Send to Paid Applicants (In-app + Email)
            if (recipientUserIds.length > 0) {
                const notifications = recipientUserIds.map(userId => ({
                    userId,
                    title,
                    message: notificationMessage,
                    type: notificationType || 'info',
                    link: link || '/dashboard',
                    expiresAt: expiresAt || null,
                    cohortPhase: cohortPhase || null,
                }));
                await Notification.insertMany(notifications);

                const users = await User.find({ _id: { $in: recipientUserIds } });
                for (const user of users) {
                    recipientEmails.push(user.email);
                }
            }

            // B. Send Email to everyone in the final recipient list
            // De-duplicate emails
            const uniqueEmails = Array.from(new Set(recipientEmails.map(e => e.toLowerCase())));
            for (const email of uniqueEmails) {
                try {
                    await sendCustomBroadcastEmail(email, title, message);
                } catch (err) {
                    console.error('[Event:admin.broadcast] Email send fail to', email, err);
                }
            }
        }
    } catch (err) {
        console.error('[Event:admin.broadcast] Error:', err);
    }
});

notificationEmitter.on('module.published', async ({ moduleId, moduleTitle, moduleOrder, estimatedDuration, description, cohortId }) => {
    try {
        const filter: any = { status: { $in: ['active', 'payment_confirmed', 'placement_ready'] } };
        if (cohortId) {
            filter.cohortId = new Types.ObjectId(cohortId as any);
        }
        const activeApps = await Application.find(filter).populate<{ userId: { _id: Types.ObjectId; email: string; fullName?: string } }>('userId', 'email fullName');
        
        const notifications = activeApps
            .filter(app => app.userId)
            .map(app => ({
                userId: (app.userId as any)._id || app.userId,
                title: 'New Coursework Published',
                message: `A new learning module "${moduleTitle}" has been published and is available in your curriculum outline.`,
                type: 'info' as const,
                link: '/dashboard/modules'
            }));

        if (notifications.length > 0) {
            await Notification.insertMany(notifications);
        }

        // Send email notifications to all paid participants in background
        for (const app of activeApps) {
            const user = app.userId as any;
            const email = user?.email;
            if (email) {
                const recipientName = app.fullName || user.fullName || 'Participant';
                sendNewModuleNotificationEmail({
                    to: email,
                    recipientName,
                    moduleTitle,
                    moduleOrder,
                    estimatedDuration,
                    description,
                }).catch(err => {
                    console.error('[Event:module.published] Email send error for', email, err?.message || err);
                });
            }
        }
    } catch (err) {
        console.error('[Event:module.published] Error:', err);
    }
});

notificationEmitter.on('assessment.published', async ({ assessmentTitle, moduleId, passMark, timeLimitMinutes, maxAttempts }) => {
    try {
        let cohortId: Types.ObjectId | undefined;
        let moduleTitle: string | undefined;

        if (moduleId) {
            const mod = await Module.findById(moduleId);
            if (mod) {
                cohortId = mod.cohortId;
                moduleTitle = mod.title;
            }
        }

        const filter: any = { status: { $in: ['active', 'payment_confirmed', 'placement_ready'] } };
        if (cohortId) {
            filter.cohortId = new Types.ObjectId(cohortId as any);
        }
        const activeApps = await Application.find(filter).populate<{ userId: { _id: Types.ObjectId; email: string; fullName?: string } }>('userId', 'email fullName');

        const notifications = activeApps
            .filter(app => app.userId)
            .map(app => ({
                userId: (app.userId as any)._id || app.userId,
                title: 'New Module Assessment Unlocked',
                message: `An evaluation assessment for "${assessmentTitle}" has been published. Clear it to progress in the curriculum.`,
                type: 'info' as const,
                link: moduleId ? `/dashboard/modules/${moduleId}` : '/dashboard/modules'
            }));

        if (notifications.length > 0) {
            await Notification.insertMany(notifications);
        }

        // Send email notifications to all paid participants in background
        for (const app of activeApps) {
            const user = app.userId as any;
            const email = user?.email;
            if (email) {
                const recipientName = app.fullName || user.fullName || 'Participant';
                sendNewAssessmentNotificationEmail({
                    to: email,
                    recipientName,
                    assessmentTitle,
                    moduleTitle,
                    moduleId: moduleId ? moduleId.toString() : undefined,
                    passMark,
                    timeLimitMinutes,
                    maxAttempts,
                }).catch(err => {
                    console.error('[Event:assessment.published] Email send error for', email, err?.message || err);
                });
            }
        }
    } catch (err) {
        console.error('[Event:assessment.published] Error:', err);
    }
});

notificationEmitter.on('resource.published', async ({ resourceTitle, category, fileType, description, cohortId }) => {
    try {
        const filter: any = { status: { $in: ['active', 'payment_confirmed', 'placement_ready'] } };
        if (cohortId) {
            filter.cohortId = new Types.ObjectId(cohortId as any);
        }
        const activeApps = await Application.find(filter).populate<{ userId: { _id: Types.ObjectId; email: string; fullName?: string } }>('userId', 'email fullName');
        
        const notifications = activeApps
            .filter(app => app.userId)
            .map(app => ({
                userId: (app.userId as any)._id || app.userId,
                title: 'New Program Resource Uploaded',
                message: `A new learning resource "${resourceTitle}" has been published to your Resource Center.`,
                type: 'info' as const,
                link: '/dashboard/resources'
            }));

        if (notifications.length > 0) {
            await Notification.insertMany(notifications);
        }

        // Send email notifications to all paid participants in background
        for (const app of activeApps) {
            const user = app.userId as any;
            const email = user?.email;
            if (email) {
                const recipientName = app.fullName || user.fullName || 'Participant';
                sendNewResourceNotificationEmail({
                    to: email,
                    recipientName,
                    resourceTitle,
                    category,
                    fileType,
                    description,
                }).catch(err => {
                    console.error('[Event:resource.published] Email send error for', email, err?.message || err);
                });
            }
        }
    } catch (err) {
        console.error('[Event:resource.published] Error:', err);
    }
});

notificationEmitter.on('module.completed', async ({ userId, moduleOrder, moduleTitle }) => {
    try {
        await Notification.create({
            userId: new Types.ObjectId(userId as string),
            title: 'Module Coursework Completed',
            message: `Well done! You have completed Module ${moduleOrder}: "${moduleTitle}". Keep up the great work!`,
            type: 'success',
            link: '/dashboard/modules',
        });
    } catch (err) {
        console.error('[Event:module.completed] Error:', err);
    }
});

notificationEmitter.on('assessment.attempts_reset', async ({ userId, assessment }) => {
    try {
        await Notification.create({
            userId: new Types.ObjectId(userId as string),
            title: 'Assessment Attempts Reset',
            message: `An administrator has reset your attempts for the assessment on module "${assessment.title}". You can now try again.`,
            type: 'info',
            link: `/dashboard/modules/${assessment.moduleId}`,
        });
    } catch (err) {
        console.error('[Event:assessment.attempts_reset] Error:', err);
    }
});

// ─── Partner Portal Events ────────────────────────────────────────────────────

/**
 * partner.interest_expressed
 * Fired when a partner submits an interest request.
 * Notifies all admins/superadmins in-app and sends an ops email alert.
 */
notificationEmitter.on('partner.interest_expressed', async ({
    opsEmail,
    orgName,
    internName,
    role,
    workType,
    interestArea,
    note,
}) => {
    try {
        const admins = await User.find({ role: { $in: ['admin', 'superadmin'] } });
        const notifications = admins.map(admin => ({
            userId: admin._id,
            title: 'New Partner Placement Request',
            message: `${orgName} has requested candidate ${internName}${role ? ` for ${role}` : ''}.`,
            type: 'info' as const,
            link: '/admin/partners?tab=intern-requests',
        }));
        if (notifications.length > 0) await Notification.insertMany(notifications);

        // Fetch all Superadmins to receive direct email alerts
        const superadmins = await User.find({ role: 'superadmin' }).select('email fullName emailNotificationsEnabled').lean();
        const recipientEmails = new Set<string>();

        for (const sa of superadmins) {
            if ((sa as any).emailNotificationsEnabled !== false && sa.email && sa.email.trim().length > 0) {
                recipientEmails.add(sa.email.toLowerCase().trim());
            }
        }
        if (opsEmail && opsEmail.trim().length > 0) {
            recipientEmails.add(opsEmail.toLowerCase().trim());
        }

        // Dispatch email alerts to each superadmin
        for (const email of recipientEmails) {
            try {
                await sendInterestExpressedAlert(email, orgName, internName, role, workType, interestArea, note);
            } catch (emailErr) {
                console.error(`[Event:partner.interest_expressed] Failed sending email to ${email}:`, emailErr);
            }
        }
    } catch (err) {
        console.error('[Event:partner.interest_expressed] Error:', err);
    }
});

/**
 * partner.interest_approved
 * Fired when admin approves a partner interest request.
 * Notifies the partner user in-app + email, and the intern in-app + email.
 */
notificationEmitter.on('partner.interest_approved', async ({
    partnerUserId, partnerEmail, contactPerson, orgName,
    internUserId, internEmail, internName,
}) => {
    try {
        const notifications = [];
        if (partnerUserId) {
            notifications.push({
                userId: new Types.ObjectId(partnerUserId as string),
                title: 'Placement Request Approved',
                message: `Your interest request for ${internName} has been approved. Contact details are now visible in your placements.`,
                type: 'success' as const,
                link: '/partner-portal/placements',
            });
        }
        if (internUserId) {
            notifications.push({
                userId: new Types.ObjectId(internUserId as string),
                title: 'Internship Match',
                message: `You have been matched with ${orgName} for your internship placement.`,
                type: 'success' as const,
                link: '/dashboard',
            });
        }
        if (notifications.length > 0) await Notification.insertMany(notifications);
        // Partner email — only when not opted out
        if (partnerEmail && partnerUserId && await isPartnerEmailEnabledByUserId(partnerUserId as string)) {
            const user = await User.findById(partnerUserId).select('orgId').lean();
            const unsubUrl = (user as any)?.orgId
                ? `${env.CLIENT_URL}/partner-portal/unsubscribe?token=${generatePartnerUnsubscribeToken(String((user as any).orgId))}`
                : undefined;
            await sendInterestApprovedToPartner(partnerEmail, contactPerson, orgName, internName, unsubUrl);
        }
        if (internEmail && (!internUserId || await isUserEmailEnabled(internUserId as string))) {
            await sendPlacementMatchedToIntern(internEmail, internName, orgName);
        }
    } catch (err) {
        console.error('[Event:partner.interest_approved] Error:', err);
    }
});

/**
 * partner.interest_declined
 * Fired when admin declines a partner interest request.
 * Notifies the partner user in-app + email.
 */
notificationEmitter.on('partner.interest_declined', async ({
    partnerUserId, partnerEmail, contactPerson, internName, adminReason,
}) => {
    try {
        if (partnerUserId) {
            await Notification.create({
                userId: new Types.ObjectId(partnerUserId as string),
                title: 'Interest Request Not Approved',
                message: `Your request for ${internName} was not approved.${adminReason ? ` Reason: ${adminReason}` : ''}`,
                type: 'warning' as const,
                link: '/partner-portal/requests',
            });
        }
        if (partnerEmail && partnerUserId && await isPartnerEmailEnabledByUserId(partnerUserId as string)) {
            const user = await User.findById(partnerUserId).select('orgId').lean();
            const unsubUrl = (user as any)?.orgId
                ? `${env.CLIENT_URL}/partner-portal/unsubscribe?token=${generatePartnerUnsubscribeToken(String((user as any).orgId))}`
                : undefined;
            await sendInterestDeclinedToPartner(partnerEmail, contactPerson, internName, adminReason, unsubUrl);
        }
    } catch (err) {
        console.error('[Event:partner.interest_declined] Error:', err);
    }
});

/**
 * partner.interview_logged
 * Fired when a partner logs interview details.
 * Notifies all admins in-app + email, and the intern in-app + email.
 */
notificationEmitter.on('partner.interview_logged', async ({
    opsEmail, orgName, internUserId, internEmail, internName, interviewDate, format, interviewLink, interviewLocation, isReschedule
}: {
    opsEmail: string;
    orgName: string;
    internUserId: any;
    internEmail?: string;
    internName: string;
    interviewDate: string;
    format: string;
    interviewLink?: string;
    interviewLocation?: string;
    isReschedule?: boolean;
}) => {
    try {
        // 1. Fetch all Superadmins and send email alerts
        const superadmins = await User.find({ role: 'superadmin' }).select('email emailNotificationsEnabled').lean();
        const recipientEmails = new Set<string>();
        for (const sa of superadmins) {
            if ((sa as any).emailNotificationsEnabled !== false && sa.email && sa.email.trim().length > 0) {
                recipientEmails.add(sa.email.toLowerCase().trim());
            }
        }
        if (opsEmail && opsEmail.trim().length > 0) {
            recipientEmails.add(opsEmail.toLowerCase().trim());
        }

        for (const email of recipientEmails) {
            try {
                await sendInterviewLoggedAlert(
                    email,
                    orgName,
                    internName,
                    interviewDate,
                    format,
                    interviewLink,
                    interviewLocation,
                    isReschedule || false
                );
            } catch (emailErr) {
                console.error(`[Event:partner.interview_logged] Failed sending email to ${email}:`, emailErr);
            }
        }

        // 2. Notify all admins in-app
        const admins = await User.find({ role: { $in: ['admin', 'superadmin'] } });
        const adminNotifications = admins.map(admin => ({
            userId: admin._id,
            title: isReschedule ? 'Interview Rescheduled by Partner' : 'Interview Scheduled by Partner',
            message: isReschedule
                ? `${orgName} has rescheduled the interview with intern ${internName} to ${interviewDate} (${format}).`
                : `${orgName} has scheduled an interview with intern ${internName} for ${interviewDate} (${format}).`,
            type: 'info' as const,
            link: '/admin/partners?tab=intern-requests',
        }));
        if (adminNotifications.length > 0) {
            await Notification.insertMany(adminNotifications);
        }

        // 3. Notify the intern in-app
        if (internUserId) {
            await Notification.create({
                userId: new Types.ObjectId(internUserId as string),
                title: isReschedule ? 'Interview Rescheduled!' : 'Interview Scheduled!',
                message: isReschedule
                    ? `Your interview with ${orgName} has been rescheduled to ${interviewDate} (${format}).${interviewLink ? ' You can join via the link on your placement dashboard.' : ''}`
                    : `An interview has been scheduled with ${orgName} on ${interviewDate} (${format}).${interviewLink ? ' You can join via the link on your placement dashboard.' : ''}`,
                type: 'info' as const,
                link: '/dashboard/placement',
            });
        }

        // 4. Send email to the intern
        if (internEmail && (!internUserId || await isUserEmailEnabled(internUserId as string))) {
            await sendInterviewScheduledToIntern(
                internEmail,
                internName,
                orgName,
                interviewDate,
                format,
                interviewLink,
                interviewLocation,
                isReschedule || false
            );
        }
    } catch (err) {
        console.error('[Event:partner.interview_logged] Error:', err);
    }
});

/**
 * partner.outcome_logged
 * Fired when a partner logs an interview outcome.
 * If offer extended: notifies intern in-app + email. Always alerts ops.
 */
notificationEmitter.on('partner.outcome_logged', async ({
    opsEmail, orgName, internUserId, internEmail, internName, outcome,
}) => {
    try {
        const outcomeLabel = outcome === 'offer_extended' ? 'Placement Confirmed' : 'Not Selected';

        // 1. Notify all admins/superadmins in-app
        const admins = await User.find({ role: { $in: ['admin', 'superadmin'] } }).select('_id email').lean();
        const adminNotifications = admins.map(admin => ({
            userId: admin._id,
            title: outcome === 'offer_extended' ? 'Placement Confirmed' : 'Candidate Not Selected',
            message: `${orgName} has recorded outcome "${outcomeLabel}" for participant ${internName}.`,
            type: (outcome === 'offer_extended' ? 'success' : 'info') as 'success' | 'info',
            link: '/admin/placements',
        }));
        if (adminNotifications.length > 0) {
            await Notification.insertMany(adminNotifications);
        }

        // 2. Fetch all Superadmins and send email alerts
        const superadmins = await User.find({ role: 'superadmin' }).select('email emailNotificationsEnabled').lean();
        const recipientEmails = new Set<string>();
        for (const sa of superadmins) {
            if ((sa as any).emailNotificationsEnabled !== false && sa.email && sa.email.trim().length > 0) {
                recipientEmails.add(sa.email.toLowerCase().trim());
            }
        }
        if (opsEmail && opsEmail.trim().length > 0) {
            recipientEmails.add(opsEmail.toLowerCase().trim());
        }

        for (const email of recipientEmails) {
            try {
                await sendOutcomeLoggedAlert(email, orgName, internName, outcome);
            } catch (emailErr) {
                console.error(`[Event:partner.outcome_logged] Failed sending email to ${email}:`, emailErr);
            }
        }

        // 3. Notify the intern (in-app + email if placement confirmed)
        if (outcome === 'offer_extended' && internUserId) {
            await Notification.create({
                userId: new Types.ObjectId(internUserId as string),
                title: 'Placement Confirmed! 🎉',
                message: `Congratulations! ${orgName} has confirmed your placement following your interview. Check your dashboard for details.`,
                type: 'success' as const,
                link: '/dashboard/placement',
            });
            if (internEmail && (!internUserId || await isUserEmailEnabled(internUserId as string))) {
                await sendOfferExtendedToIntern(internEmail, internName, orgName);
            }
        }
    } catch (err) {
        console.error('[Event:partner.outcome_logged] Error:', err);
    }
});

/**
 * participant.placement_ready
 * Fired automatically when a candidate passes the final module assessment,
 * OR manually when an admin promotes a candidate via the admin dashboard.
 *
 * - Sends the candidate an in-app congratulatory notification.
 * - Notifies all admins/superadmins that a new candidate is placement-ready.
 */
notificationEmitter.on('participant.placement_ready', async ({ userId }) => {
    try {
        const userObjId = new Types.ObjectId(userId as string);

        // Resolve user details
        const user = await User.findById(userObjId);
        if (!user) return;

        // 1. In-app notification to the candidate
        await Notification.create({
            userId: userObjId,
            title: 'You Are Now Placement-Ready!',
            message:
                'Congratulations! You have successfully completed the IFIP curriculum and are now placement-ready. Partner organisations can now view your profile and may reach out with placement opportunities.',
            type: 'success',
            link: '/dashboard',
        });

        // 2. In-app alert to all admins
        const admins = await User.find({ role: { $in: ['admin', 'superadmin'] } });
        const adminNotifications = admins.map((admin) => ({
            userId: admin._id,
            title: 'Candidate Now Placement-Ready',
            message: `${user.fullName || user.email} has completed the full IFIP curriculum and is now placement-ready. You can assign them on the Matching Desk.`,
            type: 'info' as const,
            link: '/admin/placements',
        }));
        if (adminNotifications.length > 0) {
            await Notification.insertMany(adminNotifications);
        }
    } catch (err) {
        console.error('[Event:participant.placement_ready] Error:', err);
    }
});

// ═══════════════════════════════════════════════════════════════════════════════
// JOB OPENING NOTIFICATION EVENTS
// ═══════════════════════════════════════════════════════════════════════════════

/**
 * jobOpening.created
 * Emitted when a partner submits a new job opening for admin review.
 * In-app + email alerts to all admins/superadmins.
 */
notificationEmitter.on('jobOpening.created', async ({ openingId, orgName, title, workMode, slots }) => {
    try {
        const admins = await User.find({ role: { $in: ['admin', 'superadmin'] } });

        // 1. In-app alerts for all admins
        const notifications = admins.map(admin => ({
            userId: admin._id,
            title: 'New Job Opening Pending Review',
            message: `${orgName} submitted a new opening for "${title}" (${workMode}). Review and approve to publish to candidates.`,
            type: 'info' as const,
            link: '/admin/job-openings',
        }));
        if (notifications.length > 0) {
            await Notification.insertMany(notifications);
        }

        // 2. Email alerts for admins
        for (const admin of admins) {
            if (admin.email && (admin as any).emailNotificationsEnabled !== false) {
                try {
                    await sendAdminJobOpeningCreatedEmail(admin.email, title, orgName, workMode, undefined, slots);
                } catch (emailErr) {
                    console.error(`[Event:jobOpening.created] Admin email error for ${admin.email}:`, emailErr);
                }
            }
        }
    } catch (err) {
        console.error('[Event:jobOpening.created] Error:', err);
    }
});

/**
 * jobOpening.opened
 * Emitted when an admin declares a job opening open/verified.
 * 1. Alerts partner (in-app + email).
 * 2. Alerts available active participants (in-app + email).
 */
notificationEmitter.on('jobOpening.opened', async ({ openingId, title, orgName, partnerOrgId, createdByUserId, workMode, location, slots }) => {
    try {
        // 1. Notify the partner creator
        if (createdByUserId && Types.ObjectId.isValid(createdByUserId as string)) {
            await Notification.create({
                userId: new Types.ObjectId(createdByUserId as string),
                title: 'Job Opening Approved & Live',
                message: `Your job opening for "${title}" has been reviewed and declared open. Participants can now submit applications.`,
                type: 'success',
                link: '/partner-portal/job-openings',
            });
        }

        // Send email to partner user(s) — deduplicated by email address to prevent double-sending
        // when the job creator is also returned by the org-member clause of the $or query.
        const partnerUsersRaw = await User.find({
            $or: [
                { orgId: new Types.ObjectId(partnerOrgId as string), role: 'partner' },
                ...(createdByUserId && Types.ObjectId.isValid(createdByUserId as string) ? [{ _id: new Types.ObjectId(createdByUserId as string) }] : []),
            ]
        }).select('email fullName').lean();

        const seenPartnerEmails = new Set<string>();
        const partnerUsers = partnerUsersRaw.filter(pu => {
            if (!pu.email) return false;
            const key = pu.email.toLowerCase().trim();
            if (seenPartnerEmails.has(key)) return false;
            seenPartnerEmails.add(key);
            return true;
        });

        // Partner emails — only when not opted out
        if (await isPartnerEmailEnabled(partnerOrgId as string)) {
            const unsubUrl = `${env.CLIENT_URL}/partner-portal/unsubscribe?token=${generatePartnerUnsubscribeToken(String(partnerOrgId))}`;
            for (const pu of partnerUsers) {
                try {
                    await sendPartnerJobOpeningOpenedEmail(pu.email!, pu.fullName || 'Partner', title, unsubUrl);
                } catch (pEmailErr) {
                    console.error(`[Event:jobOpening.opened] Partner email error for ${pu.email}:`, pEmailErr);
                }
            }
        }

        // Include recorded hiring decisions and offers from before admin outcomes were added.
        const selectedOutcome = { 'hiringOutcome.status': { $in: ['selected', 'offer_extended', 'hire_confirmed'] } } as const;
        const legacyOffer = { partnerOutcome: 'offer_extended', 'hiringOutcome.status': { $exists: false } } as const;
        const [activeApplications, selectedPlacements, selectedJobApplicants] = await Promise.all([
            Application.find({
                status: { $in: ['active', 'payment_confirmed', 'completed', 'placement_ready'] },
                cohortId: { $exists: true, $ne: null },
            }).select('userId cohortId').lean(),
            Placement.distinct('userId', {
                $or: [selectedOutcome, legacyOffer, { status: 'placed' }],
            }),
            JobApplication.distinct('userId', {
                $or: [selectedOutcome, legacyOffer, { status: 'offered', 'hiringOutcome.status': { $exists: false } }],
            }),
        ]);
        const cohortIds = [...new Set(activeApplications.map(app => app.cohortId?.toString()).filter((id): id is string => !!id))];
        const cohortsReadyForJobs = await Cohort.find({
            _id: { $in: cohortIds },
            startDate: { $lte: new Date(Date.now() - 21 * 24 * 60 * 60 * 1000) },
        }).distinct('_id');
        const readyCohortIds = new Set(cohortsReadyForJobs.map(String));
        const activeUserIds = [...new Set(activeApplications
            .filter(app => app.cohortId && readyCohortIds.has(app.cohortId.toString()))
            .map(app => app.userId.toString()))];
        const selectedUserIds = new Set([...selectedPlacements, ...selectedJobApplicants].map(String));
        const validParticipants = await User.find({
            role: 'participant',
            _id: { $in: activeUserIds.filter(id => !selectedUserIds.has(String(id))) },
        }).select('email fullName emailNotificationsEnabled').lean();

        const participantNotifications = validParticipants.map(p => ({
            userId: p._id,
            title: `New Job Opening: ${title}`,
            message: `${orgName} is now accepting applications for "${title}" (${workMode}). View the opening and check your eligibility on Job Openings.`,
            type: 'info' as const,
            link: '/dashboard/job-openings',
        }));

        if (participantNotifications.length > 0) {
            await Notification.insertMany(participantNotifications);
        }

        // Send email alerts to participants
        for (const p of validParticipants) {
            if (!p.email || p.emailNotificationsEnabled === false) continue;
            try {
                await sendParticipantJobOpeningAnnouncedEmail(
                    p.email,
                    p.fullName || 'Participant',
                    title,
                    orgName,
                    workMode,
                    location
                );
            } catch (pEmailErr) {
                console.error(`[Event:jobOpening.opened] Participant email error for ${p.email}:`, pEmailErr);
            }
        }
    } catch (err) {
        console.error('[Event:jobOpening.opened] Error:', err);
    }
});

/**
 * jobOpening.rejected
 * Emitted when an admin rejects a job opening.
 * In-app + email alert to the partner.
 */
notificationEmitter.on('jobOpening.rejected', async ({ openingId, title, orgName, partnerOrgId, createdByUserId, adminNotes }) => {
    try {
        if (createdByUserId && Types.ObjectId.isValid(createdByUserId as string)) {
            await Notification.create({
                userId: new Types.ObjectId(createdByUserId as string),
                title: 'Job Opening Needs Revision',
                message: `Your job opening for "${title}" could not be approved at this time.${adminNotes ? ` Feedback: "${adminNotes}"` : ''}`,
                type: 'warning',
                link: '/partner-portal/job-openings',
            });
        }

        // Deduplicate by email — the $or query can return the job creator twice:
        // once as an org partner member and once by their _id.
        const partnerUsersRaw = await User.find({
            $or: [
                { orgId: new Types.ObjectId(partnerOrgId as string), role: 'partner' },
                ...(createdByUserId && Types.ObjectId.isValid(createdByUserId as string) ? [{ _id: new Types.ObjectId(createdByUserId as string) }] : []),
            ]
        }).select('email fullName').lean();

        const seenRejectedEmails = new Set<string>();
        const uniquePartnerUsers = partnerUsersRaw.filter(pu => {
            if (!pu.email) return false;
            const key = pu.email.toLowerCase().trim();
            if (seenRejectedEmails.has(key)) return false;
            seenRejectedEmails.add(key);
            return true;
        });

        // Partner emails — only when not opted out
        if (await isPartnerEmailEnabled(partnerOrgId as string)) {
            const unsubUrl = `${env.CLIENT_URL}/partner-portal/unsubscribe?token=${generatePartnerUnsubscribeToken(String(partnerOrgId))}`;
            for (const pu of uniquePartnerUsers) {
                try {
                    await sendPartnerJobOpeningRejectedEmail(pu.email!, pu.fullName || 'Partner', title, adminNotes, unsubUrl);
                } catch (emailErr) {
                    console.error(`[Event:jobOpening.rejected] Email error for ${pu.email}:`, emailErr);
                }
            }
        }
    } catch (err) {
        console.error('[Event:jobOpening.rejected] Error:', err);
    }
});

/**
 * jobApplication.submitted
 * Emitted when a candidate submits an application for an open job.
 * 1. Notifies candidate (in-app + email confirmation).
 * 2. Notifies partner (in-app + email alert).
 */
notificationEmitter.on('jobApplication.submitted', async ({ applicationId, userId, userName, jobTitle, partnerOrgName, partnerOrgId, jobOpeningId }) => {
    try {
        // 1. Candidate confirmation
        const userObjId = new Types.ObjectId(userId as string);
        await Notification.create({
            userId: userObjId,
            title: 'Application Received',
            message: `Your application for "${jobTitle}" at ${partnerOrgName} has been submitted successfully.`,
            type: 'success',
            link: '/dashboard/job-openings',
        });

        const user = await User.findById(userObjId).select('email fullName emailNotificationsEnabled').lean();
        if (user?.email && (user as any).emailNotificationsEnabled !== false) {
            try {
                await sendJobApplicationSubmittedEmail(user.email, user.fullName || userName || 'Participant', jobTitle, partnerOrgName);
            } catch (emailErr) {
                console.error(`[Event:jobApplication.submitted] Candidate email error:`, emailErr);
            }
        }

        // 2. Partner notification: In-app real-time notification
        const partnerUsers = await User.find({
            orgId: new Types.ObjectId(partnerOrgId as string),
            role: 'partner',
        }).select('_id email fullName').lean();

        const partnerNotifications = partnerUsers.map(pu => ({
            userId: pu._id,
            title: 'New Job Opening Application',
            message: `${userName} has applied for your opening "${jobTitle}". Review their profile and CV in your partner portal.`,
            type: 'info' as const,
            link: '/partner-portal/job-openings',
        }));

        if (partnerNotifications.length > 0) {
            await Notification.insertMany(partnerNotifications);
        }

        // 3. Partner Email: Batched/Digest only — do NOT email partners per applicant.
        // If applications for this opening reach 20 unnotified applications, dispatch digest immediately.
        // Otherwise, they are bundled into the scheduled daily digest.
        let targetOpeningId = jobOpeningId;
        if (!targetOpeningId && applicationId) {
            const appDoc = await JobApplication.findById(applicationId).select('jobOpeningId').lean();
            if (appDoc?.jobOpeningId) {
                targetOpeningId = appDoc.jobOpeningId.toString();
            }
        }

        if (targetOpeningId) {
            await checkThresholdAndSendDigest(targetOpeningId);
        }
    } catch (err) {
        console.error('[Event:jobApplication.submitted] Error:', err);
    }
});

/**
 * jobApplication.interview_scheduled
 * Emitted when partner schedules an interview for an applicant.
 * In-app + email to candidate, in-app + email to superadmins/ops.
 */
notificationEmitter.on('jobApplication.interview_scheduled', async ({
    opsEmail, userId, userEmail, userName, jobTitle, partnerOrgName, interviewDate, format, interviewLink, interviewLocation, isReschedule
}: {
    opsEmail: string;
    userId: string;
    userEmail?: string;
    userName?: string;
    jobTitle: string;
    partnerOrgName: string;
    interviewDate: string;
    format: string;
    interviewLink?: string;
    interviewLocation?: string;
    isReschedule?: boolean;
}) => {
    try {
        // 1. Candidate in-app notification
        const userObjId = new Types.ObjectId(userId as string);
        await Notification.create({
            userId: userObjId,
            title: isReschedule ? 'Interview Rescheduled' : 'Interview Scheduled',
            message: isReschedule
                ? `${partnerOrgName} has rescheduled your interview for "${jobTitle}" to ${interviewDate} (${format}).`
                : `${partnerOrgName} has scheduled an interview for "${jobTitle}" on ${interviewDate} (${format}).`,
            type: 'success',
            link: '/dashboard/job-openings',
        });

        // 2. Candidate email
        if (userEmail && (!userId || await isUserEmailEnabled(userId as string))) {
            try {
                await sendJobApplicationInterviewScheduledEmail(
                    userEmail,
                    userName || 'Participant',
                    jobTitle,
                    partnerOrgName,
                    interviewDate,
                    format,
                    interviewLink,
                    interviewLocation,
                    isReschedule || false
                );
            } catch (candEmailErr) {
                console.error(`[Event:jobApplication.interview_scheduled] Candidate email error:`, candEmailErr);
            }
        }

        // 3. Admin & Superadmin in-app notifications
        const admins = await User.find({ role: { $in: ['admin', 'superadmin'] } }).select('_id email role emailNotificationsEnabled').lean();
        const adminNotifications = admins.map(admin => ({
            userId: admin._id,
            title: isReschedule ? 'Job Interview Rescheduled' : 'Job Interview Scheduled',
            message: isReschedule
                ? `${partnerOrgName} rescheduled the interview with ${userName || 'applicant'} for "${jobTitle}" to ${interviewDate} (${format}).`
                : `${partnerOrgName} scheduled an interview with ${userName || 'applicant'} for "${jobTitle}" on ${interviewDate} (${format}).`,
            type: 'info' as const,
            link: '/admin/job-openings',
        }));
        if (adminNotifications.length > 0) {
            await Notification.insertMany(adminNotifications);
        }

        // 4. Admin email alerts (Superadmins + Ops)
        const recipientEmails = new Set<string>();
        for (const admin of admins) {
            if (admin.role === 'superadmin' && (admin as any).emailNotificationsEnabled !== false && admin.email && admin.email.trim().length > 0) {
                recipientEmails.add(admin.email.toLowerCase().trim());
            }
        }
        const effectiveOps = opsEmail || env.OPS_EMAIL || env.EMAIL_REPLY_TO;
        if (effectiveOps && effectiveOps.trim().length > 0) {
            recipientEmails.add(effectiveOps.toLowerCase().trim());
        }

        for (const email of recipientEmails) {
            try {
                await sendAdminJobApplicationInterviewScheduledAlert(
                    email,
                    partnerOrgName,
                    userName || 'Participant',
                    jobTitle,
                    interviewDate,
                    format,
                    interviewLink,
                    interviewLocation,
                    isReschedule || false
                );
            } catch (adminEmailErr) {
                console.error(`[Event:jobApplication.interview_scheduled] Failed sending email to ${email}:`, adminEmailErr);
            }
        }
    } catch (err) {
        console.error('[Event:jobApplication.interview_scheduled] Error:', err);
    }
});

/**
 * jobApplication.reviewed
 * Emitted when partner marks an applicant not selected.
 * In-app alert to candidate; shortlisting remains an internal partner action.
 */
notificationEmitter.on('jobApplication.reviewed', async ({
    userId, jobTitle, partnerOrgName
}) => {
    try {
        const userObjId = new Types.ObjectId(userId as string);
        await Notification.create({
            userId: userObjId,
            title: 'Application Update',
            message: `Thank you for applying for "${jobTitle}" at ${partnerOrgName}. They have chosen to proceed with other candidates at this time.`,
            type: 'info',
            link: '/dashboard/job-openings',
        });
    } catch (err) {
        console.error('[Event:jobApplication.reviewed] Error:', err);
    }
});

/**
 * jobApplication.outcome_logged
 * Emitted when partner records interview outcome for a job opening application.
 */
notificationEmitter.on('jobApplication.outcome_logged', async ({
    opsEmail, orgName, jobTitle, userId, userEmail, userName, outcome,
}) => {
    try {
        const userObjId = new Types.ObjectId(userId as string);
        const isOffer = outcome === 'offer_extended';
        const isNotSelected = outcome === 'not_selected';

        // 1. In-app alert for candidate
        await Notification.create({
            userId: userObjId,
            title: isOffer ? 'Job Offer Extended' : isNotSelected ? 'Application Update' : 'Interview Completed',
            message: isOffer
                ? `Congratulations! ${orgName} has extended an offer for "${jobTitle}" following your interview.`
                : isNotSelected
                ? `${orgName} has updated your application status for "${jobTitle}". Check your applications dashboard for details.`
                : `${orgName} marked your interview for "${jobTitle}" as completed.`,
            type: isOffer ? 'success' : 'info',
            link: '/dashboard/job-openings',
        });

        // 2. Candidate email on offer
        if (isOffer && userEmail && (!userObjId || await isUserEmailEnabled(userObjId))) {
            try {
                await sendOfferExtendedToIntern(userEmail, userName || 'Participant', orgName);
            } catch (candEmailErr) {
                console.error(`[Event:jobApplication.outcome_logged] Candidate email error:`, candEmailErr);
            }
        }

        // 3. Admin & Superadmin in-app notifications
        const admins = await User.find({ role: { $in: ['admin', 'superadmin'] } }).select('_id email role emailNotificationsEnabled').lean();
        const outcomeLabel = isOffer ? 'Offer Extended' : isNotSelected ? 'Not Selected' : 'Interview Completed';
        const adminNotifications = admins.map(admin => ({
            userId: admin._id,
            title: `Job Interview Outcome: ${outcomeLabel}`,
            message: `${orgName} recorded outcome "${outcomeLabel}" for ${userName || 'applicant'} (${jobTitle}).`,
            type: isOffer ? 'success' as const : 'info' as const,
            link: '/admin/job-openings',
        }));
        if (adminNotifications.length > 0) {
            await Notification.insertMany(adminNotifications);
        }

        // 4. Admin email alerts
        const recipientEmails = new Set<string>();
        for (const admin of admins) {
            if (admin.role === 'superadmin' && (admin as any).emailNotificationsEnabled !== false && admin.email && admin.email.trim().length > 0) {
                recipientEmails.add(admin.email.toLowerCase().trim());
            }
        }
        const effectiveOps = opsEmail || env.OPS_EMAIL || env.EMAIL_REPLY_TO;
        if (effectiveOps && effectiveOps.trim().length > 0) {
            recipientEmails.add(effectiveOps.toLowerCase().trim());
        }

        for (const email of recipientEmails) {
            try {
                await sendOutcomeLoggedAlert(email, orgName, userName || 'Applicant', outcome);
            } catch (adminEmailErr) {
                console.error(`[Event:jobApplication.outcome_logged] Failed sending email to ${email}:`, adminEmailErr);
            }
        }
    } catch (err) {
        console.error('[Event:jobApplication.outcome_logged] Error:', err);
    }
});

/**
 * jobOpening.closed
 * Emitted when a partner closes one of their job openings.
 * 1. Alerts all admins/superadmins in-app.
 * 2. Emails every applicant who was still active at the time of closure.
 */
notificationEmitter.on('jobOpening.closed', async ({
    openingId, title, orgName, partnerOrgId, applicants, emailApplicants, opsEmail,
}: {
    openingId: string;
    title: string;
    orgName: string;
    partnerOrgId: string;
    applicants: { userId: string; fullName: string; email: string }[];
    emailApplicants: { userId: string; fullName: string; email: string }[];
    opsEmail: string;
}) => {
    try {
        // 1. Admin in-app notifications
        const admins = await User.find({ role: { $in: ['admin', 'superadmin'] } }).select('_id').lean();
        const adminNotifications = admins.map(admin => ({
            userId: admin._id,
            title: 'Job Opening Closed by Partner',
            message: `${orgName} has closed the job opening for "${title}". ${applicants.length} applicant(s) have been notified.`,
            type: 'info' as const,
            link: '/admin/job-openings',
        }));
        if (adminNotifications.length > 0) {
            await Notification.insertMany(adminNotifications);
        }

        // 2. In-app notifications for each affected applicant
        if (applicants.length > 0) {
            const candidateNotifications = applicants.map(applicant => ({
                userId: new Types.ObjectId(applicant.userId),
                title: 'Application Update — Position Filled',
                message: `The ${title} position at ${orgName} has been filled. Thank you for applying — we will notify you as new opportunities become available.`,
                type: 'info' as const,
                link: '/dashboard/job-openings',
            }));
            await Notification.insertMany(candidateNotifications);

            // 3. Email each non-shortlisted applicant individually
            for (const applicant of emailApplicants) {
                if (applicant.email && applicant.email.trim().length > 0 && (!applicant.userId || await isUserEmailEnabled(applicant.userId))) {
                    try {
                        await sendJobOpeningClosedEmail(
                            applicant.email,
                            applicant.fullName,
                            title,
                            orgName
                        );
                    } catch (emailErr) {
                        console.error(`[Event:jobOpening.closed] Email error for ${applicant.email}:`, emailErr);
                    }
                }
            }
        }
    } catch (err) {
        console.error('[Event:jobOpening.closed] Error:', err);
    }
});
