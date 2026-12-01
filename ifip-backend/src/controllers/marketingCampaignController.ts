import type { Request, Response } from 'express';
import { Types } from 'mongoose';
import { MarketingCampaign, campaignSummary } from '../models/MarketingCampaign.js';
import { MarketingSubscriber } from '../models/MarketingSubscriber.js';
import { logAction } from '../utils/auditLogger.js';
import { renderMarketingCampaignEmail } from '../services/marketingCampaigns.js';
import { env } from '../config/env.js';

export async function listMarketingCampaigns(_req: Request, res: Response) {
    const campaigns = await MarketingCampaign.find().sort({ createdAt: -1 }).limit(100).lean();
    res.json({ campaigns: campaigns.map(campaignSummary) });
}

export async function createMarketingCampaign(req: Request, res: Response) {
    const { name, subject, message, batchSize, audienceMode, subscriberIds } = req.body ?? {};
    if (typeof name !== 'string' || !name.trim() || name.trim().length > 160 ||
        typeof subject !== 'string' || !subject.trim() || subject.length > 250 ||
        typeof message !== 'string' || !message.trim() || message.length > 30000 ||
        !Number.isInteger(batchSize) || batchSize < 1 || batchSize > 1000 ||
        !['selected', 'all_subscribed'].includes(audienceMode)) {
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
    const subscribers = await MarketingSubscriber.find(audienceQuery).select('_id').lean();
    if (audienceMode === 'selected' && subscribers.length !== subscriberIds.length) {
        res.status(409).json({ message: 'One or more selected contacts are no longer subscribed. Refresh the contact list and choose the audience again.' }); return;
    }
    if (subscribers.length > 50000) { res.status(413).json({ message: 'The eligible audience exceeds the current campaign limit.' }); return; }
    if (!subscribers.length) { res.status(400).json({ message: 'This campaign audience is empty.' }); return; }
    const campaign = await MarketingCampaign.create({
        name: name.trim(), subject: subject.trim(), message: message.trim(), batchSize, audienceMode,
        recipients: subscribers.map((subscriber) => ({ subscriberId: subscriber._id, status: 'pending' })),
        createdBy: req.user!.id,
    });
    void logAction(req, 'MARKETING_CAMPAIGN_CREATED', `Created marketing campaign ${campaign._id}; audience ${subscribers.length}; mode ${audienceMode}`, { targetType: 'MarketingCampaign', targetId: String(campaign._id) });
    res.status(201).json({ campaign: campaignSummary(campaign) });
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
    const campaign = await MarketingCampaign.findById(req.params.id).select('recipients').lean();
    if (!campaign) { res.status(404).json({ message: 'Campaign not found.' }); return; }
    const audience = isBatchRequest ? campaign.recipients.filter((recipient: any) => recipient.status === 'pending') : campaign.recipients;
    const page = audience.slice(offset, offset + limit);
    const subscribers = await MarketingSubscriber.find({ _id: { $in: page.map((recipient: any) => recipient.subscriberId) } }).select('email name').lean();
    const subscribersById = new Map(subscribers.map((subscriber: any) => [String(subscriber._id), subscriber]));
    res.json({
        total: audience.length, offset, limit,
        recipients: page.map((recipient: any) => {
            const subscriber = subscribersById.get(String(recipient.subscriberId));
            return {
                email: subscriber?.email ?? '[contact record unavailable]',
                name: subscriber?.name ?? '',
                status: recipient.status,
                updatedAt: recipient.updatedAt ?? null,
            };
        }),
    });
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
