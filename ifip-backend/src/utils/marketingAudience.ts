import { Applicant } from '../models/Applicants.js';
import { User } from '../models/User.js';

export async function getRegisteredMarketingEmails(emails: string[]): Promise<Set<string>> {
    if (!emails.length) return new Set();
    const normalized = [...new Set(emails.map((email) => email.trim().toLowerCase()))];
    const [applicants, users] = await Promise.all([
        Applicant.find({ email: { $in: normalized } }).select('email').lean(),
        User.find({ email: { $in: normalized }, role: { $in: ['applicant', 'participant'] } }).select('email').lean(),
    ]);
    return new Set([...applicants, ...users].map((record: any) => String(record.email).trim().toLowerCase()));
}
