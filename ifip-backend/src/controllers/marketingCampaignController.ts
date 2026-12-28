import type { Request, Response } from 'express';
import { randomUUID } from 'node:crypto';
import { Types } from 'mongoose';
import { MarketingCampaign, campaignSummary } from '../models/MarketingCampaign.js';
import { MarketingSubscriber } from '../models/MarketingSubscriber.js';
import { logAction } from '../utils/auditLogger.js';
import { renderMarketingCampaignEmail } from '../services/marketingCampaigns.js';
import { env } from '../config/env.js';
import { getPaidFullLearnerEmails } from '../utils/marketingAudience.js';
import cloudinary from '../config/cloudinary.js';
import { testCloudFolder } from '../utils/localTestMode.js';
import { inspectMarketingCampaignUpload, validateMarketingCampaignAttachments } from '../utils/marketingCampaignAttachments.js';
import { downloadMarketingCampaignEmailAttachments } from '../utils/marketingCampaignAttachments.js';
import { sendMarketingEmail } from '../services/emailService.js';
import { normalizeManualMarketingContacts } from '../utils/manualMarketingContacts.js';

class ManualMarketingContactConflict extends Error {}

async function addManuallyConsentedContact(contact: { email: string; name?: string }, consentDate: Date | undefined, adminId: string) {
    const recordAt = new Date();
    const existing = await MarketingSubscriber.findOne({ email: contact.email }).select('_id email name status campaignOnlyFor').lean();
    if (existing?.status === 'declined' || existing?.status === 'unsubscribed') {
        throw new ManualMarketingContactConflict(`${contact.email} has previously declined or unsubscribed and cannot be re-added manually.`);
    }
    if (existing?.status === 'subscribed') {
        if (!existing.campaignOnlyFor?.length) return existing;
        const globalized = await MarketingSubscriber.findOneAndUpdate(
            { _id: existing._id, status: 'subscribed' },
            { $set: { ...(contact.name ? { name: contact.name } : {}), source: 'manual_entry', consentSource: 'manual_entry', consentRecordedAt: new Date(), consentRecordedBy: new Types.ObjectId(adminId), changedAt: new Date() }, $unset: { campaignOnlyFor: 1 } },
            { returnDocument: 'after' },
        ).lean();
        if (globalized?.status === 'subscribed') return globalized;
        throw new ManualMarketingContactConflict(`${contact.email} changed preference while the campaign was being prepared. Refresh and try again.`);
    }
    const consentFields = {
        ...(contact.name ? { name: contact.name } : {}), status: 'subscribed' as const, source: 'manual_entry' as const, consentSource: 'manual_entry' as const,
        ...(consentDate ? { consentDate } : {}), consentRecordedAt: recordAt, consentRecordedBy: new Types.ObjectId(adminId), changedAt: recordAt,
    };
    if (existing) {
        const updated = await MarketingSubscriber.findOneAndUpdate(
            { _id: existing._id, status: 'unknown' }, { $set: consentFields }, { returnDocument: 'after' },
        ).lean();
        if (updated?.status === 'subscribed') return updated;
        const current = await MarketingSubscriber.findOne({ email: contact.email }).select('_id email name status').lean();
        if (current?.status === 'subscribed') return current;
        throw new ManualMarketingContactConflict(`${contact.email} changed preference while the campaign was being prepared. Refresh and try again.`);
    }
    try {
        return await MarketingSubscriber.create({ email: contact.email, ...consentFields });
    } catch (error) {
        if ((error as { code?: number }).code !== 11000) throw error;
        const current = await MarketingSubscriber.findOne({ email: contact.email }).select('_id email name status').lean();
        if (current?.status === 'subscribed') return current;
        throw new ManualMarketingContactConflict(`${contact.email} already has a marketing preference and cannot be added manually.`);
    }
}

export async function uploadMarketingCampaignAttachment(req: Request, res: Response) {
    if (!req.file) { res.status(400).json({ message: 'Choose an attachment to upload.' }); return; }
    let inspected: ReturnType<typeof inspectMarketingCampaignUpload>;
    try { inspected = inspectMarketingCampaignUpload(req.file); }
    catch (error) { res.status(400).json({ message: error instanceof Error ? error.message : 'This attachment is not supported.' }); return; }
    try {
        const result = await new Promise<{ secure_url: string; public_id: string }>((resolve, reject) => {
            const timer = setTimeout(() => reject(new Error('Image storage upload timed out after 30 seconds. Check storage configuration or retry.')), 30_000);
            const stream = cloudinary.uploader.upload_stream(
                { resource_type: inspected.resourceType, folder: testCloudFolder('ifipp/marketing-campaigns'), use_filename: true, unique_filename: true },
                (error, uploaded) => {
                    clearTimeout(timer);
                    if (error || !uploaded) reject(error || new Error('Cloudinary upload returned an empty result.'));
                    else resolve(uploaded as { secure_url: string; public_id: string });
                },
            );
            stream.end(req.file!.buffer);
        });
        res.status(201).json({ attachment: { publicId: result.public_id, url: result.secure_url, filename: inspected.filename, contentType: inspected.contentType, resourceType: inspected.resourceType, size: req.file.size } });
    } catch (error) {
        res.status(502).json({ message: error instanceof Error ? error.message : 'Unable to upload this attachment.' });
    }
}

export async function deleteMarketingCampaignAttachment(req: Request, res: Response) {
    const { publicId, resourceType } = req.body ?? {};
    if (typeof publicId !== 'string' || !publicId.startsWith(testCloudFolder('ifipp/marketing-campaigns') + '/') || !['image', 'raw'].includes(resourceType)) {
        res.status(400).json({ message: 'This attachment cannot be removed.' }); return;
    }
    if (await MarketingCampaign.exists({ 'attachments.publicId': publicId })) {
        res.status(409).json({ message: 'This file is already attached to a saved campaign.' }); return;
    }
    const result = await cloudinary.uploader.destroy(publicId, { resource_type: resourceType });
    if (result.result !== 'ok' && result.result !== 'not found') { res.status(502).json({ message: 'Unable to remove this uploaded attachment.' }); return; }
    res.json({ message: 'Attachment removed.' });
}

export async function listMarketingCampaigns(_req: Request, res: Response) {
    const campaigns = await MarketingCampaign.find().sort({ createdAt: -1 }).limit(100).lean();
    res.json({ campaigns: campaigns.map(campaignSummary) });
}

export async function createMarketingCampaign(req: Request, res: Response) {
    const { name, subject, message, batchSize, audienceMode, subscriberIds, excludeRegistered } = req.body ?? {};
    let manualContacts;
    try { manualContacts = normalizeManualMarketingContacts(req.body?.manualContacts); }
    catch (error) { res.status(400).json({ message: error instanceof Error ? error.message : 'One or more manual contacts are invalid.' }); return; }
    let campaignContacts;
    try { campaignContacts = normalizeManualMarketingContacts(req.body?.campaignContacts); }
    catch (error) { res.status(400).json({ message: error instanceof Error ? error.message : 'One or more campaign contacts are invalid.' }); return; }
    const campaignConsentConfirmed = req.body?.campaignConsentConfirmed === true;
    const campaignEvidence = typeof req.body?.campaignEvidence === 'string' ? req.body.campaignEvidence.trim() : '';
    if (campaignContacts.length && (audienceMode !== 'selected' || !campaignConsentConfirmed)) {
        res.status(400).json({ message: 'Campaign CSV contacts require a specific-contact audience and explicit consent confirmation.' }); return;
    }
    if (campaignContacts.length && (!campaignEvidence || campaignEvidence.length > 500)) {
        res.status(400).json({ message: 'Describe where these campaign-specific contacts opted in (500 characters or fewer).' }); return;
    }
    const manualConsentConfirmed = req.body?.manualConsentConfirmed === true;
    let manualConsentDate: Date | undefined;
    if (req.body?.manualConsentDate !== undefined && req.body.manualConsentDate !== '') {
        const rawDate = req.body.manualConsentDate;
        const candidate = typeof rawDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(rawDate) ? new Date(`${rawDate}T00:00:00.000Z`) : new Date('invalid');
        if (!Number.isFinite(candidate.getTime()) || candidate.toISOString().slice(0, 10) !== rawDate || candidate.getTime() > Date.now()) {
            res.status(400).json({ message: 'Enter a valid consent date that is not in the future.' }); return;
        }
        manualConsentDate = candidate;
    }
    if (manualContacts.length && (audienceMode !== 'selected' || !manualConsentConfirmed)) {
        res.status(400).json({ message: 'Manual contacts require the specific-contact audience and an explicit confirmation that each person opted in.' }); return;
    }
    let attachments;
    try { attachments = validateMarketingCampaignAttachments(req.body?.attachments, env.CLOUDINARY_CLOUD_NAME); }
    catch (error) { res.status(400).json({ message: error instanceof Error ? error.message : 'One or more attachments are invalid.' }); return; }
    if (typeof name !== 'string' || !name.trim() || name.trim().length > 160 ||
        typeof subject !== 'string' || !subject.trim() || subject.length > 250 ||
        typeof message !== 'string' || !message.trim() || message.length > 30000 ||
        !Number.isInteger(batchSize) || batchSize < 1 || batchSize > 1000 ||
        !['selected', 'all_subscribed'].includes(audienceMode) ||
        (excludeRegistered !== undefined && typeof excludeRegistered !== 'boolean')) {
        res.status(400).json({ message: 'Enter a campaign name, subject, message, batch size, and audience.' }); return;
    }
    let excludedCampaignContacts = 0;
    if (excludeRegistered === true && campaignContacts.length) {
        const paidFullLearnerEmails = await getPaidFullLearnerEmails(campaignContacts.map((contact) => contact.email));
        const eligibleCampaignContacts = campaignContacts.filter((contact) => !paidFullLearnerEmails.has(contact.email));
        excludedCampaignContacts = campaignContacts.length - eligibleCampaignContacts.length;
        campaignContacts = eligibleCampaignContacts;
    }
    let audienceQuery: Record<string, unknown> = { status: 'subscribed', campaignOnlyFor: { $exists: false } };
    let selectedSubscribers: any[] = [];
    if (audienceMode === 'selected') {
        if (!Array.isArray(subscriberIds) || subscriberIds.length > 50000 ||
            subscriberIds.some((id: unknown) => typeof id !== 'string' || !Types.ObjectId.isValid(id))) {
            res.status(400).json({ message: 'Submit a valid list of subscribed contacts for this campaign.' }); return;
        }
        const uniqueIds = [...new Set(subscriberIds as string[])];
        if (uniqueIds.length !== subscriberIds.length) { res.status(400).json({ message: 'The selected audience contains duplicate contacts.' }); return; }
        if (!uniqueIds.length && !manualContacts.length && !campaignContacts.length) { res.status(400).json({ message: 'Select or add at least one subscribed contact for this campaign.' }); return; }
        audienceQuery = { ...audienceQuery, _id: { $in: uniqueIds } };
        selectedSubscribers = await MarketingSubscriber.find(audienceQuery).select('_id email name status').lean();
        if (selectedSubscribers.length !== uniqueIds.length) {
            res.status(409).json({ message: 'One or more selected contacts are no longer subscribed. Refresh the contact list and choose the audience again.' }); return;
        }
    }
    let subscribers = audienceMode === 'selected'
        ? selectedSubscribers
        : await MarketingSubscriber.find(audienceQuery).select('_id email name status').lean();
    if (manualContacts.length) {
        const blockedContacts = await MarketingSubscriber.find({
            email: { $in: manualContacts.map((contact) => contact.email) }, status: { $in: ['declined', 'unsubscribed'] },
        }).select('email').lean();
        if (blockedContacts.length) {
            res.status(409).json({ message: `${blockedContacts.map((contact) => contact.email).join(', ')} previously declined or unsubscribed and cannot be re-added manually.` }); return;
        }
        let manualSubscribers;
        try { manualSubscribers = await Promise.all(manualContacts.map((contact) => addManuallyConsentedContact(contact, manualConsentDate, req.user!.id))); }
        catch (error) {
            if (error instanceof ManualMarketingContactConflict) { res.status(409).json({ message: error.message }); return; }
            throw error;
        }
        const byId = new Map(subscribers.map((subscriber) => [String(subscriber._id), subscriber]));
        for (const subscriber of manualSubscribers) byId.set(String(subscriber._id), subscriber);
        subscribers = [...byId.values()];
    }
    let scopedCampaignId: Types.ObjectId | undefined;
    if (campaignContacts.length) {
        scopedCampaignId = new Types.ObjectId();
        const existing = await MarketingSubscriber.find({ email: { $in: campaignContacts.map((contact) => contact.email) } }).select('_id email name status campaignOnlyFor').lean();
        const existingByEmail = new Map(existing.map((contact) => [contact.email, contact]));
        const suppressed = existing.filter((contact) => contact.status === 'declined' || contact.status === 'unsubscribed');
        if (suppressed.length) { res.status(409).json({ message: `${suppressed.map((contact) => contact.email).join(', ')} previously declined or unsubscribed and cannot be re-added.` }); return; }
        const elsewhere = existing.filter((contact) => contact.status === 'subscribed' && contact.campaignOnlyFor?.length);
        if (elsewhere.length) { res.status(409).json({ message: `${elsewhere.map((contact) => contact.email).join(', ')} are restricted to another campaign.` }); return; }
        try {
            const createdOrUpdated = await Promise.all(campaignContacts.map(async (contact) => {
                const current = existingByEmail.get(contact.email);
                const now = new Date();
                if (current?.status === 'subscribed') return current;
                if (current) {
                    const updated = await MarketingSubscriber.findOneAndUpdate(
                        { _id: current._id, status: 'unknown' },
                        { $set: { ...(contact.name ? { name: contact.name } : {}), status: 'subscribed', source: 'campaign_import', consentSource: 'campaign_import', consentEvidence: campaignEvidence, consentImportedAt: now, consentImportedBy: new Types.ObjectId(req.user!.id), changedAt: now }, $addToSet: { campaignOnlyFor: scopedCampaignId! } },
                        { returnDocument: 'after' },
                    ).lean();
                    if (updated?.status === 'subscribed') return updated;
                    throw new Error(`${contact.email} changed preference while the campaign was being prepared.`);
                }
                return MarketingSubscriber.create({ email: contact.email, ...(contact.name ? { name: contact.name } : {}), status: 'subscribed', source: 'campaign_import', consentSource: 'campaign_import', consentEvidence: campaignEvidence, consentImportedAt: now, consentImportedBy: new Types.ObjectId(req.user!.id), campaignOnlyFor: [scopedCampaignId!] });
            }));
            const byId = new Map(subscribers.map((subscriber) => [String(subscriber._id), subscriber]));
            for (const subscriber of createdOrUpdated) byId.set(String(subscriber._id), subscriber);
            subscribers = [...byId.values()];
        } catch (error) { res.status(409).json({ message: error instanceof Error ? error.message : 'Unable to add campaign contacts.' }); return; }
    }
    if (subscribers.length > 50000) { res.status(413).json({ message: 'The eligible audience exceeds the current campaign limit.' }); return; }
    const shouldExcludeRegistered = excludeRegistered === true;
    let audienceSubscribers = subscribers;
    let excludedRegistered = excludedCampaignContacts;
    if (shouldExcludeRegistered) {
        const paidFullLearnerEmails = await getPaidFullLearnerEmails(subscribers.map((subscriber) => subscriber.email));
        audienceSubscribers = subscribers.filter((subscriber) => !paidFullLearnerEmails.has(subscriber.email.trim().toLowerCase()));
        excludedRegistered = subscribers.length - audienceSubscribers.length;
    }
    if (!audienceSubscribers.length) { res.status(400).json({ message: shouldExcludeRegistered ? 'No subscribed contacts remain after excluding paid full learners.' : 'This campaign audience is empty.' }); return; }
    const campaign = await MarketingCampaign.create({
        ...(scopedCampaignId ? { _id: scopedCampaignId } : {}),
        name: name.trim(), subject: subject.trim(), message: message.trim(), attachments, batchSize, audienceMode, excludeRegistered: shouldExcludeRegistered,
        recipients: audienceSubscribers.map((subscriber) => ({ subscriberId: subscriber._id, status: 'pending' })),
        createdBy: req.user!.id,
    });
    void logAction(req, 'MARKETING_CAMPAIGN_CREATED', `Created marketing campaign ${campaign._id}; audience ${audienceSubscribers.length}; mode ${audienceMode}; manually entered consented contacts ${manualContacts.length}; campaign-scoped imports ${campaignContacts.length}; paid full learners excluded ${excludedRegistered}`, { targetType: 'MarketingCampaign', targetId: String(campaign._id) });
    res.status(201).json({ campaign: campaignSummary(campaign), excludedRegistered, manualContactsAdded: manualContacts.length });
}

export async function updateMarketingCampaignContent(req: Request, res: Response) {
    const campaignId = String(req.params.id);
    if (!Types.ObjectId.isValid(campaignId)) { res.status(400).json({ message: 'Invalid campaign ID.' }); return; }
    const { name, subject, message, attachments: rawAttachments, batchSize } = req.body ?? {};
    let attachments;
    try { attachments = validateMarketingCampaignAttachments(rawAttachments, env.CLOUDINARY_CLOUD_NAME); }
    catch (error) { res.status(400).json({ message: error instanceof Error ? error.message : 'One or more attachments are invalid.' }); return; }
    if (typeof name !== 'string' || !name.trim() || name.trim().length > 160 ||
        typeof subject !== 'string' || !subject.trim() || subject.length > 250 ||
        typeof message !== 'string' || !message.trim() || message.length > 30000 ||
        !Number.isInteger(batchSize) || batchSize < 1 || batchSize > 1000) {
        res.status(400).json({ message: 'Enter a campaign name, subject, message, and batch size.' }); return;
    }
    const previous = await MarketingCampaign.findOne({ _id: campaignId, status: { $in: ['draft', 'ready'] } }).select('attachments updatedAt').lean();
    if (!previous) {
        const exists = await MarketingCampaign.exists({ _id: campaignId });
        res.status(exists ? 409 : 404).json({ message: exists ? 'Only Draft or Ready campaigns can be edited.' : 'Campaign not found.' }); return;
    }
    const campaign = await MarketingCampaign.findOneAndUpdate(
        { _id: campaignId, status: { $in: ['draft', 'ready'] }, updatedAt: previous.updatedAt },
        { $set: { name: name.trim(), subject: subject.trim(), message: message.trim(), attachments, batchSize } },
        { returnDocument: 'after' },
    );
    if (!campaign) { res.status(409).json({ message: 'This campaign changed or sending started while you were editing. Refresh and try again.' }); return; }
    void logAction(req, 'MARKETING_CAMPAIGN_CONTENT_UPDATED', `Updated campaign content for ${campaign._id}`, { targetType: 'MarketingCampaign', targetId: String(campaign._id) });
    for (const attachment of previous.attachments ?? []) {
        if (!attachments.some((item) => item.publicId === attachment.publicId) && !await MarketingCampaign.exists({ 'attachments.publicId': attachment.publicId })) {
            await cloudinary.uploader.destroy(attachment.publicId, { resource_type: attachment.resourceType }).catch(() => undefined);
        }
    }
    res.json({ campaign: campaignSummary(campaign) });
}

export async function queueMarketingCampaignBatch(req: Request, res: Response) {
    const campaign = await MarketingCampaign.findOneAndUpdate(
        { _id: req.params.id, status: { $in: ['draft', 'ready'] } },
        { $set: { status: 'queued' } },
        { returnDocument: 'after' },
    );
    if (!campaign) {
        const exists = await MarketingCampaign.exists({ _id: req.params.id });
        res.status(exists ? 409 : 404).json({ message: exists ? 'This campaign cannot send a batch in its current state.' : 'Campaign not found.' }); return;
    }
    const pending = campaign.recipients.filter((recipient: any) => recipient.status === 'pending').length;
    if (!pending) {
        await MarketingCampaign.updateOne({ _id: campaign._id, status: 'queued' }, { $set: { status: 'completed' } });
        res.status(409).json({ message: 'No eligible recipients remain in this campaign.' }); return;
    }
    void logAction(req, 'MARKETING_CAMPAIGN_BATCH_QUEUED', `Queued up to ${Math.min(pending, campaign.batchSize)} recipients for campaign ${campaign._id}`, { targetType: 'MarketingCampaign', targetId: String(campaign._id) });
    res.status(202).json({ campaign: campaignSummary(campaign) });
}

export async function getMarketingCampaign(req: Request, res: Response) {
    const campaign = await MarketingCampaign.findById(req.params.id).lean();
    if (!campaign) { res.status(404).json({ message: 'Campaign not found.' }); return; }
    res.json({ campaign: campaignSummary(campaign) });
}

export async function deleteMarketingCampaign(req: Request, res: Response) {
    const campaignId = String(req.params.id);
    if (!Types.ObjectId.isValid(campaignId)) { res.status(400).json({ message: 'Invalid campaign ID.' }); return; }
    const campaign = await MarketingCampaign.findOneAndDelete({
        _id: campaignId,
        status: { $nin: ['queued', 'processing'] },
    }).select('name recipients attachments');
    if (!campaign) {
        const exists = await MarketingCampaign.exists({ _id: campaignId });
        res.status(exists ? 409 : 404).json({ message: exists ? 'A queued or sending campaign cannot be deleted.' : 'Campaign not found.' }); return;
    }
    void logAction(req, 'MARKETING_CAMPAIGN_DELETED', `Deleted campaign ${campaign._id} (${campaign.recipients.length} recipient records)`, { targetType: 'MarketingCampaign', targetId: String(campaign._id) });
    for (const attachment of campaign.attachments ?? []) {
        if (!await MarketingCampaign.exists({ 'attachments.publicId': attachment.publicId })) {
            await cloudinary.uploader.destroy(attachment.publicId, { resource_type: attachment.resourceType }).catch(() => undefined);
        }
    }
    res.json({ id: String(campaign._id), message: 'Campaign and its recipient history were deleted.' });
}

export async function previewMarketingCampaign(req: Request, res: Response) {
    const campaign = await MarketingCampaign.findById(req.params.id).select('subject message attachments').lean();
    if (!campaign) { res.status(404).json({ message: 'Campaign not found.' }); return; }
    const html = renderMarketingCampaignEmail(campaign.subject, campaign.message, 'there', `${env.CLIENT_URL}/unsubscribe?token=preview-only`, campaign.attachments ?? []);
    res.json({ html });
}

export async function previewMarketingCampaignDraft(req: Request, res: Response) {
    const { subject, message, attachments } = req.body ?? {};
    if (typeof subject !== 'string' || subject.length > 250 || typeof message !== 'string' || message.length > 100_000) {
        res.status(400).json({ message: 'Enter a valid campaign subject and message to preview.' }); return;
    }
    try {
        const safeAttachments = validateMarketingCampaignAttachments(attachments, env.CLOUDINARY_CLOUD_NAME);
        const html = renderMarketingCampaignEmail(subject.trim() || 'Campaign subject', message, 'there', `${env.CLIENT_URL}/unsubscribe?token=preview-only`, safeAttachments);
        res.json({ html });
    } catch (reason) { res.status(400).json({ message: reason instanceof Error ? reason.message : 'Unable to preview this campaign.' }); }
}

export async function sendMarketingCampaignTest(req: Request, res: Response) {
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || name.length > 200) {
        res.status(400).json({ message: 'Enter a valid test email address and an optional name up to 200 characters.' }); return;
    }
    const campaign = await MarketingCampaign.findById(req.params.id).select('name subject message attachments').lean();
    if (!campaign) { res.status(404).json({ message: 'Campaign not found.' }); return; }
    try {
        const attachments = await downloadMarketingCampaignEmailAttachments(campaign.attachments ?? [], env.CLOUDINARY_CLOUD_NAME);
        const html = renderMarketingCampaignEmail(campaign.subject, campaign.message, name.split(/\s+/)[0] ?? '', '', campaign.attachments ?? [], email);
        await sendMarketingEmail(email, `[TEST] ${campaign.subject}`, html, null, `marketing-test:${campaign._id}:${randomUUID()}`, attachments);
    } catch (error) {
        res.status(502).json({ message: error instanceof Error ? error.message : 'Unable to send the campaign test email.' }); return;
    }
    void logAction(req, 'MARKETING_CAMPAIGN_TEST_SENT', `Sent a one-off test for campaign ${campaign._id}`, { targetType: 'MarketingCampaign', targetId: String(campaign._id) });
    res.json({ message: `Campaign test queued for ${email}. It was not added to the contact list or campaign audience.` });
}

export async function listMarketingCampaignRecipients(req: Request, res: Response) {
    const offsetRaw = Number.parseInt(String(req.query.offset ?? '0'), 10);
    const limitRaw = Number.parseInt(String(req.query.limit ?? '50'), 10);
    const offset = Number.isFinite(offsetRaw) ? Math.max(0, offsetRaw) : 0;
    const requestedStatus = typeof req.query.status === 'string' ? req.query.status : '';
    const isBatchRequest = requestedStatus === 'pending';
    if (requestedStatus && !isBatchRequest) { res.status(400).json({ message: 'Unsupported recipient status filter.' }); return; }
    const limit = Number.isFinite(limitRaw) ? Math.min(isBatchRequest ? 1000 : 100, Math.max(1, limitRaw)) : 50;
    const search = typeof req.query.search === 'string' ? req.query.search.trim().slice(0, 120).toLowerCase() : '';
    const sortableFields = ['email', 'name', 'status', 'updatedAt'];
    const sortBy = typeof req.query.sortBy === 'string' && sortableFields.includes(req.query.sortBy) ? req.query.sortBy : 'email';
    const sortDirection = req.query.sortDirection === 'desc' ? -1 : 1;
    const campaign = await MarketingCampaign.findById(req.params.id).select('recipients').lean();
    if (!campaign) { res.status(404).json({ message: 'Campaign not found.' }); return; }
    const audience = isBatchRequest ? campaign.recipients.filter((recipient: any) => recipient.status === 'pending') : campaign.recipients;
    const subscribers = await MarketingSubscriber.find({ _id: { $in: audience.map((recipient: any) => recipient.subscriberId) } }).select('email name').lean();
    const subscribersById = new Map(subscribers.map((subscriber: any) => [String(subscriber._id), subscriber]));
    let rows = audience.map((recipient: any) => {
        const subscriber = subscribersById.get(String(recipient.subscriberId));
        return {
            subscriberId: String(recipient.subscriberId),
            email: subscriber?.email ?? '[contact record unavailable]',
            name: subscriber?.name ?? '',
            status: recipient.status,
            updatedAt: recipient.updatedAt ?? null,
        };
    });
    if (search && !isBatchRequest) rows = rows.filter((recipient: any) => recipient.email.toLowerCase().includes(search) || recipient.name.toLowerCase().includes(search));
    if (!isBatchRequest) rows.sort((a: any, b: any) => String(a[sortBy] ?? '').localeCompare(String(b[sortBy] ?? ''), undefined, { sensitivity: 'base' }) * sortDirection || a.subscriberId.localeCompare(b.subscriberId));
    const page = rows.slice(offset, offset + limit);
    res.json({
        total: rows.length, offset, limit, recipients: page,
    });
}

export async function getMarketingCampaignAudience(req: Request, res: Response) {
    const campaign = await MarketingCampaign.findById(req.params.id).select('status recipients excludeRegistered').lean();
    if (!campaign) { res.status(404).json({ message: 'Campaign not found.' }); return; }
    if (!['draft', 'ready'].includes(campaign.status)) { res.status(409).json({ message: 'This campaign audience cannot be edited while sending or after completion.' }); return; }
    const selectedIds: string[] = [];
    const lockedIds: string[] = [];
    for (const recipient of campaign.recipients as any[]) {
        const id = String(recipient.subscriberId);
        if (recipient.status === 'pending') selectedIds.push(id);
        else if (recipient.status !== 'removed') lockedIds.push(id);
    }
    res.json({ selectedIds, lockedIds, excludeRegistered: campaign.excludeRegistered ?? false });
}

export async function updateMarketingCampaignAudience(req: Request, res: Response) {
    const campaignId = String(req.params.id);
    const rawIds = req.body?.subscriberIds;
    if (!Types.ObjectId.isValid(campaignId) || !Array.isArray(rawIds) || rawIds.length > 50000 || rawIds.some((id: unknown) => typeof id !== 'string' || !Types.ObjectId.isValid(id))) {
        res.status(400).json({ message: 'Submit a valid list of subscribed contact IDs.' }); return;
    }
    let selectedIds = rawIds as string[];
    if (new Set(selectedIds).size !== selectedIds.length) { res.status(400).json({ message: 'The selected audience contains duplicate contacts.' }); return; }
    const campaign = await MarketingCampaign.findById(campaignId).select('status recipients updatedAt excludeRegistered').lean();
    if (!campaign) { res.status(404).json({ message: 'Campaign not found.' }); return; }
    if (!['draft', 'ready'].includes(campaign.status)) { res.status(409).json({ message: 'This campaign audience can only be changed before a batch is queued.' }); return; }

    const subscribed = await MarketingSubscriber.find({ _id: { $in: selectedIds }, status: 'subscribed', $or: [{ campaignOnlyFor: { $exists: false } }, { campaignOnlyFor: new Types.ObjectId(campaignId) }] }).select('_id email').lean();
    if (subscribed.length !== selectedIds.length) { res.status(409).json({ message: 'One or more selected contacts are no longer subscribed. Refresh the list and try again.' }); return; }
    if (campaign.excludeRegistered) {
        const paidFullLearnerEmails = await getPaidFullLearnerEmails(subscribed.map((contact) => contact.email));
        const paidFullLearnerIds = new Set(subscribed.filter((contact) => paidFullLearnerEmails.has(contact.email.trim().toLowerCase())).map((contact) => String(contact._id)));
        selectedIds = selectedIds.filter((id) => !paidFullLearnerIds.has(id));
    }
    const selectedSet = new Set(selectedIds);
    const now = new Date();
    const priorIds = new Set<string>();
    for (const recipient of campaign.recipients as any[]) {
        const id = String(recipient.subscriberId);
        if (selectedSet.has(id) && !['pending', 'removed'].includes(recipient.status)) {
            res.status(409).json({ message: 'A contact with a completed or uncertain send cannot be added to another batch of this campaign.' }); return;
        }
    }
    const nextRecipients = (campaign.recipients as any[]).map((recipient) => {
        const id = String(recipient.subscriberId);
        priorIds.add(id);
        if (recipient.status === 'pending') {
            selectedSet.delete(id);
            return selectedIds.includes(id) ? recipient : { ...recipient, status: 'removed', updatedAt: now };
        }
        if (recipient.status === 'removed' && selectedSet.has(id)) {
            selectedSet.delete(id);
            return { ...recipient, status: 'pending', updatedAt: now };
        }
        return recipient;
    });
    for (const id of selectedSet) {
        if (priorIds.has(id)) { res.status(409).json({ message: 'A contact with a completed or uncertain send cannot be re-added to this campaign.' }); return; }
        nextRecipients.push({ subscriberId: new Types.ObjectId(id), status: 'pending' });
    }
    const updated = await MarketingCampaign.findOneAndUpdate(
        { _id: campaign._id, status: { $in: ['draft', 'ready'] }, updatedAt: campaign.updatedAt },
        { $set: { recipients: nextRecipients, audienceMode: 'selected' } },
        { returnDocument: 'after' },
    );
    if (!updated) { res.status(409).json({ message: 'The campaign changed while you were editing. Refresh the audience and try again.' }); return; }
    const added = nextRecipients.filter((recipient: any) => recipient.status === 'pending').length - (campaign.recipients as any[]).filter((recipient: any) => recipient.status === 'pending').length;
    const removed = nextRecipients.filter((recipient: any) => recipient.status === 'removed').length - (campaign.recipients as any[]).filter((recipient: any) => recipient.status === 'removed').length;
    void logAction(req, 'MARKETING_CAMPAIGN_AUDIENCE_UPDATED', `Updated campaign ${campaign._id} audience; pending added ${Math.max(0, added)}, removed ${Math.max(0, removed)}`, { targetType: 'MarketingCampaign', targetId: String(campaign._id) });
    res.json({ campaign: campaignSummary(updated) });
}

async function newFormConsentContacts(campaign: any) {
    const priorIds = new Set((campaign.recipients as any[]).map(recipient => String(recipient.subscriberId)));
    const candidates = await MarketingSubscriber.find({
        status: 'subscribed', consentSource: 'registration', consentDate: { $gt: campaign.createdAt },
        campaignOnlyFor: { $exists: false },
        _id: { $nin: [...priorIds].map(id => new Types.ObjectId(id)) },
    }).select('_id email name').sort({ email: 1 }).lean();
    if (!campaign.excludeRegistered || !candidates.length) return candidates;
    const paidEmails = await getPaidFullLearnerEmails(candidates.map(contact => contact.email));
    return candidates.filter(contact => !paidEmails.has(contact.email.trim().toLowerCase()));
}

export async function previewNewMarketingCampaignContacts(req: Request, res: Response) {
    if (!Types.ObjectId.isValid(String(req.params.id))) { res.status(400).json({ message: 'Invalid campaign ID.' }); return; }
    const campaign = await MarketingCampaign.findById(req.params.id).select('status recipients createdAt updatedAt excludeRegistered').lean();
    if (!campaign) { res.status(404).json({ message: 'Campaign not found.' }); return; }
    if (!['draft', 'ready', 'completed'].includes(campaign.status)) { res.status(409).json({ message: 'Wait until the current batch finishes before refreshing contacts.' }); return; }
    const contacts = await newFormConsentContacts(campaign);
    if (campaign.recipients.length + contacts.length > 50000) { res.status(413).json({ message: 'The refreshed audience would exceed the 50,000-recipient campaign limit.' }); return; }
    res.json({ campaignUpdatedAt: campaign.updatedAt, contacts: contacts.map(contact => ({ id: String(contact._id), email: contact.email, name: contact.name ?? '' })) });
}

export async function addNewMarketingCampaignContacts(req: Request, res: Response) {
    const campaignId = String(req.params.id);
    const expectedUpdatedAt = req.body?.campaignUpdatedAt;
    const rawIds = req.body?.subscriberIds;
    if (!Types.ObjectId.isValid(campaignId) || typeof expectedUpdatedAt !== 'string' || !Array.isArray(rawIds) || rawIds.length > 50000 ||
        rawIds.some((id: unknown) => typeof id !== 'string' || !Types.ObjectId.isValid(id)) || new Set(rawIds).size !== rawIds.length) {
        res.status(400).json({ message: 'Refresh the contact preview before confirming.' }); return;
    }
    const campaign = await MarketingCampaign.findById(campaignId).select('status recipients createdAt updatedAt excludeRegistered').lean();
    if (!campaign) { res.status(404).json({ message: 'Campaign not found.' }); return; }
    if (!['draft', 'ready', 'completed'].includes(campaign.status) || campaign.updatedAt.toISOString() !== expectedUpdatedAt) {
        res.status(409).json({ message: 'This campaign changed. Refresh the contact preview and try again.' }); return;
    }
    const contacts = await newFormConsentContacts(campaign);
    const currentIds = contacts.map(contact => String(contact._id));
    if (currentIds.length !== rawIds.length || currentIds.some(id => !rawIds.includes(id))) {
        res.status(409).json({ message: 'The eligible contacts changed. Refresh the preview before confirming.' }); return;
    }
    if (!contacts.length) { res.status(409).json({ message: 'No new form opt-ins are available for this campaign.' }); return; }
    if (campaign.recipients.length + contacts.length > 50000) { res.status(413).json({ message: 'The refreshed audience would exceed the 50,000-recipient campaign limit.' }); return; }
    const updated = await MarketingCampaign.findOneAndUpdate(
        { _id: campaign._id, status: campaign.status, updatedAt: campaign.updatedAt },
        { $push: { recipients: { $each: contacts.map(contact => ({ subscriberId: contact._id, status: 'pending' })) } },
            ...(campaign.status === 'completed' ? { $set: { status: 'ready' } } : {}) },
        { returnDocument: 'after' },
    );
    if (!updated) { res.status(409).json({ message: 'This campaign changed. Refresh the contact preview and try again.' }); return; }
    void logAction(req, 'MARKETING_CAMPAIGN_FORM_CONTACTS_ADDED', `Added ${contacts.length} new registration opt-ins to campaign ${campaign._id}`, { targetType: 'MarketingCampaign', targetId: String(campaign._id) });
    res.json({ campaign: campaignSummary(updated), added: contacts.length });
}

export async function resumeMarketingCampaign(req: Request, res: Response) {
    await MarketingCampaign.updateOne(
        { _id: req.params.id, status: 'interrupted', 'recipients.status': 'sending' },
        { $set: { 'recipients.$[recipient].status': 'unknown' } },
        { arrayFilters: [{ 'recipient.status': 'sending' }] },
    );
    const campaign = await MarketingCampaign.findOneAndUpdate(
        { _id: req.params.id, status: 'interrupted' },
        { $set: { status: 'ready' } },
        { returnDocument: 'after' },
    );
    if (!campaign) { res.status(409).json({ message: 'This campaign is not awaiting recovery.' }); return; }
    if (!campaign.recipients.some((recipient: any) => recipient.status === 'pending')) {
        campaign.status = 'completed';
        await campaign.save();
    }
    void logAction(req, 'MARKETING_CAMPAIGN_RESUMED', `Resumed unsent recipients for campaign ${campaign._id}; uncertain outcomes are not retried`, { targetType: 'MarketingCampaign', targetId: String(campaign._id) });
    res.json({ campaign: campaignSummary(campaign) });
}
