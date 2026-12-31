import { Schema, model, Types } from 'mongoose';

interface ISessionInvitation {
    sessionId: Types.ObjectId;
    cohortId: Types.ObjectId;
    userId: Types.ObjectId;
    status: 'pending' | 'sending' | 'queued' | 'failed';
    attempts: number;
    queuedAt?: Date;
}

const schema = new Schema<ISessionInvitation>({
    sessionId: { type: Schema.Types.ObjectId, ref: 'ProgrammeSession', required: true },
    cohortId: { type: Schema.Types.ObjectId, ref: 'Cohort', required: true },
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    status: { type: String, enum: ['pending', 'sending', 'queued', 'failed'], default: 'pending' },
    attempts: { type: Number, default: 0 },
    queuedAt: Date,
}, { timestamps: true });
schema.index({ sessionId: 1, userId: 1 }, { unique: true });
export const SessionInvitation = model<ISessionInvitation>('SessionInvitation', schema);
