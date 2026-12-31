import { Types } from 'mongoose';
import { createHash } from 'node:crypto';
import { Application } from '../models/Application.js';
import { Cohort } from '../models/Cohort.js';
import { SessionInvitation } from '../models/SessionInvitation.js';
import { SessionInvitationNotice } from '../models/SessionInvitationNotice.js';
import { User } from '../models/User.js';
import { ProgrammeSession, type IProgrammeSession } from '../models/ProgrammeSession.js';
import { formatInterviewDate } from '../utils/dateFormat.js';
import { sendSessionInvitationEmail } from './emailService.js';

export class InvitationInputError extends Error {}

export async function validateInviteCohorts(value: unknown, assigned?: unknown): Promise<Types.ObjectId[]> {
    if (value === undefined) return [];
    if (!Array.isArray(value) || value.some(id => typeof id !== 'string' || !Types.ObjectId.isValid(id))) {
        throw new InvitationInputError('Select valid previous cohorts.');
    }
    const ids = [...new Set(value as string[])];
    if (ids.some(id => id === String(assigned))) throw new InvitationInputError('The assigned cohort cannot also be invited.');
    const count = await Cohort.countDocuments({ _id: { $in: ids }, status: 'completed' });
    if (count !== ids.length) throw new InvitationInputError('Only concluded cohorts can be invited.');
    return ids.map(id => new Types.ObjectId(id));
}

export async function invitationRecipients(ids: Types.ObjectId[]) {
    const apps = await Application.find({
        cohortId: { $in: ids }, status: { $in: ['active', 'completed', 'placement_ready'] },
    }).populate<{ userId: { _id: Types.ObjectId; email: string; fullName?: string } }>('userId', 'email fullName').lean();
    const seen = new Set<string>();
    return apps.flatMap(app => {
        const user = app.userId;
        if (!user?.email || seen.has(String(user._id))) return [];
        seen.add(String(user._id));
        return [{ userId: user._id, cohortId: app.cohortId!, email: user.email, name: user.fullName || app.fullName || 'Participant' }];
    });
}

export function validMeetingUrl(value?: string): boolean {
    try {
        const url = new URL(value || '');
        return url.protocol === 'https:' || url.protocol === 'http:';
    } catch { return false; }
}

/** Persist one invitation per person and session. A failed send can be retried. */
export async function dispatchSessionInvitations(session: IProgrammeSession) {
    if (!session.isPublished || !session.invitedCohortIds?.length || !validMeetingUrl(session.meetingUrl)) return;
    const recipients = await invitationRecipients(session.invitedCohortIds);
    for (const recipient of recipients) {
        try {
            const invitation = await SessionInvitation.findOneAndUpdate(
                { sessionId: session._id, userId: recipient.userId },
                { $setOnInsert: { cohortId: recipient.cohortId, status: 'pending', attempts: 0 } },
                { upsert: true, returnDocument: 'after' }
            );
            const claimed = await SessionInvitation.findOneAndUpdate(
                { _id: invitation._id, $or: [
                    { status: { $in: ['pending', 'failed'] } },
                    { status: 'sending', updatedAt: { $lt: new Date(Date.now() - 10 * 60 * 1000) } },
                ] },
                { $set: { status: 'sending' }, $inc: { attempts: 1 } }, { returnDocument: 'after' }
            );
            if (!claimed) continue;
            try {
                await sendSessionInvitationEmail(recipient.email, recipient.name, session.title,
                    formatInterviewDate(session.sessionDate), session.durationMinutes || 60,
                    session.meetingPlatform || 'other', session.meetingUrl!, `session-invite-${session._id}-${recipient.userId}`);
                await SessionInvitation.updateOne({ _id: claimed._id }, { $set: { status: 'queued', queuedAt: new Date() } });
            } catch {
                await SessionInvitation.updateOne({ _id: claimed._id }, { $set: { status: 'failed' } });
            }
        } catch (error) {
            console.error('Session invitation processing failed', error instanceof Error ? error.name : 'unknown');
        }
    }
}

/** Explicit notices go only to people whose original invitation was queued. */
export async function dispatchSessionNotice(session: IProgrammeSession, kind: 'update' | 'cancellation') {
    const revision = createHash('sha256').update(JSON.stringify([
        session.title, session.sessionDate.toISOString(), session.durationMinutes,
        session.meetingPlatform, session.meetingUrl,
    ])).digest('hex');
    const invitations = await SessionInvitation.find({ sessionId: session._id, status: 'queued' }).lean();
    let queued = 0, failed = 0;
    for (const invitation of invitations) {
        const user = await User.findById(invitation.userId).select('email fullName').lean();
        if (!user?.email) continue;
        const notice = await SessionInvitationNotice.findOneAndUpdate(
            { sessionId: session._id, userId: invitation.userId, revision, kind },
            { $setOnInsert: { status: 'pending' } }, { upsert: true, returnDocument: 'after' }
        );
        const claimed = await SessionInvitationNotice.findOneAndUpdate(
            { _id: notice._id, $or: [
                { status: { $in: ['pending', 'failed'] } },
                { status: 'sending', updatedAt: { $lt: new Date(Date.now() - 10 * 60 * 1000) } },
            ] }, { $set: { status: 'sending' } }, { returnDocument: 'after' }
        );
        if (!claimed) continue;
        try {
            await sendSessionInvitationEmail(user.email, user.fullName || 'Participant', session.title,
                formatInterviewDate(session.sessionDate), session.durationMinutes || 60,
                session.meetingPlatform || 'other', session.meetingUrl || '',
                `session-${kind}-${session._id}-${invitation.userId}-${revision}`, kind);
            await SessionInvitationNotice.updateOne({ _id: claimed._id }, { $set: { status: 'queued' } });
            queued++;
        } catch {
            await SessionInvitationNotice.updateOne({ _id: claimed._id }, { $set: { status: 'failed' } });
            failed++;
        }
    }
    return { queued, failed };
}

export async function dispatchSafely(session: IProgrammeSession) {
    try { await dispatchSessionInvitations(session); }
    catch (error) { console.error('Session invitations could not be prepared', error instanceof Error ? error.name : 'unknown'); }
}

export async function loadPublishedSession(id: string) {
    if (!Types.ObjectId.isValid(id)) return null;
    return ProgrammeSession.findOne({ _id: id, isPublished: true });
}
