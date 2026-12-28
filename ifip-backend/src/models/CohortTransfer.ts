import { Schema, model, Types } from 'mongoose';
import type { ApplicationStatus } from './Application.js';

interface TransferEntry {
    applicationId: Types.ObjectId;
    previousStatus: ApplicationStatus;
    previousTransferId?: Types.ObjectId;
}

interface ICohortTransfer {
    sourceCohortId: Types.ObjectId;
    destinationCohortId: Types.ObjectId;
    performedBy: Types.ObjectId;
    entries: TransferEntry[];
    createdAt: Date;
    reversedAt?: Date;
    reversedBy?: Types.ObjectId;
}

const entrySchema = new Schema<TransferEntry>({
    applicationId: { type: Schema.Types.ObjectId, ref: 'Application', required: true },
    previousStatus: { type: String, required: true },
    previousTransferId: { type: Schema.Types.ObjectId, ref: 'CohortTransfer' },
}, { _id: false });

const transferSchema = new Schema<ICohortTransfer>({
    sourceCohortId: { type: Schema.Types.ObjectId, ref: 'Cohort', required: true },
    destinationCohortId: { type: Schema.Types.ObjectId, ref: 'Cohort', required: true },
    performedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    entries: { type: [entrySchema], required: true },
    reversedAt: Date,
    reversedBy: { type: Schema.Types.ObjectId, ref: 'User' },
}, { timestamps: { createdAt: true, updatedAt: false } });

export const CohortTransfer = model<ICohortTransfer>('CohortTransfer', transferSchema);
