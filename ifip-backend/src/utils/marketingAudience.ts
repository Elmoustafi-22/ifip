import { Application } from '../models/Application.js';
import { User } from '../models/User.js';

const paidLearnerApplicationStatuses = ['payment_confirmed', 'active', 'completed', 'placement_ready'] as const;

export function collectPaidLearnerEmails(
    users: Array<{ _id: unknown; email: string; role: string }>,
    paidApplicationUserIds: Iterable<unknown>,
): Set<string> {
    const paidUserIds = new Set([...paidApplicationUserIds].map(String));
    return new Set(users
        .filter((user) => user.role === 'participant' || paidUserIds.has(String(user._id)))
        .map((user) => user.email.trim().toLowerCase()));
}

export async function getPaidFullLearnerEmails(emails: string[]): Promise<Set<string>> {
    const normalized = [...new Set(emails.map((email) => email.trim().toLowerCase()))];
    if (!normalized.length) return new Set();
    const users = await User.find({ email: { $in: normalized } }).select('_id email role').lean();
    if (!users.length) return new Set();
    const paidApplications = await Application.find({
        userId: { $in: users.map((user) => user._id) },
        status: { $in: paidLearnerApplicationStatuses },
    }).select('userId').lean();
    return collectPaidLearnerEmails(users, paidApplications.map((application) => application.userId));
}
