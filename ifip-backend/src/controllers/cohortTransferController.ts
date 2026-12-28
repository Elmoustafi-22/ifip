import type { Request, Response } from 'express';
import { createHash } from 'node:crypto';
import mongoose, { Types, type ClientSession } from 'mongoose';
import { Application } from '../models/Application.js';
import { Cohort } from '../models/Cohort.js';
import { CohortTransfer } from '../models/CohortTransfer.js';
import { Payment } from '../models/Payments.js';
import { User } from '../models/User.js';
import { checkCohortCapacity } from '../services/registrationAvailability.js';
import { logAction } from '../utils/auditLogger.js';

class TransferError extends Error {
    constructor(public status: number, message: string) { super(message); }
}

const validId = (value: unknown): value is string => typeof value === 'string' && /^[a-f\d]{24}$/i.test(value);

async function prepareTransfer(source: unknown, destination: unknown, session: ClientSession | null = null) {
    if (!validId(source) || !validId(destination) || source.toLowerCase() === destination.toLowerCase()) {
        throw new TransferError(400, 'Select two different cohorts.');
    }
    const from = await Cohort.findById(source).session(session);
    const to = await Cohort.findById(destination).session(session);
    if (!from || !to) throw new TransferError(404, 'One of the cohorts no longer exists.');
    if (to.status === 'completed') throw new TransferError(409, 'The destination must be active or upcoming.');
    const applications = await Application.find({ cohortId: source, status: { $in: ['active', 'completed', 'placement_ready'] } })
        .select('userId status paymentId lastCohortTransferId').sort({ _id: 1 }).session(session).lean();
    const userIds = applications.map(app => app.userId);
    const participants = await User.find({ _id: { $in: userIds }, role: 'participant' }).select('_id').session(session).lean();
    const participantIds = new Set(participants.map(user => String(user._id)));
    // Existing dashboard endpoints resolve one application per user. Avoid moving an
    // ambiguous record when another application could be selected instead.
    const counts = await Application.aggregate<{ _id: Types.ObjectId; count: number }>([
        { $match: { userId: { $in: userIds } } }, { $group: { _id: '$userId', count: { $sum: 1 } } },
    ]).session(session);
    const singleApplication = new Set(counts.filter(row => row.count === 1).map(row => String(row._id)));
    const eligible = applications.filter(app => participantIds.has(String(app.userId)) && singleApplication.has(String(app.userId)));
    const capacity = await checkCohortCapacity(destination, undefined, session);
    const preview = {
        sourceName: from.name, destinationName: to.name, eligible: eligible.length,
        skipped: applications.length - eligible.length, occupied: capacity.count, capacity: capacity.cap,
        fits: capacity.count + eligible.length <= capacity.cap,
    };
    const fingerprint = createHash('sha256').update(JSON.stringify([
        source, destination, eligible.map(app => [String(app._id), app.status, String(app.lastCohortTransferId ?? '')]), preview,
    ])).digest('hex');
    return { eligible, preview: { ...preview, fingerprint } };
}

function respondError(res: Response, error: unknown) {
    if (error instanceof TransferError) return res.status(error.status).json({ message: error.message });
    console.error('Cohort transfer failed:', error);
    return res.status(500).json({ message: 'The transfer could not be completed. Refresh the preview and try again.' });
}

export async function previewCohortTransfer(req: Request, res: Response) {
    try {
        const { preview } = await prepareTransfer(req.body.sourceCohortId, req.body.destinationCohortId);
        return res.json(preview);
    } catch (error) { return respondError(res, error); }
}

export async function executeCohortTransfer(req: Request, res: Response) {
    const session = await mongoose.startSession();
    try {
        const { sourceCohortId, destinationCohortId, fingerprint } = req.body;
        let result: { id: string; moved: number; skipped: number } | undefined;
        await session.withTransaction(async () => {
            if (!validId(destinationCohortId)) throw new TransferError(400, 'Select a destination cohort.');
            // Serialize with checkout reservations using the existing cohort revision.
            await Cohort.updateOne({ _id: destinationCohortId }, { $inc: { checkoutRevision: 1 } }, { session });
            const { eligible, preview } = await prepareTransfer(sourceCohortId, destinationCohortId, session);
            if (fingerprint !== preview.fingerprint) throw new TransferError(409, 'The cohort changed. Review a fresh preview before transferring.');
            if (!eligible.length) throw new TransferError(409, 'There are no eligible participants to transfer.');
            if (!preview.fits) throw new TransferError(409, 'The destination has insufficient capacity. Increase its capacity before transferring.');
            const batch = new CohortTransfer({
                sourceCohortId, destinationCohortId, performedBy: req.user!.id,
                entries: eligible.map(app => ({ applicationId: app._id, previousStatus: app.status, previousTransferId: app.lastCohortTransferId })),
            });
            await batch.save({ session });
            // Legacy payments may derive their cohort from the application. Retain
            // that original attribution before changing the application membership.
            await Payment.updateMany({
                cohortId: null, 'bankTransfer.cohortId': null,
                $or: [
                    { applicationId: { $in: eligible.map(app => app._id) } },
                    { _id: { $in: eligible.flatMap(app => app.paymentId ? [app.paymentId] : []) } },
                ],
            }, { $set: { cohortId: new Types.ObjectId(sourceCohortId) } }, { session });
            const updated = await Application.bulkWrite(eligible.map(app => ({ updateOne: {
                filter: { _id: app._id, cohortId: sourceCohortId, status: app.status },
                update: { $set: { cohortId: new Types.ObjectId(destinationCohortId), status: 'active' as const, lastCohortTransferId: batch._id } },
            } })), { session });
            if (updated.matchedCount !== eligible.length) throw new TransferError(409, 'Participant records changed. Review a fresh preview.');
            result = { id: String(batch._id), moved: eligible.length, skipped: preview.skipped };
        });
        if (!result) throw new Error('Transfer transaction did not return a result.');
        await logAction(req, 'COHORT_TRANSFER', `Transferred ${result.moved} participants from ${sourceCohortId} to ${destinationCohortId}.`, { targetId: result.id, targetType: 'CohortTransfer' });
        return res.json(result);
    } catch (error) { return respondError(res, error); }
    finally { await session.endSession(); }
}

export async function listCohortTransfers(_req: Request, res: Response) {
    try {
        const batches = await CohortTransfer.find().sort({ createdAt: -1 }).limit(10)
            .populate('sourceCohortId', 'name').populate('destinationCohortId', 'name').lean();
        return res.json(batches.map(({ entries, ...batch }) => ({ ...batch, count: entries.length })));
    } catch (error) { return respondError(res, error); }
}

export async function reverseCohortTransfer(req: Request, res: Response) {
    const session = await mongoose.startSession();
    try {
        const id = req.params.id;
        if (!validId(id)) throw new TransferError(400, 'Invalid transfer ID.');
        let moved = 0;
        await session.withTransaction(async () => {
            const batch = await CohortTransfer.findById(id).session(session);
            if (!batch) throw new TransferError(404, 'Transfer not found.');
            if (batch.reversedAt) throw new TransferError(409, 'This transfer was already reversed.');
            const source = await Cohort.findOneAndUpdate({ _id: batch.sourceCohortId }, { $inc: { checkoutRevision: 1 } }, { session }).session(session);
            if (!source) throw new TransferError(409, 'The original cohort no longer exists.');
            const capacity = await checkCohortCapacity(batch.sourceCohortId, undefined, session);
            if (capacity.count + batch.entries.length > capacity.cap) throw new TransferError(409, 'The original cohort has insufficient capacity to restore this transfer.');
            const updated = await Application.bulkWrite(batch.entries.map(entry => ({ updateOne: {
                filter: { _id: entry.applicationId, cohortId: batch.destinationCohortId, status: 'active', lastCohortTransferId: batch._id },
                update: entry.previousTransferId
                    ? { $set: { cohortId: batch.sourceCohortId, status: entry.previousStatus, lastCohortTransferId: entry.previousTransferId } }
                    : { $set: { cohortId: batch.sourceCohortId, status: entry.previousStatus }, $unset: { lastCohortTransferId: '' } },
            } })), { session });
            if (updated.matchedCount !== batch.entries.length) throw new TransferError(409, 'Some participant records have changed. Review them before reversing.');
            batch.reversedAt = new Date();
            batch.reversedBy = new Types.ObjectId(req.user!.id);
            await batch.save({ session });
            moved = batch.entries.length;
        });
        await logAction(req, 'COHORT_TRANSFER_REVERSED', `Reversed transfer ${id} for ${moved} participants.`, { targetId: id, targetType: 'CohortTransfer' });
        return res.json({ moved });
    } catch (error) { return respondError(res, error); }
    finally { await session.endSession(); }
}
