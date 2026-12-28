"use client";

import { useRef, useState } from "react";
import { authClient } from "@/lib/api/client";
import type { Cohort } from "@/lib/api/services";

type Preview = {
  sourceName: string;
  destinationName: string;
  eligible: number;
  skipped: number;
  occupied: number;
  capacity: number;
  fits: boolean;
  fingerprint: string;
};
type Batch = {
  _id: string;
  sourceCohortId: { name: string } | null;
  destinationCohortId: { name: string } | null;
  count: number;
  createdAt: string;
  reversedAt?: string;
};

const field = "mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#000666]";
const primary = "rounded-lg bg-[#000666] px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#000666]";
const secondary = "rounded-lg border border-slate-300 px-4 py-2.5 text-sm font-semibold text-[#000666] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#000666]";

export default function CohortTransferControls({ cohorts, selectedCohortId, onTransferred }: {
  cohorts: Cohort[];
  selectedCohortId: string;
  onTransferred: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [source, setSource] = useState("");
  const [destination, setDestination] = useState("");
  const [preview, setPreview] = useState<Preview | null>(null);
  const [batches, setBatches] = useState<Batch[]>([]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [reverseId, setReverseId] = useState("");

  async function loadHistory() {
    const { data } = await authClient.get<Batch[]>("/admin/cohort-transfers");
    setBatches(data);
  }

  async function open() {
    setSource(cohorts.find(c => c._id === selectedCohortId && c.status === "completed")?._id
      ?? cohorts.find(c => c.status === "completed")?._id ?? "");
    setDestination("");
    setPreview(null);
    setReverseId("");
    setMessage("");
    setError("");
    setBatches([]);
    dialog.current?.showModal();
    try { await loadHistory(); } catch { setError("Transfer history could not be loaded. Close and reopen to retry."); }
  }

  async function review() {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const { data } = await authClient.post<Preview>("/admin/cohort-transfers/preview", {
        sourceCohortId: source, destinationCohortId: destination,
      });
      setPreview(data);
    } catch (e) { setError(e instanceof Error ? e.message : "Could not load the preview."); }
    finally { setBusy(false); }
  }

  async function transfer() {
    if (!preview?.fits || !preview.eligible) return;
    setBusy(true);
    setError("");
    try {
      const { data } = await authClient.post<{ moved: number; skipped: number }>("/admin/cohort-transfers", {
        sourceCohortId: source, destinationCohortId: destination, fingerprint: preview.fingerprint,
      });
      setMessage(`Transferred ${data.moved} participants. ${data.skipped} skipped.`);
      setPreview(null);
      onTransferred();
      try { await loadHistory(); } catch { setError("Transfer succeeded. History could not be refreshed."); }
    } catch (e) {
      setPreview(null);
      setError(`${e instanceof Error ? e.message : "Transfer failed."} Check transfer history before retrying.`);
      try { await loadHistory(); } catch { /* History can be refreshed by reopening. */ }
    } finally { setBusy(false); }
  }

  async function reverse() {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const { data } = await authClient.post<{ moved: number }>(`/admin/cohort-transfers/${reverseId}/reverse`);
      setMessage(`Restored ${data.moved} participants to their original cohort.`);
      setReverseId("");
      onTransferred();
      try { await loadHistory(); } catch { setError("Transfer reversed. History could not be refreshed."); }
    } catch (e) {
      setError(`${e instanceof Error ? e.message : "Reverse failed."} Check transfer history before retrying.`);
      setReverseId("");
      try { await loadHistory(); } catch { /* History can be refreshed by reopening. */ }
    } finally { setBusy(false); }
  }

  return <>
    <button type="button" className={secondary} onClick={open}>Move participants</button>
    <dialog ref={dialog} aria-labelledby="transfer-title"
      onCancel={event => { if (busy) event.preventDefault(); }}
      className="m-auto max-h-[90dvh] w-[min(92vw,36rem)] overflow-y-auto rounded-2xl border border-slate-200 bg-white p-5 text-slate-800 shadow-xl backdrop:bg-slate-900/50">
      <div className="flex items-start justify-between gap-3">
        <h2 id="transfer-title" className="text-xl font-bold text-[#000666]">Move cohort participants</h2>
        <button type="button" className={secondary} disabled={busy} onClick={() => dialog.current?.close()}>Close</button>
      </div>
      <p className="mt-2 text-sm text-slate-600">Move eligible participants into the destination cohort as active participants. No emails are sent. Accounts and payment amounts remain unchanged.</p>
      {error && <p role="alert" className="mt-3 rounded-lg bg-red-50 p-3 text-sm text-red-800">{error}</p>}
      {message && <p role="status" className="mt-3 rounded-lg bg-emerald-50 p-3 text-sm text-emerald-800">{message}</p>}
      <div className="mt-5 space-y-3">
        <label className="block text-sm font-semibold">Source cohort
          <select className={field} value={source} disabled={busy} onChange={e => { setSource(e.target.value); if (e.target.value === destination) setDestination(""); setPreview(null); setMessage(""); }}>
            <option value="">Select source</option>
            {cohorts.map(c => <option key={c._id} value={c._id}>{c.name} ({c.status})</option>)}
          </select>
        </label>
        <label className="block text-sm font-semibold">Destination cohort
          <select className={field} value={destination} disabled={busy} onChange={e => { setDestination(e.target.value); setPreview(null); setMessage(""); }}>
            <option value="">Select destination</option>
            {cohorts.filter(c => c.status !== "completed" && c._id !== source).map(c =>
              <option key={c._id} value={c._id}>{c.name} ({c.status})</option>)}
          </select>
        </label>
        {!preview && <button type="button" className={primary} disabled={busy || !source || !destination || source === destination} onClick={review}>
          {busy ? "Loading…" : "Preview transfer"}
        </button>}
        {preview && <section className="rounded-xl border border-slate-300 bg-slate-50 p-4">
          <h3 className="font-bold text-[#000666]">Review transfer</h3>
          <p className="mt-2 text-sm">{preview.sourceName} → {preview.destinationName}</p>
          <p className="mt-1 text-sm">{preview.eligible} eligible · {preview.skipped} skipped</p>
          <p className="mt-1 text-sm">Destination capacity {preview.occupied} / {preview.capacity}</p>
          {preview.skipped > 0 && <p className="mt-2 text-sm text-amber-800">Accounts with multiple applications or a non-participant role are skipped for individual review. Withdrawn and unassigned applications are excluded.</p>}
          {!preview.fits && <p className="mt-2 text-sm text-red-800">Increase the destination capacity before transferring.</p>}
          <p className="mt-2 text-sm text-slate-600">Participants will use the destination cohort’s learning workflow. Existing progress and submissions are retained.</p>
          <div className="mt-3 flex flex-wrap gap-2">
            <button type="button" className={primary} disabled={busy || !preview.fits || !preview.eligible} onClick={transfer}>{busy ? "Transferring…" : "Confirm transfer"}</button>
            <button type="button" className={secondary} disabled={busy} onClick={() => setPreview(null)}>Back</button>
          </div>
        </section>}
      </div>
      <section className="mt-6 border-t border-slate-200 pt-4">
        <h3 className="font-bold text-[#000666]">Recent transfers</h3>
        {!batches.length && <p className="mt-2 text-sm text-slate-600">No recent transfers to display.</p>}
        <ul className="mt-2 space-y-3">
          {batches.map(batch => <li key={batch._id} className="rounded-lg border border-slate-200 p-3 text-sm">
            <p className="font-semibold">{batch.sourceCohortId?.name ?? "Deleted cohort"} → {batch.destinationCohortId?.name ?? "Deleted cohort"}</p>
            <p className="mt-1 text-slate-600">{batch.count} participants · {new Date(batch.createdAt).toLocaleString()}{batch.reversedAt ? " · Reversed" : ""}</p>
            {!batch.reversedAt && (reverseId === batch._id
              ? <div className="mt-2 flex flex-wrap gap-2">
                <button type="button" className={primary} disabled={busy} onClick={reverse}>Confirm reversal</button>
                <button type="button" className={secondary} disabled={busy} onClick={() => setReverseId("")}>Cancel</button>
              </div>
              : <button type="button" className="mt-2 font-semibold text-[#000666] underline" disabled={busy} onClick={() => { setReverseId(batch._id); setPreview(null); }}>Review reversal</button>)}
            {reverseId === batch._id && <p className="mt-2 text-slate-600">Restores the original cohort and status if records are still eligible. Learning activity is retained.</p>}
          </li>)}
        </ul>
      </section>
    </dialog>
  </>;
}
