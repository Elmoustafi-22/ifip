"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Image from "next/image";
import { HiOutlinePaperClip } from "react-icons/hi2";
import RichTextEditor from "@/components/RichTextEditor";
import { addNewMarketingCampaignContacts, createMarketingCampaign, deleteMarketingCampaign, deleteMarketingCampaignAttachment, getMarketingCampaignAudience, getMarketingCampaignRecipients, importMarketingContacts, listMarketingCampaigns, listMarketingContacts, previewMarketingCampaign, previewMarketingCampaignDraft, previewMarketingContacts, previewNewMarketingCampaignContacts, removeMarketingContact, resumeMarketingCampaign, sendMarketingCampaignBatch, sendMarketingCampaignTest, updateMarketingCampaignAudience, updateMarketingCampaignContent, uploadMarketingCampaignAttachment, type MarketingCampaign, type MarketingCampaignAttachment, type MarketingCampaignRecipient, type MarketingContact, type MarketingContactSort, type MarketingImportPreview, type MarketingImportResult, type NewCampaignFormContactsPreview } from "@/lib/api/services";
import { parseMarketingContactsCsv, type MarketingCsvContact } from "@/lib/marketing-contacts-csv";

const focus = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#12617e]";
const statusLabel: Record<MarketingCampaign["status"], string> = {
  draft: "Draft", queued: "Queued", processing: "Sending batch", ready: "Ready for next batch", interrupted: "Interrupted; review before continuing", completed: "Complete",
};
const recipientStatusLabel: Record<MarketingCampaignRecipient["status"], string> = {
  pending: "Not sent", sending: "Sending", accepted: "Accepted by provider", failed: "Failed", skipped: "Suppressed", unknown: "Outcome unknown", removed: "Removed from campaign", registered: "Skipped: paid full learner",
};

const MAX_CAMPAIGN_ATTACHMENT_BYTES = 5 * 1024 * 1024;

async function compressCampaignImage(file: File, maxBytes: number): Promise<File> {
  if (file.size <= maxBytes) return file;
  const extension = file.name.split(".").pop()?.toLowerCase();
  if (extension === "gif") throw new Error(`${file.name} is larger than the remaining 5 MB campaign limit. GIFs are kept unchanged so animation is preserved; choose a smaller GIF.`);
  if (!file.type.startsWith("image/") || !["jpg", "jpeg", "png", "webp"].includes(extension ?? "")) {
    throw new Error(`${file.name} is larger than the remaining 5 MB campaign limit and cannot be compressed automatically.`);
  }
  if (maxBytes <= 0) throw new Error(`There is no space left under the 5 MB campaign attachment limit for ${file.name}.`);

  let bitmap: ImageBitmap;
  try { bitmap = await createImageBitmap(file); }
  catch { throw new Error(`Could not read ${file.name} to compress it. Try exporting the image as JPG, PNG, or WebP.`); }
  try {
    let scale = Math.min(1, 2400 / Math.max(bitmap.width, bitmap.height));
    for (let attempt = 0; attempt < 10; attempt++) {
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      const context = canvas.getContext("2d");
      if (!context) throw new Error(`Could not prepare ${file.name} for compression.`);
      context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      for (const quality of [0.86, 0.74, 0.62, 0.5, 0.38]) {
        const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/webp", quality));
        if (blob?.type === "image/webp" && blob.size <= maxBytes) {
          const baseName = file.name.replace(/\.[^.]+$/, "");
          return new File([blob], `${baseName}.webp`, { type: "image/webp", lastModified: file.lastModified });
        }
      }
      scale *= 0.78;
    }
    throw new Error(`${file.name} could not be reduced below the remaining 5 MB campaign limit. Choose a smaller image.`);
  } finally { bitmap.close(); }
}

export default function MarketingCampaignsPage() {
  const [campaigns, setCampaigns] = useState<MarketingCampaign[]>([]);
  const [name, setName] = useState("");
  const [subject, setSubject] = useState("");
  const [message, setMessage] = useState("");
  const flyerInsertRef = useRef<((attachment: { publicId: string; url: string; filename: string }, position?: number) => void) | null>(null);
  const captureFlyerInserter = useCallback((insert: (attachment: { publicId: string; url: string; filename: string }, position?: number) => void) => { flyerInsertRef.current = insert; }, []);
  const [campaignAttachments, setCampaignAttachments] = useState<MarketingCampaignAttachment[]>([]);
  const [editingCampaignId, setEditingCampaignId] = useState("");
  const [editingOriginalAttachmentIds, setEditingOriginalAttachmentIds] = useState<string[]>([]);
  const [uploadingAttachment, setUploadingAttachment] = useState(false);
  const attachmentInputRef = useRef<HTMLInputElement>(null);
  const [attachmentPreviewId, setAttachmentPreviewId] = useState("");
  const [batchSize, setBatchSize] = useState("");
  const [audienceMode, setAudienceMode] = useState<"" | "selected" | "all_subscribed">("");
  const [excludeRegistered, setExcludeRegistered] = useState(false);
  const [audienceSearch, setAudienceSearch] = useState("");
  const [audienceContacts, setAudienceContacts] = useState<MarketingContact[]>([]);
  const [audienceOffset, setAudienceOffset] = useState(0);
  const [audienceTotal, setAudienceTotal] = useState(0);
  const [audienceLoading, setAudienceLoading] = useState(false);
  const [audienceLimit, setAudienceLimit] = useState(50);
  const [audienceSortBy, setAudienceSortBy] = useState<MarketingContactSort>("email");
  const [audienceSortDirection, setAudienceSortDirection] = useState<"asc" | "desc">("asc");
  const [selectedAudience, setSelectedAudience] = useState<Record<string, MarketingContact>>({});
  const [manualContacts, setManualContacts] = useState<{ email: string; name: string }[]>([]);
  const [manualContactEmail, setManualContactEmail] = useState("");
  const [manualContactName, setManualContactName] = useState("");
  const [manualConsentDate, setManualConsentDate] = useState("");
  const [manualConsentConfirmed, setManualConsentConfirmed] = useState(false);
  const [campaignCsvContacts, setCampaignCsvContacts] = useState<{ email: string; name: string }[]>([]);
  const [campaignCsvName, setCampaignCsvName] = useState("");
  const [campaignCsvSummary, setCampaignCsvSummary] = useState<{ invalid: number; duplicates: number } | null>(null);
  const [campaignCsvError, setCampaignCsvError] = useState("");
  const [campaignConsentConfirmed, setCampaignConsentConfirmed] = useState(false);
  const [campaignEvidence, setCampaignEvidence] = useState("These contacts opted in to this specific campaign");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [busyId, setBusyId] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [csvFile, setCsvFile] = useState<File | null>(null);
  const [csvPreview, setCsvPreview] = useState<{ contacts: MarketingCsvContact[]; invalidRows: number[]; duplicates: number } | null>(null);
  const [databasePreview, setDatabasePreview] = useState<MarketingImportPreview | null>(null);
  const [previewingCsv, setPreviewingCsv] = useState(false);
  const [csvError, setCsvError] = useState("");
  const [csvEvidence, setCsvEvidence] = useState("Legacy NextIF/IFIP consent records for related programme email updates");
  const [csvAttested, setCsvAttested] = useState(false);
  const [importing, setImporting] = useState(false);
  const [importResult, setImportResult] = useState<MarketingImportResult | null>(null);
  const [previewCampaignId, setPreviewCampaignId] = useState("");
  const [reviewCampaignId, setReviewCampaignId] = useState("");
  const [previewHtml, setPreviewHtml] = useState("");
  const [previewLoading, setPreviewLoading] = useState(false);
  const [recipientCampaignId, setRecipientCampaignId] = useState("");
  const [recipientOffset, setRecipientOffset] = useState(0);
  const [recipientPage, setRecipientPage] = useState<MarketingCampaignRecipient[]>([]);
  const [recipientTotal, setRecipientTotal] = useState(0);
  const [recipientLoading, setRecipientLoading] = useState(false);
  const [recipientSearch, setRecipientSearch] = useState("");
  const [recipientLimit, setRecipientLimit] = useState(50);
  const [recipientSortBy, setRecipientSortBy] = useState<"email" | "name" | "status" | "updatedAt">("email");
  const [recipientSortDirection, setRecipientSortDirection] = useState<"asc" | "desc">("asc");
  const [editingAudienceCampaignId, setEditingAudienceCampaignId] = useState("");
  const [editingAudienceIds, setEditingAudienceIds] = useState<string[]>([]);
  const [lockedAudienceIds, setLockedAudienceIds] = useState<string[]>([]);
  const [editingAudienceLoading, setEditingAudienceLoading] = useState(false);
  const [editingAudienceSaving, setEditingAudienceSaving] = useState(false);
  const [formContactsPreview, setFormContactsPreview] = useState<{ campaignId: string; data: NewCampaignFormContactsPreview } | null>(null);
  const [formContactsBusyId, setFormContactsBusyId] = useState("");
  const [batchRecipients, setBatchRecipients] = useState<MarketingCampaignRecipient[]>([]);
  const [batchRecipientsLoading, setBatchRecipientsLoading] = useState(false);
  const [batchRecipientsError, setBatchRecipientsError] = useState("");
  const [contacts, setContacts] = useState<MarketingContact[]>([]);
  const [contactsTotal, setContactsTotal] = useState(0);
  const [contactsOffset, setContactsOffset] = useState(0);
  const [contactSearch, setContactSearch] = useState("");
  const [contactsLoading, setContactsLoading] = useState(false);
  const [contactsLimit, setContactsLimit] = useState(50);
  const [contactsSortBy, setContactsSortBy] = useState<MarketingContactSort>("email");
  const [contactsSortDirection, setContactsSortDirection] = useState<"asc" | "desc">("asc");
  const [contactToRemove, setContactToRemove] = useState<MarketingContact | null>(null);
  const [removingContact, setRemovingContact] = useState(false);
  const contactDialogRef = useRef<HTMLDialogElement>(null);
  const [campaignToDelete, setCampaignToDelete] = useState<MarketingCampaign | null>(null);
  const [deletingCampaign, setDeletingCampaign] = useState(false);
  const deleteCampaignDialogRef = useRef<HTMLDialogElement>(null);
  const [queuedCampaign, setQueuedCampaign] = useState<MarketingCampaign | null>(null);
  const [testCampaignId, setTestCampaignId] = useState("");
  const [testRecipientEmail, setTestRecipientEmail] = useState("");
  const [testRecipientName, setTestRecipientName] = useState("");
  const [testSendingId, setTestSendingId] = useState("");
  const batchDialogRef = useRef<HTMLDialogElement>(null);

  const refresh = useCallback(async () => {
    try { setCampaigns(await listMarketingCampaigns()); setError(""); }
    catch (reason) { setError(reason instanceof Error ? reason.message : "Unable to load email campaigns."); }
    finally { setLoading(false); }
  }, []);
  useEffect(() => {
    const first = window.setTimeout(() => void refresh(), 0);
    const timer = window.setInterval(() => void refresh(), 5000);
    return () => { window.clearTimeout(first); window.clearInterval(timer); };
  }, [refresh]);
  useEffect(() => {
    const dialog = batchDialogRef.current;
    if (queuedCampaign && dialog && !dialog.open) dialog.showModal();
  }, [queuedCampaign]);
  useEffect(() => {
    const dialog = contactDialogRef.current;
    if (contactToRemove && dialog && !dialog.open) dialog.showModal();
  }, [contactToRemove]);
  useEffect(() => {
    const dialog = deleteCampaignDialogRef.current;
    if (campaignToDelete && dialog && !dialog.open) dialog.showModal();
  }, [campaignToDelete]);

  const create = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault(); setError(""); setNotice("");
    if (editingCampaignId) {
      setSaving(true);
      try {
        const updated = await updateMarketingCampaignContent(editingCampaignId, { name, subject, message, attachments: campaignAttachments, batchSize: Number(batchSize) });
        setCampaigns((items) => items.map((item) => item.id === updated.id ? updated : item));
        setEditingCampaignId(""); setEditingOriginalAttachmentIds([]); setName(""); setSubject(""); setMessage(""); setCampaignAttachments([]); setAttachmentPreviewId(""); setBatchSize("");
        setNotice("Campaign updated. Changes apply to future batches.");
      } catch (reason) { setError(reason instanceof Error ? reason.message : "Unable to update the campaign."); }
      finally { setSaving(false); }
      return;
    }
    if (!audienceMode) { setError("Choose a campaign audience before saving."); return; }
    const subscriberIds = Object.keys(selectedAudience);
    if (audienceMode === "selected" && !subscriberIds.length && !manualContacts.length && !campaignCsvContacts.length) { setError("Select or add at least one consented contact for this campaign."); return; }
    if (manualContacts.length && !manualConsentConfirmed) { setError("Confirm that each manually entered contact has opted in before saving this campaign."); return; }
    if (campaignCsvContacts.length && (!campaignConsentConfirmed || !campaignEvidence.trim())) { setError("Confirm consent and describe its source for the campaign-specific CSV contacts."); return; }
    setSaving(true);
    try {
      const result = await createMarketingCampaign({ name, subject, message, attachments: campaignAttachments, batchSize: Number(batchSize), audienceMode, excludeRegistered, ...(audienceMode === "selected" ? { subscriberIds, ...(manualContacts.length ? { manualContacts, manualConsentConfirmed, ...(manualConsentDate ? { manualConsentDate } : {}) } : {}), ...(campaignCsvContacts.length ? { campaignContacts: campaignCsvContacts, campaignConsentConfirmed, campaignEvidence: campaignEvidence.trim() } : {}) } : {}) });
      const { campaign } = result;
      setCampaigns((items) => [campaign, ...items]); setName(""); setSubject(""); setMessage(""); setCampaignAttachments([]); setAttachmentPreviewId(""); setBatchSize(""); setAudienceMode(""); setExcludeRegistered(false); setSelectedAudience({}); setAudienceSearch(""); setManualContacts([]); setManualContactEmail(""); setManualContactName(""); setManualConsentDate(""); setManualConsentConfirmed(false); setCampaignCsvContacts([]); setCampaignCsvName(""); setCampaignCsvSummary(null); setCampaignConsentConfirmed(false);
      setNotice(`Campaign saved with ${campaign.total} recipients${result.manualContactsAdded ? `, including ${result.manualContactsAdded} manually entered contact${result.manualContactsAdded === 1 ? "" : "s"}` : ""}${result.excludedRegistered ? `; ${result.excludedRegistered} paid full learners excluded` : ""}.`);
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Unable to save the campaign."); }
    finally { setSaving(false); }
  };
  const addCampaignAttachments = async (files: File[], pastePosition?: number) => {
    setError("");
    const supported = new Set(["jpg", "jpeg", "png", "gif", "webp", "pdf", "docx"]);
    const existingSize = campaignAttachments.reduce((sum, attachment) => sum + attachment.size, 0);
    if (campaignAttachments.length + files.length > 10) { setError("A campaign can include up to 10 attachments."); return; }
    if (files.some((file) => !supported.has(file.name.split(".").pop()?.toLowerCase() ?? ""))) { setError("Choose flyer images (JPG, PNG, GIF, or WebP), PDF, or DOCX files."); return; }
    if (files.some((file) => file.size <= 0)) { setError("Choose a non-empty attachment file."); return; }
    setUploadingAttachment(true);
    try {
      let remainingBytes = MAX_CAMPAIGN_ATTACHMENT_BYTES - existingSize;
      const preparedFiles: File[] = [];
      let compressedCount = 0;
      for (const file of files) {
        const filesLeft = files.length - preparedFiles.length;
        const prepared = await compressCampaignImage(file, Math.floor(remainingBytes / filesLeft));
        if (prepared !== file) compressedCount++;
        if (prepared.size > MAX_CAMPAIGN_ATTACHMENT_BYTES) throw new Error(`${prepared.name} is over the 5 MB per-file limit.`);
        remainingBytes -= prepared.size;
        preparedFiles.push(prepared);
      }
      for (const file of preparedFiles) {
        try {
          const attachment = await uploadMarketingCampaignAttachment(file);
          setCampaignAttachments((current) => [...current, attachment]);
          if (attachment.contentType.startsWith("image/")) flyerInsertRef.current?.(attachment, pastePosition);
          else setAttachmentPreviewId(attachment.publicId);
        } catch (reason) {
          const detail = reason instanceof Error ? reason.message : "The server rejected the upload.";
          throw new Error(`Could not upload ${file.name}: ${detail}`);
        }
      }
      setNotice(`${files.length} attachment${files.length === 1 ? "" : "s"} uploaded${compressedCount ? `; ${compressedCount} image${compressedCount === 1 ? " was" : "s were"} compressed` : ""}.`);
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Attachment upload failed. Check your connection and try again."); }
    finally { setUploadingAttachment(false); }
  };
  const removeCampaignAttachment = async (attachment: MarketingCampaignAttachment) => {
    setError("");
    try {
      if (!editingCampaignId || !editingOriginalAttachmentIds.includes(attachment.publicId)) await deleteMarketingCampaignAttachment(attachment);
      setCampaignAttachments((current) => current.filter((item) => item.publicId !== attachment.publicId));
      setMessage((current) => current.split(`{{flyer:${attachment.publicId}}}`).join(""));
      if (attachmentPreviewId === attachment.publicId) setAttachmentPreviewId("");
      setNotice(`${attachment.filename} removed.`);
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Unable to remove the attachment."); }
  };

  const editCampaign = (campaign: MarketingCampaign) => {
    if (editingCampaignId) return;
    void Promise.all(campaignAttachments.map((attachment) => deleteMarketingCampaignAttachment(attachment).catch(() => undefined)));
    setEditingCampaignId(campaign.id); setEditingOriginalAttachmentIds(campaign.attachments.map((attachment) => attachment.publicId));
    setName(campaign.name); setSubject(campaign.subject); setMessage(campaign.message); setBatchSize(String(campaign.batchSize)); setCampaignAttachments(campaign.attachments); setAttachmentPreviewId("");
    setAudienceMode(""); setExcludeRegistered(false); setSelectedAudience({}); setManualContacts([]); setManualConsentConfirmed(false);
    setError(""); setNotice("");
    document.getElementById("campaign-composer")?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  const cancelCampaignEdit = async () => {
    const newlyUploaded = campaignAttachments.filter((attachment) => !editingOriginalAttachmentIds.includes(attachment.publicId));
    await Promise.all(newlyUploaded.map((attachment) => deleteMarketingCampaignAttachment(attachment).catch(() => undefined)));
    setEditingCampaignId(""); setEditingOriginalAttachmentIds([]); setName(""); setSubject(""); setMessage(""); setCampaignAttachments([]); setAttachmentPreviewId(""); setBatchSize(""); setAudienceMode(""); setExcludeRegistered(false); setSelectedAudience({}); setManualContacts([]); setManualConsentConfirmed(false); setError("");
  };

  const removeInlineFlyer = (publicId: string) => {
    const attachment = campaignAttachments.find((item) => item.publicId === publicId);
    if (!attachment) return;
    setCampaignAttachments((current) => current.filter((item) => item.publicId !== publicId));
    if (!editingCampaignId || !editingOriginalAttachmentIds.includes(publicId)) {
      void deleteMarketingCampaignAttachment(attachment).catch(() => setError(`The flyer was removed from the editor, but ${attachment.filename} could not be removed from storage. Try again later.`));
    }
  };
  const sendNextBatch = async (campaign: MarketingCampaign) => {
    setBusyId(campaign.id); setError(""); setNotice("");
    try {
      const updated = await sendMarketingCampaignBatch(campaign.id);
      setCampaigns((items) => items.map((item) => item.id === updated.id ? updated : item));
      setNotice(`The next batch of up to ${Math.min(updated.batchSize, updated.remaining)} recipients is queued.`);
      void refresh();
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Unable to queue the next batch."); }
    finally { setBusyId(""); }
  };
  const continueCampaign = async (campaign: MarketingCampaign) => {
    setBusyId(campaign.id); setError(""); setNotice("");
    try {
      const updated = await resumeMarketingCampaign(campaign.id);
      setCampaigns((items) => items.map((item) => item.id === updated.id ? updated : item));
      setNotice("The campaign is ready to continue. Recipients with uncertain outcomes will not be sent again.");
      void refresh();
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Unable to continue this campaign."); }
    finally { setBusyId(""); }
  };
  const sendTest = async (event: React.FormEvent<HTMLFormElement>, campaign: MarketingCampaign) => {
    event.preventDefault(); setTestSendingId(campaign.id); setError(""); setNotice("");
    try {
      const result = await sendMarketingCampaignTest(campaign.id, testRecipientEmail, testRecipientName);
      setNotice(result.message); setTestCampaignId("");
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Unable to send the campaign test email."); }
    finally { setTestSendingId(""); }
  };
  const toggleCampaignPreview = async (campaign: MarketingCampaign) => {
    if (previewCampaignId === campaign.id) { setPreviewCampaignId(""); setPreviewHtml(""); return; }
    setPreviewCampaignId(campaign.id); setPreviewHtml(""); setPreviewLoading(true); setError("");
    try { setPreviewHtml(await previewMarketingCampaign(campaign.id)); }
    catch (reason) { setError(reason instanceof Error ? reason.message : "Unable to load the branded email preview."); setPreviewCampaignId(""); }
    finally { setPreviewLoading(false); }
  };
  const loadRecipientPage = async (campaignId: string, offset: number, search = recipientSearch, limit = recipientLimit, sortBy = recipientSortBy, sortDirection = recipientSortDirection) => {
    setRecipientLoading(true);
    try {
      const result = await getMarketingCampaignRecipients(campaignId, offset, limit, undefined, search, sortBy, sortDirection);
      setRecipientCampaignId(campaignId); setRecipientOffset(result.offset); setRecipientPage(result.recipients); setRecipientTotal(result.total);
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Unable to load campaign recipients."); }
    finally { setRecipientLoading(false); }
  };
  const loadContacts = async (offset: number, search = contactSearch, limit = contactsLimit, sortBy = contactsSortBy, sortDirection = contactsSortDirection) => {
    setContactsLoading(true);
    try {
      const result = await listMarketingContacts(offset, limit, search, undefined, sortBy, sortDirection);
      setContacts(result.contacts); setContactsTotal(result.total); setContactsOffset(result.offset);
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Unable to load marketing contacts."); }
    finally { setContactsLoading(false); }
  };
  const loadAudienceContacts = async (offset: number, search = audienceSearch, limit = audienceLimit, sortBy = audienceSortBy, sortDirection = audienceSortDirection, campaignId = editingAudienceCampaignId) => {
    setAudienceLoading(true);
    try {
      const result = await listMarketingContacts(offset, limit, search, "subscribed", sortBy, sortDirection, true, campaignId);
      setAudienceContacts(result.contacts); setAudienceTotal(result.total); setAudienceOffset(result.offset);
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Unable to load subscribed contacts."); }
    finally { setAudienceLoading(false); }
  };
  const toggleAudienceContact = (contact: MarketingContact, checked: boolean) => {
    setSelectedAudience((current) => {
      const next = { ...current };
      if (checked) next[contact._id] = contact;
      else delete next[contact._id];
      return next;
    });
  };
  const addManualContact = () => {
    const email = manualContactEmail.trim().toLowerCase();
    const contactName = manualContactName.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254 || contactName.length > 200) { setError("Enter a valid email address and a name up to 200 characters."); return; }
    if (manualContacts.some((contact) => contact.email === email)) { setError("That email address is already in the manual contact list."); return; }
    if (Object.values(selectedAudience).some((contact) => contact.email.trim().toLowerCase() === email)) { setError("That contact is already selected from the subscribed contacts list."); return; }
    setManualContacts((current) => [...current, { email, name: contactName }]);
    setManualContactEmail(""); setManualContactName(""); setError("");
  };
  const selectCampaignCsv = async (file?: File) => {
    setCampaignCsvError("");
    if (!file) return;
    if (!file.name.toLowerCase().endsWith(".csv") || file.size > 5 * 1024 * 1024) { setCampaignCsvError("Choose a CSV file no larger than 5 MB."); return; }
    try {
      const parsed = parseMarketingContactsCsv((await file.text()).replace(/^\uFEFF/, ""));
      if (!parsed.contacts.length) { setCampaignCsvError("The CSV has no valid email addresses."); return; }
      if (parsed.contacts.length > 100) { setCampaignCsvError("A campaign-specific upload can include up to 100 contacts."); return; }
      const existingEmails = new Set([...manualContacts.map((contact) => contact.email), ...Object.values(selectedAudience).map((contact) => contact.email.trim().toLowerCase())]);
      if (parsed.contacts.some((contact) => existingEmails.has(contact.email))) { setCampaignCsvError("The CSV includes an email already added to this audience. Remove the duplicate before uploading."); return; }
      setCampaignCsvContacts(parsed.contacts.map(({ email, name }) => ({ email, name })));
      setCampaignCsvName(file.name);
      setCampaignCsvSummary({ invalid: parsed.invalidRows.length, duplicates: parsed.duplicates });
      setCampaignConsentConfirmed(false);
    } catch (reason) { setCampaignCsvError(reason instanceof Error ? reason.message : "Unable to read this CSV."); }
  };
  const openCampaignAudienceEditor = async (campaign: MarketingCampaign) => {
    setEditingAudienceCampaignId(campaign.id); setEditingAudienceLoading(true); setError("");
    try {
      const [audience] = await Promise.all([
        getMarketingCampaignAudience(campaign.id),
        loadAudienceContacts(0, "", audienceLimit, audienceSortBy, audienceSortDirection, campaign.id),
      ]);
      setEditingAudienceIds(audience.selectedIds); setLockedAudienceIds(audience.lockedIds);
    } catch (reason) { setEditingAudienceCampaignId(""); setError(reason instanceof Error ? reason.message : "Unable to load this campaign's editable audience."); }
    finally { setEditingAudienceLoading(false); }
  };
  const toggleEditingAudienceContact = (contactId: string, checked: boolean) => {
    if (lockedAudienceIds.includes(contactId)) return;
    setEditingAudienceIds((current) => checked ? (current.includes(contactId) ? current : [...current, contactId]) : current.filter((id) => id !== contactId));
  };
  const saveCampaignAudience = async () => {
    if (!editingAudienceCampaignId) return;
    setEditingAudienceSaving(true); setError(""); setNotice("");
    try {
      const updated = await updateMarketingCampaignAudience(editingAudienceCampaignId, editingAudienceIds);
      setCampaigns((items) => items.map((item) => item.id === updated.id ? updated : item));
      setEditingAudienceCampaignId(""); setEditingAudienceIds([]); setLockedAudienceIds([]);
      setNotice(`Campaign audience updated. ${updated.remaining} recipients remain pending.`);
      void refresh();
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Unable to update the campaign audience."); }
    finally { setEditingAudienceSaving(false); }
  };
  const reviewNewFormContacts = async (campaign: MarketingCampaign) => {
    setFormContactsBusyId(campaign.id); setError(""); setNotice("");
    try {
      const data = await previewNewMarketingCampaignContacts(campaign.id);
      setFormContactsPreview({ campaignId: campaign.id, data });
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Unable to preview new form opt-ins."); }
    finally { setFormContactsBusyId(""); }
  };
  const confirmNewFormContacts = async () => {
    if (!formContactsPreview) return;
    const { campaignId, data } = formContactsPreview;
    setFormContactsBusyId(campaignId); setError(""); setNotice("");
    try {
      const result = await addNewMarketingCampaignContacts(campaignId, data);
      setCampaigns(items => items.map(item => item.id === campaignId ? result.campaign : item));
      setFormContactsPreview(null);
      setNotice(`${result.added} newly consented contacts added. Review the next batch before sending.`);
      void refresh();
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Unable to add new form opt-ins. Refresh the preview and try again."); }
    finally { setFormContactsBusyId(""); }
  };
  const confirmDeleteCampaign = async () => {
    if (!campaignToDelete) return;
    setDeletingCampaign(true); setError(""); setNotice("");
    try {
      const result = await deleteMarketingCampaign(campaignToDelete.id);
      setCampaigns((items) => items.filter((item) => item.id !== result.id));
      deleteCampaignDialogRef.current?.close();
      setNotice(result.message);
      if (recipientCampaignId === result.id) { setRecipientCampaignId(""); setRecipientPage([]); }
      if (editingAudienceCampaignId === result.id) setEditingAudienceCampaignId("");
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Unable to delete the campaign."); }
    finally { setDeletingCampaign(false); }
  };
  const selectedFullLearnerCount = Object.values(selectedAudience).filter((contact) => contact.isFullLearner).length;
  const selectedFullLearnerExcluded = excludeRegistered ? selectedFullLearnerCount : 0;
  const confirmRemoveContact = async () => {
    if (!contactToRemove) return;
    setRemovingContact(true); setError(""); setNotice("");
    try {
      const result = await removeMarketingContact(contactToRemove._id);
      setNotice(result.message); contactDialogRef.current?.close();
      await Promise.all([loadContacts(contactsOffset), refresh()]);
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Unable to remove this contact."); }
    finally { setRemovingContact(false); }
  };
  const openBatchConfirmation = async (campaign: MarketingCampaign) => {
    setQueuedCampaign(campaign); setBatchRecipients([]); setBatchRecipientsError(""); setBatchRecipientsLoading(true);
    try {
      const result = await getMarketingCampaignRecipients(campaign.id, 0, Math.min(campaign.batchSize, campaign.remaining), "pending");
      setBatchRecipients(result.recipients);
    } catch (reason) { setBatchRecipientsError(reason instanceof Error ? reason.message : "Unable to load the exact recipients for this batch."); }
    finally { setBatchRecipientsLoading(false); }
  };
  const selectCsv = async (file?: File) => {
    setCsvFile(null); setCsvPreview(null); setDatabasePreview(null); setCsvError(""); setImportResult(null); setCsvAttested(false);
    if (!file) return;
    if (!file.name.toLowerCase().endsWith(".csv")) { setCsvError("Choose a .csv file."); return; }
    if (file.size > 5 * 1024 * 1024) { setCsvError("CSV files must be 5 MB or smaller."); return; }
    try {
      const parsed = parseMarketingContactsCsv(await file.text());
      setCsvFile(file);
      setCsvPreview(parsed);
      setPreviewingCsv(true);
      setDatabasePreview(await previewMarketingContacts(file));
    } catch (reason) { setCsvError(reason instanceof Error ? reason.message : "Unable to read this CSV."); }
    finally { setPreviewingCsv(false); }
  };
  const importCsv = async () => {
    if (!csvFile || !csvPreview?.contacts.length || !databasePreview?.importable || !csvAttested || !csvEvidence.trim()) return;
    setImporting(true); setCsvError(""); setImportResult(null);
    try {
      const result = await importMarketingContacts(csvFile, csvEvidence.trim());
      setImportResult(result);
      setNotice(result.message);
      void refresh();
    } catch (reason) { setCsvError(reason instanceof Error ? reason.message : "Unable to import these contacts."); }
    finally { setImporting(false); }
  };

  return (
    <div className="space-y-6">
      <header>
        <p className="text-xs font-semibold uppercase tracking-[0.16em] text-[#536a85]">Communications</p>
        <h1 className="mt-1 text-2xl font-bold text-[#101f3f]">Email campaigns</h1>
        <p className="mt-2 max-w-3xl text-sm leading-relaxed text-[#465a74]">Create campaigns for opted-in contacts. Review each batch before sending.</p>
      </header>

      {error && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">{error}</p>}
      {notice && <p role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900">{notice}</p>}

      <details className="rounded-xl border border-[#cbd8e8] bg-white p-4 sm:p-5">
        <summary className="cursor-pointer text-sm font-semibold text-[#101f3f] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#12617e]">
          Import opted-in contacts <span className="text-xs font-normal text-[#536a85]">· CSV, shared list</span>
        </summary>
        <div className="mt-4 space-y-4 border-t border-[#e4e9ef] pt-4">
          <div>
            <p className="text-sm leading-relaxed text-[#465a74]">Import legacy contacts who opted in. Consent dates stay blank; the source and your confirmation are recorded.</p>
            <a href="/marketing-contacts-sample.csv" download className={`mt-2 inline-flex min-h-10 items-center text-sm font-semibold text-[#101f3f] underline underline-offset-2 ${focus}`}>Download sample CSV</a>
          </div>
          <label className="block space-y-1 text-sm font-medium">CSV file
            <input type="file" accept=".csv,text/csv" disabled={importing || previewingCsv} onChange={(event) => void selectCsv(event.target.files?.[0])} className={`block min-h-11 w-full rounded-lg border border-[#aebdd0] px-3 py-2 text-sm font-normal file:me-3 file:rounded-md file:border-0 file:bg-[#eef4fa] file:px-3 file:py-1 ${focus}`} />
            <span className="block text-xs font-normal text-[#536a85]">Email required; name optional. Up to 10,000 rows and 5 MB. Duplicate emails are merged.</span>
          </label>
        {csvError && <p role="alert" className="text-sm text-red-700">{csvError}</p>}
        {previewingCsv && <p role="status" className="text-sm text-[#536a85]">Checking contact preferences…</p>}
        {csvPreview && <div className="space-y-2 rounded-lg border border-[#d8e0e8] bg-[#f8fafc] p-3 text-sm">
          <p><strong>{csvFile?.name}</strong>: {csvPreview.contacts.length} valid unique contacts · {csvPreview.invalidRows.length} invalid rows · {csvPreview.duplicates} duplicate rows.</p>
          {databasePreview && <p className="font-medium text-[#34445d]">Will add as legacy-consented: {databasePreview.importable} · Already subscribed: {databasePreview.alreadySubscribed} · Existing declines/unsubscribes to preserve: {databasePreview.suppressed}.</p>}
          {csvPreview.invalidRows.length > 0 && <p className="text-xs text-amber-800">Invalid CSV row numbers: {csvPreview.invalidRows.slice(0, 12).join(", ")}{csvPreview.invalidRows.length > 12 ? "…" : ""}</p>}
          {databasePreview?.invalidRows.length ? <p className="text-xs text-amber-800">Invalid rows: {databasePreview.invalidRows.map((issue) => `${issue.row} (${issue.reason})`).join("; ")}</p> : null}
          {csvPreview.contacts.length > 0 && <ul aria-label="Contact preview" className="space-y-1 text-xs text-[#465a74]">{csvPreview.contacts.slice(0, 4).map((contact) => <li key={`${contact.row}-${contact.email}`}>{contact.name ? `${contact.name} · ` : ""}{contact.email}</li>)}</ul>}
        </div>}
        <label className="block space-y-1 text-sm font-medium">Consent source
          <input required maxLength={500} value={csvEvidence} onChange={(event) => setCsvEvidence(event.target.value)} className={`min-h-11 w-full rounded-lg border border-[#aebdd0] px-3 font-normal ${focus}`} />
          <span className="block text-xs font-normal text-[#536a85]">Where did these contacts opt in?</span>
        </label>
        <label className="flex cursor-pointer items-start gap-3 rounded-lg border border-[#d8e0e8] p-3 text-sm leading-relaxed text-[#34445d]">
          <input type="checkbox" checked={csvAttested} onChange={(event) => setCsvAttested(event.target.checked)} className="mt-0.5 size-4 shrink-0 accent-[#101f3f] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#12617e]" />
          <span>I confirm every valid contact opted in to NextIF/IFIP marketing emails. The original consent date is not recorded.</span>
        </label>
        <button type="button" disabled={importing || previewingCsv || !csvFile || !databasePreview?.importable || !csvAttested || !csvEvidence.trim()} onClick={() => void importCsv()} className={`min-h-11 rounded-lg bg-[#101f3f] px-5 text-sm font-semibold text-white disabled:opacity-60 ${focus}`}>{importing ? "Importing…" : `Import ${databasePreview?.importable ?? 0} contacts as consented`}</button>
        {importResult && <p role="status" className="text-sm text-[#34445d]">Added {importResult.imported} · Already subscribed {importResult.alreadySubscribed} · Suppressed {importResult.suppressed} · Invalid {importResult.invalid} · Duplicates {importResult.duplicates}.</p>}
        </div>
      </details>

      <section aria-labelledby="manage-contacts-heading" className="space-y-4 rounded-xl border border-[#cbd8e8] bg-white p-4 sm:p-5">
        <div>
          <h2 id="manage-contacts-heading" className="text-lg font-semibold text-[#101f3f]">Contact list</h2>
          <p className="mt-1 text-sm text-[#536a85]">Search contacts or block future campaign emails.</p>
        </div>
        <details onToggle={(event) => { if (event.currentTarget.open && !contacts.length && !contactsLoading) void loadContacts(0); }}>
          <summary className={`inline-flex min-h-10 cursor-pointer items-center rounded-lg border border-[#879bb3] px-3 text-sm font-semibold text-[#101f3f] hover:bg-[#eef4fa] ${focus}`}>View contacts</summary>
          <div className="mt-4 space-y-3">
          <form onSubmit={(event) => { event.preventDefault(); void loadContacts(0, contactSearch); }} className="flex flex-wrap gap-2">
            <label className="sr-only" htmlFor="marketing-contact-search">Search contacts</label>
            <input id="marketing-contact-search" type="search" value={contactSearch} onChange={(event) => setContactSearch(event.target.value)} placeholder="Search name or email" className={`min-h-10 min-w-0 flex-1 rounded-lg border border-[#aebdd0] px-3 text-sm ${focus}`} />
            <button type="submit" disabled={contactsLoading} className={`min-h-10 rounded-lg bg-[#101f3f] px-4 text-sm font-semibold text-white disabled:opacity-60 ${focus}`}>Search</button>
          </form>
          <div className="flex flex-wrap items-end gap-3">
            <label className="space-y-1 text-xs font-medium text-[#465a74]">Rows per page
              <select value={contactsLimit} onChange={(event) => { const value = Number(event.target.value); setContactsLimit(value); void loadContacts(0, contactSearch, value); }} className={`block min-h-9 rounded-lg border border-[#aebdd0] bg-white px-2 text-sm ${focus}`}>
                {[10, 25, 50, 100].map((value) => <option key={value} value={value}>{value}</option>)}
              </select>
            </label>
            <label className="space-y-1 text-xs font-medium text-[#465a74]">Sort by
              <select value={contactsSortBy} onChange={(event) => { const value = event.target.value as MarketingContactSort; setContactsSortBy(value); void loadContacts(0, contactSearch, contactsLimit, value); }} className={`block min-h-9 rounded-lg border border-[#aebdd0] bg-white px-2 text-sm ${focus}`}>
                <option value="email">Email</option><option value="name">Name</option><option value="status">Status</option><option value="changedAt">Last preference change</option><option value="consentImportedAt">Import date</option>
              </select>
            </label>
            <button type="button" onClick={() => { const value = contactsSortDirection === "asc" ? "desc" : "asc"; setContactsSortDirection(value); void loadContacts(0, contactSearch, contactsLimit, contactsSortBy, value); }} className={`min-h-9 rounded-lg border border-[#aebdd0] px-3 text-sm font-semibold text-[#34445d] ${focus}`} aria-label={`Sort ${contactsSortDirection === "asc" ? "descending" : "ascending"}`}>{contactsSortDirection === "asc" ? "Ascending ↑" : "Descending ↓"}</button>
          </div>
          <p className="text-xs text-[#536a85]">{contactsTotal} contacts · status reflects current marketing permission.</p>
          {contactsLoading ? <p role="status" className="text-sm text-[#536a85]">Loading contacts…</p> : <div className="overflow-x-auto rounded-lg border border-[#d8e0e8]">
            <table className="w-full min-w-[620px] text-left text-sm">
              <thead className="bg-[#f8fafc] text-xs uppercase tracking-wide text-[#536a85]"><tr><th className="px-3 py-2">Contact</th><th className="px-3 py-2">Status</th><th className="px-3 py-2">Source</th><th className="px-3 py-2 text-right">Action</th></tr></thead>
              <tbody className="divide-y divide-[#e3e9f0]">{contacts.map((contact) => <tr key={contact._id}>
                <td className="px-3 py-2"><span className="block break-all font-medium text-[#101f3f]">{contact.email}</span>{contact.name && <span className="text-xs text-[#536a85]">{contact.name}</span>}</td>
                <td className="px-3 py-2 capitalize text-[#465a74]">{contact.status}</td>
                <td className="px-3 py-2 text-[#465a74]">{contact.source ?? "—"}</td>
                <td className="px-3 py-2 text-right">{contact.status === "unsubscribed" ? <span className="text-xs text-[#536a85]">Removed</span> : <button type="button" onClick={() => setContactToRemove(contact)} className={`min-h-9 rounded-md border border-red-300 px-3 text-xs font-semibold text-red-800 hover:bg-red-50 ${focus}`}>Remove contact</button>}</td>
              </tr>)}</tbody>
            </table>
            {!contacts.length && <p className="p-4 text-sm text-[#536a85]">No matching contacts.</p>}
          </div>}
          <div className="flex items-center justify-between gap-3 text-xs text-[#536a85]">
            <span>{contactsTotal ? `${contactsOffset + 1}–${Math.min(contactsOffset + contacts.length, contactsTotal)} of ${contactsTotal}` : "No contacts"}</span>
            <div className="flex gap-2">
              <button type="button" disabled={contactsLoading || contactsOffset === 0} onClick={() => void loadContacts(Math.max(0, contactsOffset - contactsLimit))} className={`min-h-9 rounded border border-[#aebdd0] px-3 disabled:opacity-50 ${focus}`}>Previous</button>
              <button type="button" disabled={contactsLoading || contactsOffset + contacts.length >= contactsTotal} onClick={() => void loadContacts(contactsOffset + contactsLimit)} className={`min-h-9 rounded border border-[#aebdd0] px-3 disabled:opacity-50 ${focus}`}>Next</button>
            </div>
          </div>
          </div>
        </details>
      </section>

      <form id="campaign-composer" onSubmit={create} className="space-y-6 rounded-xl border border-[#cbd8e8] bg-white p-4 sm:p-6">
        <h2 className="text-lg font-semibold text-[#101f3f]">{editingCampaignId ? "Edit campaign" : "Create campaign"}</h2>
        {editingCampaignId && <p className="text-sm leading-relaxed text-[#536a85]">Updates affect future batches only. Recipients and already sent emails stay unchanged.</p>}
        <section aria-labelledby="campaign-details-heading" className="space-y-3">
          <h3 id="campaign-details-heading" className="text-sm font-semibold text-[#101f3f]">Campaign details</h3>
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="space-y-1 text-sm font-medium">Campaign name
              <input required maxLength={160} value={name} onChange={(event) => setName(event.target.value)} className={`min-h-11 w-full rounded-lg border border-[#aebdd0] px-3 font-normal ${focus}`} />
            </label>
            <label className="space-y-1 text-sm font-medium">Email subject
              <input required maxLength={250} value={subject} onChange={(event) => setSubject(event.target.value)} className={`min-h-11 w-full rounded-lg border border-[#aebdd0] px-3 font-normal ${focus}`} />
            </label>
          </div>
          <div className="space-y-1 text-sm font-medium"><span className="block">Message</span>
            <RichTextEditor value={message} onChange={setMessage} ariaLabel="Campaign message" onPreview={(html) => previewMarketingCampaignDraft(subject, html, campaignAttachments)} previewKey={`${subject}:${campaignAttachments.map((attachment) => attachment.publicId).join(",")}`} onInsertReady={captureFlyerInserter} onPasteImage={(file, position) => { void addCampaignAttachments([file], position); }} onRemoveFlyer={removeInlineFlyer} toolbarAddon={<>
              <button type="button" title="Attach flyer or document. Oversized images are compressed automatically; 5 MB total limit." aria-label={uploadingAttachment ? "Uploading attachment" : "Attach flyer or document"} disabled={uploadingAttachment || saving} onMouseDown={(event) => event.preventDefault()} onClick={() => attachmentInputRef.current?.click()} className={`inline-flex min-h-9 items-center gap-1.5 rounded-md border border-slate-300 bg-white px-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-50 ${focus}`}>
                {uploadingAttachment ? <span aria-hidden="true" className="size-4 animate-spin rounded-full border-2 border-slate-300 border-t-[#12617e]" /> : <HiOutlinePaperClip className="size-4" aria-hidden="true" />} {uploadingAttachment ? "Uploading…" : "Attach"}
              </button>
              <input ref={attachmentInputRef} type="file" multiple accept=".jpg,.jpeg,.png,.gif,.webp,.pdf,.docx,image/jpeg,image/png,image/gif,image/webp,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document" disabled={uploadingAttachment || saving} onChange={(event) => { const files = Array.from(event.currentTarget.files ?? []); event.currentTarget.value = ""; if (files.length) void addCampaignAttachments(files); }} className="sr-only" aria-label="Choose flyer or document files" />
            </>} />
            <p className="text-xs font-normal text-[#536a85]">Flyers appear inline in the email and are also attached. Some inboxes hide remote images until the recipient allows them.</p>
          </div>
        </section>
        {!editingCampaignId && <section aria-labelledby="campaign-audience-heading" className="space-y-3 border-t border-[#e4e9ef] pt-5">
          <div>
            <h3 id="campaign-audience-heading" className="text-sm font-semibold text-[#101f3f]">Recipients</h3>
            <p className="mt-1 text-xs text-[#536a85]">Choose who receives this campaign.</p>
          </div>
        <label className="block space-y-1 text-sm font-medium">Campaign audience
          <select required value={audienceMode} onChange={(event) => {
            const next = event.target.value as "" | "selected" | "all_subscribed";
            setAudienceMode(next);
            if (next === "selected" && !audienceContacts.length) void loadAudienceContacts(0, "");
            if (next !== "selected") { setManualContacts([]); setManualConsentConfirmed(false); }
          }} className={`min-h-11 w-full rounded-lg border border-[#aebdd0] px-3 font-normal ${focus}`}>
            <option value="">Choose an audience…</option>
            <option value="selected">Select specific contacts</option>
            <option value="all_subscribed">All currently subscribed contacts</option>
          </select>
        </label>
        <label className="flex cursor-pointer items-start gap-3 rounded-lg border border-[#d8e0e8] bg-white p-3 text-sm leading-relaxed text-[#34445d]">
          <input type="checkbox" checked={excludeRegistered} onChange={(event) => setExcludeRegistered(event.target.checked)} className="mt-0.5 size-4 shrink-0 accent-[#101f3f] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#12617e]" />
          <span><strong>Exclude paid full learners.</strong> Applicants still in progress stay eligible.</span>
        </label>
        {audienceMode === "selected" && <div className="space-y-3 rounded-lg border border-[#d8e0e8] bg-[#f8fafc] p-3">
          <div>
            <p className="text-sm font-semibold text-[#101f3f]">Select contacts</p>
            <p className="mt-1 text-xs text-[#536a85]">Only checked contacts are included. Search by name or email.</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <label className="sr-only" htmlFor="campaign-audience-search">Search subscribed contacts</label>
            <input id="campaign-audience-search" type="search" value={audienceSearch} onChange={(event) => setAudienceSearch(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); void loadAudienceContacts(0, audienceSearch); } }} placeholder="Search name or email" className={`min-h-10 min-w-0 flex-1 rounded-lg border border-[#aebdd0] bg-white px-3 text-sm ${focus}`} />
            <button type="button" disabled={audienceLoading} onClick={() => void loadAudienceContacts(0, audienceSearch)} className={`min-h-10 rounded-lg border border-[#879bb3] px-4 text-sm font-semibold text-[#101f3f] disabled:opacity-60 ${focus}`}>Search</button>
          </div>
          <div className="flex flex-wrap items-end gap-3">
            <label className="space-y-1 text-xs font-medium text-[#465a74]">Rows per page
              <select value={audienceLimit} onChange={(event) => { const value = Number(event.target.value); setAudienceLimit(value); void loadAudienceContacts(0, audienceSearch, value); }} className={`block min-h-9 rounded-lg border border-[#aebdd0] bg-white px-2 text-sm ${focus}`}>
                {[10, 25, 50, 100].map((value) => <option key={value} value={value}>{value}</option>)}
              </select>
            </label>
            <label className="space-y-1 text-xs font-medium text-[#465a74]">Sort by
              <select value={audienceSortBy} onChange={(event) => { const value = event.target.value as MarketingContactSort; setAudienceSortBy(value); void loadAudienceContacts(0, audienceSearch, audienceLimit, value); }} className={`block min-h-9 rounded-lg border border-[#aebdd0] bg-white px-2 text-sm ${focus}`}>
                <option value="email">Email</option><option value="name">Name</option><option value="status">Status</option><option value="changedAt">Last preference change</option><option value="consentImportedAt">Import date</option>
              </select>
            </label>
            <button type="button" onClick={() => { const value = audienceSortDirection === "asc" ? "desc" : "asc"; setAudienceSortDirection(value); void loadAudienceContacts(0, audienceSearch, audienceLimit, audienceSortBy, value); }} className={`min-h-9 rounded-lg border border-[#aebdd0] px-3 text-sm font-semibold text-[#34445d] ${focus}`} aria-label={`Sort ${audienceSortDirection === "asc" ? "descending" : "ascending"}`}>{audienceSortDirection === "asc" ? "Ascending ↑" : "Descending ↓"}</button>
          </div>
          {audienceLoading ? <p role="status" className="text-sm text-[#536a85]">Loading subscribed contacts…</p> : <>
            <ul className="max-h-64 divide-y divide-[#d8e0e8] overflow-auto rounded border border-[#e1e7ee] bg-white" aria-label="Select campaign recipients">
              {audienceContacts.map((contact) => <li key={contact._id} className="flex items-start gap-3 px-3 py-2">
                <input id={`audience-${contact._id}`} type="checkbox" checked={Boolean(selectedAudience[contact._id])} disabled={excludeRegistered && Boolean(contact.isFullLearner)} onChange={(event) => toggleAudienceContact(contact, event.target.checked)} className="mt-1 size-4 shrink-0 accent-[#101f3f] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#12617e] disabled:opacity-50" />
                <label htmlFor={`audience-${contact._id}`} className="min-w-0 cursor-pointer text-sm"><span className="block break-all font-medium text-[#101f3f]">{contact.email}</span>{contact.name && <span className="text-xs text-[#536a85]">{contact.name}</span>}{contact.isFullLearner && <span className="block text-xs text-amber-800">Paid IFIP full learner{excludeRegistered ? " · excluded from this campaign" : ""}</span>}</label>
              </li>)}
            </ul>
            {!audienceContacts.length && <p className="text-sm text-[#536a85]">No subscribed contacts match.</p>}
            <div className="flex items-center justify-between gap-3 text-xs text-[#536a85]">
              <span>{audienceTotal ? `${audienceOffset + 1}–${Math.min(audienceOffset + audienceContacts.length, audienceTotal)} of ${audienceTotal} subscribed contacts` : "No matching contacts"} · {Object.keys(selectedAudience).length - selectedFullLearnerExcluded} included{excludeRegistered && selectedFullLearnerCount ? ` · ${selectedFullLearnerCount} paid full learner selection(s) excluded` : ""}</span>
              <div className="flex gap-2">
                <button type="button" disabled={audienceLoading || audienceOffset === 0} onClick={() => void loadAudienceContacts(Math.max(0, audienceOffset - audienceLimit))} className={`min-h-9 rounded border border-[#aebdd0] px-3 disabled:opacity-50 ${focus}`}>Previous</button>
                <button type="button" disabled={audienceLoading || audienceOffset + audienceContacts.length >= audienceTotal} onClick={() => void loadAudienceContacts(audienceOffset + audienceLimit)} className={`min-h-9 rounded border border-[#aebdd0] px-3 disabled:opacity-50 ${focus}`}>Next</button>
              </div>
            </div>
            {Object.keys(selectedAudience).length > 0 && <details className="rounded border border-[#d8e0e8] bg-white px-3 py-2">
              <summary className="cursor-pointer text-sm font-semibold">Review selected audience ({Object.keys(selectedAudience).length - selectedFullLearnerExcluded} included)</summary>
              <ul className="mt-2 max-h-40 space-y-1 overflow-auto text-xs text-[#465a74]">{Object.values(selectedAudience).map((contact) => <li key={contact._id} className="break-all">{contact.name ? `${contact.name} · ` : ""}{contact.email}{excludeRegistered && contact.isFullLearner ? " · excluded (paid full learner)" : ""}</li>)}</ul>
            </details>}
          <section className="space-y-3 rounded-lg border border-[#cbd8e8] bg-white p-3" aria-labelledby="manual-consented-contacts-heading">
            <div><h3 id="manual-consented-contacts-heading" className="text-sm font-semibold text-[#101f3f]">Add a contact</h3><p className="mt-1 text-xs leading-relaxed text-[#536a85]">For someone who opted in but isn’t listed. Declined or unsubscribed contacts stay suppressed.</p></div>
            <div className="grid gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
              <label className="space-y-1 text-xs font-medium text-[#465a74]">Email address<input type="email" maxLength={254} autoComplete="email" value={manualContactEmail} onChange={(event) => setManualContactEmail(event.target.value)} className={`min-h-10 w-full rounded-lg border border-[#aebdd0] px-3 text-sm font-normal ${focus}`} /></label>
              <label className="space-y-1 text-xs font-medium text-[#465a74]">Name (optional)<input type="text" maxLength={200} autoComplete="name" value={manualContactName} onChange={(event) => setManualContactName(event.target.value)} className={`min-h-10 w-full rounded-lg border border-[#aebdd0] px-3 text-sm font-normal ${focus}`} /></label>
              <button type="button" onClick={addManualContact} className={`min-h-10 rounded-lg border border-[#879bb3] px-3 text-sm font-semibold text-[#101f3f] ${focus}`}>Add contact</button>
            </div>
            {manualContacts.length > 0 && <>
              <ul className="divide-y divide-[#e1e7ee] rounded border border-[#e1e7ee] bg-[#f8fafc]" aria-label="Manually added campaign contacts">{manualContacts.map((contact) => <li key={contact.email} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-sm"><span className="break-all">{contact.name ? `${contact.name} · ` : ""}{contact.email}</span><button type="button" aria-label={`Remove ${contact.email}`} onClick={() => setManualContacts((current) => current.filter((item) => item.email !== contact.email))} className={`min-h-9 rounded border border-[#aebdd0] px-3 text-xs font-semibold ${focus}`}>Remove</button></li>)}</ul>
              <label className="block max-w-xs space-y-1 text-xs font-medium text-[#465a74]">Consent date (optional)<input type="date" max={new Date().toISOString().slice(0, 10)} value={manualConsentDate} onChange={(event) => setManualConsentDate(event.target.value)} className={`min-h-10 w-full rounded-lg border border-[#aebdd0] px-3 text-sm font-normal ${focus}`} /></label>
              <label className="flex cursor-pointer items-start gap-3 rounded border border-amber-300 bg-amber-50 p-3 text-xs leading-relaxed text-amber-950"><input type="checkbox" checked={manualConsentConfirmed} onChange={(event) => setManualConsentConfirmed(event.target.checked)} className="mt-0.5 size-4 shrink-0 accent-[#101f3f] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#12617e]" /><span><strong>Consent confirmed.</strong> Each contact opted in to IFIP marketing emails.</span></label>
            </>}
            <div className="space-y-3 border-t border-[#e1e7ee] pt-3">
              <div><h4 className="text-sm font-semibold text-[#101f3f]">Upload contacts for this campaign</h4><p className="mt-1 text-xs leading-relaxed text-[#536a85]">CSV needs an email column and may include a name column. Up to 100 contacts and 5 MB. New or unknown addresses will be limited to this campaign. Existing shared subscriptions keep their current preference.</p></div>
              <label className="block space-y-1 text-xs font-medium text-[#465a74]">Campaign contact CSV
                <input type="file" accept=".csv,text/csv" disabled={saving} onChange={(event) => { const file = event.currentTarget.files?.[0]; event.currentTarget.value = ""; void selectCampaignCsv(file); }} className={`block min-h-10 w-full rounded-lg border border-[#aebdd0] px-3 py-2 text-sm font-normal ${focus}`} />
              </label>
              {campaignCsvError && <p role="alert" className="text-sm text-red-700">{campaignCsvError}</p>}
              {!!campaignCsvContacts.length && <>
                <p role="status" className="text-sm text-[#344b68]"><strong>{campaignCsvName}</strong>: {campaignCsvContacts.length} valid unique contacts. {campaignCsvSummary?.invalid ?? 0} invalid rows and {campaignCsvSummary?.duplicates ?? 0} duplicate rows skipped.</p>
                <ul className="max-h-32 space-y-1 overflow-auto text-xs text-[#465a74]" aria-label="Campaign-only contact preview">{campaignCsvContacts.slice(0, 8).map((contact) => <li key={contact.email}>{contact.name ? `${contact.name} · ` : ""}{contact.email}</li>)}</ul>
                <label className="block space-y-1 text-xs font-medium text-[#465a74]">Consent source
                  <input required maxLength={500} value={campaignEvidence} onChange={(event) => setCampaignEvidence(event.target.value)} className={`min-h-10 w-full rounded-lg border border-[#aebdd0] px-3 text-sm font-normal ${focus}`} />
                  <span className="font-normal">Where these contacts opted in to this campaign.</span>
                </label>
                <label className="flex cursor-pointer items-start gap-3 rounded border border-amber-300 bg-amber-50 p-3 text-xs leading-relaxed text-amber-950"><input type="checkbox" checked={campaignConsentConfirmed} onChange={(event) => setCampaignConsentConfirmed(event.target.checked)} className="mt-0.5 size-4 shrink-0 accent-[#101f3f] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#12617e]" /><span><strong>Consent confirmed.</strong> Every address in this CSV opted in to this specific campaign. New or unknown contacts will be limited to this campaign.</span></label>
                <button type="button" onClick={() => { setCampaignCsvContacts([]); setCampaignCsvName(""); setCampaignCsvSummary(null); setCampaignConsentConfirmed(false); }} className={`min-h-9 rounded border border-[#aebdd0] px-3 text-xs font-semibold ${focus}`}>Remove uploaded contacts</button>
              </>}
            </div>
          </section>
          </>}
        </div>}
        {audienceMode === "all_subscribed" && <p className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm leading-relaxed text-amber-950"><strong>All subscribed contacts</strong>{excludeRegistered ? ", except paid full learners" : ""}. You can review recipients before sending.</p>}
        </section>}
        <section aria-labelledby="campaign-attachments-heading" className="space-y-3">
          <h3 id="campaign-attachments-heading" className="sr-only">Attachments</h3>
          <p role="status" aria-live="polite" aria-atomic="true" className="text-sm text-[#536a85]">{uploadingAttachment ? "Preparing and uploading campaign attachments…" : ""}</p>
          {campaignAttachments.some((attachment) => !attachment.contentType.startsWith("image/")) && <ul className="divide-y divide-[#d8e0e8] rounded-lg border border-[#d8e0e8] bg-white" aria-label="Campaign document attachments">
            {campaignAttachments.filter((attachment) => !attachment.contentType.startsWith("image/")).map((attachment) => <li key={attachment.publicId} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-sm">
              <span className="min-w-0 break-all text-[#34445d]">{attachment.filename} <span className="text-xs text-[#536a85]">({(attachment.size / (1024 * 1024)).toFixed(2)} MB)</span></span>
              <span className="flex flex-wrap gap-2">
                <button type="button" aria-label={`${attachmentPreviewId === attachment.publicId ? "Hide preview" : "Preview file"}: ${attachment.filename}`} aria-expanded={attachmentPreviewId === attachment.publicId} onClick={() => setAttachmentPreviewId((current) => current === attachment.publicId ? "" : attachment.publicId)} className={`min-h-9 rounded border border-[#879bb3] px-3 text-xs font-semibold text-[#101f3f] ${focus}`}>{attachmentPreviewId === attachment.publicId ? "Hide preview" : "Preview file"}</button>
                <button type="button" aria-label={`Remove ${attachment.filename}`} disabled={uploadingAttachment || saving} onClick={() => void removeCampaignAttachment(attachment)} className={`min-h-9 rounded border border-[#879bb3] px-3 text-xs font-semibold text-[#101f3f] disabled:opacity-50 ${focus}`}>Remove</button>
              </span>
            </li>)}
          </ul>}
          {campaignAttachments.filter((attachment) => !attachment.contentType.startsWith("image/")).map((attachment) => attachmentPreviewId === attachment.publicId && <div key={`preview-${attachment.publicId}`} className="space-y-2 rounded-lg border border-[#cbd8e8] bg-white p-3">
            <h4 className="text-sm font-semibold text-[#101f3f]">Preview: {attachment.filename}</h4>
            {attachment.contentType.startsWith("image/") ? <Image src={attachment.url} alt={`Flyer preview: ${attachment.filename}`} width={1200} height={900} unoptimized className="mx-auto max-h-[32rem] max-w-full rounded object-contain" />
              : attachment.contentType === "application/pdf" ? <iframe title={`PDF preview: ${attachment.filename}`} src={attachment.url} className="h-[32rem] w-full rounded border border-[#d8e0e8]" />
                : <iframe title={`DOCX preview: ${attachment.filename}`} src={`https://view.officeapps.live.com/op/embed.aspx?src=${encodeURIComponent(attachment.url)}`} referrerPolicy="no-referrer" className="h-[32rem] w-full rounded border border-[#d8e0e8]" />}
            <a href={attachment.url} target="_blank" rel="noreferrer" className={`inline-flex min-h-9 items-center text-sm font-semibold text-[#101f3f] underline underline-offset-2 ${focus}`}>Open original file</a>
          </div>)}
        </section>
        <label className="block max-w-xs space-y-1 text-sm font-medium">Batch size
          <input required type="number" min={1} max={1000} value={batchSize} onChange={(event) => setBatchSize(event.target.value)} className={`min-h-11 w-full rounded-lg border border-[#aebdd0] px-3 font-normal ${focus}`} />
          <span className="block text-xs font-normal text-[#536a85]">1–1,000 recipients per send.</span>
        </label>
        <div className="flex flex-wrap gap-2">
          <button type="submit" disabled={saving || uploadingAttachment} className={`min-h-11 rounded-lg bg-[#101f3f] px-5 text-sm font-semibold text-white disabled:opacity-60 ${focus}`}>{saving ? "Saving…" : editingCampaignId ? "Save changes" : "Save campaign"}</button>
          {editingCampaignId && <button type="button" disabled={saving || uploadingAttachment} onClick={() => void cancelCampaignEdit()} className={`min-h-11 rounded-lg border border-[#879bb3] px-5 text-sm font-semibold text-[#101f3f] disabled:opacity-60 ${focus}`}>Cancel</button>}
        </div>
      </form>

      <section aria-labelledby="campaign-list-heading" className="space-y-3">
        <h2 id="campaign-list-heading" className="text-lg font-semibold text-[#101f3f]">Campaign history</h2>
        {loading ? <p role="status" className="text-sm text-[#536a85]">Loading campaigns…</p> : campaigns.length === 0 ? <p className="rounded-xl border border-dashed border-[#aebdd0] bg-white p-5 text-sm text-[#536a85]">No campaigns yet. Create one above.</p> : campaigns.map((campaign) => (
          <article key={campaign.id} className="space-y-3 rounded-xl border border-[#cbd8e8] bg-white p-4 sm:p-5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div><h3 className="font-semibold text-[#101f3f]">{campaign.name}</h3><p className="mt-1 text-sm text-[#465a74]">{campaign.subject}</p><p className="mt-1 text-xs text-[#536a85]">{campaign.audienceMode === "selected" ? "Selected contacts" : "All subscribed contacts"}{campaign.excludeRegistered ? " · Paid full learners excluded" : ""}</p></div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="rounded-full bg-[#eef4fa] px-3 py-1 text-xs font-semibold text-[#344b68]">{statusLabel[campaign.status]}</span>
                <button type="button" disabled={campaign.status === "queued" || campaign.status === "processing"} title={campaign.status === "queued" || campaign.status === "processing" ? "Wait until sending finishes before deleting this campaign." : "Permanently delete this campaign and its recipient history."} onClick={() => setCampaignToDelete(campaign)} className={`min-h-9 rounded-lg border border-red-300 px-3 text-xs font-semibold text-red-800 hover:bg-red-50 disabled:cursor-not-allowed disabled:opacity-50 ${focus}`}>Delete campaign</button>
              </div>
            </div>
            <dl className="grid grid-cols-2 gap-3 rounded-lg bg-[#f8fafc] p-3 text-xs text-[#536a85] sm:grid-cols-4">
              <div><dt>Accepted</dt><dd className="mt-1 text-sm font-semibold text-[#101f3f]">{campaign.accepted}/{campaign.total}</dd></div>
              <div><dt>Sending</dt><dd className="mt-1 text-sm font-semibold text-[#101f3f]">{campaign.sending}</dd></div>
              <div><dt>Failed</dt><dd className="mt-1 text-sm font-semibold text-[#101f3f]">{campaign.failed}</dd></div>
              <div><dt>Opt-outs skipped</dt><dd className="mt-1 text-sm font-semibold text-[#101f3f]">{campaign.skipped}</dd></div>
              <div><dt>Paid learners skipped</dt><dd className="mt-1 text-sm font-semibold text-[#101f3f]">{campaign.registeredSkipped}</dd></div>
              <div><dt>Removed</dt><dd className="mt-1 text-sm font-semibold text-[#101f3f]">{campaign.removed}</dd></div>
              <div><dt>Remaining</dt><dd className="mt-1 text-sm font-semibold text-[#101f3f]">{campaign.remaining}</dd></div>
              {campaign.unknown > 0 && <div><dt>Unknown outcome</dt><dd className="mt-1 text-sm font-semibold text-[#101f3f]">{campaign.unknown}</dd></div>}
            </dl>
            <div className="space-y-2">
              <div className="flex flex-wrap gap-2">
              <button type="button" aria-expanded={recipientCampaignId === campaign.id} onClick={() => { if (recipientCampaignId === campaign.id) { setRecipientCampaignId(""); setRecipientPage([]); } else { setRecipientSearch(""); setRecipientOffset(0); void loadRecipientPage(campaign.id, 0, ""); } }} className={`min-h-10 rounded-lg border border-[#879bb3] px-3 text-sm font-semibold text-[#101f3f] hover:bg-[#eef4fa] ${focus}`}>
                {recipientCampaignId === campaign.id ? "Hide exact recipients" : `View exact recipients (${campaign.total})`}
              </button>
              {(campaign.status === "draft" || campaign.status === "ready") && <button type="button" disabled={Boolean(editingCampaignId)} onClick={() => editCampaign(campaign)} className={`min-h-10 rounded-lg border border-[#879bb3] px-3 text-sm font-semibold text-[#101f3f] hover:bg-[#eef4fa] disabled:opacity-50 ${focus}`}>Edit campaign</button>}
              {(campaign.status === "draft" || campaign.status === "ready") && <button type="button" onClick={() => { if (editingAudienceCampaignId === campaign.id) setEditingAudienceCampaignId(""); else void openCampaignAudienceEditor(campaign); }} className={`min-h-10 rounded-lg border border-[#879bb3] px-3 text-sm font-semibold text-[#101f3f] hover:bg-[#eef4fa] ${focus}`}>{editingAudienceCampaignId === campaign.id ? "Close recipient selection" : "Select recipients"}</button>}
              {(["draft", "ready", "completed"].includes(campaign.status)) && <button type="button" disabled={formContactsBusyId === campaign.id} onClick={() => void reviewNewFormContacts(campaign)} className={`min-h-10 rounded-lg border border-[#879bb3] px-3 text-sm font-semibold text-[#101f3f] hover:bg-[#eef4fa] disabled:opacity-50 ${focus}`}>{formContactsBusyId === campaign.id ? "Checking contacts…" : "Add new list"}</button>}
              </div>
              {formContactsPreview?.campaignId === campaign.id && <div className="space-y-3 rounded-lg border border-[#d8e0e8] bg-[#f8fafc] p-3" aria-label={`New form opt-ins for ${campaign.name}`}>
                <p className="text-sm font-semibold text-[#101f3f]">{formContactsPreview.data.contacts.length} new registration-form opt-ins</p>
                <p className="text-xs text-[#536a85]">Only contacts who opted in after this campaign was created and have never appeared in its recipient history are shown. Existing batches stay excluded. This adds recipients to a future batch; it does not send email.</p>
                {formContactsPreview.data.contacts.length > 0 ? <ul className="max-h-56 divide-y divide-[#d8e0e8] overflow-auto rounded-lg border border-[#d8e0e8] bg-white" aria-label="Contacts to add">
                  {formContactsPreview.data.contacts.map(contact => <li key={contact.id} className="p-2 text-sm"><span className="block break-all font-medium text-[#101f3f]">{contact.email}</span>{contact.name && <span className="text-xs text-[#536a85]">{contact.name}</span>}</li>)}
                </ul> : <p className="text-sm text-[#536a85]">No new eligible contacts are available.</p>}
                <div className="flex flex-wrap justify-end gap-2">
                  <button type="button" onClick={() => setFormContactsPreview(null)} className={`min-h-10 rounded-lg border border-[#879bb3] px-3 text-sm font-semibold text-[#101f3f] ${focus}`}>Cancel</button>
                  <button type="button" disabled={!formContactsPreview.data.contacts.length || formContactsBusyId === campaign.id} onClick={() => void confirmNewFormContacts()} className={`min-h-10 rounded-lg bg-[#101f3f] px-3 text-sm font-semibold text-white disabled:opacity-50 ${focus}`}>{formContactsBusyId === campaign.id ? "Adding…" : `Add ${formContactsPreview.data.contacts.length} contacts`}</button>
                </div>
              </div>}
              {recipientCampaignId === campaign.id && <div className="space-y-3 rounded-lg border border-[#d8e0e8] bg-[#f8fafc] p-3">
              <p className="text-xs leading-relaxed text-[#536a85]">Current recipients and send status. Provider acceptance does not confirm inbox delivery.</p>
                <div className="flex flex-wrap items-end gap-3">
                  <label className="min-w-[220px] flex-1 space-y-1 text-xs font-medium text-[#465a74]">Search this campaign
                    <input type="search" value={recipientSearch} onChange={(event) => setRecipientSearch(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); void loadRecipientPage(campaign.id, 0, recipientSearch); } }} placeholder="Search email or name" className={`block min-h-10 w-full rounded-lg border border-[#aebdd0] bg-white px-3 text-sm ${focus}`} />
                  </label>
                  <button type="button" disabled={recipientLoading} onClick={() => void loadRecipientPage(campaign.id, 0, recipientSearch)} className={`min-h-10 rounded-lg border border-[#879bb3] px-3 text-sm font-semibold text-[#101f3f] disabled:opacity-60 ${focus}`}>Search</button>
                  <label className="space-y-1 text-xs font-medium text-[#465a74]">Rows per page
                    <select value={recipientLimit} onChange={(event) => { const value = Number(event.target.value); setRecipientLimit(value); void loadRecipientPage(campaign.id, 0, recipientSearch, value); }} className={`block min-h-10 rounded-lg border border-[#aebdd0] bg-white px-2 text-sm ${focus}`}>{[10, 25, 50, 100].map((value) => <option key={value} value={value}>{value}</option>)}</select>
                  </label>
                  <label className="space-y-1 text-xs font-medium text-[#465a74]">Sort by
                    <select value={recipientSortBy} onChange={(event) => { const value = event.target.value as typeof recipientSortBy; setRecipientSortBy(value); void loadRecipientPage(campaign.id, 0, recipientSearch, recipientLimit, value); }} className={`block min-h-10 rounded-lg border border-[#aebdd0] bg-white px-2 text-sm ${focus}`}><option value="email">Email</option><option value="name">Name</option><option value="status">Status</option><option value="updatedAt">Last update</option></select>
                  </label>
                  <button type="button" onClick={() => { const value = recipientSortDirection === "asc" ? "desc" : "asc"; setRecipientSortDirection(value); void loadRecipientPage(campaign.id, 0, recipientSearch, recipientLimit, recipientSortBy, value); }} className={`min-h-10 rounded-lg border border-[#aebdd0] px-3 text-sm font-semibold text-[#34445d] ${focus}`}>{recipientSortDirection === "asc" ? "Ascending ↑" : "Descending ↓"}</button>
                </div>
                {recipientLoading ? <p role="status" className="text-sm text-[#536a85]">Loading recipients…</p> : <>
                  <ul className="max-h-72 divide-y divide-[#d8e0e8] overflow-auto" aria-label={`Recipients for ${campaign.name}`}>
                    {recipientPage.map((recipient, index) => <li key={`${recipient.email}-${recipientOffset + index}`} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
                      <span className="min-w-0"><span className="block break-all font-medium text-[#101f3f]">{recipient.email}</span>{recipient.name && <span className="text-xs text-[#536a85]">{recipient.name}</span>}</span>
                      <span className="shrink-0 rounded-full bg-white px-2 py-1 text-xs text-[#465a74]">{recipientStatusLabel[recipient.status]}</span>
                    </li>)}
                  </ul>
                  <div className="flex items-center justify-between gap-3 text-xs text-[#536a85]">
                    <span>{recipientTotal ? `${recipientOffset + 1}–${Math.min(recipientOffset + recipientPage.length, recipientTotal)} of ${recipientTotal}` : "No recipients"}</span>
                    <div className="flex gap-2">
                      <button type="button" disabled={recipientLoading || recipientOffset === 0} onClick={() => void loadRecipientPage(campaign.id, Math.max(0, recipientOffset - recipientLimit))} className={`min-h-9 rounded border border-[#aebdd0] px-3 disabled:opacity-50 ${focus}`}>Previous</button>
                      <button type="button" disabled={recipientLoading || recipientOffset + recipientPage.length >= recipientTotal} onClick={() => void loadRecipientPage(campaign.id, recipientOffset + recipientLimit)} className={`min-h-9 rounded border border-[#aebdd0] px-3 disabled:opacity-50 ${focus}`}>Next</button>
                    </div>
                  </div>
                </>}
              </div>}
              {editingAudienceCampaignId === campaign.id && <div className="space-y-3 rounded-lg border border-[#cbd8e8] bg-white p-3">
                <div>
                  <p className="text-sm font-semibold text-[#101f3f]">Choose who should receive future batches</p>
                  <p className="mt-1 text-xs leading-relaxed text-[#536a85]">Changes apply to future batches. Processed or uncertain recipients are locked.</p>
                </div>
                {editingAudienceLoading || audienceLoading ? <p role="status" className="text-sm text-[#536a85]">Loading contacts…</p> : <>
                  <div className="flex flex-wrap items-end gap-3">
                    <label className="min-w-[220px] flex-1 space-y-1 text-xs font-medium text-[#465a74]">Search subscribed contacts
                      <input type="search" value={audienceSearch} onChange={(event) => setAudienceSearch(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); void loadAudienceContacts(0, audienceSearch); } }} className={`block min-h-10 w-full rounded-lg border border-[#aebdd0] px-3 text-sm ${focus}`} placeholder="Search email or name" />
                    </label>
                    <button type="button" disabled={audienceLoading} onClick={() => void loadAudienceContacts(0, audienceSearch)} className={`min-h-10 rounded-lg border border-[#879bb3] px-3 text-sm font-semibold text-[#101f3f] disabled:opacity-60 ${focus}`}>Search</button>
                    <label className="space-y-1 text-xs font-medium text-[#465a74]">Rows per page
                      <select value={audienceLimit} onChange={(event) => { const value = Number(event.target.value); setAudienceLimit(value); void loadAudienceContacts(0, audienceSearch, value); }} className={`block min-h-10 rounded-lg border border-[#aebdd0] bg-white px-2 text-sm ${focus}`}>{[10, 25, 50, 100].map((value) => <option key={value} value={value}>{value}</option>)}</select>
                    </label>
                    <label className="space-y-1 text-xs font-medium text-[#465a74]">Sort by
                      <select value={audienceSortBy} onChange={(event) => { const value = event.target.value as MarketingContactSort; setAudienceSortBy(value); void loadAudienceContacts(0, audienceSearch, audienceLimit, value); }} className={`block min-h-10 rounded-lg border border-[#aebdd0] bg-white px-2 text-sm ${focus}`}><option value="email">Email</option><option value="name">Name</option><option value="status">Status</option><option value="changedAt">Last preference change</option><option value="consentImportedAt">Import date</option></select>
                    </label>
                    <button type="button" onClick={() => { const value = audienceSortDirection === "asc" ? "desc" : "asc"; setAudienceSortDirection(value); void loadAudienceContacts(0, audienceSearch, audienceLimit, audienceSortBy, value); }} className={`min-h-10 rounded-lg border border-[#aebdd0] px-3 text-sm font-semibold text-[#34445d] ${focus}`}>{audienceSortDirection === "asc" ? "Ascending ↑" : "Descending ↓"}</button>
                  </div>
                  <ul className="max-h-64 divide-y divide-[#d8e0e8] overflow-auto rounded border border-[#e1e7ee] bg-[#f8fafc]" aria-label="Select campaign recipients">
                    {audienceContacts.map((contact) => {
                      const locked = lockedAudienceIds.includes(contact._id);
                      const excludedByCampaign = campaign.excludeRegistered && Boolean(contact.isFullLearner);
                      return <li key={contact._id} className="flex items-start gap-3 px-3 py-2">
                        <input id={`edit-audience-${campaign.id}-${contact._id}`} type="checkbox" checked={locked || (!excludedByCampaign && editingAudienceIds.includes(contact._id))} disabled={locked || excludedByCampaign || editingAudienceSaving} onChange={(event) => toggleEditingAudienceContact(contact._id, event.target.checked)} className="mt-1 size-4 shrink-0 accent-[#101f3f] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#12617e] disabled:opacity-60" />
                        <label htmlFor={`edit-audience-${campaign.id}-${contact._id}`} className="min-w-0 cursor-pointer text-sm"><span className="block break-all font-medium text-[#101f3f]">{contact.email}</span>{contact.name && <span className="text-xs text-[#536a85]">{contact.name}</span>}{locked && <span className="block text-xs text-[#536a85]">Already processed in this campaign</span>}{excludedByCampaign && <span className="block text-xs text-amber-800">Excluded: paid IFIP full learner</span>}</label>
                      </li>;
                    })}
                    {!audienceContacts.length && <li className="p-3 text-sm text-[#536a85]">No subscribed contacts match.</li>}
                  </ul>
                  <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-[#536a85]">
                    <span>{audienceTotal ? `${audienceOffset + 1}–${Math.min(audienceOffset + audienceContacts.length, audienceTotal)} of ${audienceTotal}` : "No matching contacts"} · {editingAudienceIds.length} selected for future batches · {lockedAudienceIds.length} locked</span>
                    <div className="flex gap-2">
                      <button type="button" disabled={audienceLoading || audienceOffset === 0} onClick={() => void loadAudienceContacts(Math.max(0, audienceOffset - audienceLimit))} className={`min-h-9 rounded border border-[#aebdd0] px-3 disabled:opacity-50 ${focus}`}>Previous</button>
                      <button type="button" disabled={audienceLoading || audienceOffset + audienceContacts.length >= audienceTotal} onClick={() => void loadAudienceContacts(audienceOffset + audienceLimit)} className={`min-h-9 rounded border border-[#aebdd0] px-3 disabled:opacity-50 ${focus}`}>Next</button>
                    </div>
                  </div>
                  <div className="flex flex-wrap justify-end gap-2">
                    <button type="button" disabled={editingAudienceSaving} onClick={() => { setEditingAudienceCampaignId(""); setEditingAudienceIds([]); setLockedAudienceIds([]); }} className={`min-h-10 rounded-lg border border-[#aebdd0] px-4 text-sm font-semibold text-[#34445d] ${focus}`}>Cancel</button>
                    <button type="button" disabled={editingAudienceSaving || editingAudienceLoading} onClick={() => void saveCampaignAudience()} className={`min-h-10 rounded-lg bg-[#101f3f] px-4 text-sm font-semibold text-white disabled:opacity-60 ${focus}`}>{editingAudienceSaving ? "Saving…" : "Save recipient selection"}</button>
                  </div>
                </>}
              </div>}
            </div>
            <div className="space-y-2">
              <button type="button" aria-expanded={reviewCampaignId === campaign.id} onClick={() => setReviewCampaignId((current) => current === campaign.id ? "" : campaign.id)} className={`min-h-10 rounded-lg border border-[#879bb3] px-3 text-sm font-semibold text-[#101f3f] hover:bg-[#eef4fa] ${focus}`}>{reviewCampaignId === campaign.id ? "Hide email content" : "Review email content"}</button>
              {reviewCampaignId === campaign.id && <RichTextEditor key={`${campaign.id}:${campaign.updatedAt}`} value={campaign.message} onChange={() => undefined} ariaLabel={`Saved message for ${campaign.name}`} readOnly />}
            </div>
            <div className="space-y-2">
              <button type="button" aria-expanded={previewCampaignId === campaign.id} onClick={() => void toggleCampaignPreview(campaign)} className={`min-h-10 rounded-lg border border-[#879bb3] px-3 text-sm font-semibold text-[#101f3f] hover:bg-[#eef4fa] ${focus}`}>
                {previewCampaignId === campaign.id ? "Hide preview" : "Preview email"}
              </button>
              {previewCampaignId === campaign.id && (previewLoading ? <p role="status" className="text-sm text-[#536a85]">Loading email preview…</p> : previewHtml ? <iframe title={`Branded email preview: ${campaign.name}`} sandbox="" srcDoc={previewHtml} className="h-[680px] w-full rounded-lg border border-[#cbd8e8] bg-[#f7f5ef]" /> : null)}
              <p className="text-xs text-[#536a85]">Preview only. The unsubscribe link is inactive.</p>
            </div>
            <section className="space-y-3 rounded-lg border border-[#d8e0e8] bg-[#f8fafc] p-3" aria-label={`Send a test email for ${campaign.name}`}>
              <div><h4 className="text-sm font-semibold text-[#101f3f]">Send a test</h4><p className="mt-1 text-xs leading-relaxed text-[#536a85]">One copy with attachments. Does not change recipients.</p></div>
              {testCampaignId !== campaign.id ? <button type="button" onClick={() => setTestCampaignId(campaign.id)} className={`min-h-10 rounded-lg border border-[#879bb3] px-3 text-sm font-semibold text-[#101f3f] hover:bg-[#eef4fa] ${focus}`}>Enter test address</button> : <form onSubmit={(event) => void sendTest(event, campaign)} className="grid gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
                <label className="space-y-1 text-xs font-medium text-[#465a74]">Email address<input required type="email" maxLength={254} autoComplete="email" value={testRecipientEmail} onChange={(event) => setTestRecipientEmail(event.target.value)} className={`min-h-10 w-full rounded-lg border border-[#aebdd0] bg-white px-3 text-sm font-normal ${focus}`} /></label>
                <label className="space-y-1 text-xs font-medium text-[#465a74]">Name for greeting (optional)<input type="text" maxLength={200} autoComplete="name" value={testRecipientName} onChange={(event) => setTestRecipientName(event.target.value)} className={`min-h-10 w-full rounded-lg border border-[#aebdd0] bg-white px-3 text-sm font-normal ${focus}`} /></label>
                <div className="flex gap-2"><button type="button" disabled={!!testSendingId} onClick={() => setTestCampaignId("")} className={`min-h-10 rounded-lg border border-[#aebdd0] px-3 text-sm font-semibold text-[#34445d] disabled:opacity-60 ${focus}`}>Cancel</button><button type="submit" disabled={!!testSendingId} className={`min-h-10 rounded-lg bg-[#101f3f] px-3 text-sm font-semibold text-white disabled:opacity-60 ${focus}`}>{testSendingId === campaign.id ? "Sending…" : "Send test"}</button></div>
              </form>}
            </section>
            <p className="text-xs text-[#536a85]">Provider acceptance does not confirm inbox delivery. Batch size: {campaign.batchSize}.</p>
            {(campaign.status === "draft" || campaign.status === "ready") && campaign.remaining > 0 && (
              <button type="button" disabled={busyId === campaign.id} onClick={() => void openBatchConfirmation(campaign)} className={`min-h-11 rounded-lg border border-[#879bb3] px-4 text-sm font-semibold text-[#101f3f] hover:bg-[#eef4fa] disabled:opacity-60 ${focus}`}>
                {busyId === campaign.id ? "Queueing…" : `Send next batch (up to ${Math.min(campaign.batchSize, campaign.remaining)})`}
              </button>
            )}
            {campaign.status === "interrupted" && <div className="space-y-2"><p className="text-sm font-medium text-amber-800">Sending stopped after an uncertain provider outcome. Those recipients are marked unknown and will not be sent again.</p>{campaign.remaining > 0 && <button type="button" disabled={busyId === campaign.id} onClick={() => void continueCampaign(campaign)} className={`min-h-11 rounded-lg border border-amber-700 px-4 text-sm font-semibold text-amber-900 disabled:opacity-60 ${focus}`}>Continue remaining recipients</button>}</div>}
          </article>
        ))}
      </section>
      <dialog ref={batchDialogRef} onClose={() => setQueuedCampaign(null)} aria-labelledby="queue-batch-title" className="m-auto w-[min(100%-2rem,30rem)] rounded-xl border border-[#cbd8e8] bg-white p-0 text-[#101f3f] shadow-2xl backdrop:bg-[#101f3f]/50">
        {queuedCampaign && <div className="space-y-5 p-6">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.14em] text-[#536a85]">Confirm batch</p>
            <h2 id="queue-batch-title" className="mt-1 text-xl font-bold">Queue campaign emails?</h2>
            <p className="mt-3 text-sm leading-relaxed text-[#465a74]">Queue <strong>{batchRecipients.length}</strong> emails for <strong>“{queuedCampaign.name}”</strong>? Only contacts still opted in will receive them.</p>
          </div>
          {batchRecipientsLoading ? <p role="status" className="text-sm text-[#536a85]">Loading exact recipients for this batch…</p> : batchRecipientsError ? <p role="alert" className="text-sm text-red-700">{batchRecipientsError}</p> : <div className="max-h-56 space-y-1 overflow-auto rounded-lg border border-[#d8e0e8] bg-[#f8fafc] p-3" aria-label="Exact recipients in this batch">
            <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-[#536a85]">Recipients in this batch</p>
            {batchRecipients.map((recipient) => <p key={recipient.email} className="break-all text-sm text-[#34445d]">{recipient.email}</p>)}
            {!batchRecipients.length && <p className="text-sm text-[#536a85]">No pending recipients were found.</p>}
          </div>}
          <p className="text-xs text-[#536a85]">Check these addresses before queueing.</p>
          <div className="flex flex-wrap justify-end gap-3">
            <button type="button" onClick={() => batchDialogRef.current?.close()} className={`min-h-11 rounded-lg border border-[#aebdd0] px-4 text-sm font-semibold text-[#34445d] hover:bg-[#f5f7fa] ${focus}`}>Cancel</button>
            <button type="button" disabled={busyId === queuedCampaign.id || batchRecipientsLoading || !!batchRecipientsError || !batchRecipients.length} onClick={() => { const campaign = queuedCampaign; batchDialogRef.current?.close(); void sendNextBatch(campaign); }} className={`min-h-11 rounded-lg bg-[#101f3f] px-4 text-sm font-semibold text-white disabled:opacity-60 ${focus}`}>{busyId === queuedCampaign.id ? "Queueing…" : "Queue batch"}</button>
          </div>
        </div>}
      </dialog>
      <dialog ref={contactDialogRef} onClose={() => setContactToRemove(null)} aria-labelledby="remove-contact-title" className="m-auto w-[min(100%-2rem,30rem)] rounded-xl border border-[#cbd8e8] bg-white p-0 text-[#101f3f] shadow-2xl backdrop:bg-[#101f3f]/50">
        {contactToRemove && <div className="space-y-5 p-6">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.14em] text-[#536a85]">Remove contact</p>
            <h2 id="remove-contact-title" className="mt-1 text-xl font-bold">Remove from marketing?</h2>
            <p className="mt-3 break-all text-sm font-semibold text-[#101f3f]">{contactToRemove.email}</p>
            <p className="mt-2 text-sm leading-relaxed text-[#465a74]">Future campaign emails will be blocked and pending sends skipped. A later CSV import will not restore this contact.</p>
          </div>
          <div className="flex flex-wrap justify-end gap-3">
            <button type="button" disabled={removingContact} onClick={() => contactDialogRef.current?.close()} className={`min-h-11 rounded-lg border border-[#aebdd0] px-4 text-sm font-semibold text-[#34445d] hover:bg-[#f5f7fa] disabled:opacity-60 ${focus}`}>Cancel</button>
            <button type="button" disabled={removingContact} onClick={() => void confirmRemoveContact()} className={`min-h-11 rounded-lg bg-red-700 px-4 text-sm font-semibold text-white disabled:opacity-60 ${focus}`}>{removingContact ? "Removing…" : "Remove contact"}</button>
          </div>
        </div>}
      </dialog>
      <dialog ref={deleteCampaignDialogRef} onClose={() => setCampaignToDelete(null)} aria-labelledby="delete-campaign-title" className="m-auto w-[min(100%-2rem,30rem)] rounded-xl border border-[#cbd8e8] bg-white p-0 text-[#101f3f] shadow-2xl backdrop:bg-[#101f3f]/50">
        {campaignToDelete && <div className="space-y-5 p-6">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.14em] text-red-700">Delete campaign</p>
            <h2 id="delete-campaign-title" className="mt-1 text-xl font-bold">Permanently delete this campaign?</h2>
            <p className="mt-3 break-words text-sm font-semibold text-[#101f3f]">{campaignToDelete.name}</p>
            <p className="mt-2 text-sm leading-relaxed text-[#465a74]">This removes the campaign and its recipient history from IFIP. Emails already sent cannot be recalled. This action cannot be undone.</p>
          </div>
          <div className="flex flex-wrap justify-end gap-3">
            <button type="button" disabled={deletingCampaign} onClick={() => deleteCampaignDialogRef.current?.close()} className={`min-h-11 rounded-lg border border-[#aebdd0] px-4 text-sm font-semibold text-[#34445d] hover:bg-[#f5f7fa] disabled:opacity-60 ${focus}`}>Cancel</button>
            <button type="button" disabled={deletingCampaign} onClick={() => void confirmDeleteCampaign()} className={`min-h-11 rounded-lg bg-red-700 px-4 text-sm font-semibold text-white disabled:opacity-60 ${focus}`}>{deletingCampaign ? "Deleting…" : "Delete campaign"}</button>
          </div>
        </div>}
      </dialog>
    </div>
  );
}
