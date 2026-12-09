import { createHash } from 'node:crypto';
import type { Request, Response } from 'express';
import { Types } from 'mongoose';
import { verifyWebhook, WebhookVerificationError } from '@getoutbox/sdk';
import { env } from '../config/env.js';
import { AuditLog } from '../models/AuditLog.js';

const actions: Record<string, string> = {
    'message.sent': 'OTP_EMAIL_SENT',
    'message.delivered': 'OTP_EMAIL_DELIVERED',
    'message.deferred': 'OTP_EMAIL_DELAYED',
    'message.bounced': 'OTP_EMAIL_BOUNCED',
    'message.suppressed': 'OTP_EMAIL_SUPPRESSED',
    'message.failed': 'OTP_EMAIL_FAILED',
    'message.complained': 'OTP_EMAIL_COMPLAINED',
};

export const handleOutboxWebhook = async (req: Request, res: Response) => {
    if (!env.OUTBOX_WEBHOOK_SECRET) {
        res.status(503).json({ message: 'Outbox webhook is not configured.' });
        return;
    }

    const webhookId = req.header('webhook-id');
    if (!webhookId || !Buffer.isBuffer(req.body)) {
        res.sendStatus(400);
        return;
    }

    try {
        const event = await verifyWebhook(req.body, req.headers, env.OUTBOX_WEBHOOK_SECRET);
        if (!('message_id' in event.data) || event.data.metadata?.kind !== 'applicant_otp') {
            res.sendStatus(200);
            return;
        }

        const action = actions[event.type];
        if (action) {
            // The deterministic ID makes retried webhook deliveries idempotent.
            const id = new Types.ObjectId(createHash('sha256').update(`outbox:${webhookId}`).digest('hex').slice(0, 24));
            await AuditLog.updateOne({ _id: id }, { $setOnInsert: {
                userId: new Types.ObjectId('000000000000000000000000'),
                userEmail: event.data.to,
                userRole: 'applicant',
                action,
                description: `Outbox message ${event.data.message_id}: ${event.type}${event.data.suppressed ? ' (address suppressed)' : ''}`,
            } }, { upsert: true });
        }
        res.sendStatus(200);
    } catch (error) {
        if (error instanceof WebhookVerificationError) {
            res.sendStatus(400);
            return;
        }
        console.error('[OutboxWebhook] Could not record delivery event:', error);
        res.sendStatus(500);
    }
};
