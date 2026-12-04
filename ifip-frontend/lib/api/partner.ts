import apiClient, { authClient } from "./client";
import type { HiringOutcome } from "./services";

export const unsubscribePartner = async (
  token: string
): Promise<{ success: boolean; alreadyUnsubscribed?: boolean; message: string }> => {
  const { data } = await apiClient.get(
    `/partners/unsubscribe?token=${encodeURIComponent(token)}&format=json`
  );
  return data;
};

export interface PartnerOrgProfile {
  id: string;
  name: string;
  logoUrl?: string;
  description?: string;
  sectorTags: string[];
  website?: string;
  contactPerson?: string;
  contactEmail?: string;
  contactPhone?: string;
  activeSlots: number;
  openings: PartnerOpening[];
  portalEnabled?: boolean;
  emailNotificationsEnabled?: boolean;
}

export interface PartnerStats {
  availableInterns: number;
  pendingRequests: number;
  confirmedPlacements: number;
  confirmedHires?: number;
  slotsRemaining: number;
  scheduledInterviews?: number;
}

export interface PartnerMeResponse {
  org: PartnerOrgProfile;
  stats: PartnerStats;
}

export interface InternSummary {
  userId: string;
  fullName: string;
  avatarUrl?: string;
  country?: string;
  programInterests: string[];
  matchedInterests?: string[];
  isInterestMatch?: boolean;
  skills: {
    tools: string[];
    languages: string[];
  };
  assessmentStatus: "passed" | "graded" | "pending";
  assessmentScore: number | null;
  interestStatus: "pending" | "approved" | "declined" | null;
  isPlaced: boolean;
}

export interface InternPoolResponse {
  interns: InternSummary[];
  total: number;
  partnerSectorTags?: string[];
}

export interface InternFullProfile {
  userId: string;
  fullName: string;
  avatarUrl?: string;
  country?: string;
  programInterests: string[];
  matchedInterests?: string[];
  isInterestMatch?: boolean;
  motivation?: {
    whyApplying?: string;
    careerGoals?: string;
  };
  academic?: {
    status?: string;
    institution?: string;
    fieldOfStudy?: string;
    qualification?: string;
    gradYear?: number;
  };
  skills?: {
    relevantSkills?: string[];
    tools?: string[];
    programmingLanguages?: string[];
  };
  assessment: {
    status: string;
    score: number | null;
  };
  cvUrl?: string;
  linkedinUrl?: string;
  portfolioUrl?: string;
  interestStatus: "pending" | "approved" | "declined" | null;
  interestId?: string | null;
  isPlaced: boolean;
  email?: string;
  phone?: string;
}

export interface PartnerInterestItem {
  _id: string;
  partnerOrgId: string;
  userId: string;
  role?: string;
  workType?: "Remote" | "Hybrid" | "On-site";
  interestArea?: string;
  note?: string;
  status: "pending" | "approved" | "declined";
  adminReason?: string;
  requestedAt: string;
  reviewedAt?: string;
  intern?: {
    _id: string;
    fullName?: string;
    avatarUrl?: string;
  } | null;
}

export interface PartnerPlacementItem {
  hiringOutcome?: HiringOutcome;
  _id: string;
  userId: string;
  partnerOrgId: string;
  role?: string;
  workType?: "Remote" | "Hybrid" | "On-site";
  areaOfInterest?: string;
  status: "matched" | "interviewing" | "placed" | "declined";
  notes?: string;
  partnerNotes?: string;
  interviewScheduledAt?: string;
  interviewFormat?: "Video" | "Call" | "In-person";
  interviewLink?: string;
  interviewLocation?: string;
  partnerOutcome?: "offer_extended" | "not_selected";
  createdAt: string;
  intern?: {
    fullName?: string;
    avatarUrl?: string;
    email?: string;
    phone?: string;
  };
}

export interface PartnerOpening {
  _id?: string;
  role: string;
  mode: "Remote" | "Hybrid" | "On-site";
  location?: string;
  count: number;
}

export interface PartnerNotificationItem {
  _id: string;
  userId: string;
  title: string;
  message: string;
  type: "info" | "success" | "warning" | "alert";
  read: boolean;
  link?: string;
  createdAt: string;
}

// ─── Partner Portal API Functions ─────────────────────────────────────────────

export const getPartnerMe = async (): Promise<PartnerMeResponse> => {
  const { data } = await authClient.get<PartnerMeResponse>("/partners/me");
  return data;
};

export const getInternPool = async (params?: {
  interest?: string;
  skills?: string;
  assessment?: string;
  sort?: string;
  search?: string;
}): Promise<InternPoolResponse> => {
  const { data } = await authClient.get<InternPoolResponse>("/partners/interns", { params });
  return data;
};

export const getInternProfile = async (userId: string): Promise<InternFullProfile> => {
  const { data } = await authClient.get<InternFullProfile>(`/partners/interns/${userId}`);
  return data;
};

interface CvRequestResult {
  alreadyRequested: boolean;
  emailStatus: "sent" | "failed" | "in_app" | "already_requested";
}

export const requestInternCv = async (userId: string): Promise<CvRequestResult> => {
  const { data } = await authClient.post<CvRequestResult>(`/partners/interns/${userId}/cv-request`);
  return data;
};

export interface ExpressInterestPayload {
  role?: string;
  workType?: "Remote" | "Hybrid" | "On-site";
  interestArea?: string;
  note?: string;
}

export const expressInterest = async (
  userId: string,
  payload?: string | ExpressInterestPayload
) => {
  const body =
    typeof payload === "string"
      ? { userId, note: payload }
      : { userId, ...(payload || {}) };
  const { data } = await authClient.post("/partners/interests", body);
  return data;
};

export const getMyInterests = async (): Promise<{ interests: PartnerInterestItem[] }> => {
  const { data } = await authClient.get<{ interests: PartnerInterestItem[] }>("/partners/interests");
  return data;
};

export const withdrawInterest = async (id: string) => {
  const { data } = await authClient.delete(`/partners/interests/${id}`);
  return data;
};

export const getMyPlacements = async (): Promise<{ placements: PartnerPlacementItem[] }> => {
  const { data } = await authClient.get<{ placements: PartnerPlacementItem[] }>("/partners/placements");
  return data;
};

export const updatePlacementDetails = async (
  placementId: string,
  payload: {
    partnerNotes?: string;
    interviewScheduledAt?: string;
    interviewFormat?: "Video" | "Call" | "In-person";
    interviewLink?: string;
    interviewLocation?: string;
    partnerOutcome?: "offer_extended" | "not_selected";
  }
) => {
  const { data } = await authClient.patch(`/partners/placements/${placementId}`, payload);
  return data;
};

export const logInterview = async (
  placementId: string,
  interviewScheduledAt: string,
  interviewFormat: "Video" | "Call" | "In-person",
  interviewLink?: string,
  interviewLocation?: string
) => {
  const { data } = await authClient.patch(`/partners/placements/${placementId}/interview`, {
    interviewScheduledAt,
    interviewFormat,
    interviewLink,
    interviewLocation,
  });
  return data;
};

export const logOutcome = async (
  placementId: string,
  partnerOutcome: "offer_extended" | "not_selected"
) => {
  const { data } = await authClient.patch(`/partners/placements/${placementId}/outcome`, {
    partnerOutcome,
  });
  return data;
};

export const savePlacementNotes = async (placementId: string, notes: string) => {
  const { data } = await authClient.patch(`/partners/placements/${placementId}/notes`, { notes });
  return data;
};

export const getPartnerNotifications = async (): Promise<{
  notifications: PartnerNotificationItem[];
  unreadCount: number;
}> => {
  const { data } = await authClient.get("/partners/notifications");
  return data;
};

export const markPartnerNotificationRead = async (id: string) => {
  const { data } = await authClient.patch(`/partners/notifications/${id}/read`);
  return data;
};

export const markNotificationRead = markPartnerNotificationRead;

export const markAllPartnerNotificationsRead = async () => {
  const { data } = await authClient.patch("/partners/notifications/read-all");
  return data;
};

export const getPartnerOpenings = async (): Promise<{ openings: PartnerOpening[]; hasOpenings: boolean }> => {
  const { data } = await authClient.get("/partners/openings");
  return data;
};

export const getMyOpenings = async (): Promise<{ openings: PartnerOpening[]; activeSlots: number }> => {
  const { data } = await authClient.get<{ openings: PartnerOpening[]; activeSlots: number }>("/partners/openings");
  return data;
};

export const addOpening = async (opening: PartnerOpening) => {
  const { data } = await authClient.post("/partners/openings", opening);
  return data;
};

export const updateOpening = async (openingId: string, opening: Partial<PartnerOpening>) => {
  const { data } = await authClient.patch(`/partners/openings/${openingId}`, opening);
  return data;
};

export const deleteOpening = async (openingId: string) => {
  const { data } = await authClient.delete(`/partners/openings/${openingId}`);
  return data;
};

export const updatePartnerOpenings = async (payload: {
  hasOpenings: boolean;
  openings: PartnerOpening[];
}) => {
  const { data } = await authClient.put("/partners/openings", payload);
  return data;
};

export const getPartnerSettings = async () => {
  const { data } = await authClient.get("/partners/settings");
  return data;
};

export const updatePartnerSettings = async (payload: {
  contactPerson?: string;
  contactPhone?: string;
  contactEmail?: string;
  website?: string;
  description?: string;
  sectorTags?: string[];
  logoUrl?: string;
  emailNotificationsEnabled?: boolean;
}) => {
  const { data } = await authClient.patch("/partners/settings", payload);
  return data;
};

// ─── Admin Partner Portal API Functions ───────────────────────────────────────

export const sendPartnerInvite = async (partnerId: string) => {
  const { data } = await authClient.post(`/admin/partners/${partnerId}/invite`);
  return data;
};

export interface AdminPartnerInterest {
  _id: string;
  partnerOrgId: {
    _id: string;
    name: string;
    logoUrl?: string;
    description?: string;
    website?: string;
    sectorTags?: string[];
    activeSlots?: number;
    contactPerson?: string;
    contactEmail?: string;
    contactPhone?: string;
    portalEnabled?: boolean;
    openings?: Array<{
      role: string;
      mode: "Remote" | "Hybrid" | "On-site";
      location?: string;
      count: number;
    }>;
  };
  userId: {
    _id: string;
    fullName?: string;
    email: string;
    avatarUrl?: string;
    country?: string;
    phone?: string;
  };
  application?: {
    academic?: {
      institution?: string;
      fieldOfStudy?: string;
      qualification?: string;
      gradYear?: number;
    };
    personal?: {
      country?: string;
      stateCity?: string;
      phone?: string;
      linkedInUrl?: string;
    };
    skills?: {
      tools?: string[];
      programmingLanguages?: string[];
    };
    programInterest?: {
      primary?: string | string[];
      secondary?: string;
      areasOfInterest?: string[];
    };
    cvUrl?: string;
    whyApplying?: string;
    careerGoals?: string;
  } | null;
  role?: string;
  workType?: "Remote" | "Hybrid" | "On-site";
  interestArea?: string;
  note?: string;
  status: "pending" | "approved" | "declined";
  adminReason?: string;
  requestedAt: string;
  reviewedAt?: string;
}

export const getAdminPartnerInterests = async (status?: string): Promise<AdminPartnerInterest[]> => {
  const { data } = await authClient.get<AdminPartnerInterest[]>("/admin/partner-interests", {
    params: status ? { status } : {},
  });
  return data;
};

export const approvePartnerInterest = async (id: string) => {
  const { data } = await authClient.patch(`/admin/partner-interests/${id}/approve`);
  return data;
};

export const declinePartnerInterest = async (id: string, adminReason?: string) => {
  const { data } = await authClient.patch(`/admin/partner-interests/${id}/decline`, { adminReason });
  return data;
};

// ═══════════════════════════════════════════════════════════════════════════════
// JOB OPENINGS — Partner Portal APIs
// ═══════════════════════════════════════════════════════════════════════════════

export type JobOpeningStatus = 'pending_review' | 'open' | 'closed' | 'rejected';
export type JobWorkMode = 'Remote' | 'Hybrid' | 'On-site';

export interface JobOpeningItem {
  _id: string;
  partnerOrgId: string;
  title: string;
  description: string;
  department?: string;
  remuneration?: string;
  workMode: JobWorkMode;
  location?: string;
  slots: number;
  requirements: string[];
  adminRequirements?: string[];
  qualifications?: string;
  applicationDeadline?: string;
  status: JobOpeningStatus;
  adminNotes?: string;
  openedAt?: string;
  closedAt?: string;
  applicationCount?: number;
  createdAt: string;
  updatedAt: string;
  partner?: {
    name: string;
    logoUrl?: string;
    contactPerson?: string;
  };
}

export interface JobApplicantRecord {
  hiringOutcome?: HiringOutcome;
  _id: string;
  jobOpeningId: string;
  userId: string;
  cvUrl: string;
  coverNote?: string;
  responses: Array<{ requirement: string; answer: string }>;
  status: 'submitted' | 'under_review' | 'shortlisted' | 'interview_scheduled' | 'interview_completed' | 'offered' | 'not_selected' | 'hired';
  partnerNotes?: string;
  interviewScheduledAt?: string;
  interviewFormat?: 'Video' | 'Call' | 'In-person';
  interviewLink?: string;
  interviewLocation?: string;
  submittedAt: string;
  reviewedAt?: string;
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
}

export const getPartnerJobOpenings = async (): Promise<{ openings: JobOpeningItem[] }> => {
  const { data } = await authClient.get('/partners/job-openings');
  return data;
};

export const getPartnerJobOpeningById = async (id: string): Promise<JobOpeningItem> => {
  const { data } = await authClient.get(`/partners/job-openings/${id}`);
  return data;
};

export const createPartnerJobOpening = async (payload: {
  title: string;
  description?: string;
  department?: string;
  remuneration?: string;
  workMode: JobWorkMode;
  location?: string;
  slots?: number;
  requirements?: string[];
  qualifications?: string;
  applicationDeadline?: string;
}): Promise<{ message: string; opening: JobOpeningItem }> => {
  const { data } = await authClient.post('/partners/job-openings', payload);
  return data;
};

export const updatePartnerJobOpening = async (
  id: string,
  payload: Partial<JobOpeningItem>
): Promise<{ message: string; opening: JobOpeningItem }> => {
  const { data } = await authClient.patch(`/partners/job-openings/${id}`, payload);
  return data;
};

export const deletePartnerJobOpening = async (id: string): Promise<{ message: string }> => {
  const { data } = await authClient.delete(`/partners/job-openings/${id}`);
  return data;
};

export const closePartnerJobOpening = async (
  id: string
): Promise<{ message: string; opening: JobOpeningItem; notified: number }> => {
  const { data } = await authClient.patch(`/partners/job-openings/${id}/close`);
  return data;
};

export const getJobOpeningApplications = async (
  openingId: string
): Promise<{ applications: JobApplicantRecord[]; total: number }> => {
  const { data } = await authClient.get(`/partners/job-openings/${openingId}/applications`);
  return data;
};

export const getJobApplicationById = async (
  openingId: string,
  appId: string
): Promise<JobApplicantRecord> => {
  const { data } = await authClient.get(`/partners/job-openings/${openingId}/applications/${appId}`);
  return data;
};

export const reviewJobApplication = async (
  openingId: string,
  appId: string,
  action: 'shortlisted' | 'not_selected',
  partnerNotes?: string
): Promise<{ message: string; application: JobApplicantRecord }> => {
  const { data } = await authClient.patch(`/partners/job-openings/${openingId}/applications/${appId}/review`, {
    action,
    partnerNotes,
  });
  return data;
};

export const scheduleJobInterview = async (
  openingId: string,
  appId: string,
  details: {
    interviewScheduledAt: string;
    interviewFormat: 'Video' | 'Call' | 'In-person';
    interviewLink?: string;
    interviewLocation?: string;
  }
): Promise<{ message: string; application: JobApplicantRecord }> => {
  const { data } = await authClient.patch(
    `/partners/job-openings/${openingId}/applications/${appId}/interview`,
    details
  );
  return data;
};

export interface PartnerInterviewTask {
  id: string;
  type: 'job_application' | 'placement';
  sourceId: string;
  candidateName: string;
  candidateEmail: string;
  candidatePhone?: string;
  candidateAvatar?: string | null;
  role: string;
  department?: string;
  interviewDate: string;
  interviewFormat: 'Video' | 'Call' | 'In-person';
  interviewLink?: string;
  interviewLocation?: string;
  partnerNotes?: string;
  isOverdue: boolean;
}

export interface PartnerTasksResponse {
  tasks: {
    interviews: PartnerInterviewTask[];
    pendingInterviewsCount: number;
    pendingReviewCount: number;
  };
}

export const getPartnerTasks = async (): Promise<PartnerTasksResponse> => {
  const { data } = await authClient.get('/partners/tasks');
  return data;
};

export const logJobInterviewOutcome = async (
  openingId: string,
  appId: string,
  outcome: 'offer_extended' | 'not_selected' | 'completed',
  partnerNotes?: string
): Promise<{ message: string; application: JobApplicantRecord }> => {
  const { data } = await authClient.patch(
    `/partners/job-openings/${openingId}/applications/${appId}/outcome`,
    { outcome, partnerNotes }
  );
  return data;
};


