import { Schema, model, Document, Types } from 'mongoose';
import bcrypt from 'bcryptjs';

export type UserRole = 'applicant' | 'participant' | 'admin' | 'superadmin' | 'partner';

export interface IUser extends Document {
    email: string;
    passwordHash?: string; // absent until set post-payment
    role: UserRole;
    emailVerified: boolean;
    fullName?: string;
    phone?: string;
    dob?: Date;
    gender?: string;
    country?: string;
    timezone?: string;
    stateCity?: string;
    title?: string;
    avatarUrl?: string;
    mfaEnabled: boolean;
    mfaSecret?: string;
    adminMfaStep?: number;
    adminMfaChallenge?: {
        id: string;
        phase: 'login' | 'email' | 'setup';
        expiresAt: Date;
        attempts: number;
        emailDigest?: string;
        setupSecret?: string;
    };
    lastLoginAt?: Date;
    orgId?: Types.ObjectId; // links partner user to their PartnerOrganization
    emailNotificationsEnabled?: boolean;
    comparePassword(candidate: string): Promise<boolean>;
}

const userSchema = new Schema<IUser>(
    {
        email: { type: String, required: true, unique: true, lowercase: true, trim: true },
        passwordHash: { type: String },
        role: { type: String, enum: ['applicant', 'participant', 'admin', 'superadmin', 'partner'], default: 'applicant' },
        emailVerified: { type: Boolean, default: true },
        fullName: { type: String },
        phone: { type: String },
        dob: { type: Date },
        gender: { type: String },
        country: { type: String },
        timezone: { type: String },
        stateCity: { type: String },
        title: { type: String },
        avatarUrl: { type: String },
        mfaEnabled: { type: Boolean, default: false },
        mfaSecret: { type: String, select: false },
        adminMfaStep: { type: Number, select: false },
        adminMfaChallenge: {
            type: new Schema({
                id: String,
                phase: String,
                expiresAt: Date,
                attempts: Number,
                emailDigest: String,
                setupSecret: String,
            }, { _id: false }),
            select: false,
        },
        lastLoginAt: { type: Date },
        orgId: { type: Schema.Types.ObjectId, ref: 'PartnerOrganization' },
        emailNotificationsEnabled: { type: Boolean, default: true },
    },
    { timestamps: true }
);

userSchema.methods.comparePassword = function (this: IUser, candidate: string) {
    if (!this.passwordHash) return Promise.resolve(false);
    return bcrypt.compare(candidate, this.passwordHash);
};

export const User = model<IUser>('User', userSchema);
