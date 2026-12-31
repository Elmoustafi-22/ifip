import axios from "axios";
import apiClient, { authClient } from "./client";

export interface RegistrationNotice { message: string; expiresAt: string }
export const getRegistrationNotice = async (): Promise<RegistrationNotice | null> =>
  (await apiClient.get<RegistrationNotice | null>("/cohort/registration-notice")).data;
export const saveRegistrationNotice = async (payload: RegistrationNotice): Promise<RegistrationNotice> =>
  (await authClient.put<RegistrationNotice>("/cohort/registration-notice", payload)).data;
export const removeRegistrationNotice = async (): Promise<void> => {
  await authClient.delete("/cohort/registration-notice");
};

export type MarketingConsentStatus = "unknown" | "subscribed" | "declined" | "unsubscribed";
export const getMarketingPreference = async (): Promise<{ status: MarketingConsentStatus }> =>
  (await authClient.get<{ status: MarketingConsentStatus }>("/marketing/preference")).data;
export const setMarketingPreference = async (subscribed: boolean): Promise<{ status: MarketingConsentStatus }> =>
  (await authClient.put<{ status: MarketingConsentStatus }>("/marketing/preference", { subscribed })).data;
export const unsubscribeMarketing = async (token: string): Promise<void> => {
  await apiClient.post("/marketing/unsubscribe", { token });
};

export interface MarketingCampaign {
  id: string; name: string; subject: string; message: string; batchSize: number; audienceMode: "selected" | "all_subscribed"; excludeRegistered: boolean;
  attachments: MarketingCampaignAttachment[];
  status: "draft" | "queued" | "processing" | "ready" | "interrupted" | "completed";
  total: number; accepted: number; failed: number; skipped: number; remaining: number; unknown: number; removed: number; registeredSkipped: number;
  sending: number;
  createdAt: string; updatedAt: string;
}
export interface MarketingCampaignAttachment { publicId: string; url: string; filename: string; contentType: string; resourceType: "image" | "raw"; size: number }
export const listMarketingCampaigns = async (): Promise<MarketingCampaign[]> =>
  (await authClient.get<{ campaigns: MarketingCampaign[] }>("/admin/marketing-campaigns")).data.campaigns;
export const createMarketingCampaign = async (payload: { name: string; subject: string; message: string; attachments: MarketingCampaignAttachment[]; batchSize: number; audienceMode: "selected" | "all_subscribed"; subscriberIds?: string[]; manualContacts?: { email: string; name?: string }[]; manualConsentConfirmed?: boolean; manualConsentDate?: string; campaignContacts?: { email: string; name?: string }[]; campaignConsentConfirmed?: boolean; campaignEvidence?: string; excludeRegistered: boolean }): Promise<{ campaign: MarketingCampaign; excludedRegistered: number; manualContactsAdded: number }> =>
  (await authClient.post<{ campaign: MarketingCampaign; excludedRegistered: number; manualContactsAdded: number }>("/admin/marketing-campaigns", payload)).data;
export const updateMarketingCampaignContent = async (id: string, payload: { name: string; subject: string; message: string; attachments: MarketingCampaignAttachment[]; batchSize: number }): Promise<MarketingCampaign> =>
  (await authClient.put<{ campaign: MarketingCampaign }>(`/admin/marketing-campaigns/${id}`, payload)).data.campaign;
export const uploadMarketingCampaignAttachment = async (file: File): Promise<MarketingCampaignAttachment> => {
  const formData = new FormData();
  formData.append("file", file);
  return (await authClient.post<{ attachment: MarketingCampaignAttachment }>("/admin/marketing-campaign-attachments", formData, { timeout: 60000 })).data.attachment;
};
export const deleteMarketingCampaignAttachment = async (attachment: MarketingCampaignAttachment): Promise<void> => {
  await authClient.delete("/admin/marketing-campaign-attachments", { data: { publicId: attachment.publicId, resourceType: attachment.resourceType } });
};
export const previewMarketingCampaign = async (id: string): Promise<string> =>
  (await authClient.get<{ html: string }>(`/admin/marketing-campaigns/${id}/preview`)).data.html;
export const previewMarketingCampaignDraft = async (subject: string, message: string, attachments: MarketingCampaignAttachment[]): Promise<string> =>
  (await authClient.post<{ html: string }>("/admin/marketing-campaigns/preview-draft", { subject, message, attachments })).data.html;
export const sendMarketingCampaignTest = async (id: string, email: string, name = ""): Promise<{ message: string }> =>
  (await authClient.post<{ message: string }>(`/admin/marketing-campaigns/${id}/test-send`, { email, name })).data;
export interface MarketingCampaignRecipient {
  subscriberId: string; email: string; name: string; status: "pending" | "sending" | "accepted" | "failed" | "skipped" | "unknown" | "removed" | "registered"; updatedAt: string | null;
}
export const getMarketingCampaignRecipients = async (id: string, offset = 0, limit = 50, status?: "pending", search = "", sortBy: "email" | "name" | "status" | "updatedAt" = "email", sortDirection: "asc" | "desc" = "asc"): Promise<{ total: number; offset: number; limit: number; recipients: MarketingCampaignRecipient[] }> =>
  (await authClient.get<{ total: number; offset: number; limit: number; recipients: MarketingCampaignRecipient[] }>(`/admin/marketing-campaigns/${id}/recipients`, { params: { offset, limit, search, sortBy, sortDirection, ...(status ? { status } : {}) } })).data;
export const getMarketingCampaignAudience = async (id: string): Promise<{ selectedIds: string[]; lockedIds: string[]; excludeRegistered: boolean }> =>
  (await authClient.get<{ selectedIds: string[]; lockedIds: string[]; excludeRegistered: boolean }>(`/admin/marketing-campaigns/${id}/audience`)).data;
export const updateMarketingCampaignAudience = async (id: string, subscriberIds: string[]): Promise<MarketingCampaign> =>
  (await authClient.put<{ campaign: MarketingCampaign }>(`/admin/marketing-campaigns/${id}/audience`, { subscriberIds })).data.campaign;
export interface NewCampaignFormContactsPreview { campaignUpdatedAt: string; contacts: { id: string; email: string; name: string }[] }
export const previewNewMarketingCampaignContacts = async (id: string): Promise<NewCampaignFormContactsPreview> =>
  (await authClient.get<NewCampaignFormContactsPreview>(`/admin/marketing-campaigns/${id}/new-form-contacts`)).data;
export const addNewMarketingCampaignContacts = async (id: string, preview: NewCampaignFormContactsPreview): Promise<{ campaign: MarketingCampaign; added: number }> =>
  (await authClient.post<{ campaign: MarketingCampaign; added: number }>(`/admin/marketing-campaigns/${id}/new-form-contacts`, { campaignUpdatedAt: preview.campaignUpdatedAt, subscriberIds: preview.contacts.map(contact => contact.id) })).data;
export interface MarketingContact {
  _id: string; email: string; name?: string; status: MarketingConsentStatus; source?: string; consentImportedAt?: string; changedAt?: string; isFullLearner?: boolean;
}
export type MarketingContactSort = "email" | "name" | "status" | "changedAt" | "consentImportedAt";
export const listMarketingContacts = async (offset = 0, limit = 50, search = "", status?: MarketingConsentStatus, sortBy: MarketingContactSort = "email", sortDirection: "asc" | "desc" = "asc", includeRegistrationStatus = false, campaignId = ""): Promise<{ contacts: MarketingContact[]; total: number; offset: number; limit: number }> =>
  (await authClient.get<{ contacts: MarketingContact[]; total: number; offset: number; limit: number }>("/admin/marketing-subscribers", { params: { offset, limit, search, sortBy, sortDirection, includeRegistrationStatus, ...(campaignId ? { campaignId } : {}), ...(status ? { status } : {}) } })).data;
export const removeMarketingContact = async (id: string): Promise<{ message: string }> =>
  (await authClient.delete<{ message: string }>(`/admin/marketing-subscribers/${id}`)).data;
export const sendMarketingCampaignBatch = async (id: string): Promise<MarketingCampaign> =>
  (await authClient.post<{ campaign: MarketingCampaign }>(`/admin/marketing-campaigns/${id}/send-batch`)).data.campaign;
export const resumeMarketingCampaign = async (id: string): Promise<MarketingCampaign> =>
  (await authClient.post<{ campaign: MarketingCampaign }>(`/admin/marketing-campaigns/${id}/resume`)).data.campaign;
export const deleteMarketingCampaign = async (id: string): Promise<{ id: string; message: string }> =>
  (await authClient.delete<{ id: string; message: string }>(`/admin/marketing-campaigns/${id}`)).data;
export interface MarketingImportResult {
  imported: number; alreadySubscribed: number; suppressed: number; invalid: number; duplicates: number; eligible: number;
  invalidRows: { row: number; reason: string }[]; consentDate: null; message: string;
}
export interface MarketingImportPreview {
  valid: number; importable: number; alreadySubscribed: number; suppressed: number; invalid: number; duplicates: number;
  invalidRows: { row: number; reason: string }[];
}
export const previewMarketingContacts = async (file: File): Promise<MarketingImportPreview> => {
  const form = new FormData();
  form.append("file", file);
  return (await authClient.post<MarketingImportPreview>("/admin/marketing-subscribers/import-preview", form)).data;
};
export const importMarketingContacts = async (file: File, evidence: string): Promise<MarketingImportResult> => {
  const form = new FormData();
  form.append("file", file);
  form.append("attested", "true");
  form.append("evidence", evidence);
  return (await authClient.post<MarketingImportResult>("/admin/marketing-subscribers/import", form)).data;
};
import {
  Applicant,
  StartApplicationResponse,
  VerifyOtpResponse,
  ResumeResponse,
  SubmitApplicationResponse,
} from "./types";

export const startApplication = async (email: string): Promise<StartApplicationResponse> => {
  const cleanEmail = email.trim().toLowerCase();
  const { data } = await apiClient.post<StartApplicationResponse>("/applicants/start", { email: cleanEmail });
  return data;
};

export const verifyOtp = async (email: string, otp: string, marketingConsent = false): Promise<VerifyOtpResponse> => {
  const cleanEmail = email.trim().toLowerCase();
  const { data } = await apiClient.post<VerifyOtpResponse>("/applicants/verify-otp", { email: cleanEmail, otp, marketingConsent });
  return data;
};

export const resumeApplication = async (token: string): Promise<ResumeResponse> => {
  const { data } = await apiClient.post<ResumeResponse>("/applicants/resume", { token });
  return data;
};

export const getApplicantProfile = async (): Promise<Applicant> => {
  const { data } = await apiClient.get<Applicant>("/applicants/me");
  return data;
};

export const updateApplicantProfile = async (payload: Partial<Applicant>): Promise<Applicant> => {
  const { data } = await apiClient.patch<Applicant>("/applicants/me", payload);
  return data;
};

interface CloudinarySignatureResponse {
  signature: string;
  timestamp: number;
  apiKey: string;
  cloudName: string;
  folder: string;
  /** 'raw' for PDFs; 'image' for images; 'auto' for generic uploads */
  resource_type: string;
  allowed_formats?: string;
  public_id?: string;
}

/** Helper — returns true for errors that will never succeed on a retry (auth/client errors). */
const isNonRetriable = (err: any): boolean => {
  const status: number | undefined = err?.status;
  return status === 400 || status === 401 || status === 403 || status === 404;
};

export const submitApplication = async (): Promise<SubmitApplicationResponse> => {
  const { data } = await apiClient.post<SubmitApplicationResponse>("/applicants/submit");
  return data;
};

export interface InitiatePaymentResponse {
  method?: 'bank_transfer';
  authorizationUrl?: string;
  reference: string;
  pollingToken?: string;
  status?: string;
  bypassPayment?: boolean;
  setPasswordToken?: string;
}

export const initiatePayment = async (couponCode?: string): Promise<InitiatePaymentResponse> => {
  const { data } = await apiClient.post<InitiatePaymentResponse>("/payments/initiate", { couponCode });
  return data;
};

export interface TransferReview {
  review: 'awaiting_proof' | 'under_review' | 'needs_information' | 'approved' | 'closed';
  holdUntil: string;
  feedback?: string;
}

export interface ApplicantBankTransfer extends TransferReview {
  reference: string;
  amount: number;
  currency: string;
  account?: { name: string; bank: string; number: string; routing: string; swift: string; type: string; address: string };
  enrolled: boolean;
  setPasswordToken?: string;
}

export async function getApplicantBankTransfer(signal?: AbortSignal) {
  const { data } = await apiClient.get<{ transfer: ApplicantBankTransfer | null }>("/payments/bank-transfer", { signal });
  return data.transfer;
}

export async function submitApplicantBankTransferProof(proof: FormData) {
  const { data } = await apiClient.post<{ transfer: ApplicantBankTransfer }>("/payments/bank-transfer/proof", proof);
  return data.transfer;
}

export interface ValidateCouponResponse {
  valid: boolean;
  code: string;
  discountPercent: number;
  message: string;
}

export const validateCoupon = async (code: string): Promise<ValidateCouponResponse> => {
  const { data } = await apiClient.post<ValidateCouponResponse>("/payments/coupon/validate", { code });
  return data;
};

export const checkPaymentStatus = async (
  reference: string,
  pollingToken: string,
  transactionId?: string | null,
  status?: string | null,
  signal?: AbortSignal
): Promise<{ status: "pending" | "success" | "failed"; setPasswordToken?: string }> => {
  const params = new URLSearchParams({ token: pollingToken });
  if (transactionId) {
    params.set("transaction_id", transactionId);
  }
  if (status) {
    params.set("status", status);
  }
  const { data } = await apiClient.get<{ status: "pending" | "success" | "failed"; setPasswordToken?: string }>(
    `/payments/${encodeURIComponent(reference)}/status?${params}`,
    { signal, preserveApplicantSession: true },
  );
  return data;
};

export interface CohortStatusResponse {
  count: number;
  cap: number;
  full: boolean;
}

export const getCohortStatus = async (): Promise<CohortStatusResponse> => {
  const { data } = await apiClient.get<CohortStatusResponse>("/applicants/cohort-status");
  return data;
};

export const joinWaitlist = async (email: string): Promise<{ message: string }> => {
  const cleanEmail = email.trim().toLowerCase();
  const { data } = await apiClient.post<{ message: string }>("/waitlist", { email: cleanEmail });
  return data;
};

export const getMyApplication = async (): Promise<any> => {
  const { data } = await authClient.get("/applications/me");
  return data;
};

export const updateMyApplication = async (payload: any): Promise<any> => {
  const { data } = await authClient.patch("/applications/me", payload);
  return data;
};

export const uploadCvAuth = async (file: File): Promise<{ cvUrl: string }> => {
  // Step 1: Request signed upload token from backend.
  // Outside the fallback catch so a 401 (expired access token) surfaces immediately.
  const { data: sig } = await authClient.get<CloudinarySignatureResponse>("/uploads/signature-auth");

  // Step 2: Upload directly to Cloudinary CDN from browser.
  // Retry once on transient failures before falling back to the server proxy.
  const buildCloudForm = () => {
    const fd = new FormData();
    fd.append("file", file);
    fd.append("api_key", sig.apiKey);
    fd.append("timestamp", sig.timestamp.toString());
    fd.append("signature", sig.signature);
    fd.append("folder", sig.folder);
    fd.append("resource_type", sig.resource_type);
    fd.append("allowed_formats", "pdf");
    if (sig.public_id) {
      fd.append("public_id", sig.public_id);
    }
    return fd;
  };

  const cloudUrl = `https://api.cloudinary.com/v1_1/${sig.cloudName}/${sig.resource_type}/upload`;

  let cloudinarySecureUrl: string | null = null;
  try {
    const cloudRes = await axios.post<{ secure_url: string }>(cloudUrl, buildCloudForm(), {
      timeout: 120000,
    });
    cloudinarySecureUrl = cloudRes.data.secure_url;
  } catch (cloudErr: any) {
    // Retry once on transient Cloudinary errors (network blip, 5xx)
    console.warn("Cloudinary direct upload failed, retrying once:", cloudErr?.message);
    try {
      const retryRes = await axios.post<{ secure_url: string }>(cloudUrl, buildCloudForm(), {
        timeout: 120000,
      });
      cloudinarySecureUrl = retryRes.data.secure_url;
    } catch (retryErr: any) {
      // Both Cloudinary attempts failed — fall through to server proxy
      console.warn("Cloudinary retry also failed, using server upload fallback:", retryErr?.message);
    }
  }

  if (cloudinarySecureUrl) {
    // Step 3: Save the Cloudinary URL to the user's application DB record.
    const { data: savedData } = await authClient.post<{ cvUrl: string }>("/uploads/save-cv-auth", {
      cvUrl: cloudinarySecureUrl,
    });
    return savedData;
  }

  // Fallback: stream through the server proxy.
  try {
    const legacyFormData = new FormData();
    legacyFormData.append("cv", file);
    const { data } = await authClient.post<{ cvUrl: string }>("/uploads/cv-auth", legacyFormData, {
      timeout: 60000,
    });
    return data;
  } catch (fallbackErr: any) {
    if (isNonRetriable(fallbackErr)) {
      throw fallbackErr; // surface the real error (e.g. expired access token)
    }
    throw new Error(
      fallbackErr?.message ??
        "CV upload failed. Please check your connection and try again."
    );
  }
};

export const uploadAvatarAuth = async (file: File): Promise<{ avatarUrl: string }> => {
  const formData = new FormData();
  formData.append("avatar", file);
  const { data } = await authClient.post<{ avatarUrl: string }>("/uploads/avatar", formData, {
    timeout: 60000,
  });
  return data;
};

export interface CohortConfigResponse {
  cohortStartDate: string;
  cohortCap: number;
  dashboardViewOverride: 'default' | 'coming_soon' | 'unlocked';
  brochureUrl?: string;
}

export const getCohortConfig = async (): Promise<CohortConfigResponse> => {
  const { data } = await authClient.get<CohortConfigResponse>("/cohort/active");
  return data;
};

export interface TopicOutline {
  title: string;
  subtopics?: string[];
  learningActivity?: string;
  materials?: { label: string; url?: string }[];
}

export interface ModuleOutline {
  purpose?: string;
  learningObjectives?: string[];
  topics?: TopicOutline[];
  expectedOutcomes?: string[];
}

export interface ModuleTask {
  title?: string;
  description?: string;
  instructions?: string;
  requiresUpload?: boolean;
  evidenceLabel?: string;
  allowedFileTypes?: string[];
  dueDate?: string | null;
  dueText?: string;
  isRequired?: boolean;
}

export interface LMSModule {
  cohortId?: string | null;
  _id: string;
  title: string;
  description: string;
  order: number;
  weekNumber?: number;
  contentType: 'video' | 'text' | 'quiz' | 'assignment';
  contentUrl?: string;
  recordingUrl?: string | null; // Post-session recording link
  pdfUrl?: string; // Uploaded PDF module document
  pdfFileName?: string; // Original uploaded PDF filename
  body?: string;
  outline?: ModuleOutline;
  moduleTask?: ModuleTask | null;
  estimatedDuration?: number;
  status: 'draft' | 'published' | 'archived' | 'locked' | 'not_started' | 'in_progress' | 'completed' | string;
  moduleStatus?: 'draft' | 'published' | 'archived';
  isLocked?: boolean;
  assessmentId?: string;
  assessmentStatus?: string;
  createdBy?: any;
}

export interface ModuleTaskSubmission {
  _id: string;
  fileUrl?: string;
  fileName?: string;
  files?: { fileUrl: string; fileName?: string }[];
  note?: string;
  status: 'submitted' | 'pending_review' | 'approved' | 'rejected' | 'needs_resubmission' | 'expired';
  pointsAwarded?: number;
  adminFeedback?: string;
  submittedAt?: string;
  attemptNumber?: number;
  userId?: { _id?: string; fullName?: string; email?: string };
}

export interface ModuleTaskStatusResponse {
  moduleTask: ModuleTask | null;
  submissionWindowOpen: boolean;
  latestSubmission: ModuleTaskSubmission | null;
  progressStatus?: string;
}

export interface GroupedModuleTaskSubmission {
  userId: { _id?: string; fullName?: string; email?: string };
  moduleId: string;
  latestSubmission: ModuleTaskSubmission;
  totalAttempts: number;
  allSubmissions: ModuleTaskSubmission[];
}

export interface MyTaskRewardSummary {
  totalAwardedPoints: number;
  passedModules: number;
  status: 'qualified' | 'in_progress';
  message: string;
}

export interface ProgrammeSession {
  _id: string;
  invitedCohortIds?: string[];
  notifyInvitations?: boolean;
  cohortId?: any;
  weekNumber: number;
  sessionDate: string;
  title: string;
  sessionType: 'orientation' | 'live_class' | 'async_module' | 'breakout' | 'assessment' | 'other';
  description?: string;
  moduleId?: any;
  meetingUrl?: string;
  meetingPlatform?: 'zoom' | 'google_meet' | 'teams' | 'other';
  durationMinutes?: number;
  isPublished: boolean;
  order: number;
  createdBy?: any;
  createdAt: string;
  updatedAt: string;
}

export const getLMSModules = async (): Promise<LMSModule[]> => {
  const { data } = await authClient.get<LMSModule[]>("/lms/modules");
  return data;
};

export const getModuleOutline = async (moduleId: string): Promise<LMSModule> => {
  const { data } = await authClient.get<LMSModule>(`/lms/modules/${moduleId}/outline`);
  return data;
};

export const uploadModuleTaskEvidenceAuth = async (file: File): Promise<{ fileUrl: string }> => {
  // Upload via backend proxy — the server streams the file to Cloudinary using
  // the SDK directly (same as CV/avatar uploads). This avoids all client-side
  // Cloudinary signature complexity.
  const fd = new FormData();
  fd.append("file", file);

  const { data } = await authClient.post<{ fileUrl: string }>("/uploads/module-task-evidence", fd);
  return { fileUrl: data.fileUrl };
};

export const uploadResourceFileAuth = async (
  file: File
): Promise<{ fileUrl: string; fileSize?: string; fileName?: string }> => {
  const bytes = file.size || 0;
  let fileSizeStr = "";
  if (bytes >= 1024 * 1024) {
    fileSizeStr = `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  } else if (bytes >= 1024) {
    fileSizeStr = `${Math.round(bytes / 1024)} KB`;
  } else if (bytes > 0) {
    fileSizeStr = `${bytes} B`;
  }

  const ext = file.name.split('.').pop()?.toLowerCase() || '';
  const isImage = ['jpg', 'jpeg', 'png', 'gif', 'webp', 'svg'].includes(ext);
  const isVideo = ['mp4', 'mov', 'webm'].includes(ext);
  const resourceType = isVideo ? 'video' : (isImage ? 'image' : 'auto');

  try {
    // Step 1: Request signed upload token from backend (same pattern as uploadCvAuth)
    const { data: sig } = await authClient.get<CloudinarySignatureResponse>(
      `/uploads/signature-auth?folder=ifipp/resources&resource_type=${resourceType}`
    );

    // Step 2: Upload directly to Cloudinary CDN from browser
    // Note: only fields included in paramsToSign (folder, timestamp) should be in the body
    const buildCloudForm = () => {
      const fd = new FormData();
      fd.append("file", file);
      fd.append("api_key", sig.apiKey);
      fd.append("timestamp", sig.timestamp.toString());
      fd.append("signature", sig.signature);
      fd.append("folder", sig.folder);
      return fd;
    };

    const cloudUrl = `https://api.cloudinary.com/v1_1/${sig.cloudName}/${sig.resource_type || resourceType}/upload`;

    let cloudinarySecureUrl: string | null = null;
    try {
      const cloudRes = await axios.post<{ secure_url: string }>(cloudUrl, buildCloudForm(), {
        timeout: 120000,
      });
      cloudinarySecureUrl = cloudRes.data.secure_url;
    } catch (cloudErr: any) {
      console.warn("Direct Cloudinary resource upload failed, retrying once:", cloudErr?.message);
      try {
        const retryRes = await axios.post<{ secure_url: string }>(cloudUrl, buildCloudForm(), {
          timeout: 120000,
        });
        cloudinarySecureUrl = retryRes.data.secure_url;
      } catch (retryErr: any) {
        console.warn("Direct Cloudinary retry failed, falling back to server proxy:", retryErr?.message);
      }
    }

    if (cloudinarySecureUrl) {
      return {
        fileUrl: cloudinarySecureUrl,
        fileSize: fileSizeStr,
        fileName: file.name,
      };
    }
  } catch (sigErr: any) {
    console.warn("Failed to get upload signature, falling back to server proxy:", sigErr?.message);
  }

  // Fallback: proxy upload through the server
  const fd = new FormData();
  fd.append("file", file);
  const { data } = await authClient.post<{ fileUrl: string; fileSize?: string; fileName?: string }>(
    "/uploads/resource-file",
    fd
  );
  return {
    ...data,
    fileSize: data.fileSize || fileSizeStr,
    fileName: data.fileName || file.name,
  };
};

export const getModuleTaskStatus = async (moduleId: string): Promise<ModuleTaskStatusResponse> => {
  const { data } = await authClient.get<ModuleTaskStatusResponse>(`/lms/modules/${moduleId}/task`);
  return data;
};

export const submitModuleTask = async (
  moduleId: string,
  payload: { fileUrl?: string; fileName?: string; files?: { fileUrl: string; fileName?: string }[]; note?: string }
): Promise<{ message: string; submission?: ModuleTaskSubmission; progress?: any }> => {
  const { data } = await authClient.post<{ message: string; submission?: ModuleTaskSubmission; progress?: any }>(
    `/lms/modules/${moduleId}/task/submit`,
    payload
  );
  return data;
};

export const getModuleTaskSubmissions = async (moduleId: string): Promise<ModuleTaskSubmission[]> => {
  const { data } = await authClient.get<ModuleTaskSubmission[]>(`/lms/modules/${moduleId}/task/submissions`);
  return data;
};

export const getMyTaskRewardSummary = async (): Promise<MyTaskRewardSummary> => {
  const { data } = await authClient.get<MyTaskRewardSummary>('/lms/task-rewards/summary');
  return data;
};

export const getAdminModuleTaskSubmissions = async (moduleId: string, grouped = true): Promise<GroupedModuleTaskSubmission[]> => {
  const { data } = await authClient.get<GroupedModuleTaskSubmission[]>(
    `/admin/modules/${moduleId}/task-submissions${grouped ? '?grouped=true' : ''}`
  );
  return data;
};

export interface TaskRewardSummaryRow {
  userId: string;
  fullName: string;
  email: string;
  totalAwardedPoints: number;
  passedModules: number;
  status: 'qualified' | 'in_progress';
}

export const getTaskRewardSummary = async (cohortId?: string): Promise<{ summary: TaskRewardSummaryRow[]; totalQualified: number; totalParticipants: number }> => {
  const params = cohortId ? { cohortId } : {};
  const { data } = await authClient.get<{ summary: TaskRewardSummaryRow[]; totalQualified: number; totalParticipants: number }>('/admin/task-rewards/summary', { params });
  return data;
};

export const reviewModuleTaskSubmission = async (
  submissionId: string,
  payload: { status: 'approved' | 'rejected' | 'needs_resubmission' | 'pending_review'; pointsAwarded?: number; adminFeedback?: string }
): Promise<{ message: string; submission?: ModuleTaskSubmission }> => {
  const { data } = await authClient.patch<{ message: string; submission?: ModuleTaskSubmission }>(
    `/admin/modules/task-submissions/${submissionId}/review`,
    payload
  );
  return data;
};

export interface NonSubmitter {
  _id: string;
  fullName?: string;
  email: string;
}

export interface NonSubmitterResponse {
  moduleTitle: string;
  moduleTaskTitle: string;
  total: number;
  nonSubmitters: NonSubmitter[];
}

export const getModuleTaskNonSubmitters = async (moduleId: string): Promise<NonSubmitterResponse> => {
  const { data } = await authClient.get<NonSubmitterResponse>(`/admin/modules/${moduleId}/task-non-submitters`);
  return data;
};

export const sendModuleTaskReminder = async (
  moduleId: string,
  userIds?: string[]
): Promise<{ message: string; reminded: number; errors?: string[] }> => {
  const { data } = await authClient.post<{ message: string; reminded: number; errors?: string[] }>(
    `/admin/modules/${moduleId}/task-remind`,
    userIds ? { userIds } : {}
  );
  return data;
};


export const completeLMSModule = async (moduleId: string): Promise<any> => {
  const { data } = await authClient.post("/lms/modules/complete", { moduleId });
  return data;
};

export const getParticipantSchedule = async (): Promise<ProgrammeSession[]> => {
  const { data } = await authClient.get<ProgrammeSession[]>("/lms/schedule");
  return data;
};

export const getUpcomingSessions = async (): Promise<ProgrammeSession[]> => {
  const { data } = await authClient.get<ProgrammeSession[]>("/lms/schedule/upcoming");
  return data;
};

export const getParticipantScheduleMeta = async (): Promise<{ totalWeeks: number }> => {
  const { data } = await authClient.get<{ totalWeeks: number }>("/lms/schedule/meta");
  return data;
};

export interface RegistrationFunnelStep {
  step: number;
  label: string;
  count: number;
}

export interface RegistrationFunnel {
  totalStarted: number;
  inProgress: number;
  byStep: RegistrationFunnelStep[];
  checkoutStarted: number;
  paymentCompleted: number;
  fullyConverted: number;
  dropOffStep: number | null;
  conversionRate: number;
}

export interface AdminStats {
  cohortMetrics?: Record<string, { applications: number; enrolled: number; completed: number; hires: number }>;
  totalHires?: number;
  totalPaid: number;
  activeParticipants: number;
  completedCount: number;
  waitlistCount: number;
  leadSources?: { source: string; count: number }[];
  registrationFunnel?: RegistrationFunnel;
}

export interface Cohort {
  createdAt?: string;
  notifyWaitlist?: boolean;
  _id: string;
  name: string;
  startDate?: string | null;
  endDate?: string | null;
  status: 'upcoming' | 'active' | 'completed';
  registrationStartDate: string;
  registrationEndDate: string;
  cohortCap: number;
  totalWeeks?: number;
}

export const getAdminStats = async (cohortId?: string): Promise<AdminStats> => {
  const params: any = {};
  if (cohortId) params.cohortId = cohortId;
  const { data } = await authClient.get<AdminStats>("/admin/stats", { params });
  return data;
};

export interface AnonApplicant {
  ref: string;           // opaque 8-char token — no PII
  currentStep: number;
  checkoutInitiated: boolean;
  createdAt: string;
  updatedAt: string;
}

export const getRegistrationApplicants = async (
  params: { step?: number; page?: number; limit?: number } = {}
): Promise<{ applicants: AnonApplicant[]; total: number; page: number; pages: number }> => {
  const { data } = await authClient.get("/admin/registration-funnel/applicants", { params });
  return data;
};

export interface PendingPaymentAttempt {
  _id: string;
  provider: 'paystack' | 'flutterwave';
  providerRef: string;
  amount: number;
  currency: string;
  status: 'pending' | 'success' | 'failed';
  bankTransferReview?: 'awaiting_proof' | 'under_review' | 'needs_information' | 'approved' | 'closed';
  webhookVerified: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface PendingApplicant {
  _id: string;
  email: string;
  emailVerified: boolean;
  fullName?: string;
  phone?: string;
  dob?: string;
  gender?: string;
  country?: string;
  stateCity?: string;
  academicInfo?: {
    status?: string;
    institution?: string;
    fieldOfStudy?: string;
    qualification?: string;
    gradYear?: number;
  };
  programInterest?: {
    primary: string[];
    secondary?: string;
  };
  skills?: {
    relevantSkills?: string[];
    tools?: string[];
    hasPriorInternship?: boolean;
    priorInternshipDesc?: string;
    commSkillLevel?: string;
    availability?: string;
  };
  motivation?: {
    whyApplying?: string;
    careerGoals?: string;
  };
  cvUrl?: string;
  linkedinUrl?: string;
  portfolioUrl?: string;
  leadSource?: string;
  levyAcknowledged?: boolean;
  declaration?: {
    confirmed?: boolean;
    signature?: string;
    date?: string;
  };
  currentStep: number;
  isPaid?: boolean;
  expiresAt?: string;
  daysSinceActivity: number;
  paymentAttemptsCount: number;
  paymentAttempts: PendingPaymentAttempt[];
  manualPaymentCohortId?: string | null;
  reminderCount?: number;
  lastReminderSentAt?: string | null;
  reminderHistory?: Array<{
    sentAt: string;
    sentBy?: string;
    subject?: string;
    includeResumeLink?: boolean;
  }>;
  hoursSinceLastReminder?: number | null;
  daysSinceLastReminder?: number | null;
  cooldownActive?: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface PendingApplicantsSummary {
  totalPending: number;
  attemptedPaymentCount: number;
  noAttemptCount: number;
  inactiveDays30Count: number;
  neverRemindedCount?: number;
  recentlyRemindedCount?: number;
  eligibleRemindedCount?: number;
  cooldownHours?: number;
  distinctCountries: string[];
  stepBreakdown: Record<number, number>;
}

export interface PendingApplicantsResponse {
  applicants: PendingApplicant[];
  total: number;
  page: number;
  pages: number;
  summary: PendingApplicantsSummary;
}

export type PendingApplicantWork = "ready_for_reminder" | "payment_review" | "incomplete";

export interface GetPendingApplicantsParams {
  cohortId?: string;
  work?: PendingApplicantWork;
  search?: string;
  country?: string;
  step?: number;
  hasPaymentAttempt?: 'true' | 'false' | 'all';
  paymentStatus?: string;

  programInterest?: string;
  leadSource?: string;
  reminderStatus?: 'all' | 'never' | 'cooldown_active' | 'eligible';
  cooldownHours?: number;
  page?: number;
  limit?: number;
}

export const getPendingApplicants = async (
  params: GetPendingApplicantsParams = {}
): Promise<PendingApplicantsResponse> => {
  const { data } = await authClient.get<PendingApplicantsResponse>("/admin/pending-applicants", { params });
  return data;
};

interface PendingReminderInput {
  cohortId?: string;
  subject?: string;
  message?: string;
  includeResumeLink?: boolean;
}

export interface PendingReminderResult {
  message: string;
  sentCount: number;
  failCount: number;
  skippedCount: number;
  results: { applicantId: string; status: "accepted" | "failed" | "skipped"; reason?: string }[];
}

export const sendPendingApplicantReminder = async (
  applicantId: string,
  payload?: PendingReminderInput,
): Promise<PendingReminderResult> => {
  const { data } = await authClient.post<PendingReminderResult>(
    `/admin/pending-applicants/${applicantId}/remind-email`,
    payload
  );
  return data;
};

export const sendBulkPendingApplicantReminders = async (payload: PendingReminderInput & { applicantIds: string[] }): Promise<PendingReminderResult> => {
  const { data } = await authClient.post<PendingReminderResult>(
    `/admin/pending-applicants/bulk-remind-email`,
    payload
  );
  return data;
};

export const uploadPendingApplicantCv = async (
  applicantId: string,
  file: File,
  notifyApplicant: boolean = true
): Promise<{ message: string; applicantId: string; cvUrl: string; emailSent?: boolean }> => {
  const formData = new FormData();
  formData.append("cv", file);
  formData.append("notifyApplicant", String(notifyApplicant));
  const { data } = await authClient.post<{ message: string; applicantId: string; cvUrl: string; emailSent?: boolean }>(
    `/admin/pending-applicants/${applicantId}/upload-cv`,
    formData,
    { timeout: 60000 }
  );
  return data;
};


export interface AdminUser {
  _id: string;
  email: string;
  fullName?: string;
  role: 'applicant' | 'participant' | 'admin' | 'superadmin';
  country?: string;
  title?: string;
  avatarUrl?: string;
  createdAt: string;
  isConfigured?: boolean;
  lastLoginAt?: string;
  application?: {
    _id?: string;
    status: string;
    submittedAt: string;
    cohortId?: string;
    fullName?: string;
    country?: string;
    avatarUrl?: string;
    academicInfo?: {
      institution?: string;
      fieldOfStudy?: string;
      qualification?: string;
      gradYear?: string;
    };
    programInterest?: {
      primary?: string[];
    };
    skills?: {
      relevantSkills?: string[];
    };
    motivation?: {
      whyApplying?: string;
    };
    cvUrl?: string;
  };
}

export interface AdminUsersResponse {
  users: AdminUser[];
  total: number;
  page: number;
  pages: number;
  roleBreakdown: Record<string, number>;
}

export const getAdminUsers = async (params?: {
  role?: string;
  search?: string;
  page?: number;
  limit?: number;
  cohortId?: string;
}): Promise<AdminUsersResponse> => {
  const { data } = await authClient.get<AdminUsersResponse>("/admin/users", { params });
  return data;
};

export interface AuditLogItem {
  _id: string;
  userId: string;
  userEmail: string;
  userRole: string;
  action: string;
  description: string;
  ipAddress?: string;
  userAgent?: string;
  targetId?: string;
  targetType?: string;
  createdAt: string;
}

export interface AuditLogsResponse {
  logs: AuditLogItem[];
  total: number;
  page: number;
  pages: number;
}

export const getAuditLogs = async (params?: {
  search?: string;
  page?: number;
  limit?: number;
  action?: string;
  role?: string;
}): Promise<AuditLogsResponse> => {
  const { data } = await authClient.get<AuditLogsResponse>("/admin/audit-logs", { params });
  return data;
};


export const getAdminApplications = async (status?: string, search?: string, cohortId?: string): Promise<any[]> => {
  const params: any = {};
  if (status) params.status = status;
  if (search) params.search = search;
  if (cohortId) params.cohortId = cohortId;
  const { data } = await authClient.get<any[]>("/admin/applications", { params });
  return data;
};

export interface ExportApplicantsParams {
  type?: 'all' | 'paid' | 'unpaid';
  cohortId?: string;
  work?: PendingApplicantWork;
  reminderStatus?: GetPendingApplicantsParams['reminderStatus'];
  status?: string;
  step?: number;
  hasPaymentAttempt?: 'true' | 'false' | 'all';
  paymentStatus?: string;
  country?: string;
  programInterest?: string;
  leadSource?: string;
  search?: string;
  startDate?: string;
  endDate?: string;
}

export const downloadApplicantsCSV = async (params: ExportApplicantsParams = {}): Promise<void> => {
  const cleanParams: any = {};
  Object.entries(params).forEach(([k, v]) => {
    if (v !== undefined && v !== null && v !== "" && v !== "all") {
      cleanParams[k] = v;
    } else if (k === "type" && v) {
      cleanParams[k] = v;
    }
  });

  const response = await authClient.get("/admin/applicants/export-csv", {
    params: cleanParams,
    responseType: "blob",
  });

  let filename = `ifip-applicants-insights-${params.type || "all"}-${new Date().toISOString().split("T")[0]}.csv`;
  const disposition = response.headers?.["content-disposition"];
  if (disposition && disposition.includes("filename=")) {
    const match = disposition.match(/filename="?([^"]+)"?/);
    if (match && match[1]) filename = match[1];
  }

  const blob = new Blob([response.data], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.setAttribute("download", filename);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
};

export const assignCohort = async (applicationId: string, cohortId: string): Promise<any> => {
  const { data } = await authClient.patch(`/admin/applications/${applicationId}/cohort`, { cohortId });
  return data;
};

export const withdrawApplication = async (applicationId: string): Promise<any> => {
  const { data } = await authClient.patch(`/admin/applications/${applicationId}/withdraw`);
  return data;
};

/** Manually promote a candidate to placement_ready (admin override). */
export const setApplicationPlacementReady = async (applicationId: string): Promise<any> => {
  const { data } = await authClient.patch(`/admin/applications/${applicationId}/set-placement-ready`);
  return data;
};

export const getCohorts = async (): Promise<Cohort[]> => {
  const { data } = await authClient.get<Cohort[]>("/admin/cohorts");
  return data;
};

export const createCohort = async (payload: { 
  notifyWaitlist?: boolean;
  name: string; 
  startDate?: string | null;
  endDate?: string | null;
  registrationStartDate: string; 
  registrationEndDate: string; 
  cohortCap: number; 
  totalWeeks?: number;
  status?: string 
}): Promise<any> => {
  const { data } = await authClient.post("/admin/cohorts", payload);
  return data;
};

export interface CohortWaitlistStatus {
  pending: number;
  queued: number;
  sending: number;
  sent: number;
  failed: number;
  readyToClear: number;
}

export async function getCohortWaitlistStatus(id: string) {
  const { data } = await authClient.get<CohortWaitlistStatus>(`/admin/cohorts/${id}/waitlist`);
  return data;
}

export async function retryCohortWaitlist(id: string) {
  await authClient.post(`/admin/cohorts/${id}/waitlist/retry`);
}

export async function resendCohortWaitlist(id: string, includeSent: boolean) {
  const { data } = await authClient.post<{ message: string; queued: number }>(`/admin/cohorts/${id}/waitlist/resend`, { includeSent });
  return data;
}

export async function clearConfirmedCohortWaitlist(id: string) {
  const { data } = await authClient.post<{ cleared: number }>(`/admin/cohorts/${id}/waitlist/clear-confirmed`);
  return data;
}

export const hiringOutcomeLabels = {
  selected: "Selected by employer",
  offer_extended: "Offer extended",
  hire_confirmed: "Hire confirmed",
  not_selected: "Not selected",
} as const;

export type HiringOutcome = { status: keyof typeof hiringOutcomeLabels; recordedAt: string };

export async function recordHiringOutcome(kind: "placements" | "job-applications", id: string, payload: {
  status: HiringOutcome["status"]; note: string; previousRecordedAt: string | null;
}) {
  const { data } = await authClient.patch<{ hiringOutcome: HiringOutcome }>(`/admin/hiring-outcomes/${kind}/${id}`, payload);
  return data.hiringOutcome;
}

export type ManualHireParticipant = { userId: string; fullName: string; email: string; cohortId?: string };
export async function searchManualHireParticipants(search: string): Promise<ManualHireParticipant[]> {
  const { data } = await authClient.get<{ participants: ManualHireParticipant[] }>("/admin/manual-hires/options", { params: { search } });
  return data.participants;
}
export async function recordManualHire(userId: string, jobOpeningId: string): Promise<{ message: string }> {
  const { data } = await authClient.post<{ message: string }>("/admin/manual-hires", { userId, jobOpeningId });
  return data;
}

export const updateCohort = async (id: string, payload: { 
  name?: string; 
  startDate?: string | null;
  endDate?: string | null;
  registrationStartDate?: string; 
  registrationEndDate?: string; 
  cohortCap?: number; 
  totalWeeks?: number;
  status?: string 
}): Promise<any> => {
  const { data } = await authClient.patch(`/admin/cohorts/${id}`, payload);
  return data;
};

export interface RegistrationStatus {
  hasActiveCohort: boolean;
  isFull: boolean;
  cohortName?: string;
  cohortStartDate?: string;
  registrationEndDate?: string;
  cap?: number;
  count?: number;
  brochureUrl?: string;
}

export const getRegistrationStatus = async (): Promise<RegistrationStatus> => {
  const { data } = await authClient.get<RegistrationStatus>("/cohort/registration-status");
  return data;
};

export type LevyPricing = Record<"NGN" | "USD", number>;

export const getLevyPricing = async (): Promise<LevyPricing> => {
  const { data } = await apiClient.get<LevyPricing>("/cohort/levy-pricing");
  return data;
};

export const updateLevyPricing = async (amounts: LevyPricing): Promise<LevyPricing> => {
  const { data } = await authClient.patch<LevyPricing>("/admin/levy-pricing", amounts);
  return data;
};

export const updateCohortConfig = async (payload: { startDate?: string; cohortCap?: number; dashboardViewOverride?: string }): Promise<any> => {
  const { data } = await authClient.post("/cohort/active", payload);
  return data;
};

export interface AppNotification {
  _id: string;
  userId: string;
  title: string;
  message: string;
  type: 'info' | 'success' | 'warning' | 'alert';
  read: boolean;
  link?: string;
  createdAt: string;
}

export const getNotifications = async (unreadOnly?: boolean): Promise<AppNotification[]> => {
  const params: any = {};
  if (unreadOnly) params.unread = "true";
  const { data } = await authClient.get<AppNotification[]>("/notifications", { params });
  return data;
};

export interface CvRequestDetails {
  company: {
    name: string;
    description?: string;
    sectorTags?: string[];
    website?: string;
  } | null;
}

export const getCvRequestDetails = async (id: string, signal?: AbortSignal): Promise<CvRequestDetails> => {
  const { data } = await authClient.get<CvRequestDetails>(
    `/notifications/${encodeURIComponent(id)}/cv-request`,
    { signal },
  );
  return data;
};

export const markNotificationRead = async (id: string): Promise<any> => {
  const { data } = await authClient.patch(`/notifications/${id}/read`);
  return data;
};

export const markAllNotificationsRead = async (): Promise<any> => {
  const { data } = await authClient.patch("/notifications/read-all");
  return data;
};

export const deleteNotification = async (id: string): Promise<any> => {
  const { data } = await authClient.delete(`/notifications/${id}`);
  return data;
};

export interface PartnerOrganization {
  _id: string;
  name: string;
  logoUrl?: string;
  description?: string;
  sectorTags: string[];
  activeSlots: number;
}

export interface Placement {
  hiringOutcome?: HiringOutcome;
  _id: string;
  userId: any;
  partnerOrgId: any;
  role?: string;
  workType?: 'Remote' | 'Hybrid' | 'On-site';
  areaOfInterest?: string;
  status: 'matched' | 'interviewing' | 'placed' | 'declined';
  notes?: string;
  partnerNotes?: string;
  interviewScheduledAt?: string;
  interviewFormat?: 'Video' | 'Call' | 'In-person';
  interviewLink?: string;
  interviewLocation?: string;
  partnerOutcome?: 'offer_extended' | 'not_selected';
  createdAt: string;
}

export const getMyPlacement = async (): Promise<Placement> => {
  const { data } = await authClient.get<Placement>("/placements/my");
  return data;
};

export const getAdminPlacements = async (): Promise<Placement[]> => {
  const { data } = await authClient.get<Placement[]>("/placements/admin/placements");
  return data;
};

export const getPartners = async (): Promise<PartnerOrganization[]> => {
  const { data } = await authClient.get<PartnerOrganization[]>("/placements/admin/partners");
  return data;
};

export const createPlacementMatch = async (payload: { userId: string; partnerOrgId: string; areaOfInterest?: string; notes?: string }): Promise<any> => {
  const { data } = await authClient.post("/placements/admin/placements/match", payload);
  return data;
};

export const updatePlacementStatus = async (id: string, status: string, notes?: string): Promise<any> => {
  const { data } = await authClient.patch(`/placements/admin/placements/${id}/status`, { status, notes });
  return data;
};

export const createPartner = async (payload: { name: string; logoUrl?: string; description?: string; sectorTags?: string[]; activeSlots?: number; website?: string; cohorts?: string[] }): Promise<any> => {
  const { data } = await authClient.post("/placements/admin/partners", payload);
  return data;
};

export const getAdminLMSModules = async (): Promise<LMSModule[]> => {
  const { data } = await authClient.get<LMSModule[]>("/admin/modules");
  return data;
};

export const createLMSModule = async (payload: { title: string; description: string; order: number; weekNumber?: number; contentType: string; contentUrl?: string; body?: string; outline?: ModuleOutline; moduleTask?: ModuleTask | null; estimatedDuration?: number; cohortId?: string; status?: string }): Promise<any> => {
  const { data } = await authClient.post("/admin/modules", payload);
  return data;
};

export const updateLMSModule = async (id: string, payload: { title?: string; description?: string; order?: number; weekNumber?: number; contentType?: string; contentUrl?: string; recordingUrl?: string | null; body?: string; outline?: ModuleOutline; moduleTask?: ModuleTask | null; estimatedDuration?: number; cohortId?: string; status?: string }): Promise<any> => {
  const { data } = await authClient.patch(`/admin/modules/${id}`, payload);
  return data;
};

// ─── Certificate Upload Service Functions ────────────────────────────────────

export const uploadAltCertificateFile = async (file: File): Promise<{ certUrl: string }> => {
  const formData = new FormData();
  formData.append('certificate', file);
  const { data } = await authClient.post<{ certUrl: string }>('/uploads/alt-certificate', formData, {
    headers: { 'Content-Type': 'multipart/form-data' },
  });
  return data;
};

export const saveAltCertificateUrl = async (certUrl: string): Promise<{ certUrl: string }> => {
  const { data } = await authClient.post<{ certUrl: string }>('/uploads/alt-certificate-url', { certUrl });
  return data;
};

export const publishLMSModule = async (id: string): Promise<any> => {
  const { data } = await authClient.patch(`/admin/modules/${id}/publish`);
  return data;
};

export const unpublishLMSModule = async (id: string): Promise<any> => {
  const { data } = await authClient.patch(`/admin/modules/${id}/unpublish`);
  return data;
};

export const getAdminModuleOutline = async (id: string): Promise<any> => {
  const { data } = await authClient.get(`/admin/modules/${id}/outline`);
  return data;
};

export const updateAdminModuleOutline = async (id: string, outline: ModuleOutline): Promise<any> => {
  const { data } = await authClient.patch(`/admin/modules/${id}/outline`, { outline });
  return data;
};

export const deleteLMSModule = async (id: string): Promise<any> => {
  const { data } = await authClient.delete(`/admin/modules/${id}`);
  return data;
};

export const getAdminSchedule = async (params?: { cohortId?: string; weekNumber?: number; sessionType?: string; isPublished?: boolean }): Promise<ProgrammeSession[]> => {
  const { data } = await authClient.get<ProgrammeSession[]>("/admin/schedule", { params });
  return data;
};

export const createAdminSession = async (payload: Partial<ProgrammeSession>): Promise<{ message: string; session: ProgrammeSession }> => {
  const { data } = await authClient.post("/admin/schedule", payload);
  return data;
};

export const previewSessionInvitations = async (cohortIds: string[], assignedCohortId: string) => {
  const { data } = await authClient.post<{ count: number; recipients: { userId: string; name: string; email: string }[] }>(
    "/admin/schedule/invitations/preview", { cohortIds, assignedCohortId }
  );
  return data;
};

export const getSessionInvitations = async (id: string) => {
  const { data } = await authClient.get<{ invitations: { _id: string; userId: { fullName?: string; email?: string } | null; status: string; attempts: number }[] }>(
    `/admin/schedule/${id}/invitations`
  );
  return data.invitations;
};

export const retrySessionInvitations = async (id: string) => {
  await authClient.post(`/admin/schedule/${id}/invitations/retry`);
};

export const sendSessionNotice = async (id: string, kind: "update" | "cancellation") => {
  const { data } = await authClient.post<{ queued: number; failed: number }>(
    `/admin/schedule/${id}/invitations/notice`, { kind }
  );
  return data;
};

export const updateAdminSession = async (id: string, payload: Partial<ProgrammeSession>): Promise<{ message: string; session: ProgrammeSession }> => {
  const { data } = await authClient.patch(`/admin/schedule/${id}`, payload);
  return data;
};

export const deleteAdminSession = async (id: string): Promise<any> => {
  const { data } = await authClient.delete(`/admin/schedule/${id}`);
  return data;
};

export const togglePublishSession = async (id: string): Promise<{ message: string; session: ProgrammeSession }> => {
  const { data } = await authClient.patch(`/admin/schedule/${id}/publish`);
  return data;
};

export const bulkPublishScheduleWeek = async (weekNumber: number, isPublished: boolean, cohortId?: string): Promise<any> => {
  const { data } = await authClient.patch("/admin/schedule/bulk-publish", { weekNumber, isPublished, cohortId });
  return data;
};

export const getAdminPartners = async (): Promise<any[]> => {
  const { data } = await authClient.get<any[]>("/placements/admin/partners");
  return data;
};

export const updatePartner = async (id: string, payload: { name?: string; logoUrl?: string; description?: string; sectorTags?: string[]; activeSlots?: number; website?: string; cohorts?: string[] }): Promise<any> => {
  const { data } = await authClient.patch(`/placements/admin/partners/${id}`, payload);
  return data;
};

export const deletePartner = async (id: string): Promise<any> => {
  const { data } = await authClient.delete(`/placements/admin/partners/${id}`);
  return data;
};

export const uploadBrochure = async (file: File): Promise<{ brochureUrl: string }> => {
  const formData = new FormData();
  formData.append("brochure", file);
  const { data } = await authClient.post<{ brochureUrl: string }>("/uploads/brochure", formData, {
    timeout: 60000,
  });
  return data;
};

export const uploadLogo = async (file: File): Promise<{ url: string }> => {
  const formData = new FormData();
  formData.append("logo", file);
  const { data } = await authClient.post<{ url: string }>("/uploads/logo", formData, {
    timeout: 60000,
  });
  return data;
};

export const getActivePartners = async (): Promise<any[]> => {
  const { data } = await apiClient.get<any[]>("/partners/active");
  return data;
};

export const getAdminCohorts = async (): Promise<{ _id: string; name: string; status: string }[]> => {
  const { data } = await authClient.get<{ _id: string; name: string; status: string }[]>("/admin/cohorts");
  return data;
};

// ─── Partner Application (Public) ────────────────────────────────────────────

export interface PartnerApplicationPayload {
  companyName: string;
  contactEmail: string;
  contactPhone: string;
  contactPerson: string;
  website?: string;
  sectorTags?: string[];
  description: string;
  activeSlots?: number;
  logoUrl?: string;
  hasOpenings?: boolean;
  openings?: Array<{ role: string; mode: string; location?: string; count: number }>;
}

export const submitPartnerApplication = async (payload: PartnerApplicationPayload): Promise<{ message: string; applicationId: string }> => {
  const { data } = await apiClient.post<{ message: string; applicationId: string }>("/partners/apply", payload);
  return data;
};

// ─── Partner Applications Admin (Superadmin only) ────────────────────────────

export interface PartnerApplicationRecord {
  _id: string;
  companyName: string;
  contactEmail: string;
  contactPhone: string;
  contactPerson: string;
  website?: string;
  sectorTags: string[];
  description?: string;
  activeSlots: number;
  logoUrl?: string;
  status: 'pending' | 'approved' | 'declined';
  hasOpenings?: boolean;
  openings?: Array<{ role: string; mode: string; location?: string; count: number }>;
  adminNotes?: string;
  reviewedAt?: string;
  createdAt: string;
}

export const getAdminPartnerApplications = async (status?: string): Promise<PartnerApplicationRecord[]> => {
  const params: any = {};
  if (status) params.status = status;
  const { data } = await authClient.get<PartnerApplicationRecord[]>("/admin/partners/applications", { params });
  return data;
};

export const getAdminPartnerApplicationById = async (id: string): Promise<PartnerApplicationRecord> => {
  const { data } = await authClient.get<PartnerApplicationRecord>(`/admin/partners/applications/${id}`);
  return data;
};

export const reviewPartnerApplication = async (
  id: string,
  action: 'approve' | 'decline',
  adminNotes?: string
): Promise<any> => {
  const { data } = await authClient.patch(`/admin/partners/applications/${id}`, { action, adminNotes });
  return data;
};

// ─── Partner Org CRUD Admin (Superadmin only — updated paths) ─────────────────

export const getAdminPartnersV2 = async (): Promise<any[]> => {
  const { data } = await authClient.get<any[]>("/admin/partners");
  return data;
};

export const createPartnerV2 = async (payload: {
  name: string;
  logoUrl?: string;
  description?: string;
  sectorTags?: string[];
  activeSlots?: number;
  website?: string;
  cohorts?: string[];
  contactEmail?: string;
  contactPerson?: string;
}): Promise<any> => {
  const { data } = await authClient.post("/admin/partners", payload);
  return data;
};

export const updatePartnerV2 = async (id: string, payload: {
  name?: string;
  logoUrl?: string;
  description?: string;
  sectorTags?: string[];
  activeSlots?: number;
  website?: string;
  cohorts?: string[];
  contactEmail?: string;
  contactPerson?: string;
  status?: string;
}): Promise<any> => {
  const { data } = await authClient.patch(`/admin/partners/${id}`, payload);
  return data;
};

export const deletePartnerV2 = async (id: string): Promise<any> => {
  const { data } = await authClient.delete(`/admin/partners/${id}`);
  return data;
};

// ─── Form Options Services ───────────────────────────────────────────────────

export interface FormOption {
  _id?: string;
  group: string;
  label: string;
  value: string;
  order: number;
  isActive: boolean;
}

export const getFormOptions = async (group: string): Promise<{ label: string; value: string }[]> => {
  const { data } = await apiClient.get<{ group: string; options: { label: string; value: string }[] }>(
    `/form-options?group=${group}`
  );
  return data.options;
};

export const adminGetFormOptions = async (group: string): Promise<FormOption[]> => {
  const { data } = await authClient.get<{ group: string; options: FormOption[] }>(
    `/admin/form-options?group=${group}`
  );
  return data.options;
};

export const adminCreateFormOption = async (payload: {
  group: string;
  label: string;
  value?: string;
  order?: number;
}): Promise<FormOption> => {
  const { data } = await authClient.post<{ message: string; option: FormOption }>(
    "/admin/form-options",
    payload
  );
  return data.option;
};

export const adminUpdateFormOption = async (
  id: string,
  payload: {
    label?: string;
    value?: string;
    order?: number;
    isActive?: boolean;
  }
): Promise<FormOption> => {
  const { data } = await authClient.patch<{ message: string; option: FormOption }>(
    `/admin/form-options/${id}`,
    payload
  );
  return data.option;
};

export const adminDeleteFormOption = async (id: string): Promise<void> => {
  await authClient.delete(`/admin/form-options/${id}`);
};

export const adminReorderFormOptions = async (
  updates: { id: string; order: number }[]
): Promise<void> => {
  await authClient.post("/admin/form-options/reorder", updates);
};

// ─── Active Openings Services ────────────────────────────────────────────────

export interface ActiveOpening {
  _id?: string;
  title: string;
  department: string;
  workMode: "Remote" | "Hybrid" | "On-site";
  location: string;
  isActive: boolean;
  order: number;
  createdAt?: string;
  updatedAt?: string;
}

interface PublicJobOpening {
  _id: string;
  title: string;
  department?: string;
  workMode: ActiveOpening["workMode"];
  location?: string;
  partnerName?: string;
}

export const getActiveOpenings = async (): Promise<PublicJobOpening[]> => {
  const { data } = await apiClient.get<{ openings: PublicJobOpening[] }>("/active-openings");
  return data.openings;
};

export const adminGetActiveOpenings = async (): Promise<ActiveOpening[]> => {
  const { data } = await authClient.get<{ openings: ActiveOpening[] }>("/admin/active-openings");
  return data.openings;
};

export const adminCreateActiveOpening = async (payload: {
  title: string;
  department: string;
  workMode: "Remote" | "Hybrid" | "On-site";
  location: string;
  order?: number;
}): Promise<ActiveOpening> => {
  const { data } = await authClient.post<{ message: string; opening: ActiveOpening }>(
    "/admin/active-openings",
    payload
  );
  return data.opening;
};

export const adminUpdateActiveOpening = async (
  id: string,
  payload: {
    title?: string;
    department?: string;
    workMode?: "Remote" | "Hybrid" | "On-site";
    location?: string;
    order?: number;
    isActive?: boolean;
  }
): Promise<ActiveOpening> => {
  const { data } = await authClient.patch<{ message: string; opening: ActiveOpening }>(
    `/admin/active-openings/${id}`,
    payload
  );
  return data.opening;
};

export const adminDeleteActiveOpening = async (id: string): Promise<void> => {
  await authClient.delete(`/admin/active-openings/${id}`);
};

export const adminReorderActiveOpenings = async (
  updates: { id: string; order: number }[]
): Promise<void> => {
  await authClient.post("/admin/active-openings/reorder", updates);
};

// ─── Placement Opportunities Services ────────────────────────────────────────

export interface PlacementOpportunity {
  _id?: string;
  category: string;
  roles: string[];
  icon: string;
  isActive: boolean;
  order: number;
  createdAt?: string;
  updatedAt?: string;
}

export const getOpportunities = async (): Promise<PlacementOpportunity[]> => {
  const { data } = await apiClient.get<{ opportunities: PlacementOpportunity[] }>("/placement-opportunities");
  return data.opportunities;
};

export const adminGetOpportunities = async (): Promise<PlacementOpportunity[]> => {
  const { data } = await authClient.get<{ opportunities: PlacementOpportunity[] }>("/admin/placement-opportunities");
  return data.opportunities;
};

export const adminCreateOpportunity = async (payload: {
  category: string;
  roles: string[];
  icon: string;
  order?: number;
}): Promise<PlacementOpportunity> => {
  const { data } = await authClient.post<{ message: string; opportunity: PlacementOpportunity }>(
    "/admin/placement-opportunities",
    payload
  );
  return data.opportunity;
};

export const adminUpdateOpportunity = async (
  id: string,
  payload: {
    category?: string;
    roles?: string[];
    icon?: string;
    order?: number;
    isActive?: boolean;
  }
): Promise<PlacementOpportunity> => {
  const { data } = await authClient.patch<{ message: string; opportunity: PlacementOpportunity }>(
    `/admin/placement-opportunities/${id}`,
    payload
  );
  return data.opportunity;
};

export const adminDeleteOpportunity = async (id: string): Promise<void> => {
  await authClient.delete(`/admin/placement-opportunities/${id}`);
};

export const adminReorderOpportunities = async (
  updates: { id: string; order: number }[]
): Promise<void> => {
  await authClient.post("/admin/placement-opportunities/reorder", updates);
};

// ─── Participant Assessment APIs ──────────────────────────────────────────────

export const getAssessmentForParticipant = async (moduleId: string): Promise<any> => {
  const { data } = await authClient.get(`/lms/modules/${moduleId}/assessment`);
  return data;
};

export const startAssessment = async (moduleId: string): Promise<any> => {
  const { data } = await authClient.post(`/lms/modules/${moduleId}/assessment/start`);
  return data;
};

export const submitAssessment = async (
  moduleId: string,
  payload: { startedAt: string; answers: any[] }
): Promise<any> => {
  const { data } = await authClient.post(`/lms/modules/${moduleId}/assessment/submit`, payload);
  return data;
};

export const getLatestAssessmentResult = async (moduleId: string): Promise<any> => {
  const { data } = await authClient.get(`/lms/modules/${moduleId}/assessment/result`);
  return data;
};

// ─── Admin Assessment APIs ───────────────────────────────────────────────────

export const adminGetAssessments = async (): Promise<any[]> => {
  const { data } = await authClient.get<any[]>("/admin/assessments");
  return data;
};

export const adminGetAssessmentById = async (id: string): Promise<any> => {
  const { data } = await authClient.get(`/admin/assessments/${id}`);
  return data;
};

export const adminCreateAssessment = async (payload: any): Promise<any> => {
  const { data } = await authClient.post("/admin/assessments", payload);
  return data;
};

export const adminUpdateAssessment = async (id: string, payload: any): Promise<any> => {
  const { data } = await authClient.patch(`/admin/assessments/${id}`, payload);
  return data;
};

export const adminPublishAssessment = async (id: string): Promise<any> => {
  const { data } = await authClient.patch(`/admin/assessments/${id}/publish`);
  return data;
};

export const adminArchiveAssessment = async (id: string): Promise<any> => {
  const { data } = await authClient.patch(`/admin/assessments/${id}/archive`);
  return data;
};

export const adminDeleteAssessment = async (id: string): Promise<void> => {
  await authClient.delete(`/admin/assessments/${id}`);
};

export const adminGetAssessmentSubmissions = async (id: string): Promise<any[]> => {
  const { data } = await authClient.get<any[]>(`/admin/assessments/${id}/submissions`);
  return data;
};

export const adminGradeSubmission = async (
  id: string,
  submissionId: string,
  grades: { questionId: string; isCorrect: boolean; pointsAwarded: number }[]
): Promise<any> => {
  const { data } = await authClient.patch(
    `/admin/assessments/${id}/submissions/${submissionId}/grade`,
    { grades }
  );
  return data;
};

export const adminResetAttempts = async (id: string, userId: string): Promise<any> => {
  const { data } = await authClient.post(`/admin/assessments/${id}/submissions/reset`, { userId });
  return data;
};

export const inviteAdmin = async (payload: {
  firstName: string;
  lastName: string;
  email: string;
  role: 'admin' | 'superadmin';
  title: string;
}): Promise<{ message: string }> => {
  const { data } = await authClient.post<{ message: string }>("/admin/users/invite", payload);
  return data;
};

export const resendAdminInvite = async (userId: string): Promise<{ message: string }> => {
  const { data } = await authClient.post<{ message: string }>(`/admin/users/${userId}/resend-invite`);
  return data;
};

// ─── Admin Payment Tracking ───────────────────────────────────────────────────

export interface AdminPayment {
  paymentCohortId?: string | null;
  bankTransfer?: TransferReview & { cohortId: string; bankReference?: string; proofId?: string; transferDate?: string; source?: 'upload' | 'email'; receiptType?: string; creditKey?: string; settledDate?: string };
  transferApplicant?: { fullName?: string; email?: string };
  transferCohort?: string;
  _id: string;
  applicantId: string;
  applicationId?: {
    _id: string;
    fullName?: string;
    status: string;
    submittedAt: string;
    userId?: { email: string };
  };
  provider: 'paystack' | 'flutterwave' | 'manual';
  providerRef: string;
  amount: number;
  currency: string;
  status: 'pending' | 'success' | 'failed';
  type: string;
  webhookVerified: boolean;
  setupEmail?: { status: 'pending' | 'queued' | 'failed'; attemptedAt: string };
  handoff?: { enrolled: boolean; account: 'ready' | 'setup_required' | 'unknown'; setupEmail: 'pending' | 'queued' | 'failed' | 'unknown' };
  receiptUrl?: string;
  paymentMethod?: string;
  manualPaymentNotes?: string;
  recordedByAdminId?: string;
  paystackVerification?: Record<string, unknown>;
  flutterwaveVerification?: Record<string, unknown>;
  fallbackFromRef?: string;
  fallbackReason?: 'currency_unavailable' | 'paystack_auth_rejected';
  reconciliationReason?: 'verification_mismatch' | 'late_success' | 'superseded_cohort';
  createdAt: string;
  updatedAt: string;
}

export interface AdminPaymentsResponse {
  payments: AdminPayment[];
  total: number;
  page: number;
  pages: number;
  summary: {
    pending: number;
    success: number;
    failed: number;
    totalRevenue: number;
    revenueByCurrency: { currency: string; amount: number }[];
  };
}

export const getAdminPayments = async (params?: {
  cohortId?: string;
  bankTransfer?: boolean;
  status?: string;
  provider?: string;
  search?: string;
  page?: number;
  limit?: number;
}): Promise<AdminPaymentsResponse> => {
  const { data } = await authClient.get<AdminPaymentsResponse>('/admin/payments', { params });
  return data;
};

export const getAdminPaymentById = async (id: string): Promise<AdminPayment> => {
  const { data } = await authClient.get<AdminPayment>(`/admin/payments/${id}`);
  return data;
};

export const verifyAdminPaystackPayment = async (id: string, expectedCohortId: string) => {
  const { data } = await authClient.post<{ status: AdminPayment['status']; reconciliationReason?: AdminPayment['reconciliationReason'] }>(
    `/admin/payments/${id}/verify-paystack`, { expectedCohortId }
  );
  return data;
};

export async function submitAdminBankTransferAction(id: string, action: 'proof' | 'approve' | 'review' | 'resend-setup', payload?: FormData | Record<string, string>) {
  const { data } = await authClient.post<{ message?: string }>(`/admin/payments/${id}/bank-transfer/${action}`, payload);
  return data.message;
}

export async function getAdminBankTransferReceipt(id: string) {
  const { data } = await authClient.get<Blob>(`/admin/payments/${id}/bank-transfer/receipt`, { responseType: 'blob' });
  return data;
}

export const resolveAdminPayment = async (
  id: string,
  payload: { status: 'success' | 'failed'; note?: string; expectedCohortId?: string }
): Promise<{ message: string; payment: AdminPayment }> => {
  const { data } = await authClient.patch<{ message: string; payment: AdminPayment }>(
    `/admin/payments/${id}/resolve`,
    payload
  );
  return data;
};

export const recordManualPayment = async (
  applicantId: string,
  formData: FormData
): Promise<{ message: string; payment: AdminPayment; application: any; setPasswordToken?: string }> => {
  const { data } = await authClient.post<{ message: string; payment: AdminPayment; application: any; setPasswordToken?: string }>(
    `/admin/pending-applicants/${applicantId}/record-manual-payment`,
    formData,
    { timeout: 60000 }
  );
  return data;
};
export const prepareCurrentCohortApplicant = async (applicantId: string): Promise<{ applicantId: string; cohortId: string; cohortName: string }> =>
  (await authClient.post<{ applicantId: string; cohortId: string; cohortName: string }>(`/admin/pending-applicants/${applicantId}/prepare-current-cohort`)).data;

export const adminBroadcastNotification = async (payload: {
  targetType: 'paid' | 'pending' | 'all_applicants' | 'individual';
  targetEmail?: string;
  targetCohortId?: string;
  title: string;
  message: string;
  notificationType?: 'info' | 'success' | 'warning' | 'alert';
  link?: string;
}): Promise<{ message: string }> => {
  const { data } = await authClient.post<{ message: string }>("/admin/notifications/broadcast", payload);
  return data;
};
export const previewAdminAnnouncement = async (title: string, message: string): Promise<string> =>
  (await authClient.post<{ html: string }>("/admin/notifications/preview", { title, message })).data.html;

export interface BroadcastRecord {
  _id: string;
  senderEmail: string;
  targetType: 'paid' | 'pending' | 'all_applicants' | 'individual';
  targetCohortName?: string;
  targetEmail?: string;
  title: string;
  message: string;
  link?: string;
  notificationType: string;
  sentAt: string;
}

export const getAdminBroadcasts = async (): Promise<BroadcastRecord[]> => {
  const { data } = await authClient.get<BroadcastRecord[]>("/admin/notifications/broadcasts");
  return data;
};

export interface Coupon {
  _id: string;
  code: string;
  discountPercent: number;
  expiresAt: string;
  expiredMessage: string;
  isActive: boolean;
  maxUses?: number;
  usedCount: number;
  createdByAdminId?: { _id: string; fullName?: string; email?: string };
  createdAt: string;
  updatedAt: string;
}

export interface AdminCouponsResponse {
  coupons: Coupon[];
  total: number;
  page: number;
  pages: number;
  summary: {
    totalCoupons: number;
    activeCoupons: number;
    expiredCoupons: number;
    totalRedemptions: number;
  };
}

export const getAdminCoupons = async (params?: {
  status?: string;
  search?: string;
  page?: number;
  limit?: number;
}): Promise<AdminCouponsResponse> => {
  const { data } = await authClient.get<AdminCouponsResponse>("/admin/coupons", { params });
  return data;
};

export const getAdminCouponById = async (id: string): Promise<{ coupon: Coupon; redemptions: any[] }> => {
  const { data } = await authClient.get<{ coupon: Coupon; redemptions: any[] }>(`/admin/coupons/${id}`);
  return data;
};

export const createAdminCoupon = async (payload: {
  code: string;
  discountPercent: number;
  expiresAt: string;
  expiredMessage: string;
  maxUses?: number | null;
  isActive?: boolean;
}): Promise<{ message: string; coupon: Coupon }> => {
  const { data } = await authClient.post<{ message: string; coupon: Coupon }>("/admin/coupons", payload);
  return data;
};

export const updateAdminCoupon = async (
  id: string,
  payload: {
    code?: string;
    discountPercent?: number;
    expiresAt?: string;
    expiredMessage?: string;
    maxUses?: number | null;
    isActive?: boolean;
  }
): Promise<{ message: string; coupon: Coupon }> => {
  const { data } = await authClient.patch<{ message: string; coupon: Coupon }>(`/admin/coupons/${id}`, payload);
  return data;
};

export const deleteAdminCoupon = async (id: string): Promise<{ message: string }> => {
  const { data } = await authClient.delete<{ message: string }>(`/admin/coupons/${id}`);
  return data;
};

export interface WaitlistEntry {
  _id: string;
  email: string;
  createdAt: string;
}

export interface WaitlistResponse {
  waitlist: WaitlistEntry[];
  total: number;
  page: number;
  pages: number;
}

export const getAdminWaitlist = async (params?: {
  cohortId?: string;
  search?: string;
  page?: number;
  limit?: number;
}): Promise<WaitlistResponse> => {
  const { data } = await authClient.get<WaitlistResponse>("/admin/waitlist", { params });
  return data;
};

export const deleteWaitlistEntry = async (id: string): Promise<{ message: string }> => {
  const { data } = await authClient.delete<{ message: string }>(`/admin/waitlist/${id}`);
  return data;
};

// ─── Resources ────────────────────────────────────────────────────────────────

export interface Resource {
  _id: string;
  title: string;
  description?: string;
  category: string;
  fileUrl: string;
  fileType: 'pdf' | 'pptx' | 'docx' | 'xlsx' | 'link' | 'video' | 'other';
  fileSize?: string;
  cohortId?: string | { _id: string; name?: string; year?: number };
  uploadedBy?: { fullName: string; email: string };
  isPublished?: boolean;
  tags?: string[];
  createdAt: string;
  updatedAt: string;
}

export const getResources = async (params?: {
  category?: string;
}): Promise<Resource[]> => {
  const { data } = await authClient.get<Resource[]>('/resources', { params });
  return data;
};

export interface CreateResourcePayload {
  title: string;
  description: string;
  category?: string;
  fileUrl: string;
  fileType: 'pdf' | 'pptx' | 'docx' | 'xlsx' | 'link' | 'video' | 'other';
  fileSize?: string;
  cohortId?: string;
}

export const createResource = async (payload: CreateResourcePayload): Promise<{ message: string; resource: Resource }> => {
  const { data } = await authClient.post<{ message: string; resource: Resource }>('/resources', payload);
  return data;
};

export const updateResource = async (id: string, payload: Partial<CreateResourcePayload>): Promise<{ message: string; resource: Resource }> => {
  const { data } = await authClient.put<{ message: string; resource: Resource }>(`/resources/${id}`, payload);
  return data;
};

export const deleteResource = async (id: string): Promise<{ message: string }> => {
  const { data } = await authClient.delete<{ message: string }>(`/resources/${id}`);
  return data;
};

// ─── Partner Pool Visibility ──────────────────────────────────────────────────

export interface PartnerPoolVisibilityResponse {
  showAllApplicantsToPartners: boolean;
  message?: string;
}

export const getPartnerPoolVisibility = async (): Promise<PartnerPoolVisibilityResponse> => {
  const { data } = await authClient.get<PartnerPoolVisibilityResponse>('/admin/partner-pool-visibility');
  return data;
};

export const setPartnerPoolVisibility = async (showAll: boolean): Promise<PartnerPoolVisibilityResponse> => {
  const { data } = await authClient.patch<PartnerPoolVisibilityResponse>('/admin/partner-pool-visibility', { showAll });
  return data;
};

export const deleteAdminUser = async (id: string): Promise<{ message: string }> => {
  const { data } = await authClient.delete<{ message: string }>(`/admin/users/${id}`);
  return data;
};

// ═══════════════════════════════════════════════════════════════════════════════
// JOB OPENINGS — Admin & Participant APIs
// ═══════════════════════════════════════════════════════════════════════════════

export interface AdminJobOpeningItem {
  _id: string;
  partnerOrgId: string;
  title: string;
  description: string;
  department?: string;
  remuneration?: string;
  workMode: 'Remote' | 'Hybrid' | 'On-site';
  location?: string;
  slots: number;
  requirements: string[];
  adminRequirements: string[];
  qualifications?: string;
  applicationDeadline?: string;
  status: 'pending_review' | 'open' | 'closed' | 'rejected';
  adminNotes?: string;
  openedAt?: string;
  applicationCount?: number;
  isMigrated?: boolean;
  partner?: {
    name: string;
    logoUrl?: string;
    contactPerson?: string;
    contactEmail?: string;
    sectorTags?: string[];
  };
  applications?: AdminJobApplicationItem[];
  createdAt: string;
  updatedAt: string;
}

export interface AdminJobApplicationItem {
  hiringOutcome?: HiringOutcome;
  _id: string;
  jobOpeningId: string;
  userId: string;
  cvUrl: string;
  coverNote?: string;
  responses: Array<{ requirement: string; answer: string }>;
  status: 'submitted' | 'under_review' | 'shortlisted' | 'interview_scheduled' | 'interview_completed' | 'offered' | 'not_selected';
  partnerNotes?: string;
  interviewScheduledAt?: string;
  interviewFormat?: 'Video' | 'Call' | 'In-person';
  interviewLink?: string;
  interviewLocation?: string;
  submittedAt: string;
  applicant?: {
    fullName?: string;
    avatarUrl?: string;
    country?: string;
    email?: string;
    phone?: string;
  };
  programInterests?: any;
  profile?: {
    programInterest?: any;
    skills?: any;
    academic?: any;
    programCvUrl?: string;
  };
  openingTitle?: string;
  partnerName?: string;
  partnerLogoUrl?: string;
  workMode?: string;
  location?: string;
}

export const getAdminJobOpenings = async (
  status?: string
): Promise<{ openings: AdminJobOpeningItem[]; total: number }> => {
  const { data } = await authClient.get('/admin/job-openings', {
    params: status ? { status } : {},
  });
  return data;
};

export const getAdminJobOpeningById = async (id: string): Promise<AdminJobOpeningItem> => {
  const { data } = await authClient.get(`/admin/job-openings/${id}`);
  return data;
};

export const getAdminJobOpeningApplications = async (
  id: string
): Promise<{ applications: AdminJobApplicationItem[]; total: number }> => {
  const { data } = await authClient.get(`/admin/job-openings/${id}/applications`);
  return data;
};

export const getAllAdminJobApplications = async (): Promise<{
  applications: AdminJobApplicationItem[];
  total: number;
}> => {
  const { data } = await authClient.get('/admin/job-applications');
  return data;
};

export const reviewAdminJobOpening = async (
  id: string,
  payload: {
    action: 'approve' | 'reject';
    adminNotes?: string;
    adminRequirements?: string[];
  }
): Promise<{ message: string; opening: AdminJobOpeningItem }> => {
  const { data } = await authClient.patch(`/admin/job-openings/${id}/review`, payload);
  return data;
};

// ── Participant Job Openings ──────────────────────────────────────────────────

export interface ParticipantJobOpening {
  _id: string;
  partnerOrgId: string;
  title: string;
  description: string;
  department?: string;
  remuneration?: string;
  workMode: 'Remote' | 'Hybrid' | 'On-site';
  location?: string;
  slots: number;
  requirements: string[];
  adminRequirements: string[];
  allRequirements?: string[];
  qualifications?: string;
  applicationDeadline?: string;
  status: 'open';
  openedAt?: string;
  partner?: {
    name: string;
    logoUrl?: string;
    description?: string;
    sectorTags?: string[];
    website?: string;
  };
  applicationCount?: number;
  hasApplied?: boolean;
  existingApplication?: any;
  createdAt: string;
}

export interface TaskEligibilityStatus {
  eligible: boolean;
  message?: string;
  totalRequired: number;
  approvedCount: number;
  pendingCount: number;
  unsubmittedCount: number;
  maxAllowedIncomplete?: number;
  incompleteTasks: Array<{
    moduleId: string;
    moduleTitle: string;
    moduleOrder?: number;
    weekNumber?: number;
    taskTitle?: string;
    submissionStatus: string;
  }>;
}

export const getParticipantJobOpenings = async (
  workMode?: string
): Promise<{ openings: ParticipantJobOpening[] }> => {
  const { data } = await authClient.get('/job-openings', {
    params: workMode ? { workMode } : {},
  });
  return data;
};

export const checkJobEligibility = async (): Promise<TaskEligibilityStatus> => {
  const { data } = await authClient.get('/job-openings/eligibility/check');
  return data;
};

export const getParticipantJobOpeningById = async (id: string): Promise<ParticipantJobOpening> => {
  const { data } = await authClient.get(`/job-openings/${id}`);
  return data;
};

export const applyToJobOpening = async (
  id: string,
  payload: {
    cvUrl: string;
    coverNote?: string;
    responses?: Array<{ requirement: string; answer: string }>;
  }
): Promise<{ message: string; application: any }> => {
  const { data } = await authClient.post(`/job-openings/${id}/apply`, payload);
  return data;
};

export const getMyJobApplications = async (): Promise<{ applications: any[] }> => {
  const { data } = await authClient.get('/job-openings/my-applications');
  return data;
};

export const uploadJobCv = async (file: File): Promise<{ cvUrl: string; fileName: string }> => {
  const formData = new FormData();
  formData.append('cv', file);
  const { data } = await authClient.post('/uploads/job-cv', formData, {
    headers: { 'Content-Type': 'multipart/form-data' },
    timeout: 60000,
  });
  return data;
};




export interface ReminderJobResult extends PendingReminderResult {
  jobId: string;
  status: "queued" | "processing" | "completed" | "interrupted";
  total: number;
}
export const createReminderJob = async (payload: PendingReminderInput & { applicantIds: string[]; requestId: string }): Promise<ReminderJobResult> =>
  (await authClient.post<ReminderJobResult>("/admin/pending-applicants/reminder-jobs", payload)).data;
export const getReminderJob = async (jobId: string): Promise<ReminderJobResult> =>
  (await authClient.get<ReminderJobResult>(`/admin/pending-applicants/reminder-jobs/${encodeURIComponent(jobId)}`)).data;
