import type { Request, Response } from 'express';
import { Types } from 'mongoose';
import { MarketingCampaign, campaignSummary } from '../models/MarketingCampaign.js';
import { MarketingSubscriber } from '../models/MarketingSubscriber.js';
import { logAction } from '../utils/auditLogger.js';
import { renderMarketingCampaignEmail } from '../services/marketingCampaigns.js';
import { env } from '../config/env.js';
import { getRegisteredMarketingEmails } from '../utils/marketingAudience.js';

export async function listMarketingCampaigns(_req: Request, res: Response) {
    const campaigns = await MarketingCampaign.find().sort({ createdAt: -1 }).limit(100).lean();
    res.json({ campaigns: campaigns.map(campaignSummary) });
}

export async function createMarketingCampaign(req: Request, res: Response) {
    const { name, subject, message, batchSize, audienceMode, subscriberIds, excludeRegistered } = req.body ?? {};
    if (typeof name !== 'string' || !name.trim() || name.trim().length > 160 ||
        typeof subject !== 'string' || !subject.trim() || subject.length > 250 ||
        typeof message !== 'string' || !message.trim() || message.length > 30000 ||
        !Number.isInteger(batchSize) || batchSize < 1 || batchSize > 1000 ||
        !['selected', 'all_subscribed'].includes(audienceMode) ||
        (excludeRegistered !== undefined && typeof excludeRegistered !== 'boolean')) {
        res.status(400).json({ message: 'Enter a campaign name, subject, message, batch size, and audience.' }); return;
    }
    let audienceQuery: Record<string, unknown> = { status: 'subscribed' };
    if (audienceMode === 'selected') {
        if (!Array.isArray(subscriberIds) || !subscriberIds.length || subscriberIds.length > 50000 ||
            subscriberIds.some((id: unknown) => typeof id !== 'string' || !Types.ObjectId.isValid(id))) {
            res.status(400).json({ message: 'Select at least one valid subscribed contact for this campaign.' }); return;
        }
        const uniqueIds = [...new Set(subscriberIds as string[])];
        if (uniqueIds.length !== subscriberIds.length) { res.status(400).json({ message: 'The selected audience contains duplicate contacts.' }); return; }
        audienceQuery = { ...audienceQuery, _id: { $in: uniqueIds } };
    }
    const subscribers = await MarketingSubscriber.find(audienceQuery).select('_id email').lean();
    if (audienceMode === 'selected' && subscribers.length !== subscriberIds.length) {
        res.status(409).json({ message: 'One or more selected contacts are no longer subscribed. Refresh the contact list and choose the audience again.' }); return;
    }
    if (subscribers.length > 50000) { res.status(413).json({ message: 'The eligible audience exceeds the current campaign limit.' }); return; }
    const shouldExcludeRegistered = excludeRegistered === true;
    let audienceSubscribers = subscribers;
    let excludedRegistered = 0;
    if (shouldExcludeRegistered) {
        const registeredEmails = await getRegisteredMarketingEmails(subscribers.map((subscriber) => subscriber.email));
        audienceSubscribers = subscribers.filter((subscriber) => !registeredEmails.has(subscriber.email.trim().toLowerCase()));
        excludedRegistered = subscribers.length - audienceSubscribers.length;
    }
    if (!audienceSubscribers.length) { res.status(400).json({ message: shouldExcludeRegistered ? 'No subscribed contacts remain after excluding existing applicants and participants.' : 'This campaign audience is empty.' }); return; }
    const campaign = await MarketingCampaign.create({
        name: name.trim(), subject: subject.trim(), message: message.trim(), batchSize, audienceMode, excludeRegistered: shouldExcludeRegistered,
        recipients: audienceSubscribers.map((subscriber) => ({ subscriberId: subscriber._id, status: 'pending' })),
        createdBy: req.user!.id,
    });
    void logAction(req, 'MARKETING_CAMPAIGN_CREATED', `Created marketing campaign ${campaign._id}; audience ${audienceSubscribers.length}; mode ${audienceMode}; existing registrants excluded ${excludedRegistered}`, { targetType: 'MarketingCampaign', targetId: String(campaign._id) });
    res.status(201).json({ campaign: campaignSummary(campaign), excludedRegistered });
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
    }).select('name recipients');
    if (!campaign) {
        const exists = await MarketingCampaign.exists({ _id: campaignId });
        res.status(exists ? 409 : 404).json({ message: exists ? 'A queued or sending campaign cannot be deleted.' : 'Campaign not found.' }); return;
    }
    void logAction(req, 'MARKETING_CAMPAIGN_DELETED', `Deleted campaign ${campaign._id} (${campaign.recipients.length} recipient records)`, { targetType: 'MarketingCampaign', targetId: String(campaign._id) });
    res.json({ id: String(campaign._id), message: 'Campaign and its recipient history were deleted.' });
}

export async function previewMarketingCampaign(req: Request, res: Response) {
    const campaign = await MarketingCampaign.findById(req.params.id).select('subject message').lean();
    if (!campaign) { res.status(404).json({ message: 'Campaign not found.' }); return; }
    const html = renderMarketingCampaignEmail(campaign.subject, campaign.message, 'there', `${env.CLIENT_URL}/unsubscribe?token=preview-only`);
    res.json({ html });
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

    const subscribed = await MarketingSubscriber.find({ _id: { $in: selectedIds }, status: 'subscribed' }).select('_id email').lean();
    if (subscribed.length !== selectedIds.length) { res.status(409).json({ message: 'One or more selected contacts are no longer subscribed. Refresh the list and try again.' }); return; }
    if (campaign.excludeRegistered) {
        const registeredEmails = await getRegisteredMarketingEmails(subscribed.map((contact) => contact.email));
        const registeredIds = new Set(subscribed.filter((contact) => registeredEmails.has(contact.email.trim().toLowerCase())).map((contact) => String(contact._id)));
        selectedIds = selectedIds.filter((id) => !registeredIds.has(id));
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
