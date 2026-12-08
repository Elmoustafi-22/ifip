import type { Request, Response } from 'express';
import { Types } from 'mongoose';
import { MarketingSubscriber } from '../models/MarketingSubscriber.js';
import { MarketingCampaign } from '../models/MarketingCampaign.js';
import { parseMarketingContactsCsv } from '../utils/marketingContactsCsv.js';
import { logAction } from '../utils/auditLogger.js';
import { getPaidFullLearnerEmails } from '../utils/marketingAudience.js';

export async function previewMarketingContacts(req: Request, res: Response) {
    if (!req.file?.buffer?.length) { res.status(400).json({ message: 'Choose a CSV file to preview.' }); return; }
    let parsed: ReturnType<typeof parseMarketingContactsCsv>;
    try { parsed = parseMarketingContactsCsv(req.file.buffer.toString('utf8').replace(/^\uFEFF/, '')); }
    catch (error) { res.status(400).json({ message: error instanceof Error ? error.message : 'Unable to read this CSV.' }); return; }
    const existing = await MarketingSubscriber.find({ email: { $in: parsed.contacts.map((contact) => contact.email) } }).select('email status campaignOnlyFor').lean();
    const existingByEmail = new Map(existing.map((contact) => [contact.email, contact]));
    let alreadySubscribed = 0;
    let suppressed = 0;
    for (const contact of parsed.contacts) {
        const prior = existingByEmail.get(contact.email);
        if (prior?.status === 'subscribed' && !prior.campaignOnlyFor?.length) alreadySubscribed += 1;
        else if (prior?.status === 'declined' || prior?.status === 'unsubscribed') suppressed += 1;
    }
    const importable = parsed.contacts.length - alreadySubscribed - suppressed;
    res.json({
        valid: parsed.contacts.length, importable, alreadySubscribed, suppressed,
        invalid: parsed.issues.length, duplicates: parsed.duplicates, invalidRows: parsed.issues.slice(0, 20),
    });
}

export async function listMarketingContacts(req: Request, res: Response) {
    const offsetRaw = Number.parseInt(String(req.query.offset ?? '0'), 10);
    const limitRaw = Number.parseInt(String(req.query.limit ?? '50'), 10);
    const offset = Number.isFinite(offsetRaw) ? Math.max(0, offsetRaw) : 0;
    const pageLimits = [10, 25, 50, 100];
    const limit = Number.isFinite(limitRaw) && pageLimits.includes(limitRaw) ? limitRaw : 50;
    const search = typeof req.query.search === 'string' ? req.query.search.trim().slice(0, 120) : '';
    const status = typeof req.query.status === 'string' ? req.query.status : '';
    if (status && !['unknown', 'subscribed', 'declined', 'unsubscribed'].includes(status)) { res.status(400).json({ message: 'Unsupported contact status.' }); return; }
    const sortableFields = ['email', 'name', 'status', 'changedAt', 'consentImportedAt'];
    const sortBy = typeof req.query.sortBy === 'string' && sortableFields.includes(req.query.sortBy) ? req.query.sortBy : 'email';
    const sortDirection = req.query.sortDirection === 'desc' ? -1 : 1;
    const escapedSearch = search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const campaignId = typeof req.query.campaignId === 'string' && Types.ObjectId.isValid(req.query.campaignId) ? req.query.campaignId : '';
    const query: Record<string, unknown> = {
        $and: [
            campaignId
                ? { $or: [{ campaignOnlyFor: { $exists: false } }, { campaignOnlyFor: new Types.ObjectId(campaignId) }] }
                : { campaignOnlyFor: { $exists: false } },
            ...(escapedSearch ? [{ $or: [{ email: new RegExp(escapedSearch, 'i') }, { name: new RegExp(escapedSearch, 'i') }] }] : []),
        ],
    };
    if (status) query.status = status;
    const [contacts, total] = await Promise.all([
        MarketingSubscriber.find(query).select('email name status source consentImportedAt changedAt').sort({ [sortBy]: sortDirection, _id: 1 }).skip(offset).limit(limit).lean(),
        MarketingSubscriber.countDocuments(query),
    ]);
    if (req.query.includeRegistrationStatus !== 'true') { res.json({ contacts, total, offset, limit }); return; }
    const paidFullLearnerEmails = await getPaidFullLearnerEmails(contacts.map((contact) => contact.email));
    res.json({ contacts: contacts.map((contact) => ({ ...contact, isFullLearner: paidFullLearnerEmails.has(contact.email.trim().toLowerCase()) })), total, offset, limit });
}

export async function removeMarketingContact(req: Request, res: Response) {
    const contactId = String(req.params.id);
    if (!Types.ObjectId.isValid(contactId)) { res.status(400).json({ message: 'Invalid contact ID.' }); return; }
    const contact = await MarketingSubscriber.findByIdAndUpdate(
        contactId,
        { $set: { status: 'unsubscribed', source: 'unsubscribe', changedAt: new Date() } },
        { returnDocument: 'after' },
    );
    if (!contact) { res.status(404).json({ message: 'Contact not found.' }); return; }
    await MarketingCampaign.updateMany(
        { 'recipients.subscriberId': contact._id, 'recipients.status': 'pending' },
        { $set: { 'recipients.$[recipient].status': 'skipped', 'recipients.$[recipient].updatedAt': new Date() } },
        { arrayFilters: [{ 'recipient.subscriberId': contact._id, 'recipient.status': 'pending' }] },
    );
    void logAction(req, 'MARKETING_CONTACT_REMOVED', `Removed marketing contact from active audience (${contact._id})`, { targetType: 'MarketingSubscriber', targetId: String(contact._id) });
    res.json({ message: 'Contact removed from the active marketing audience and suppressed from future campaigns.' });
}

export async function importMarketingContacts(req: Request, res: Response) {
    if (req.body?.attested !== 'true') { res.status(400).json({ message: 'Confirm that these contacts agreed to receive marketing emails about NextIF and IFIP.' }); return; }
    const evidence = typeof req.body?.evidence === 'string' ? req.body.evidence.trim() : '';
    if (!evidence || evidence.length > 500) { res.status(400).json({ message: 'Describe where this legacy consent record came from (500 characters or fewer).' }); return; }
    if (!req.file?.buffer?.length) { res.status(400).json({ message: 'Choose a CSV file to import.' }); return; }

    let parsed: ReturnType<typeof parseMarketingContactsCsv>;
    try { parsed = parseMarketingContactsCsv(req.file.buffer.toString('utf8').replace(/^\uFEFF/, '')); }
    catch (error) { res.status(400).json({ message: error instanceof Error ? error.message : 'Unable to read this CSV.' }); return; }
    if (!parsed.contacts.length) { res.status(400).json({ message: 'The CSV has no valid email addresses to import.' }); return; }

    const importedAt = new Date();
    const emails = parsed.contacts.map((contact) => contact.email);
    const existing = await MarketingSubscriber.find({ email: { $in: emails } }).select('email name status campaignOnlyFor').lean();
    const existingByEmail = new Map(existing.map((contact) => [contact.email, contact]));
    const newContacts = parsed.contacts.filter((contact) => !existingByEmail.has(contact.email));
    const unknownContacts = parsed.contacts.filter((contact) => existingByEmail.get(contact.email)?.status === 'unknown');
    const scopedSubscribed = parsed.contacts.filter((contact) => existingByEmail.get(contact.email)?.status === 'subscribed' && existingByEmail.get(contact.email)?.campaignOnlyFor?.length);
    const nameOps = parsed.contacts.filter((contact) => contact.name && existingByEmail.get(contact.email)?.status === 'subscribed' && !existingByEmail.get(contact.email)?.campaignOnlyFor?.length && !existingByEmail.get(contact.email)?.name);

    if (newContacts.length) {
        try {
            await MarketingSubscriber.insertMany(newContacts.map((contact) => ({
                email: contact.email,
                ...(contact.name ? { name: contact.name } : {}),
                status: 'subscribed', source: 'legacy_import', consentSource: 'legacy_import',
                consentDate: undefined, consentEvidence: evidence, consentImportedAt: importedAt,
                consentImportedBy: new Types.ObjectId(req.user!.id), changedAt: importedAt,
            })), { ordered: false });
        } catch (error) {
            if ((error as { code?: number }).code !== 11000 && !(error as { writeErrors?: unknown[] }).writeErrors) throw error;
        }
    }

    if (unknownContacts.length) {
        await MarketingSubscriber.bulkWrite(unknownContacts.map((contact) => ({
            updateOne: {
                filter: { email: contact.email, status: 'unknown' },
                update: { $set: {
                    ...(contact.name ? { name: contact.name } : {}), status: 'subscribed', source: 'legacy_import', consentSource: 'legacy_import',
                    consentEvidence: evidence, consentImportedAt: importedAt, consentImportedBy: new Types.ObjectId(req.user!.id), changedAt: importedAt,
                } },
            },
        })), { ordered: false });
    }
    if (scopedSubscribed.length) {
        await MarketingSubscriber.bulkWrite(scopedSubscribed.map((contact) => ({
            updateOne: {
                filter: { email: contact.email, status: 'subscribed', campaignOnlyFor: { $exists: true } },
                update: { $set: { ...(contact.name ? { name: contact.name } : {}), source: 'legacy_import', consentSource: 'legacy_import', consentEvidence: evidence, consentImportedAt: importedAt, consentImportedBy: new Types.ObjectId(req.user!.id), changedAt: importedAt }, $unset: { campaignOnlyFor: 1 } },
            },
        })), { ordered: false });
    }
    if (nameOps.length) {
        await MarketingSubscriber.bulkWrite(nameOps.map((contact) => ({
            updateOne: {
                filter: { email: contact.email, status: 'subscribed', name: { $in: ['', null] } },
                update: { $set: { name: contact.name } },
            },
        })), { ordered: false });
    }

    const results = await MarketingSubscriber.find({ email: { $in: emails } }).select('email status').lean();
    const finalByEmail = new Map(results.map((contact) => [contact.email, contact.status]));
    const initialGlobalSubscribed = new Set(existing.filter((contact) => contact.status === 'subscribed' && !contact.campaignOnlyFor?.length).map((contact) => contact.email));
    let imported = 0;
    let alreadySubscribed = 0;
    let suppressed = 0;
    for (const contact of parsed.contacts) {
        const after = finalByEmail.get(contact.email);
        if (after === 'subscribed' && initialGlobalSubscribed.has(contact.email)) alreadySubscribed += 1;
        else if (after === 'subscribed') imported += 1;
        else suppressed += 1;
    }
    void logAction(req, 'MARKETING_CONTACTS_IMPORTED', `Imported legacy marketing contacts: ${imported} added, ${alreadySubscribed} already subscribed, ${suppressed} suppressed, ${parsed.issues.length} invalid, ${parsed.duplicates} duplicates`, { targetType: 'MarketingSubscriber' });
    res.status(200).json({
        imported, alreadySubscribed, suppressed,
        invalid: parsed.issues.length, duplicates: parsed.duplicates,
        eligible: imported + alreadySubscribed,
        invalidRows: parsed.issues.slice(0, 20),
        consentDate: null,
        message: `${imported} added as legacy-consented; ${alreadySubscribed} already subscribed; ${suppressed} existing declines/unsubscribes preserved. No original consent date was recorded.`,
    });
}
