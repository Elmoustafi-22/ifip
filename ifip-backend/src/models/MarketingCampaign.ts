import { Schema, model } from 'mongoose';
import type { MarketingCampaignAttachment } from '../utils/marketingCampaignAttachments.js';

const recipientSchema = new Schema({
    subscriberId: { type: Schema.Types.ObjectId, ref: 'MarketingSubscriber', required: true },
    status: { type: String, enum: ['pending', 'sending', 'accepted', 'failed', 'skipped', 'unknown', 'removed', 'registered'], default: 'pending' },
    updatedAt: Date,
}, { _id: false });

const attachmentSchema = new Schema({
    publicId: { type: String, required: true }, url: { type: String, required: true },
    filename: { type: String, required: true }, contentType: { type: String, required: true },
    resourceType: { type: String, enum: ['image', 'raw'], required: true }, size: { type: Number, required: true },
}, { _id: false });

const schema = new Schema({
    name: { type: String, required: true, trim: true, maxlength: 160 },
    subject: { type: String, required: true, trim: true, maxlength: 250 },
    message: { type: String, required: true, maxlength: 30000 },
    attachments: { type: [attachmentSchema], default: [] },
    batchSize: { type: Number, required: true, min: 1, max: 1000 },
    audienceMode: { type: String, enum: ['selected', 'all_subscribed'], required: true },
    excludeRegistered: { type: Boolean, default: false },
    recipients: { type: [recipientSchema], default: [] },
    status: { type: String, enum: ['draft', 'queued', 'processing', 'ready', 'interrupted', 'completed'], default: 'draft', index: true },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    processingAt: Date,
}, { timestamps: true });

export const MarketingCampaign = model('MarketingCampaign', schema);

export function campaignSummary(campaign: any) {
    const recipients = campaign.recipients ?? [];
    const count = (status: string) => recipients.filter((recipient: any) => recipient.status === status).length;
    return {
        id: String(campaign._id), name: campaign.name, subject: campaign.subject, message: campaign.message,
        attachments: (campaign.attachments ?? []) as MarketingCampaignAttachment[],
        batchSize: campaign.batchSize, status: campaign.status, total: recipients.length,
        audienceMode: campaign.audienceMode ?? 'all_subscribed',
        excludeRegistered: campaign.excludeRegistered ?? false,
        accepted: count('accepted'), failed: count('failed'), skipped: count('skipped'),
        remaining: count('pending'), sending: count('sending'), unknown: count('unknown'), removed: count('removed'), registeredSkipped: count('registered'), createdAt: campaign.createdAt, updatedAt: campaign.updatedAt,
    };
}
