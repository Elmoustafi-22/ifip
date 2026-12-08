import { MarketingCampaign } from '../models/MarketingCampaign.js';
import { MarketingSubscriber } from '../models/MarketingSubscriber.js';
import { LOGO_HEADER_URL, sendMarketingEmail } from './emailService.js';
import { createMarketingUnsubscribeToken } from '../utils/marketingUnsubscribeToken.js';
import { env } from '../config/env.js';
import { getPaidFullLearnerEmails } from '../utils/marketingAudience.js';
import type { Attachment } from '@getoutbox/sdk';
import type { MarketingCampaignAttachment } from '../utils/marketingCampaignAttachments.js';
import { downloadMarketingCampaignEmailAttachments } from '../utils/marketingCampaignAttachments.js';
import { safeEmailHref } from '../utils/emailLinks.js';

const escapeHtml = (value: string) => value.replace(/[&<>"']/g, (character) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[character]!));

function sanitizeCampaignMessage(message: string) {
    const flyerMarkers: string[] = [];
    const withFlyerTokens = message.replace(/<img\b(?=[^>]*\bdata-campaign-flyer=["']([^"']+)["'])[^>]*>/gi, (_tag, publicId: string) => `{{flyer:${publicId}}}`).replace(/\{\{flyer:([^{}]+)\}\}/g, (marker) => {
        const token = `IFIPCAMPAIGNFLYER${flyerMarkers.length}TOKEN`;
        flyerMarkers.push(marker);
        return token;
    });
    const restoreFlyerMarkers = (html: string) => html.replace(/IFIPCAMPAIGNFLYER(\d+)TOKEN/g, (token, index: string) => flyerMarkers[Number(index)] ?? token);
    if (!/<\/?[a-z][^>]*>/i.test(message)) {
        return restoreFlyerMarkers(withFlyerTokens.split(/\r?\n\s*\r?\n/).map((paragraph) => `<p style="margin:0 0 18px;line-height:1.7;color:#34445d">${escapeHtml(paragraph).replace(/\r?\n/g, '<br>')}</p>`).join(''));
    }
    const allowed = new Set(['p', 'br', 'strong', 'b', 'em', 'i', 'u', 's', 'h1', 'h2', 'h3', 'h4', 'ul', 'ol', 'li', 'blockquote', 'pre', 'code', 'table', 'tbody', 'thead', 'tr', 'th', 'td', 'a']);
    const sanitized = withFlyerTokens.replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, '').replace(/<\/?([a-z][a-z0-9]*)\b[^>]*>/gi, (tag, name: string) => {
        const tagName = name.toLowerCase();
        if (!allowed.has(tagName)) return '';
        if (tagName === 'a') {
            if (tag.startsWith('</')) return '</a>';
            const href = safeEmailHref(tag);
            return href ? `<a href="${escapeHtml(href)}" style="color:#12617e;text-decoration:underline">` : '';
        }
        if (tagName === 'br') return '<br>';
        if (tagName === 'p') return tag.startsWith('</') ? '</p>' : '<p style="margin:0 0 18px;line-height:1.7;color:#34445d">';
        if (tagName[0] === 'h' && tagName.length === 2) return tag.startsWith('</') ? `</${tagName}>` : `<${tagName} style="margin:22px 0 10px;line-height:1.3;color:#101f3f">`;
        if (tagName === 'ul' || tagName === 'ol') return tag.startsWith('</') ? `</${tagName}>` : `<${tagName} style="margin:0 0 18px;padding-left:24px;color:#34445d">`;
        if (tagName === 'blockquote') return tag.startsWith('</') ? '</blockquote>' : '<blockquote style="margin:16px 0;padding:8px 16px;border-left:4px solid #cbd8e8;color:#465a74">';
        if (tagName === 'table') return tag.startsWith('</') ? '</table>' : '<table role="presentation" style="width:100%;border-collapse:collapse;margin:18px 0">';
        if (tagName === 'th' || tagName === 'td') return tag.startsWith('</') ? `</${tagName}>` : `<${tagName} style="border:1px solid #d8e0e8;padding:8px;text-align:left">`;
        return tag.startsWith('</') ? `</${tagName}>` : `<${tagName}>`;
    });
    return restoreFlyerMarkers(sanitized);
}

export function renderMarketingCampaignEmail(subject: string, message: string, firstName: string, unsubscribeUrl: string, attachments: MarketingCampaignAttachment[] = [], testRecipient?: string) {
    const greeting = firstName
        ? `<p style="margin:0 0 18px;line-height:1.7;color:#34445d">Hello ${escapeHtml(firstName)},</p>`
        : '<p style="margin:0 0 18px;line-height:1.7;color:#34445d">Hello,</p>';
    const imageAttachments = attachments.filter((attachment) => attachment.contentType.startsWith('image/'));
    const placedFlyerIds = new Set<string>();
    const safeMessageHtml = sanitizeCampaignMessage(message).replace(/\{\{flyer:([^{}]+)\}\}/g, (marker, publicId: string) => {
        const attachment = imageAttachments.find((item) => item.publicId === publicId);
        if (!attachment) return escapeHtml(marker);
        placedFlyerIds.add(attachment.publicId);
        return `<img src="${escapeHtml(attachment.url)}" alt="${escapeHtml(attachment.filename)}" style="display:block;width:100%;max-width:540px;height:auto;margin:24px auto;border:0;border-radius:8px">`;
    });
    const messageHtml = safeMessageHtml;
    const safeApplyUrl = escapeHtml(`${env.CLIENT_URL}/apply`);
    const flyers = imageAttachments.filter((attachment) => !placedFlyerIds.has(attachment.publicId)).map((attachment) => `<p style="margin:24px 0"><img src="${escapeHtml(attachment.url)}" alt="${escapeHtml(attachment.filename)}" style="display:block;width:100%;max-width:540px;height:auto;border:0;border-radius:8px"></p>`).join('');
    const downloadable = attachments.filter((attachment) => !attachment.contentType.startsWith('image/')).map((attachment) => `<li style="margin:6px 0"><a href="${escapeHtml(attachment.url)}" style="color:#34445d;text-decoration:underline">${escapeHtml(attachment.filename)}</a></li>`).join('');
    const attachmentLinks = downloadable ? `<div style="margin:24px 0;padding:14px 16px;background:#f8f7f2;border-radius:8px"><p style="margin:0 0 8px;font-weight:bold;color:#101f3f">Campaign documents</p><ul style="margin:0;padding-left:20px">${downloadable}</ul></div>` : '';
    const testBanner = testRecipient ? `<div style="padding:12px 18px;background:#fff7dc;color:#664d03;font-size:12px;font-weight:bold">CAMPAIGN TEST · Sent to ${escapeHtml(testRecipient)}</div>` : '';
    const footer = testRecipient ? 'This is a one-off campaign test. It does not change the marketing contact list.' : `You received this email because you opted in to IFIP programme updates.<br><a href="${escapeHtml(unsubscribeUrl)}" style="color:#34445d;text-decoration:underline">Unsubscribe from marketing emails</a>`;
    return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head><body style="margin:0;background:#f7f5ef;font-family:Arial,Helvetica,sans-serif;color:#101f3f"><div style="display:none;max-height:0;overflow:hidden;opacity:0">${escapeHtml(subject)}</div><table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f7f5ef;padding:28px 12px"><tr><td align="center"><table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:600px;background:#ffffff;border:1px solid #e3dfd5;border-radius:14px;overflow:hidden"><tr><td style="padding:22px 28px;border-bottom:1px solid #e8e5dc"><img src="${LOGO_HEADER_URL}" width="170" alt="IFIP — Islamic Finance Internship Program" style="display:block;width:170px;max-width:100%;height:auto;border:0"></td></tr><tr><td>${testBanner}<div style="padding:30px 28px 26px"><p style="margin:0 0 10px;color:#687894;font-size:11px;font-weight:bold;letter-spacing:1.4px;text-transform:uppercase">IFIP programme update</p><h1 style="margin:0 0 22px;color:#101f3f;font-size:25px;line-height:1.25">${escapeHtml(subject)}</h1>${greeting}${messageHtml}${flyers}${attachmentLinks}<p style="margin:24px 0 0"><a href="${safeApplyUrl}" style="display:inline-block;padding:13px 20px;border-radius:7px;background:#101f3f;color:#ffffff;text-decoration:none;font-weight:bold;font-size:14px">View registration details</a></p></div></td></tr><tr><td style="padding:18px 28px;background:#f8f7f2;border-top:1px solid #e8e5dc;color:#687894;font-size:12px;line-height:1.6">${footer}</td></tr></table><p style="margin:14px 0 0;color:#8995a7;font-size:11px">Islamic Finance Internship Program</p></td></tr></table></body></html>`;
}

async function sendOne(campaign: any, recipient: any, emailAttachments: Attachment[]) {
    const subscriber = await MarketingSubscriber.findById(recipient.subscriberId);
    const scopedIds = subscriber?.campaignOnlyFor ?? [];
    const allowedForCampaign = scopedIds.length === 0 || scopedIds.some((id: any) => String(id) === String(campaign._id));
    if (!subscriber || subscriber.status !== 'subscribed' || !allowedForCampaign) {
        await MarketingCampaign.updateOne(
            { _id: campaign._id, 'recipients.subscriberId': recipient.subscriberId },
            { $set: { 'recipients.$.status': 'skipped', 'recipients.$.updatedAt': new Date() } },
        );
        return;
    }
    const claimed = await MarketingCampaign.updateOne(
        { _id: campaign._id, recipients: { $elemMatch: { subscriberId: recipient.subscriberId, status: 'pending' } } },
        { $set: { 'recipients.$.status': 'sending', 'recipients.$.updatedAt': new Date() } },
    );
    if (!claimed.matchedCount) return;
    const currentPreference = await MarketingSubscriber.findById(recipient.subscriberId).select('status campaignOnlyFor');
    const currentScope = currentPreference?.campaignOnlyFor ?? [];
    if (!currentPreference || currentPreference.status !== 'subscribed' || (currentScope.length > 0 && !currentScope.some((id: any) => String(id) === String(campaign._id)))) {
        await MarketingCampaign.updateOne(
            { _id: campaign._id, 'recipients.subscriberId': recipient.subscriberId },
            { $set: { 'recipients.$.status': 'skipped', 'recipients.$.updatedAt': new Date() } },
        );
        return;
    }
    if (campaign.excludeRegistered) {
        const paidFullLearnerEmails = await getPaidFullLearnerEmails([subscriber.email]);
        if (paidFullLearnerEmails.has(subscriber.email.trim().toLowerCase())) {
            await MarketingCampaign.updateOne(
                { _id: campaign._id, 'recipients.subscriberId': recipient.subscriberId },
                { $set: { 'recipients.$.status': 'registered', 'recipients.$.updatedAt': new Date() } },
            );
            return;
        }
    }
    const token = createMarketingUnsubscribeToken(String(subscriber._id));
    const unsubscribeUrl = `${env.CLIENT_URL}/unsubscribe?token=${encodeURIComponent(token)}`;
    const oneClickUnsubscribeUrl = `${env.CLIENT_URL}/unsubscribe/one-click?token=${encodeURIComponent(token)}`;
    const firstName = subscriber.name?.trim().split(/\s+/)[0];
    const html = renderMarketingCampaignEmail(campaign.subject, campaign.message, firstName ?? '', unsubscribeUrl, campaign.attachments ?? []);
    try {
        const result = await sendMarketingEmail(subscriber.email, campaign.subject, html, oneClickUnsubscribeUrl, `marketing:${campaign._id}:${subscriber._id}`, emailAttachments);
        const outcome = result.status === 'suppressed' ? 'skipped'
            : ['queued', 'sending', 'sent', 'delivered'].includes(result.status) ? 'accepted' : 'failed';
        await MarketingCampaign.updateOne(
            { _id: campaign._id, 'recipients.subscriberId': recipient.subscriberId },
            { $set: { 'recipients.$.status': outcome, 'recipients.$.updatedAt': new Date() } },
        );
    } catch {
        await MarketingCampaign.updateOne(
            { _id: campaign._id, 'recipients.subscriberId': recipient.subscriberId },
            { $set: { 'recipients.$.status': 'failed', 'recipients.$.updatedAt': new Date() } },
        );
    }
}

export async function processNextMarketingCampaignBatch() {
    const stale = new Date(Date.now() - 10 * 60_000);
    const interrupted = await MarketingCampaign.updateMany(
        { status: 'processing', processingAt: { $lt: stale } },
        { $set: { status: 'interrupted' }, $unset: { processingAt: 1 } },
    );
    if (interrupted.modifiedCount) {
        await MarketingCampaign.updateMany(
            { status: 'interrupted', 'recipients.status': 'sending' },
            { $set: { 'recipients.$[recipient].status': 'unknown' } },
            { arrayFilters: [{ 'recipient.status': 'sending' }] },
        );
    }
    const campaign = await MarketingCampaign.findOneAndUpdate(
        { status: 'queued' }, { $set: { status: 'processing', processingAt: new Date() } },
        { returnDocument: 'after', sort: { createdAt: 1 } },
    );
    if (!campaign) return false;
    try {
        const emailAttachments: Attachment[] = await downloadMarketingCampaignEmailAttachments(campaign.attachments ?? [], env.CLOUDINARY_CLOUD_NAME);
        const recipients = campaign.recipients.filter((item: any) => item.status === 'pending').slice(0, campaign.batchSize);
        for (let offset = 0; offset < recipients.length; offset += 5) {
            await Promise.all(recipients.slice(offset, offset + 5).map((recipient: any) => sendOne(campaign, recipient, emailAttachments)));
            await MarketingCampaign.updateOne({ _id: campaign._id, status: 'processing' }, { $set: { processingAt: new Date() } });
        }
        const refreshed = await MarketingCampaign.findById(campaign._id).select('recipients').lean();
        const hasPending = refreshed?.recipients.some((item: any) => item.status === 'pending');
        await MarketingCampaign.updateOne(
            { _id: campaign._id, status: 'processing' },
            { $set: { status: hasPending ? 'ready' : 'completed' }, $unset: { processingAt: 1 } },
        );
    } catch {
        await MarketingCampaign.updateOne(
            { _id: campaign._id, status: 'processing' },
            { $set: { status: 'interrupted', 'recipients.$[recipient].status': 'unknown' }, $unset: { processingAt: 1 } },
            { arrayFilters: [{ 'recipient.status': 'sending' }] },
        );
    }
    return true;
}

export function startMarketingCampaignWorker() {
    let running = false;
    const tick = async () => {
        if (running) return;
        running = true;
        try { await processNextMarketingCampaignBatch(); }
        catch { console.error('[MarketingCampaign] queue unavailable'); }
        finally { running = false; }
    };
    const timer = setInterval(() => void tick(), 2000);
    timer.unref();
    void tick();
    return () => clearInterval(timer);
}
