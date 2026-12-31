"use client";

import { useEffect, useState, useContext } from "react";
import Link from "next/link";
import { 
  HiOutlineCalendar,
  HiOutlinePlus,
  HiOutlineXMark,
  HiOutlineTrash,
  HiOutlinePencilSquare,
  HiOutlineEye,
  HiOutlineEyeSlash,
  HiOutlineClock,
  HiOutlineVideoCamera,
  HiOutlineBookOpen,
  HiOutlineLink,
  HiOutlineCheckCircle,
  HiOutlineChevronRight
} from "react-icons/hi2";
import { 
  getAdminSchedule,
  createAdminSession,
  updateAdminSession,
  deleteAdminSession,
  togglePublishSession,
  bulkPublishScheduleWeek,
  previewSessionInvitations,
  getSessionInvitations,
  retrySessionInvitations,
  sendSessionNotice,
  getLMSModules,
  updateCohort,
  ProgrammeSession,
  LMSModule
} from "@/lib/api/services";
import { AdminCohortContext } from "../layout";
import { buildWeekList, DEFAULT_TOTAL_WEEKS, MAX_TOTAL_WEEKS } from "@/lib/weeks";
import { programmeDateTimeInput } from "@/lib/programme-time";

const SESSION_TYPE_CONFIG: Record<string, { label: string; bg: string; dot: string }> = {
  orientation: { label: "Orientation", bg: "bg-purple-50 text-purple-700", dot: "bg-purple-500" },
  live_class: { label: "Live Class", bg: "bg-emerald-50 text-emerald-700", dot: "bg-emerald-500" },
  async_module: { label: "Async Study", bg: "bg-amber-50 text-amber-700", dot: "bg-amber-500" },
  breakout: { label: "Breakout", bg: "bg-teal-50 text-teal-700", dot: "bg-teal-500" },
  assessment: { label: "Assessment", bg: "bg-rose-50 text-rose-700", dot: "bg-rose-500" },
  other: { label: "Session", bg: "bg-slate-100 text-slate-700", dot: "bg-slate-400" }
};

export default function AdminSchedulePage() {
  const { selectedCohortId, cohorts, upsertCohort } = useContext(AdminCohortContext);
  const [sessions, setSessions] = useState<ProgrammeSession[]>([]);
  const [modules, setModules] = useState<LMSModule[]>([]);
  const [loading, setLoading] = useState(true);
  const [weekUpdating, setWeekUpdating] = useState(false);

  // Modal states
  const [modalOpen, setModalOpen] = useState(false);
  const [editingSession, setEditingSession] = useState<ProgrammeSession | null>(null);

  const [title, setTitle] = useState("");
  const [weekNumber, setWeekNumber] = useState(1);
  const [sessionDate, setSessionDate] = useState("");
  const [sessionType, setSessionType] = useState<any>("live_class");
  const [description, setDescription] = useState("");
  const [moduleId, setModuleId] = useState("");
  const [meetingUrl, setMeetingUrl] = useState("");
  const [meetingPlatform, setMeetingPlatform] = useState<any>("zoom");
  const [durationMinutes, setDurationMinutes] = useState(60);
  const [isPublished, setIsPublished] = useState(true);
  const [sessionCohortId, setSessionCohortId] = useState("");
  const [order, setOrder] = useState(0);

  const [submitting, setSubmitting] = useState(false);
  const [invitedCohortIds, setInvitedCohortIds] = useState<string[]>([]);
  const [notifyInvitations, setNotifyInvitations] = useState(false);
  const [preview, setPreview] = useState<Awaited<ReturnType<typeof previewSessionInvitations>> | null>(null);
  const [invitationError, setInvitationError] = useState("");
  const [invitationStatus, setInvitationStatus] = useState<{ sessionId: string; rows: Awaited<ReturnType<typeof getSessionInvitations>> } | null>(null);

  const handlePreviewInvitations = async () => {
    try {
      setInvitationError("");
      setPreview(await previewSessionInvitations(invitedCohortIds, sessionCohortId));
    } catch {
      setInvitationError("Could not preview recipients. Check the selected cohorts.");
    }
  };

  const handleInvitationStatus = async (id: string, retry = false) => {
    try {
      if (retry) await retrySessionInvitations(id);
      setInvitationStatus({ sessionId: id, rows: await getSessionInvitations(id) });
    } catch {
      alert("Could not load or retry session invitations.");
    }
  };

  const handleSessionNotice = async (id: string, kind: "update" | "cancellation") => {
    const action = kind === "cancellation" ? "Cancel this session and email invited participants?" : "Email invited participants the saved session details?";
    if (!confirm(action)) return;
    try {
      const result = await sendSessionNotice(id, kind);
      alert(`Notice queued for ${result.queued} participant(s). ${result.failed} failed.`);
      setInvitationStatus(null);
      fetchData();
    } catch {
      alert("Could not process the notice. You can retry the same action.");
    }
  };

  const fetchData = async () => {
    try {
      const filterParams = selectedCohortId && selectedCohortId !== "unassigned" 
        ? { cohortId: selectedCohortId }
        : undefined;

      const [scheduleData, modulesData] = await Promise.all([
        getAdminSchedule(filterParams),
        getLMSModules()
      ]);
      setSessions(scheduleData);
      setModules(modulesData);
    } catch (err) {
      console.error("Failed to load schedule sessions:", err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchData();
  }, [selectedCohortId]);

  const handleOpenCreate = (targetWeek?: number) => {
    setEditingSession(null);
    setTitle("");
    setWeekNumber(targetWeek || 1);
    
    // Default session date to current or upcoming date formatted for datetime-local input
    const now = new Date();
    now.setMinutes(0);
    const localIso = programmeDateTimeInput(now.toISOString());
    setSessionDate(localIso);

    setSessionType("live_class");
    setDescription("");
    setModuleId("");
    setMeetingUrl("");
    setMeetingPlatform("zoom");
    setDurationMinutes(60);
    setIsPublished(true);
    setOrder(0);
    setInvitedCohortIds([]);
    setNotifyInvitations(false);
    setPreview(null);
    setInvitationError("");
    setSessionCohortId(selectedCohortId && selectedCohortId !== "unassigned" ? selectedCohortId : "");
    setModalOpen(true);
  };

  const handleOpenEdit = (sess: ProgrammeSession) => {
    setEditingSession(sess);
    setTitle(sess.title);
    setWeekNumber(sess.weekNumber);

    setSessionDate(programmeDateTimeInput(sess.sessionDate));
    setInvitedCohortIds((sess.invitedCohortIds || []).map(String));
    setNotifyInvitations(false);
    setPreview(null);
    setInvitationError("");

    setSessionType(sess.sessionType);
    setDescription(sess.description || "");
    setModuleId(sess.moduleId?._id || sess.moduleId || "");
    setMeetingUrl(sess.meetingUrl || "");
    setMeetingPlatform(sess.meetingPlatform || "zoom");
    setDurationMinutes(sess.durationMinutes || 60);
    setIsPublished(sess.isPublished);
    setOrder(sess.order || 0);
    setSessionCohortId(sess.cohortId?._id || sess.cohortId || "");
    setModalOpen(true);
  };

  const handleDelete = async (id: string) => {
    if (!confirm("Are you sure you want to delete this session?")) return;
    try {
      await deleteAdminSession(id);
      fetchData();
    } catch (err) {
      console.error("Failed to delete session:", err);
      alert("Failed to delete session.");
    }
  };

  const handleTogglePublish = async (id: string) => {
    try {
      await togglePublishSession(id);
      fetchData();
    } catch (err) {
      console.error("Failed to toggle publish status:", err);
      alert("Failed to update status.");
    }
  };

  const handleBulkPublish = async (week: number, publish: boolean) => {
    try {
      await bulkPublishScheduleWeek(
        week, 
        publish, 
        selectedCohortId && selectedCohortId !== "unassigned" ? selectedCohortId : undefined
      );
      fetchData();
    } catch (err) {
      console.error("Failed to bulk update week:", err);
      alert("Failed to bulk update week.");
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;

    setSubmitting(true);
    const payload: Partial<ProgrammeSession> = {
      title,
      weekNumber: Number(weekNumber),
      sessionDate: `${sessionDate}+01:00`,
      sessionType,
      description: description || undefined,
      moduleId: moduleId || undefined,
      meetingUrl: meetingUrl || undefined,
      meetingPlatform,
      durationMinutes: Number(durationMinutes),
      isPublished,
      order: Number(order),
      cohortId: sessionCohortId || null,
      invitedCohortIds,
      notifyInvitations
    };

    try {
      if (editingSession) {
        await updateAdminSession(editingSession._id, payload);
      } else {
        await createAdminSession(payload);
      }
      setModalOpen(false);
      fetchData();
    } catch (err) {
      console.error("Failed to save session:", err);
      alert("Failed to save programme session.");
    } finally {
      setSubmitting(false);
    }
  };

  // Programme length is cohort-specific. Week controls are only available when a cohort is selected.
  const selectedCohort = selectedCohortId && selectedCohortId !== "unassigned"
    ? cohorts.find(c => c._id === selectedCohortId)
    : undefined;
  const cohortTotalWeeks = selectedCohort?.totalWeeks || DEFAULT_TOTAL_WEEKS;

  // Group sessions by weekNumber; always show 1..totalWeeks plus any week that already has sessions
  const weeks = buildWeekList(cohortTotalWeeks, sessions.map(s => s.weekNumber));
  const sessionsByWeek: Record<number, ProgrammeSession[]> = {};
  weeks.forEach(w => { sessionsByWeek[w] = []; });
  sessions.forEach(sess => {
    const w = sess.weekNumber || 1;
    if (!sessionsByWeek[w]) sessionsByWeek[w] = [];
    sessionsByWeek[w].push(sess);
  });
  const lastWeek = weeks[weeks.length - 1];

  // Week options for the modal follow the cohort chosen in the form
  const modalCohort = sessionCohortId ? cohorts.find(c => c._id === sessionCohortId) : undefined;
  const modalWeekOptions = modalCohort
    ? buildWeekList(modalCohort.totalWeeks, [weekNumber])
    : buildWeekList(Math.max(DEFAULT_TOTAL_WEEKS, ...weeks), [weekNumber]);

  const handleAddWeek = async () => {
    if (!selectedCohort || weekUpdating) return;
    const next = Math.max(cohortTotalWeeks, lastWeek) + 1;
    if (next > MAX_TOTAL_WEEKS) {
      alert(`A programme cannot exceed ${MAX_TOTAL_WEEKS} weeks.`);
      return;
    }
    setWeekUpdating(true);
    try {
      const res = await updateCohort(selectedCohort._id, { totalWeeks: next });
      upsertCohort(res.cohort ?? { ...selectedCohort, totalWeeks: next });
    } catch (err: any) {
      console.error("Failed to add week:", err);
      alert(err?.response?.data?.message || "Failed to add week.");
    } finally {
      setWeekUpdating(false);
    }
  };

  const handleRemoveWeek = async (weekNum: number) => {
    if (!selectedCohort || weekUpdating) return;
    if ((sessionsByWeek[weekNum] || []).length > 0) {
      alert(`Week ${weekNum} still has sessions. Move or delete them before removing the week.`);
      return;
    }
    if (!confirm(`Remove Week ${weekNum} from ${selectedCohort.name}?`)) return;
    setWeekUpdating(true);
    try {
      const res = await updateCohort(selectedCohort._id, { totalWeeks: weekNum - 1 });
      upsertCohort(res.cohort ?? { ...selectedCohort, totalWeeks: weekNum - 1 });
    } catch (err: any) {
      console.error("Failed to remove week:", err);
      alert(err?.response?.data?.message || "Failed to remove week.");
    } finally {
      setWeekUpdating(false);
    }
  };

  if (loading) {
    return (
      <div className="flex flex-col items-center justify-center min-h-screen gap-4 text-center  font-sans">
        <svg className="animate-spin w-8 h-8 text-[#000666]" fill="none" viewBox="0 0 24 24">
          <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
          <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
        </svg>
        <p className="text-slate-500 font-medium text-sm">Loading programme timetable...</p>
      </div>
    );
  }

  return (
    <div className="max-w-6xl mx-auto py-8 px-4 sm:px-6 lg:px-8 font-sans">
      {/* Top Header */}
      <div className="mb-6 flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
        <div className="min-w-0 flex-1">
          <div className="mb-2">
            <Link href="/admin" className="text-xs font-semibold text-slate-400 hover:text-[#000666] inline-flex items-center gap-1 transition-colors">
              &larr; Back to Admin Dashboard
            </Link>
          </div>
          <h1 className="text-2xl sm:text-3xl font-extrabold text-[#000666] tracking-tight mb-1 flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-[#000666]/5 flex items-center justify-center text-[#FF9800] shrink-0">
              <HiOutlineCalendar className="w-5 h-5 text-[#FF9800]" />
            </div>
            <span>Programme Timetable</span>
          </h1>
          <p className="text-xs text-slate-500">
            {selectedCohort ? (
              <span>Managing timetable for <strong className="text-slate-700 font-semibold">{selectedCohort.name}</strong> &bull; {weeks.length} weeks total</span>
            ) : (
              <span>Managing schedule across all cohorts</span>
            )}
          </p>
        </div>

        {/* Action Buttons: Add Week & Add Session directly visible at top */}
        <div className="w-full md:w-auto shrink-0 flex items-center gap-2.5">
          {selectedCohort && (
            <button
              id="top-add-week-button"
              onClick={handleAddWeek}
              disabled={weekUpdating || lastWeek >= MAX_TOTAL_WEEKS}
              title={`Extend programme by adding Week ${lastWeek + 1}`}
              className="flex-1 md:flex-initial bg-white hover:bg-slate-50 text-[#000666] border border-slate-200 hover:border-slate-300 font-bold text-xs px-4 py-2.5 rounded-xl shadow-xs transition-all flex items-center justify-center gap-2 disabled:opacity-50"
            >
              <HiOutlinePlus className="w-3.5 h-3.5 text-[#FF9800]" />
              <span>{weekUpdating ? "Adding..." : `Add Week ${lastWeek + 1}`}</span>
            </button>
          )}

          <button
            onClick={() => handleOpenCreate()}
            className="flex-1 md:flex-initial bg-[#000666] hover:bg-[#000666]/90 text-white font-bold text-xs tracking-wider uppercase px-5 py-2.5 rounded-xl shadow-xs transition-all flex items-center justify-center gap-2"
          >
            <HiOutlinePlus className="w-3.5 h-3.5 text-[#FF9800]" />
            <span>Add Session</span>
          </button>
        </div>
      </div>

      {/* Weekly Schedule View */}
      <div className="space-y-6">
        {weeks.map((weekNum) => {
          const weekSessions = sessionsByWeek[weekNum] || [];
          const publishedCount = weekSessions.filter(s => s.isPublished).length;

          return (
            <div 
              key={weekNum}
              className="bg-white border border-slate-200/80 rounded-2xl overflow-hidden shadow-xs"
            >
              {/* Week Header */}
              <div className="bg-slate-50/70 border-b border-slate-100 px-5 sm:px-6 py-3.5 flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3">
                <div className="flex items-center gap-3">
                  <span className="w-7 h-7 rounded-lg bg-[#000666] text-white flex items-center justify-center font-bold text-xs shadow-xs">
                    {weekNum}
                  </span>
                  <div>
                    <h3 className="font-bold text-[#000666] text-sm sm:text-base leading-snug">
                      Week {weekNum}
                    </h3>
                    <p className="text-[11px] text-slate-400">
                      {weekSessions.length} {weekSessions.length === 1 ? "session" : "sessions"}
                      {publishedCount > 0 && ` &bull; ${publishedCount} published`}
                    </p>
                  </div>
                </div>

                {/* Week Actions */}
                <div className="flex items-center gap-1.5 sm:gap-2 self-end sm:self-center">
                  {weekSessions.length > 0 && (
                    <>
                      {publishedCount < weekSessions.length && (
                        <button
                          onClick={() => handleBulkPublish(weekNum, true)}
                          className="text-xs font-semibold text-emerald-700 hover:text-emerald-800 hover:bg-emerald-50 px-2.5 py-1.5 rounded-lg transition-colors flex items-center gap-1"
                        >
                          <HiOutlineEye className="w-3.5 h-3.5" /> Publish All
                        </button>
                      )}
                      {publishedCount > 0 && (
                        <button
                          onClick={() => handleBulkPublish(weekNum, false)}
                          className="text-xs font-semibold text-slate-500 hover:text-slate-800 hover:bg-slate-100 px-2.5 py-1.5 rounded-lg transition-colors flex items-center gap-1"
                        >
                          <HiOutlineEyeSlash className="w-3.5 h-3.5" /> Unpublish All
                        </button>
                      )}
                    </>
                  )}
                  <button
                    onClick={() => handleOpenCreate(weekNum)}
                    className="text-xs font-semibold text-[#000666] hover:bg-slate-100 border border-slate-200 px-3 py-1.5 rounded-lg flex items-center gap-1 transition-colors"
                  >
                    <HiOutlinePlus className="w-3.5 h-3.5 text-[#FF9800]" /> Add Event
                  </button>
                  {selectedCohort && weekNum === lastWeek && weeks.length > 1 && weekSessions.length === 0 && (
                    <button
                      id={`remove-week-${weekNum}`}
                      onClick={() => handleRemoveWeek(weekNum)}
                      disabled={weekUpdating}
                      title="Remove this empty week from the cohort"
                      className="text-xs font-semibold text-rose-600 hover:bg-rose-50 px-2.5 py-1.5 rounded-lg flex items-center gap-1 transition-colors disabled:opacity-50"
                    >
                      <HiOutlineTrash className="w-3.5 h-3.5" /> Remove Week
                    </button>
                  )}
                </div>
              </div>

              {/* Sessions List */}
              <div className="divide-y divide-slate-100">
                {weekSessions.length === 0 ? (
                  <div className="px-6 py-10 text-center text-slate-400 text-xs">
                    <p>No sessions scheduled for Week {weekNum}.</p>
                    <button
                      onClick={() => handleOpenCreate(weekNum)}
                      className="mt-2 text-sky-600 hover:underline font-bold"
                    >
                      + Schedule a session
                    </button>
                  </div>
                ) : (
                  weekSessions.map((sess) => {
                    const cfg = SESSION_TYPE_CONFIG[sess.sessionType] || SESSION_TYPE_CONFIG.other;
                    const dateObj = new Date(sess.sessionDate);
                    const formattedTime = dateObj.toLocaleTimeString("en-GB", {
                      hour: "2-digit",
                      minute: "2-digit"
                    });

                    return (
                      <div 
                        key={sess._id} 
                        className={`p-4 sm:p-5 flex flex-col md:flex-row items-start md:items-center justify-between gap-4 transition-colors ${
                          !sess.isPublished ? "bg-slate-50/40 opacity-75" : "hover:bg-slate-50/40"
                        }`}
                      >
                        {/* Date & Title */}
                        <div className="flex items-start gap-3.5 sm:gap-4 min-w-0 flex-1">
                          <div className="w-20 shrink-0 text-center py-2 px-1 rounded-xl bg-slate-50 border border-slate-200/70">
                            <span className="block text-[10px] font-bold uppercase tracking-wider text-slate-400">
                              {dateObj.toLocaleDateString("en-GB", { weekday: "short" })}
                            </span>
                            <span className="block text-base font-extrabold text-[#000666] leading-tight">
                              {dateObj.getDate()} {dateObj.toLocaleDateString("en-GB", { month: "short" })}
                            </span>
                            <span className="block text-[11px] font-mono font-medium text-slate-500 mt-0.5">
                              {formattedTime}
                            </span>
                          </div>

                          <div className="min-w-0 flex-1 space-y-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className={`inline-flex items-center gap-1.5 text-[11px] font-semibold px-2 py-0.5 rounded-md ${cfg.bg}`}>
                                <span className={`w-1.5 h-1.5 rounded-full ${cfg.dot}`} />
                                {cfg.label}
                              </span>
                              {(!selectedCohortId || selectedCohortId === "unassigned") && sess.cohortId && (
                                <span className="text-[11px] font-medium text-slate-600 bg-slate-100 px-2 py-0.5 rounded-md">
                                  {sess.cohortId.name || "Cohort"}
                                </span>
                              )}
                              {!sess.cohortId && selectedCohortId && (
                                <span className="text-[11px] font-medium text-amber-700 bg-amber-50 px-2 py-0.5 rounded-md">
                                  Global
                                </span>
                              )}
                            </div>

                            <h4 className="font-bold text-slate-900 text-sm leading-snug">
                              {sess.title}
                            </h4>

                            {sess.description && (
                              <p className="text-xs text-slate-500 line-clamp-1">
                                {sess.description}
                              </p>
                            )}

                            <div className="flex flex-wrap items-center gap-3 text-xs text-slate-400 pt-0.5">
                              <span className="flex items-center gap-1 text-slate-500 font-medium">
                                <HiOutlineClock className="w-3.5 h-3.5 text-slate-400" />
                                {sess.durationMinutes || 60}m
                              </span>

                              {sess.meetingUrl && (
                                <>
                                  <span className="text-slate-200">&bull;</span>
                                  <a 
                                    href={sess.meetingUrl} 
                                    target="_blank" 
                                    rel="noopener noreferrer"
                                    className="text-sky-600 hover:text-sky-700 hover:underline flex items-center gap-1 font-semibold transition-colors"
                                  >
                                    <HiOutlineVideoCamera className="w-3.5 h-3.5" />
                                    Meeting link &rarr;
                                  </a>
                                </>
                              )}

                              {sess.moduleId && (
                                <>
                                  <span className="text-slate-200">&bull;</span>
                                  <span className="flex items-center gap-1 text-slate-500">
                                    <HiOutlineBookOpen className="w-3.5 h-3.5 text-slate-400" />
                                    {(sess.moduleId as any).title || "Module"}
                                  </span>
                                </>
                              )}
                            </div>
                          </div>
                        </div>

                        {/* Action Buttons */}
                        <div className="flex items-center gap-2 self-end md:self-center shrink-0">
                          <button
                            onClick={() => handleTogglePublish(sess._id)}
                            title={sess.isPublished ? "Unpublish from participant view" : "Publish to participant view"}
                            className={`px-2.5 py-1 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-colors ${
                              sess.isPublished 
                                ? "bg-emerald-50 text-emerald-700 hover:bg-emerald-100" 
                                : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                            }`}
                          >
                            <span className={`w-1.5 h-1.5 rounded-full ${sess.isPublished ? "bg-emerald-500" : "bg-slate-400"}`} />
                            {sess.isPublished ? "Published" : "Draft"}
                          </button>

                          <button
                            onClick={() => handleOpenEdit(sess)}
                            title="Edit session"
                            className="p-1.5 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-lg transition-colors"
                          >
                            <HiOutlinePencilSquare className="w-4 h-4" />
                          </button>
                          {!!sess.invitedCohortIds?.length && (
                            <button onClick={() => handleInvitationStatus(sess._id)}
                              className="text-xs font-semibold text-[#000666] px-2 py-1">
                              Invitations
                            </button>
                          )}

                          <button
                            onClick={() => handleDelete(sess._id)}
                            title="Delete session"
                            className="p-1.5 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-lg transition-colors"
                          >
                            <HiOutlineTrash className="w-4 h-4" />
                          </button>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          );
        })}

        {/* Bottom Add Week */}
        {selectedCohort && (
          <button
            id="add-week-button"
            onClick={handleAddWeek}
            disabled={weekUpdating || lastWeek >= MAX_TOTAL_WEEKS}
            className="w-full border-2 border-dashed border-slate-200 hover:border-[#FF9800]/50 hover:bg-amber-50/20 rounded-2xl py-4 flex items-center justify-center gap-2 text-xs font-bold text-slate-500 hover:text-[#000666] transition-all disabled:opacity-50 disabled:cursor-not-allowed"
          >
            <HiOutlinePlus className="w-4 h-4 text-[#FF9800]" />
            {weekUpdating ? "Adding..." : `Add Week ${lastWeek + 1}`}
          </button>
        )}
      </div>

      {/* Session Create / Edit Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 bg-black/40 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4">
          <div className="bg-white border border-slate-200/80 w-full sm:max-w-xl rounded-t-2xl sm:rounded-2xl shadow-2xl overflow-hidden max-h-[90vh] flex flex-col animate-in fade-in zoom-in-95 duration-200">
            <div className="bg-[#000666] text-white py-4 px-6 flex items-center justify-between shrink-0">
              <h3 className="font-bold text-base flex items-center gap-2">
                <HiOutlineCalendar className="w-5 h-5 text-[#FF9800]" /> 
                {editingSession ? "Edit Timetable Session" : "Add Programme Session"}
              </h3>
              <button 
                onClick={() => setModalOpen(false)}
                className="text-white/80 hover:text-white p-1 rounded-lg hover:bg-white/10"
              >
                <HiOutlineXMark className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto p-6 space-y-4 text-xs sm:text-sm">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div className="sm:col-span-2">
                  <label className="text-[10px] uppercase font-bold text-slate-400 tracking-wider mb-1.5 block">
                    Session Title *
                  </label>
                  <input
                    type="text"
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder="Session title"
                    className="w-full px-3.5 py-2.5 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#FF9800]/20 text-xs bg-white font-medium"
                    required
                  />
                </div>
                <div>
                  <label className="text-[10px] uppercase font-bold text-slate-400 tracking-wider mb-1.5 block">
                    Week Number *
                  </label>
                  <select
                    value={weekNumber}
                    onChange={(e) => setWeekNumber(Number(e.target.value))}
                    className="w-full px-3.5 py-2.5 border border-slate-200 rounded-xl focus:outline-none bg-white text-xs font-bold"
                  >
                    {modalWeekOptions.map(w => (
                      <option key={w} value={w}>Week {w}</option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="text-[10px] uppercase font-bold text-slate-400 tracking-wider mb-1.5 block">
                    Session Date & Time * (WAT, UTC+1)
                  </label>
                  <input
                    type="datetime-local"
                    value={sessionDate}
                    onChange={(e) => setSessionDate(e.target.value)}
                    className="w-full px-3.5 py-2.5 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#FF9800]/20 text-xs bg-white font-medium"
                    required
                  />
                </div>
                <div>
                  <label className="text-[10px] uppercase font-bold text-slate-400 tracking-wider mb-1.5 block">
                    Session Type *
                  </label>
                  <select
                    value={sessionType}
                    onChange={(e) => setSessionType(e.target.value)}
                    className="w-full px-3.5 py-2.5 border border-slate-200 rounded-xl focus:outline-none bg-white text-xs font-medium"
                  >
                    <option value="orientation">Orientation</option>
                    <option value="live_class">Live Class (Zoom / Meet)</option>
                    <option value="async_module">Async Module Study</option>
                    <option value="breakout">Breakout / Group Work</option>
                    <option value="assessment">Knowledge Check / Assessment</option>
                    <option value="other">Other Activity</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="text-[10px] uppercase font-bold text-slate-400 tracking-wider mb-1.5 block">
                  Description
                </label>
                <textarea
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder=""
                  className="w-full px-3.5 py-2.5 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#FF9800]/20 text-xs h-16 bg-white"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="text-[10px] uppercase font-bold text-slate-400 tracking-wider mb-1.5 block">
                    Meeting Link
                  </label>
                  <div className="flex gap-2">
                    <select
                      value={meetingPlatform}
                      onChange={(e) => setMeetingPlatform(e.target.value)}
                      className="w-1/3 px-2 py-2.5 border border-slate-200 rounded-xl bg-white text-xs font-medium"
                    >
                      <option value="zoom">Zoom</option>
                      <option value="google_meet">Meet</option>
                      <option value="teams">Teams</option>
                      <option value="other">Other</option>
                    </select>
                    <input
                      type="url"
                      value={meetingUrl}
                      onChange={(e) => setMeetingUrl(e.target.value)}
                      placeholder="Meeting URL"
                      className="flex-1 px-3 py-2.5 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#FF9800]/20 text-xs bg-white"
                    />
                  </div>
                </div>

                <div>
                  <label className="text-[10px] uppercase font-bold text-slate-400 tracking-wider mb-1.5 block">
                    Duration (Minutes)
                  </label>
                  <input
                    type="number"
                    value={durationMinutes}
                    onChange={(e) => setDurationMinutes(Number(e.target.value))}
                    className="w-full px-3.5 py-2.5 border border-slate-200 rounded-xl focus:outline-none text-xs bg-white font-mono"
                    min={15}
                    step={15}
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="text-[10px] uppercase font-bold text-slate-400 tracking-wider mb-1.5 block">
                    LMS Coursework Module
                  </label>
                  <select
                    value={moduleId}
                    onChange={(e) => setModuleId(e.target.value)}
                    className="w-full px-3.5 py-2.5 border border-slate-200 rounded-xl focus:outline-none bg-white text-xs font-medium"
                  >
                    <option value="">-- No Module Linked --</option>
                    {modules.map((m) => (
                      <option key={m._id} value={m._id}>
                        #{m.order}: {m.title}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="text-[10px] uppercase font-bold text-slate-400 tracking-wider mb-1.5 block">
                    Assigned Cohort
                  </label>
                  <select
                    value={sessionCohortId}
                    onChange={(e) => {
                      setSessionCohortId(e.target.value);
                      setInvitedCohortIds(ids => ids.filter(id => id !== e.target.value));
                      setPreview(null);
                    }}
                    className="w-full px-3.5 py-2.5 border border-slate-200 rounded-xl focus:outline-none bg-white text-xs font-medium"
                  >
                    <option value="">Global (All Cohorts)</option>
                    {cohorts.map((c) => (
                      <option key={c._id} value={c._id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <fieldset className="rounded-xl border border-slate-200 p-4 space-y-2">
                <legend className="px-1 font-bold text-slate-700">Invite previous cohorts</legend>
                <p className="text-slate-500">Selected participants receive the meeting link by email when this session is published.</p>
                {cohorts.filter(c => c.status === "completed" && c._id !== sessionCohortId).map(c => (
                  <label key={c._id} className="flex items-center gap-2">
                    <input type="checkbox" checked={invitedCohortIds.includes(c._id)}
                      onChange={e => {
                        setInvitedCohortIds(ids => e.target.checked ? [...ids, c._id] : ids.filter(id => id !== c._id));
                        setPreview(null);
                      }} />
                    {c.name}
                  </label>
                ))}
                {!cohorts.some(c => c.status === "completed" && c._id !== sessionCohortId) &&
                  <p className="text-slate-500">No other concluded cohorts available.</p>}
                {!!invitedCohortIds.length && <>
                  <button type="button" onClick={handlePreviewInvitations} className="font-semibold text-[#000666] underline">
                    Preview recipients
                  </button>
                  {preview && <div className="text-slate-600">
                    <p>{preview.count} recipient(s)</p>
                    <ul className="max-h-32 overflow-y-auto">{preview.recipients.map(r =>
                      <li key={r.userId}>{r.name} · {r.email}</li>)}</ul>
                  </div>}
                  {editingSession?.isPublished && <label className="flex items-center gap-2">
                    <input type="checkbox" checked={notifyInvitations} onChange={e => setNotifyInvitations(e.target.checked)} />
                    Send pending invitations on save
                  </label>}
                </>}
                {invitationError && <p role="alert" className="text-rose-700">{invitationError}</p>}
              </fieldset>

              <div className="pt-3 border-t border-slate-100 flex items-center justify-between">
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={isPublished}
                    onChange={(e) => setIsPublished(e.target.checked)}
                    className="w-4 h-4 rounded text-[#000666] focus:ring-[#FF9800]"
                  />
                  <span className="text-xs font-bold text-slate-700">
                    Publish immediately to participants
                  </span>
                </label>

                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => setModalOpen(false)}
                    className="text-slate-500 hover:text-slate-700 font-bold px-4 py-2"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={submitting}
                    className="bg-[#000666] hover:bg-[#000666]/90 text-white font-bold px-6 py-2.5 rounded-xl shadow-sm transition-all"
                  >
                    {submitting ? "Saving..." : (editingSession ? "Save Changes" : "Create Session")}
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}
      {invitationStatus && (
        <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4">
          <div role="dialog" aria-modal="true" aria-label="Session invitations" className="bg-white rounded-2xl p-6 w-full max-w-lg space-y-4">
            <h3 className="font-bold text-[#000666]">Session invitations</h3>
            <ul className="max-h-64 overflow-y-auto space-y-1">
              {invitationStatus.rows.map(row => <li key={row._id}>
                {row.userId?.fullName || row.userId?.email || "Participant"} · {row.status} · {row.attempts} attempt(s)
              </li>)}
              {!invitationStatus.rows.length && <li>No invitations recorded yet.</li>}
            </ul>
            <div className="flex gap-4">
              <button className="font-semibold text-[#000666]" onClick={() => handleInvitationStatus(invitationStatus.sessionId, true)}>Retry pending or failed</button>
              <button onClick={() => setInvitationStatus(null)}>Close</button>
            </div>
            <div className="flex flex-wrap gap-4 border-t border-slate-200 pt-3">
              <button className="font-semibold text-[#000666]" onClick={() => handleSessionNotice(invitationStatus.sessionId, "update")}>Email saved update</button>
              <button className="font-semibold text-rose-700" onClick={() => handleSessionNotice(invitationStatus.sessionId, "cancellation")}>Cancel and email</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
