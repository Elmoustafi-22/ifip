import { Schema, model, Types } from 'mongoose';

interface INotice {
    sessionId: Types.ObjectId;
    userId: Types.ObjectId;
    revision: string;
    kind: 'update' | 'cancellation';
    status: 'pending' | 'sending' | 'queued' | 'failed';
}
const schema = new Schema<INotice>({
    sessionId: { type: Schema.Types.ObjectId, required: true },
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    revision: { type: String, required: true },
    kind: { type: String, enum: ['update', 'cancellation'], required: true },
    status: { type: String, enum: ['pending', 'sending', 'queued', 'failed'], default: 'pending' },
}, { timestamps: true });
schema.index({ sessionId: 1, userId: 1, revision: 1, kind: 1 }, { unique: true });
export const SessionInvitationNotice = model<INotice>('SessionInvitationNotice', schema);
