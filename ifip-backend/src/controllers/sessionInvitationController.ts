import { Request, Response } from 'express';
import { Types } from 'mongoose';
import { SessionInvitation } from '../models/SessionInvitation.js';
import { dispatchSafely, dispatchSessionNotice, invitationRecipients, InvitationInputError, loadPublishedSession, validateInviteCohorts } from '../services/sessionInvitations.js';
import { ProgrammeSession } from '../models/ProgrammeSession.js';

export async function previewSessionInvitations(req: Request, res: Response) {
    try {
        const ids = await validateInviteCohorts(req.body.cohortIds, req.body.assignedCohortId);
        const recipients = await invitationRecipients(ids);
        res.json({ count: recipients.length, recipients: recipients.map(({ userId, name, email }) => ({ userId, name, email })) });
    } catch (error) {
        res.status(error instanceof InvitationInputError ? 400 : 500).json({ message: error instanceof InvitationInputError ? error.message : 'Could not preview invitations.' });
    }
}

export async function getSessionInvitations(req: Request, res: Response) {
    try {
        if (typeof req.params.id !== 'string' || !Types.ObjectId.isValid(req.params.id)) { res.status(400).json({ message: 'Invalid session.' }); return; }
        const invitations = await SessionInvitation.find({ sessionId: req.params.id })
            .populate('userId', 'fullName email').populate('cohortId', 'name').lean();
        res.json({ invitations });
    } catch { res.status(500).json({ message: 'Could not load invitations.' }); }
}

export async function retrySessionInvitations(req: Request, res: Response) {
    try {
        const session = await loadPublishedSession(String(req.params.id));
        if (!session) { res.status(404).json({ message: 'Published session not found.' }); return; }
        await dispatchSafely(session);
        res.json({ message: 'Invitation processing finished. Review delivery status for failures.' });
    } catch { res.status(500).json({ message: 'Could not retry invitations.' }); }
}

export async function sendSessionNotice(req: Request, res: Response) {
    try {
        const { kind } = req.body;
        if (kind !== 'update' && kind !== 'cancellation') { res.status(400).json({ message: 'Invalid notice type.' }); return; }
        if (!Types.ObjectId.isValid(String(req.params.id))) { res.status(400).json({ message: 'Invalid session.' }); return; }
        const session = await ProgrammeSession.findById(req.params.id);
        if (!session) { res.status(404).json({ message: 'Session not found.' }); return; }
        if (kind === 'update' && (!session.isPublished || !session.meetingUrl)) {
            res.status(400).json({ message: 'Publish the session with a meeting link before sending an update.' }); return;
        }
        if (kind === 'cancellation') {
            session.isPublished = false;
            await session.save();
        }
        const result = await dispatchSessionNotice(session, kind);
        res.json(result);
    } catch { res.status(500).json({ message: 'Could not process session notice. Retry the same action.' }); }
}
