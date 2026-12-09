"use client";

import { useEffect, useState, useCallback } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import * as Hi2 from "react-icons/hi2";
import { getAuditLogs, AuditLogItem, AuditLogsResponse, getMyApplication } from "@/lib/api/services";

function formatDate(iso?: string) {
  if (!iso) return "—";
  const d = new Date(iso);
  return d.toLocaleDateString("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

const ROLE_BADGES: Record<string, string> = {
  participant: "bg-teal-50 text-teal-700 border-teal-200",
  partner: "bg-purple-50 text-purple-700 border-purple-200",
  admin: "bg-blue-50 text-blue-700 border-blue-200",
  superadmin: "bg-indigo-50 text-indigo-700 border-indigo-200",
};

const ACTION_COLORS: Record<string, string> = {
  // Participant Actions
  PARTICIPANT_PROFILE_UPDATE: "bg-emerald-50 text-emerald-700 border border-emerald-200",
  PARTICIPANT_CV_UPDATE: "bg-teal-50 text-teal-700 border border-teal-200",
  PARTICIPANT_AVATAR_UPDATE: "bg-cyan-50 text-cyan-700 border border-cyan-200",
  PARTICIPANT_CERTIFICATE_UPDATE: "bg-blue-50 text-blue-700 border border-blue-200",
  MODULE_TASK_SUBMIT: "bg-sky-50 text-sky-700 border border-sky-200",
  ASSESSMENT_SUBMIT: "bg-indigo-50 text-indigo-700 border border-indigo-200",
  USER_PROFILE_UPDATE: "bg-emerald-50 text-emerald-700 border border-emerald-200",
  PASSWORD_CHANGE: "bg-amber-50 text-amber-700 border border-amber-200",
  PASSWORD_RESET: "bg-rose-50 text-rose-700 border border-rose-200",

  // Partner Actions
  PARTNER_SETTINGS_UPDATE: "bg-purple-50 text-purple-700 border border-purple-200",
  PARTNER_INTEREST_EXPRESS: "bg-violet-50 text-violet-700 border border-violet-200",
  PARTNER_INTEREST_WITHDRAW: "bg-amber-50 text-amber-700 border border-amber-200",
  PARTNER_INTERVIEW_SCHEDULE: "bg-fuchsia-50 text-fuchsia-700 border border-fuchsia-200",
  PARTNER_OUTCOME_LOG: "bg-indigo-50 text-indigo-700 border border-indigo-200",
  PARTNER_NOTES_UPDATE: "bg-slate-100 text-slate-700 border border-slate-200",
  PARTNER_OPENING_CREATE: "bg-emerald-50 text-emerald-700 border border-emerald-200",
  PARTNER_OPENING_UPDATE: "bg-blue-50 text-blue-700 border border-blue-200",
  PARTNER_OPENING_DELETE: "bg-red-50 text-red-700 border border-red-200",
  PARTNER_APPLICATION_SUBMIT: "bg-pink-50 text-pink-700 border border-pink-200",

  // Admin & System
  COHORT_CREATE: "bg-emerald-50 text-emerald-700 border border-emerald-100",
  COHORT_UPDATE: "bg-blue-50 text-blue-700 border border-blue-100",
  COHORT_DELETE: "bg-red-50 text-red-700 border border-red-100",
  SYSTEM_CONFIG_UPDATE: "bg-purple-50 text-purple-700 border border-purple-100",
  BROCHURE_UPLOAD: "bg-amber-50 text-amber-700 border border-amber-100",
  ADMIN_INVITE: "bg-rose-50 text-rose-700 border border-rose-100",

  // Auth & Application Events
  USER_LOGIN: "bg-sky-50 text-sky-700 border border-sky-100",
  ADMIN_LOGIN: "bg-indigo-50 text-indigo-700 border border-indigo-100",
  APPLICATION_START: "bg-teal-50 text-teal-700 border border-teal-100",
  OTP_REQUEST_INITIATED: "bg-amber-50 text-amber-700 border border-amber-100",
  OTP_EMAIL_SENT: "bg-sky-50 text-sky-700 border border-sky-100",
  OTP_EMAIL_DELIVERED: "bg-green-50 text-green-700 border border-green-100",
  OTP_EMAIL_DELAYED: "bg-amber-50 text-amber-700 border border-amber-100",
  OTP_EMAIL_BOUNCED: "bg-red-50 text-red-700 border border-red-100",
  OTP_EMAIL_FAILED: "bg-red-50 text-red-700 border border-red-100",
  OTP_EMAIL_COMPLAINED: "bg-red-50 text-red-700 border border-red-100",
  OTP_EMAIL_SUPPRESSED: "bg-red-50 text-red-700 border border-red-100",
  OTP_VERIFIED: "bg-cyan-50 text-cyan-700 border border-cyan-100",
  APPLICATION_SUBMIT: "bg-violet-50 text-violet-700 border border-violet-100",
  PAYMENT_INITIATED: "bg-orange-50 text-orange-700 border border-orange-100",
  PAYMENT_CONFIRMED: "bg-green-50 text-green-700 border border-green-100",
  PAYMENT_FAILED: "bg-red-50 text-red-700 border border-red-100",
  PAYMENT_RESOLVED: "bg-yellow-50 text-yellow-700 border border-yellow-100",
};

const ACTION_LABELS: Record<string, string> = {
  // Participant Actions
  PARTICIPANT_PROFILE_UPDATE: "Participant Profile Updated",
  PARTICIPANT_CV_UPDATE: "CV Document Updated",
  PARTICIPANT_AVATAR_UPDATE: "Profile Photo Updated",
  PARTICIPANT_CERTIFICATE_UPDATE: "Certificate Updated",
  MODULE_TASK_SUBMIT: "Module Task Submitted",
  ASSESSMENT_SUBMIT: "Assessment Completed",
  USER_PROFILE_UPDATE: "Account Profile Updated",
  PASSWORD_CHANGE: "Password Changed",
  PASSWORD_RESET: "Password Reset",

  // Partner Actions
  PARTNER_SETTINGS_UPDATE: "Partner Settings Updated",
  PARTNER_INTEREST_EXPRESS: "Candidate Requested",
  PARTNER_INTEREST_WITHDRAW: "Candidate Request Withdrawn",
  PARTNER_INTERVIEW_SCHEDULE: "Interview Scheduled",
  PARTNER_OUTCOME_LOG: "Placement Outcome Recorded",
  PARTNER_NOTES_UPDATE: "Candidate Notes Updated",
  PARTNER_OPENING_CREATE: "Opening Created",
  PARTNER_OPENING_UPDATE: "Opening Updated",
  PARTNER_OPENING_DELETE: "Opening Deleted",
  PARTNER_APPLICATION_SUBMIT: "Partner Inquiry Submitted",

  // Admin & System
  COHORT_CREATE: "Cohort Created",
  COHORT_UPDATE: "Cohort Updated",
  COHORT_DELETE: "Cohort Deleted",
  SYSTEM_CONFIG_UPDATE: "Config Overrides",
  BROCHURE_UPLOAD: "Brochure Upload",
  ADMIN_INVITE: "Admin Invited",

  // Auth & Application Events
  USER_LOGIN: "User Login",
  ADMIN_LOGIN: "Admin Login",
  APPLICATION_START: "Application Started",
  OTP_REQUEST_INITIATED: "OTP Request Initiated",
  OTP_EMAIL_SENT: "OTP Email Sent",
  OTP_EMAIL_DELIVERED: "OTP Email Delivered",
  OTP_EMAIL_DELAYED: "OTP Email Delayed",
  OTP_EMAIL_BOUNCED: "OTP Email Bounced",
  OTP_EMAIL_FAILED: "OTP Email Failed",
  OTP_EMAIL_COMPLAINED: "OTP Email Complaint",
  OTP_EMAIL_SUPPRESSED: "OTP Email Suppressed",
  OTP_VERIFIED: "OTP Verified",
  APPLICATION_SUBMIT: "Application Submitted",
  PAYMENT_INITIATED: "Payment Initiated",
  PAYMENT_CONFIRMED: "Payment Confirmed",
  PAYMENT_FAILED: "Payment Failed",
  PAYMENT_RESOLVED: "Payment Resolved",
};

export default function AdminAuditLogsPage() {
  const router = useRouter();
  const [authorized, setAuthorized] = useState(false);
  const [authLoading, setAuthLoading] = useState(true);
  
  const [data, setData] = useState<AuditLogsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [activeAction, setActiveAction] = useState("all");
  const [activeRole, setActiveRole] = useState("all");
  const [page, setPage] = useState(1);
  const [selectedLog, setSelectedLog] = useState<AuditLogItem | null>(null);

  useEffect(() => {
    (async () => {
      try {
        const profile = await getMyApplication();
        if (profile?.role === "superadmin") {
          setAuthorized(true);
        } else {
          router.push("/admin?error=unauthorized");
        }
      } catch {
        router.push("/login?session=expired");
      } finally {
        setAuthLoading(false);
      }
    })();
  }, [router]);

  useEffect(() => {
    const t = setTimeout(() => setDebouncedSearch(search), 350);
    return () => clearTimeout(t);
  }, [search]);

  useEffect(() => { setPage(1); }, [activeAction, activeRole, debouncedSearch]);

  const fetchLogs = useCallback(async () => {
    setLoading(true);
    try {
      const result = await getAuditLogs({
        action: activeAction === "all" ? undefined : activeAction,
        role: activeRole === "all" ? undefined : activeRole,
        search: debouncedSearch || undefined,
        page,
        limit: 50,
      });
      setData(result);
    } catch (err) {
      console.error("Failed to load audit logs", err);
    } finally {
      setLoading(false);
    }
  }, [activeAction, activeRole, debouncedSearch, page]);

  useEffect(() => {
    if (authorized) fetchLogs();
  }, [authorized, fetchLogs]);

  if (authLoading) {
    return (
      <div className="flex flex-col items-center justify-center min-h-screen gap-4  font-sans">
        <svg className="animate-spin w-8 h-8 text-[#000666]" fill="none" viewBox="0 0 24 24">
          <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
          <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
        </svg>
        <p className="text-slate-500 text-sm font-medium">Checking privileges…</p>
      </div>
    );
  }

  if (!authorized) return null;

  return (
    <div className="max-w-7xl mx-auto py-10 px-4 sm:px-6 lg:px-8 font-sans  min-h-screen">
      
      {/* Header */}
      <div className="mb-8 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div className="flex items-center gap-3">
          <Link
            href="/admin"
            className="p-2 rounded-xl border border-slate-200/80 bg-white hover:bg-slate-50 text-slate-500 transition-colors"
          >
            <Hi2.HiOutlineArrowLeft className="w-4 h-4" />
          </Link>
          <div>
            <h1 className="text-2xl sm:text-3xl font-black text-[#000666] tracking-tight flex items-center gap-2">
              <Hi2.HiOutlineClipboardDocumentList className="w-7 h-7 text-[#FF9800]" />
              System Audit Logs
            </h1>
            <p className="text-slate-500 text-sm mt-0.5">
              Chronological log of all platform events — user logins, applications, payments, and administrative actions.
            </p>
          </div>
        </div>
        <div>
          <button
            onClick={fetchLogs}
            disabled={loading}
            className="inline-flex items-center gap-2 text-xs font-bold text-slate-500 hover:text-[#000666] border border-slate-200/80 bg-white px-4 py-2.5 rounded-xl transition-all shadow-xs"
          >
            <Hi2.HiOutlineArrowPath className={`w-4 h-4 ${loading ? "animate-spin" : ""}`} />
            Refresh Logs
          </button>
        </div>
      </div>

      {/* Filter Options */}
      <div className="bg-white border border-slate-200/80 rounded-2xl shadow-sm overflow-hidden mb-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 px-5 py-4 border-b border-slate-100 bg-white">
          <div className="flex items-center gap-2.5 flex-wrap">
            <span className="text-xs font-bold text-slate-400">Actor Role:</span>
            <select
              value={activeRole}
              onChange={(e) => {
                setActiveRole(e.target.value);
                setPage(1);
              }}
              className="px-3.5 py-2 border border-slate-200 rounded-xl text-xs font-bold text-slate-600 focus:outline-none focus:ring-1 focus:ring-[#00B0FF] bg-slate-50/50"
            >
              <option value="all">All Roles</option>
              <option value="participant">Participant</option>
              <option value="partner">Partner</option>
              <option value="admin">Admin & Superadmin</option>
            </select>

            <span className="text-xs font-bold text-slate-400 ml-1">Filter Action:</span>
            <select
              value={activeAction}
              onChange={(e) => {
                setActiveAction(e.target.value);
                setPage(1);
              }}
              className="px-3.5 py-2 border border-slate-200 rounded-xl text-xs font-bold text-slate-600 focus:outline-none focus:ring-1 focus:ring-[#00B0FF] bg-slate-50/50"
            >
              <option value="all">All Actions</option>
              <optgroup label="─── Participant Actions">
                <option value="PARTICIPANT_PROFILE_UPDATE">Profile Update</option>
                <option value="PARTICIPANT_CV_UPDATE">CV Upload / Update</option>
                <option value="PARTICIPANT_AVATAR_UPDATE">Profile Photo Update</option>
                <option value="PARTICIPANT_CERTIFICATE_UPDATE">Certificate Upload</option>
                <option value="MODULE_TASK_SUBMIT">Module Task Submission</option>
                <option value="ASSESSMENT_SUBMIT">Assessment Submission</option>
              </optgroup>
              <optgroup label="─── Partner Actions">
                <option value="PARTNER_SETTINGS_UPDATE">Partner Profile Update</option>
                <option value="PARTNER_INTEREST_EXPRESS">Candidate Requested</option>
                <option value="PARTNER_INTEREST_WITHDRAW">Request Withdrawn</option>
                <option value="PARTNER_INTERVIEW_SCHEDULE">Interview Scheduled</option>
                <option value="PARTNER_OUTCOME_LOG">Outcome Recorded</option>
                <option value="PARTNER_NOTES_UPDATE">Candidate Notes Updated</option>
                <option value="PARTNER_OPENING_CREATE">Opening Created</option>
                <option value="PARTNER_OPENING_UPDATE">Opening Updated</option>
                <option value="PARTNER_OPENING_DELETE">Opening Deleted</option>
                <option value="PARTNER_APPLICATION_SUBMIT">Partner Inquiry Submitted</option>
              </optgroup>
              <optgroup label="─── Auth & Security">
                <option value="USER_LOGIN">User Logins</option>
                <option value="ADMIN_LOGIN">Admin Logins</option>
                <option value="PASSWORD_CHANGE">Password Changed</option>
                <option value="PASSWORD_RESET">Password Reset</option>
                <option value="USER_PROFILE_UPDATE">Account Profile Updated</option>
              </optgroup>
              <optgroup label="─── Application & Payment Events">
                <option value="OTP_REQUEST_INITIATED">OTP Request Initiated</option>
                <option value="OTP_EMAIL_SENT">OTP Email Sent</option>
                <option value="OTP_EMAIL_DELIVERED">OTP Email Delivered</option>
                <option value="OTP_EMAIL_DELAYED">OTP Email Delayed</option>
                <option value="OTP_EMAIL_BOUNCED">OTP Email Bounced</option>
                <option value="OTP_EMAIL_FAILED">OTP Email Failed</option>
                <option value="OTP_EMAIL_COMPLAINED">OTP Email Complaint</option>
                <option value="OTP_EMAIL_SUPPRESSED">OTP Email Suppressed</option>
                <option value="APPLICATION_START">Application Started</option>
                <option value="OTP_VERIFIED">OTP Verified</option>
                <option value="APPLICATION_SUBMIT">Application Submitted</option>
                <option value="PAYMENT_INITIATED">Payment Initiated</option>
                <option value="PAYMENT_CONFIRMED">Payment Confirmed</option>
                <option value="PAYMENT_FAILED">Payment Failed</option>
                <option value="PAYMENT_RESOLVED">Payment Resolved (Admin)</option>
              </optgroup>
              <optgroup label="─── Admin Operations">
                <option value="COHORT_CREATE">Cohort Creation</option>
                <option value="COHORT_UPDATE">Cohort Updates</option>
                <option value="COHORT_DELETE">Cohort Deletions</option>
                <option value="SYSTEM_CONFIG_UPDATE">Launch Configurations</option>
                <option value="BROCHURE_UPLOAD">Brochure Uploads</option>
                <option value="ADMIN_INVITE">Admin Invitations</option>
              </optgroup>
            </select>
          </div>
          <div className="relative w-full md:w-80">
            <Hi2.HiOutlineMagnifyingGlass className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400 pointer-events-none" />
            <input
              type="text"
              placeholder="Search email, role, or action..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="w-full pl-9 pr-4 py-2.5 border border-slate-200 rounded-xl text-xs focus:outline-none focus:ring-1 focus:ring-[#00B0FF] bg-white placeholder-slate-400"
            />
          </div>
        </div>

        {/* Logs Table (Desktop) */}
        <div className="hidden md:block overflow-x-auto">
          <table className="min-w-full divide-y divide-slate-100 text-sm">
            <thead className="bg-slate-50">
              <tr>
                <th className="px-5 py-3 text-left text-[9px] font-bold uppercase tracking-wider text-slate-400">Timestamp</th>
                <th className="px-4 py-3 text-left text-[9px] font-bold uppercase tracking-wider text-slate-400">Actor</th>
                <th className="px-4 py-3 text-left text-[9px] font-bold uppercase tracking-wider text-slate-400">Action Type</th>
                <th className="px-5 py-3 text-left text-[9px] font-bold uppercase tracking-wider text-slate-400">Description</th>
                <th className="px-4 py-3 text-left text-[9px] font-bold uppercase tracking-wider text-slate-400">IP Address</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-50">
              {loading ? (
                Array.from({ length: 8 }).map((_, i) => (
                  <tr key={i} className="animate-pulse">
                    <td className="px-5 py-4"><div className="w-32 h-2.5 bg-slate-100 rounded" /></td>
                    <td className="px-4 py-4">
                      <div className="space-y-1">
                        <div className="w-24 h-2.5 bg-slate-100 rounded" />
                        <div className="w-16 h-2 bg-slate-100 rounded" />
                      </div>
                    </td>
                    <td className="px-4 py-4"><div className="w-24 h-4 bg-slate-100 rounded-full" /></td>
                    <td className="px-5 py-4"><div className="w-64 h-2.5 bg-slate-100 rounded" /></td>
                    <td className="px-4 py-4"><div className="w-20 h-2.5 bg-slate-100 rounded" /></td>
                  </tr>
                ))
              ) : !data || data.logs.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-5 py-16 text-center text-slate-400">
                    <Hi2.HiOutlineClock className="w-10 h-10 text-slate-300 mx-auto mb-3" />
                    <p className="font-medium text-sm">No audit logs found.</p>
                  </td>
                </tr>
              ) : (
                data.logs.map((log: AuditLogItem) => {
                  const badgeClass = ACTION_COLORS[log.action] ?? "bg-slate-50 text-slate-600 border-slate-100";
                  const actionLabel = ACTION_LABELS[log.action] ?? log.action;

                  return (
                    <tr
                      key={log._id}
                      onClick={() => setSelectedLog(log)}
                      className="hover:bg-slate-50/60 transition-colors cursor-pointer"
                    >
                      <td className="px-5 py-3.5 text-xs text-slate-500 font-mono">
                        {formatDate(log.createdAt)}
                      </td>
                      <td className="px-4 py-3.5">
                        <div className="font-bold text-[#000666] text-xs leading-none">
                          {log.userEmail}
                        </div>
                        <span className={`text-[9px] uppercase font-bold px-1.5 py-0.5 rounded border mt-1 inline-block tracking-wider ${ROLE_BADGES[log.userRole] ?? "bg-slate-100 text-slate-600 border-slate-200"}`}>
                          {log.userRole}
                        </span>
                      </td>
                      <td className="px-4 py-3.5">
                        <span className={`inline-block text-[9px] font-black uppercase tracking-wider px-2 py-0.5 rounded-md ${badgeClass}`}>
                          {actionLabel}
                        </span>
                      </td>
                      <td className="px-5 py-3.5 text-xs text-slate-700 font-medium">
                        {log.description}
                      </td>
                      <td className="px-4 py-3.5 text-xs text-slate-500 font-mono">
                        {log.ipAddress || "—"}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {/* Logs List (Mobile view) */}
        <div className="block md:hidden divide-y divide-slate-100">
          {loading ? (
            Array.from({ length: 4 }).map((_, i) => (
              <div key={i} className="p-4 animate-pulse space-y-2">
                <div className="flex justify-between">
                  <div className="w-28 h-2.5 bg-slate-100 rounded" />
                  <div className="w-16 h-4 bg-slate-100 rounded-full" />
                </div>
                <div className="w-full h-3 bg-slate-100 rounded" />
                <div className="w-40 h-2 bg-slate-100 rounded" />
              </div>
            ))
          ) : !data || data.logs.length === 0 ? (
            <div className="p-8 text-center text-slate-400">
              <Hi2.HiOutlineClock className="w-10 h-10 text-slate-300 mx-auto mb-3" />
              <p className="font-medium text-sm">No audit logs found.</p>
            </div>
          ) : (
            data.logs.map((log: AuditLogItem) => {
              const badgeClass = ACTION_COLORS[log.action] ?? "bg-slate-50 text-slate-600 border border-slate-100";
              const actionLabel = ACTION_LABELS[log.action] ?? log.action;

              return (
                <div
                  key={log._id}
                  onClick={() => setSelectedLog(log)}
                  className="p-4 space-y-2.5 cursor-pointer hover:bg-slate-50/60 transition-colors"
                >
                  <div className="flex justify-between items-start">
                    <span className="text-[10px] text-slate-400 font-mono">
                      {formatDate(log.createdAt)}
                    </span>
                    <span className={`text-[8px] font-black uppercase tracking-wider px-1.5 py-0.5 rounded ${badgeClass}`}>
                      {actionLabel}
                    </span>
                  </div>
                  <div className="text-xs font-semibold text-slate-800">
                    {log.description}
                  </div>
                  <div className="text-[10px] text-slate-500 flex items-center gap-1.5 flex-wrap">
                    <span>Actor: <strong className="text-[#000666]">{log.userEmail}</strong></span>
                    <span className={`text-[8px] uppercase font-bold px-1.5 py-0.5 rounded border ${ROLE_BADGES[log.userRole] ?? "bg-slate-100 text-slate-600 border-slate-200"}`}>
                      {log.userRole}
                    </span>
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Pagination footer */}
        {data && data.pages > 1 && (
          <div className="flex items-center justify-between px-5 py-4 border-t border-slate-100 bg-white">
            <p className="text-xs text-slate-400">
              Showing <strong className="text-slate-600">{((data.page - 1) * 50) + 1}–{Math.min(data.page * 50, data.total)}</strong> of{" "}
              <strong className="text-slate-600">{data.total}</strong> records
            </p>
            <div className="flex items-center gap-2">
              <button
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                disabled={data.page <= 1}
                className="p-2 rounded-lg border border-slate-200 disabled:opacity-40 hover:bg-slate-50 transition-colors"
              >
                <Hi2.HiOutlineChevronLeft className="w-4 h-4 text-slate-600" />
              </button>
              <span className="text-xs font-bold text-slate-600">
                Page {data.page} of {data.pages}
              </span>
              <button
                onClick={() => setPage((p) => Math.min(data.pages, p + 1))}
                disabled={data.page >= data.pages}
                className="p-2 rounded-lg border border-slate-200 disabled:opacity-40 hover:bg-slate-50 transition-colors"
              >
                <Hi2.HiOutlineChevronRight className="w-4 h-4 text-slate-600" />
              </button>
            </div>
          </div>
        )}
      </div>

      {data && (
        <p className="text-center text-xs text-slate-400 mt-4">
          {data.total} total event{data.total !== 1 ? "s" : ""} recorded in database.
        </p>
      )}

      {/* Log Details Inspector Modal */}
      {selectedLog && (
        <div className="fixed inset-0 z-50 bg-black/40 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4 animate-in fade-in duration-200">
          <div className="bg-white border border-slate-200/80 w-full sm:max-w-xl rounded-t-2xl sm:rounded-2xl shadow-xl overflow-hidden max-h-[85vh] flex flex-col animate-in slide-in-from-bottom sm:zoom-in-95 duration-200">
            {/* Header */}
            <div className="bg-[#000666] text-white py-4 px-6 flex items-center justify-between shrink-0">
              <div>
                <h3 className="font-bold text-base">Audit Log Detail</h3>
                <p className="text-xs text-sky-200 mt-0.5">Event ID: {selectedLog._id}</p>
              </div>
              <button
                onClick={() => setSelectedLog(null)}
                className="text-white/80 hover:text-white transition-colors"
              >
                <Hi2.HiOutlineXMark className="w-5 h-5" />
              </button>
            </div>

            {/* Content */}
            <div className="p-6 overflow-y-auto space-y-6 text-sm">
              <div>
                <span className="text-[10px] uppercase font-bold text-slate-400 tracking-wider">Timestamp</span>
                <div className="text-slate-700 font-bold mt-0.5">{formatDate(selectedLog.createdAt)}</div>
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div>
                  <span className="text-[10px] uppercase font-bold text-slate-400 tracking-wider">Actor Email</span>
                  <div className="text-slate-700 font-bold mt-0.5">{selectedLog.userEmail}</div>
                </div>
                <div>
                  <span className="text-[10px] uppercase font-bold text-slate-400 tracking-wider">Actor Role</span>
                  <div className="mt-1">
                    <span className={`text-xs font-bold rounded-lg px-2.5 py-1 border ${ROLE_BADGES[selectedLog.userRole] ?? "bg-slate-100 text-slate-600 border-slate-200"}`}>
                      {selectedLog.userRole}
                    </span>
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div>
                  <span className="text-[10px] uppercase font-bold text-slate-400 tracking-wider">Action</span>
                  <div className="mt-1">
                    <span className={`inline-block text-[9px] font-black uppercase tracking-wider px-2.5 py-1 rounded-md ${ACTION_COLORS[selectedLog.action] ?? "bg-slate-50 text-slate-600 border-slate-100"}`}>
                      {ACTION_LABELS[selectedLog.action] ?? selectedLog.action}
                    </span>
                  </div>
                </div>
                {selectedLog.targetId && (
                  <div>
                    <span className="text-[10px] uppercase font-bold text-slate-400 tracking-wider">Target Resource</span>
                    <div className="text-slate-600 mt-0.5 font-medium text-xs">
                      {selectedLog.targetType || "Entity"} ({selectedLog.targetId})
                    </div>
                  </div>
                )}
              </div>

              <div className="border-t border-slate-100 pt-4">
                <span className="text-[10px] uppercase font-bold text-slate-400 tracking-wider block mb-1">Details Description</span>
                <div className="bg-slate-50 border border-slate-100 rounded-xl p-3.5 text-xs text-slate-700 font-medium leading-relaxed">
                  {selectedLog.description}
                </div>
              </div>

              <div className="border-t border-slate-100 pt-4 grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
                <div>
                  <span className="text-[10px] uppercase font-bold text-slate-400 tracking-wider block mb-1">IP Address</span>
                  <div className="font-mono text-slate-600">{selectedLog.ipAddress || "—"}</div>
                </div>
                <div>
                  <span className="text-[10px] uppercase font-bold text-slate-400 tracking-wider block mb-1">User Agent</span>
                  <div className="text-slate-500 leading-normal text-[11px] truncate max-w-full" title={selectedLog.userAgent}>
                    {selectedLog.userAgent || "—"}
                  </div>
                </div>
              </div>
            </div>

            {/* Footer */}
            <div className="border-t border-slate-100 p-4 bg-slate-50/50 flex justify-end shrink-0">
              <button
                onClick={() => setSelectedLog(null)}
                className="px-4 py-2 text-xs font-bold text-slate-500 hover:text-slate-700 transition-colors"
              >
                Close View
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
