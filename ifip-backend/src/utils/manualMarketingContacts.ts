export interface ManualMarketingContactInput {
    email: string;
    name?: string;
}

export function normalizeManualMarketingContacts(value: unknown): ManualMarketingContactInput[] {
    if (value === undefined) return [];
    if (!Array.isArray(value) || value.length > 100) throw new Error('Add up to 100 manual contacts at a time.');
    const seen = new Set<string>();
    return value.map((item) => {
        if (!item || typeof item !== 'object') throw new Error('Enter a valid email address for each manual contact.');
        const raw = item as Record<string, unknown>;
        const email = typeof raw.email === 'string' ? raw.email.trim().toLowerCase() : '';
        const name = typeof raw.name === 'string' ? raw.name.trim() : '';
        if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || name.length > 200) {
            throw new Error('Enter a valid email address and a name up to 200 characters for each manual contact.');
        }
        if (seen.has(email)) throw new Error('The manual contact list contains duplicate email addresses.');
        seen.add(email);
        return { email, ...(name ? { name } : {}) };
    });
}
