import { createReminderJob, getReminderJob } from '../controllers/reminderJobController.js';
import { importMarketingContacts, listMarketingContacts, previewMarketingContacts, removeMarketingContact } from '../controllers/marketingImportController.js';
import { addNewMarketingCampaignContacts, createMarketingCampaign, deleteMarketingCampaign, deleteMarketingCampaignAttachment, getMarketingCampaign, getMarketingCampaignAudience, listMarketingCampaigns, listMarketingCampaignRecipients, previewMarketingCampaign, previewMarketingCampaignDraft, previewNewMarketingCampaignContacts, queueMarketingCampaignBatch, resumeMarketingCampaign, sendMarketingCampaignTest, updateMarketingCampaignAudience, updateMarketingCampaignContent, uploadMarketingCampaignAttachment } from '../controllers/marketingCampaignController.js';
import { Router } from 'express';
import { approveBankTransfer, attachEmailedTransferProof, downloadTransferReceipt, resendTransferSetup, reviewBankTransfer, uploadTransferReceipt } from '../controllers/bankTransferController.js';
import { recordHiringOutcome } from '../controllers/hiringOutcomeController.js';
import { previewCohortTransfer, executeCohortTransfer, listCohortTransfers, reverseCohortTransfer } from '../controllers/cohortTransferController.js';
import multer from 'multer';
import { authenticate, authorize, requireAdminConfirmation } from '../middleware/auth.js';
import { confirmAdminPassword, limitAdminPasswordConfirmation } from '../services/adminPasswordConfirmation.js';
import { updateLevyPricing } from '../controllers/levyPricingController.js';
import {
    getDashboardStats,
    getAdminApplications,
    assignApplicationCohort,
    withdrawApplication,
    setPlacementReady,
    getCohorts,
    createCohort,
    getCohortWaitlistStatus,
    retryCohortWaitlistDelivery,
    resendCohortWaitlistAnnouncement,
    clearConfirmedCohortWaitlist,
    updateCohort,
    deleteCohort,
    createModule,
    updateModule,
    publishModule,
    unpublishModule,
    getAdminModules,
    getModuleOutline,
    updateModuleOutline,
    deleteModule,
    getAdminUsers,
    broadcastCustomNotification,
    previewCustomNotification,
    getBroadcasts,
    inviteAdmin,
    resendSetPasswordLink,
    getAuditLogs,
    getRegistrationApplicants,
    getPendingApplicants,
    prepareCurrentCohortApplicant,
    sendPendingApplicantReminder,
    sendBulkPendingApplicantReminders,
    uploadPendingApplicantCv,
    recordManualPaymentForApplicant,
    getAdminPayments,
    getAdminPaymentById,
    verifyAdminPaystackPayment,
    resolvePayment,
    getWaitlist,
    deleteWaitlistEntry,
    exportApplicantsCSV,
    getPartnerPoolVisibility,
    setPartnerPoolVisibility,
    deleteAdminUser,
    getAdminJobOpenings,
    getManualHireOptions,
    recordManualHire,
    getAdminJobOpeningById,
    getAdminJobOpeningApplications,
    getAllAdminJobApplications,
    reviewJobOpening,
} from '../controllers/adminController.js';
import {
    getAssessments,
    getAssessmentById,
    createAssessment,
    updateAssessment,
    publishAssessment,
    archiveAssessment,
    deleteAssessment,
    getAssessmentSubmissions,
    gradeSubmission,
    resetAttempts,
} from '../controllers/assessmentController.js';
import {
    getPartnerApplications,
    getPartnerApplicationById,
    reviewPartnerApplication,
    getAdminPartners,
    createPartnerOrg,
    updatePartnerOrg,
    deletePartnerOrg,
    sendPartnerInvite,
    getAdminPartnerInterests,
    approvePartnerInterest,
    declinePartnerInterest,
    sendPartnerNotification,
} from '../controllers/partnerController.js';
import {
    adminListOptions,
    adminCreateOption,
    adminUpdateOption,
    adminDeleteOption,
    adminReorderOptions,
} from '../controllers/formOptionController.js';
import {
    adminListOpenings,
    adminCreateOpening,
    adminUpdateOpening,
    adminDeleteOpening,
    adminReorderOpenings,
} from '../controllers/activeOpeningController.js';
import {
    adminListOpportunities,
    adminCreateOpportunity,
    adminUpdateOpportunity,
    adminDeleteOpportunity,
    adminReorderOpportunities,
} from '../controllers/placementOpportunityController.js';
import {
    getAdminCoupons,
    createCoupon,
    getCouponById,
    updateCoupon,
    deleteCoupon,
} from '../controllers/couponController.js';
import {
    getAdminSessions,
    createAdminSession,
    updateAdminSession,
    deleteAdminSession,
    togglePublishSession,
    bulkPublishWeek,
} from '../controllers/programmeSessionController.js';
import { previewSessionInvitations, getSessionInvitations, retrySessionInvitations, sendSessionNotice } from '../controllers/sessionInvitationController.js';
import {
    getAllModuleTaskSubmissions,
    reviewModuleTaskSubmission,
    getTaskRewardSummary,
    getModuleTaskNonSubmitters,
    sendModuleTaskReminder,
} from '../controllers/moduleTaskController.js';

const router = Router();

// All admin routes require authentication
router.use(authenticate);

// ─── Admin + Superadmin ───────────────────────────────────────────────────────
router.use(authorize('admin', 'superadmin'));

router.post('/confirm-password', limitAdminPasswordConfirmation, confirmAdminPassword);
router.get('/stats', getDashboardStats);
router.patch('/hiring-outcomes/:kind/:id', recordHiringOutcome);
router.get('/manual-hires/options', getManualHireOptions);
router.post('/manual-hires', recordManualHire);
router.get('/users', getAdminUsers);
router.post('/users/invite', authorize('superadmin'), inviteAdmin);
router.post('/users/:id/resend-invite', authorize('superadmin'), resendSetPasswordLink);
router.delete('/users/:id', authorize('superadmin'), deleteAdminUser);
router.get('/audit-logs', authorize('superadmin'), getAuditLogs);
router.get('/marketing-campaigns', listMarketingCampaigns);
router.post('/marketing-campaigns', createMarketingCampaign);
router.get('/marketing-campaigns/:id', getMarketingCampaign);
router.put('/marketing-campaigns/:id', updateMarketingCampaignContent);
router.delete('/marketing-campaigns/:id', deleteMarketingCampaign);
router.get('/marketing-campaigns/:id/preview', previewMarketingCampaign);
router.post('/marketing-campaigns/preview-draft', previewMarketingCampaignDraft);
  router.post('/marketing-campaigns/:id/test-send', sendMarketingCampaignTest);
router.get('/marketing-campaigns/:id/recipients', listMarketingCampaignRecipients);
router.get('/marketing-campaigns/:id/audience', getMarketingCampaignAudience);
router.put('/marketing-campaigns/:id/audience', updateMarketingCampaignAudience);
router.get('/marketing-campaigns/:id/new-form-contacts', previewNewMarketingCampaignContacts);
router.post('/marketing-campaigns/:id/new-form-contacts', addNewMarketingCampaignContacts);
router.get('/marketing-subscribers', listMarketingContacts);
router.delete('/marketing-subscribers/:id', removeMarketingContact);
router.post('/marketing-campaigns/:id/send-batch', queueMarketingCampaignBatch);
router.post('/marketing-campaigns/:id/resume', resumeMarketingCampaign);
router.get('/applications', getAdminApplications);
router.get('/applicants/export-csv', exportApplicantsCSV);
router.patch('/applications/:id/cohort', assignApplicationCohort);
router.patch('/applications/:id/withdraw', withdrawApplication);
router.patch('/applications/:id/set-placement-ready', setPlacementReady);
router.post('/notifications/broadcast', broadcastCustomNotification);
router.post('/notifications/preview', previewCustomNotification);
router.get('/notifications/broadcasts', getBroadcasts);

// ── Registration Funnel & Pending Applicants ──────────────────────────
const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 10 * 1024 * 1024 }, // 10MB limit
});

const handleUpload = (fieldName: string) => {
    return (req: any, res: any, next: any) => {
        upload.single(fieldName)(req, res, (err: any) => {
            if (err instanceof multer.MulterError) {
                if (err.code === 'LIMIT_FILE_SIZE') {
                    return res.status(400).json({ message: 'File size exceeds 10MB limit. Please upload a smaller file.' });
                }
                return res.status(400).json({ message: `Upload error: ${err.message}` });
            } else if (err) {
                return res.status(400).json({ message: err.message || 'File upload failed' });
            }
            next();
        });
    };
};

const marketingCsvUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024, files: 1 } });
const marketingAttachmentUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024, files: 1 } });
const handleMarketingAttachmentUpload = (req: any, res: any, next: any) => {
    marketingAttachmentUpload.single('file')(req, res, (err: any) => {
        if (err instanceof multer.MulterError) return res.status(400).json({ message: err.code === 'LIMIT_FILE_SIZE' ? 'Each attachment must be 5 MB or smaller.' : `Attachment upload error: ${err.message}` });
        if (err) return res.status(400).json({ message: err.message || 'Attachment upload failed.' });
        next();
    });
};
const handleMarketingCsvUpload = (req: any, res: any, next: any) => {
    marketingCsvUpload.single('file')(req, res, (err: any) => {
        if (err instanceof multer.MulterError) return res.status(400).json({ message: err.code === 'LIMIT_FILE_SIZE' ? 'CSV files must be 5 MB or smaller.' : `CSV upload error: ${err.message}` });
        if (err) return res.status(400).json({ message: err.message || 'CSV upload failed.' });
        next();
    });
};

router.post('/marketing-campaign-attachments', handleMarketingAttachmentUpload, uploadMarketingCampaignAttachment);
router.delete('/marketing-campaign-attachments', deleteMarketingCampaignAttachment);
router.get('/registration-funnel/applicants', getRegistrationApplicants);
router.post('/marketing-subscribers/import-preview', handleMarketingCsvUpload, previewMarketingContacts);
router.post('/marketing-subscribers/import', handleMarketingCsvUpload, importMarketingContacts);
router.get('/pending-applicants', getPendingApplicants);
router.post('/pending-applicants/reminder-jobs', createReminderJob);
router.get('/pending-applicants/reminder-jobs/:jobId', getReminderJob);
router.post('/pending-applicants/bulk-remind-email', sendBulkPendingApplicantReminders);
router.post('/pending-applicants/:applicantId/remind-email', sendPendingApplicantReminder);
router.post('/pending-applicants/:applicantId/upload-cv', handleUpload('cv'), uploadPendingApplicantCv);
router.post('/pending-applicants/:applicantId/record-manual-payment', requireAdminConfirmation, handleUpload('receipt'), recordManualPaymentForApplicant);
router.post('/pending-applicants/:applicantId/prepare-current-cohort', requireAdminConfirmation, prepareCurrentCohortApplicant);

// ── Payment Tracking & Resolution ────────────────────────────────────
router.get('/payments', getAdminPayments);
router.patch('/levy-pricing', authorize('superadmin'), requireAdminConfirmation, updateLevyPricing);
router.get('/payments/:id', getAdminPaymentById);
router.post('/payments/:id/verify-paystack', requireAdminConfirmation, verifyAdminPaystackPayment);
router.patch('/payments/:id/resolve', requireAdminConfirmation, resolvePayment);
router.get('/payments/:id/bank-transfer/receipt', downloadTransferReceipt);
router.post('/payments/:id/bank-transfer/proof', requireAdminConfirmation, uploadTransferReceipt, attachEmailedTransferProof);
router.post('/payments/:id/bank-transfer/approve', requireAdminConfirmation, approveBankTransfer);
router.post('/payments/:id/bank-transfer/review', requireAdminConfirmation, reviewBankTransfer);
router.post('/payments/:id/bank-transfer/resend-setup', requireAdminConfirmation, resendTransferSetup);

// ── Waitlist Management ──────────────────────────────────────────────
router.get('/waitlist', getWaitlist);
router.delete('/waitlist/:id', deleteWaitlistEntry);

router.get('/cohorts', getCohorts);
router.get('/cohort-transfers', listCohortTransfers);
router.post('/cohort-transfers/preview', previewCohortTransfer);
router.post('/cohort-transfers', requireAdminConfirmation, executeCohortTransfer);
router.post('/cohort-transfers/:id/reverse', requireAdminConfirmation, reverseCohortTransfer);
router.post('/cohorts', createCohort);
router.get('/cohorts/:id/waitlist', getCohortWaitlistStatus);
router.post('/cohorts/:id/waitlist/retry', retryCohortWaitlistDelivery);
router.post('/cohorts/:id/waitlist/resend', requireAdminConfirmation, resendCohortWaitlistAnnouncement);
router.post('/cohorts/:id/waitlist/clear-confirmed', requireAdminConfirmation, clearConfirmedCohortWaitlist);
router.patch('/cohorts/:id', updateCohort);
router.delete('/cohorts/:id', deleteCohort);

router.get('/modules', getAdminModules);
router.post('/modules', createModule);
router.patch('/modules/:id', updateModule);
router.patch('/modules/:id/publish', publishModule);
router.patch('/modules/:id/unpublish', unpublishModule);
router.get('/modules/:id/outline', getModuleOutline);
router.patch('/modules/:id/outline', updateModuleOutline);
router.get('/modules/:id/task-submissions', getAllModuleTaskSubmissions);
router.patch('/modules/task-submissions/:submissionId/review', reviewModuleTaskSubmission);
router.get('/modules/:id/task-non-submitters', getModuleTaskNonSubmitters);
router.post('/modules/:id/task-remind', sendModuleTaskReminder);
router.get('/task-rewards/summary', getTaskRewardSummary);
router.delete('/modules/:id', deleteModule);

// ─── Programme Schedule / Timetable Operations ─────────────────────────
router.get('/schedule', getAdminSessions);
router.post('/schedule', createAdminSession);
router.post('/schedule/invitations/preview', previewSessionInvitations);
router.get('/schedule/:id/invitations', getSessionInvitations);
router.post('/schedule/:id/invitations/retry', retrySessionInvitations);
router.post('/schedule/:id/invitations/notice', sendSessionNotice);
router.patch('/schedule/bulk-publish', bulkPublishWeek);
router.patch('/schedule/:id', updateAdminSession);
router.patch('/schedule/:id/publish', togglePublishSession);
router.delete('/schedule/:id', deleteAdminSession);

// ─── Admin + Superadmin — Assessment Operations ──────────────────────────────
router.get('/assessments', getAssessments);
router.get('/assessments/:id', getAssessmentById);
router.post('/assessments', createAssessment);
router.patch('/assessments/:id', updateAssessment);
router.patch('/assessments/:id/publish', publishAssessment);
router.patch('/assessments/:id/archive', archiveAssessment);
router.delete('/assessments/:id', deleteAssessment);
router.get('/assessments/:id/submissions', getAssessmentSubmissions);
router.patch('/assessments/:id/submissions/:subId/grade', gradeSubmission);
router.post('/assessments/:id/submissions/reset', resetAttempts);

// ─── Superadmin Only — Coupon Code Management ─────────────────────────────────
router.get('/coupons',          authorize('superadmin'), getAdminCoupons);
router.post('/coupons',         authorize('superadmin'), requireAdminConfirmation, createCoupon);
router.get('/coupons/:id',      authorize('superadmin'), getCouponById);
router.patch('/coupons/:id',    authorize('superadmin'), requireAdminConfirmation, updateCoupon);
router.delete('/coupons/:id',   authorize('superadmin'), requireAdminConfirmation, deleteCoupon);

// ─── Superadmin Only — Partner Management ─────────────────────────────────────
// Partner Organizations (direct CRUD & Invite)
router.get('/partners',          authorize('superadmin'), getAdminPartners);
router.post('/partners',         authorize('superadmin'), createPartnerOrg);
router.patch('/partners/:id',    authorize('superadmin'), updatePartnerOrg);
router.delete('/partners/:id',   authorize('superadmin'), deletePartnerOrg);
router.post('/partners/:id/invite', authorize('superadmin'), sendPartnerInvite);

// Partner Applications (review queue)
router.get('/partners/applications',          authorize('superadmin'), getPartnerApplications);
router.get('/partners/applications/:id',      authorize('superadmin'), getPartnerApplicationById);
router.patch('/partners/applications/:id',    authorize('superadmin'), reviewPartnerApplication);

// Partner Interest Requests (Admin + Superadmin review queue)
router.get('/partner-interests',               authorize('admin', 'superadmin'), getAdminPartnerInterests);
router.patch('/partner-interests/:id/approve', authorize('admin', 'superadmin'), approvePartnerInterest);
router.patch('/partner-interests/:id/decline', authorize('admin', 'superadmin'), declinePartnerInterest);

// Partner Push Notification
router.post('/notifications/partner',          authorize('superadmin'), sendPartnerNotification);

// Partner Pool Visibility (Admin & Superadmin toggle)
router.get('/partner-pool-visibility',         authorize('admin', 'superadmin'), getPartnerPoolVisibility);
router.patch('/partner-pool-visibility',       authorize('admin', 'superadmin'), setPartnerPoolVisibility);

// ─── Superadmin Only — Form Options CRUD ──────────────────────────────────────
router.get('/form-options',          authorize('superadmin'), adminListOptions);
router.post('/form-options',         authorize('superadmin'), adminCreateOption);
router.post('/form-options/reorder', authorize('superadmin'), adminReorderOptions);
router.patch('/form-options/:id',    authorize('superadmin'), adminUpdateOption);
router.delete('/form-options/:id',   authorize('superadmin'), adminDeleteOption);

// ─── Superadmin Only — Active Openings CRUD ───────────────────────────────────
router.get('/active-openings',          authorize('superadmin'), adminListOpenings);
router.post('/active-openings',         authorize('superadmin'), adminCreateOpening);
router.post('/active-openings/reorder', authorize('superadmin'), adminReorderOpenings);
router.patch('/active-openings/:id',    authorize('superadmin'), adminUpdateOpening);
router.delete('/active-openings/:id',   authorize('superadmin'), adminDeleteOpening);

// ─── Superadmin Only — Placement Opportunities CRUD ───────────────────────────
router.get('/placement-opportunities',          authorize('superadmin'), adminListOpportunities);
router.post('/placement-opportunities',         authorize('superadmin'), adminCreateOpportunity);
router.post('/placement-opportunities/reorder', authorize('superadmin'), adminReorderOpportunities);
router.patch('/placement-opportunities/:id',    authorize('superadmin'), adminUpdateOpportunity);
// ─── Job Openings Management (Admin + Superadmin) ───────────────────────────
router.get('/job-openings', getAdminJobOpenings);
router.get('/job-openings/:id', getAdminJobOpeningById);
router.get('/job-openings/:id/applications', getAdminJobOpeningApplications);
router.get('/job-applications', getAllAdminJobApplications);
router.patch('/job-openings/:id/review', reviewJobOpening);

export default router;
