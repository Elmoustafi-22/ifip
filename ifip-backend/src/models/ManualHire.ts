import { Schema, model, Types, Document } from 'mongoose';

export interface IManualHire extends Document {
    userId: Types.ObjectId;
    jobOpeningId: Types.ObjectId;
    recordedBy: Types.ObjectId;
    createdAt: Date;
    updatedAt: Date;
}

const manualHireSchema = new Schema<IManualHire>({
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    jobOpeningId: { type: Schema.Types.ObjectId, ref: 'JobOpening', required: true },
    recordedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
}, { timestamps: true });

manualHireSchema.index({ userId: 1, jobOpeningId: 1 }, { unique: true });
manualHireSchema.index({ jobOpeningId: 1, createdAt: -1 });

export const ManualHire = model<IManualHire>('ManualHire', manualHireSchema);
