import assert from 'node:assert/strict';
import test from 'node:test';
import { downloadMarketingCampaignEmailAttachments, inspectMarketingCampaignUpload, validateMarketingCampaignAttachments } from '../src/utils/marketingCampaignAttachments.js';
import { renderMarketingCampaignEmail } from '../src/services/marketingCampaigns.js';
import { normalizeManualMarketingContacts } from '../src/utils/manualMarketingContacts.js';
import { collectPaidLearnerEmails } from '../src/utils/marketingAudience.js';

const file = (filename: string, mimetype: string, bytes: number[]) => ({ originalname: filename, mimetype, buffer: Uint8Array.from(bytes), size: bytes.length });

test('accepts supported flyer, PDF, and DOCX signatures', () => {
    assert.equal(inspectMarketingCampaignUpload(file('flyer.png', 'image/png', [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])).resourceType, 'image');
    assert.equal(inspectMarketingCampaignUpload(file('brief.pdf', 'application/pdf', [0x25, 0x50, 0x44, 0x46, 0x2d])).resourceType, 'image');
    assert.equal(inspectMarketingCampaignUpload(file('brief.docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', [0x50, 0x4b, 0x03, 0x04])).resourceType, 'raw');
});

test('rejects unsupported extensions, mismatched MIME types, and forged file signatures', () => {
    assert.throws(() => inspectMarketingCampaignUpload(file('script.svg', 'image/svg+xml', [0x3c, 0x73, 0x76, 0x67])));
    assert.throws(() => inspectMarketingCampaignUpload(file('flyer.png', 'application/pdf', [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])));
    assert.throws(() => inspectMarketingCampaignUpload(file('fake.pdf', 'application/pdf', [0x3c, 0x68, 0x74, 0x6d, 0x6c])));
});

test('rejects empty or oversized uploads and strips path components from names', () => {
    assert.throws(() => inspectMarketingCampaignUpload(file('empty.png', 'image/png', [])));
    assert.throws(() => inspectMarketingCampaignUpload({ ...file('large.pdf', 'application/pdf', [0x25, 0x50, 0x44, 0x46, 0x2d]), size: 5 * 1024 * 1024 + 1 }), /5 MB/);
    assert.equal(inspectMarketingCampaignUpload(file('C:\\temp\\flyer.png', 'image/png', [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])).filename, 'flyer.png');
});

test('rejects campaign attachment sets above the 5 MB combined cap', () => {
    const attachment = { publicId: 'ifipp/marketing-campaigns/flyer', url: 'https://res.cloudinary.com/example/image/upload/v1/ifipp/marketing-campaigns/flyer.png', filename: 'flyer.png', contentType: 'image/png', resourceType: 'image' as const, size: 3 * 1024 * 1024 };
    assert.throws(() => validateMarketingCampaignAttachments([attachment, { ...attachment, publicId: `${attachment.publicId}-2`, size: 3 * 1024 * 1024 }], 'example'), /5 MB/);
});

test('validates campaign metadata, Cloudinary origin, allowed folder, count, and aggregate size', () => {
    const attachment = {
        publicId: 'ifipp/marketing-campaigns/flyer',
        url: 'https://res.cloudinary.com/example/image/upload/v1/ifipp/marketing-campaigns/flyer.pdf',
        filename: 'flyer.pdf', contentType: 'application/pdf', resourceType: 'image' as const, size: 1024,
    };
    assert.deepEqual(validateMarketingCampaignAttachments([attachment], 'example'), [attachment]);
    assert.throws(() => validateMarketingCampaignAttachments([{ ...attachment, url: 'https://attacker.invalid/example/ifipp/marketing-campaigns/flyer.pdf' }], 'example'));
    assert.throws(() => validateMarketingCampaignAttachments([{ ...attachment, url: 'http://res.cloudinary.com/example/raw/upload/ifipp/marketing-campaigns/flyer.pdf' }], 'example'));
    assert.throws(() => validateMarketingCampaignAttachments([{ ...attachment, url: 'https://res.cloudinary.com/example/raw/upload/v1/ifipp/marketing-campaigns/flyer.pdf' }], 'example'));
    assert.throws(() => validateMarketingCampaignAttachments([{ ...attachment, url: 'https://res.cloudinary.com/another/raw/upload/ifipp/marketing-campaigns/flyer.pdf' }], 'example'));
    assert.throws(() => validateMarketingCampaignAttachments(Array.from({ length: 11 }, (_, index) => ({ ...attachment, publicId: `${attachment.publicId}-${index}` })), 'example'));
    assert.throws(() => validateMarketingCampaignAttachments([{ ...attachment, filename: 'flyer.jpg' }], 'example'));
});

test('renders flyer images and document links in the campaign email preview', () => {
    const html = renderMarketingCampaignEmail('Programme update', 'Please see the files.', 'there', 'https://ifip.invalid/unsubscribe', [
        { publicId: 'ifipp/marketing-campaigns/flyer', url: 'https://res.cloudinary.com/example/image/upload/v1/ifipp/marketing-campaigns/flyer.png', filename: 'flyer.png', contentType: 'image/png', resourceType: 'image', size: 10 },
        { publicId: 'ifipp/marketing-campaigns/guide', url: 'https://res.cloudinary.com/example/image/upload/v1/ifipp/marketing-campaigns/guide.pdf', filename: 'guide.pdf', contentType: 'application/pdf', resourceType: 'image', size: 10 },
        { publicId: 'ifipp/marketing-campaigns/agenda', url: 'https://res.cloudinary.com/example/raw/upload/v1/ifipp/marketing-campaigns/agenda.docx', filename: 'agenda.docx', contentType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', resourceType: 'raw', size: 10 },
    ]);
    assert.match(html, /<img src="https:\/\/res\.cloudinary\.com\/example\/image\/upload/);
    assert.match(html, /alt="flyer\.png"/);
    assert.match(html, /href="https:\/\/res\.cloudinary\.com\/example\/image\/upload[^\"]*guide\.pdf"[^>]*>guide\.pdf/);
    assert.match(html, /href="https:\/\/res\.cloudinary\.com\/example\/raw\/upload[^\"]*agenda\.docx"[^>]*>agenda\.docx/);
});

test('preserves rich message formatting while removing unsafe markup and attributes', () => {
    const html = renderMarketingCampaignEmail('Update', '<h2>Important</h2><p><strong>Bold</strong> and <em>clear</em><img src=x onerror="alert(1)"></p><script>alert(2)</script>', '', '', []);
    assert.match(html, /<h2 style=/);
    assert.match(html, /<strong>Bold<\/strong>/);
    assert.match(html, /<em>clear<\/em>/);
    assert.doesNotMatch(html, /src=x|onerror|<script|alert\(2\)/);
});

test('places flyer images at their message markers and leaves unplaced flyers at the end', () => {
    const placed = { publicId: 'ifipp/marketing-campaigns/placed', url: 'https://res.cloudinary.com/example/image/upload/v1/ifipp/marketing-campaigns/placed.png', filename: 'placed.png', contentType: 'image/png', resourceType: 'image' as const, size: 10 };
    const unplaced = { ...placed, publicId: 'ifipp/marketing-campaigns/unplaced', url: 'https://res.cloudinary.com/example/image/upload/v1/ifipp/marketing-campaigns/unplaced.png', filename: 'unplaced.png' };
    const html = renderMarketingCampaignEmail('Update', `Before\n\n{{flyer:${placed.publicId}}}\n\nAfter <script>`, '', '', [placed, unplaced]);
    const beforeIndex = html.indexOf('Before');
    const placedIndex = html.indexOf(`src="${placed.url}"`);
    const afterIndex = html.indexOf('After ');
    const unplacedIndex = html.indexOf(`src="${unplaced.url}"`);
    assert.ok(beforeIndex < placedIndex && placedIndex < afterIndex);
    assert.ok(afterIndex < unplacedIndex);
    assert.equal(html.match(new RegExp(placed.url, 'g'))?.length, 1);
});

test('renders editor-embedded flyer images at the saved cursor position', () => {
    const flyer = { publicId: 'ifipp/marketing-campaigns/inline', url: 'https://res.cloudinary.com/example/image/upload/v1/ifipp/marketing-campaigns/inline.webp', filename: 'inline.webp', contentType: 'image/webp', resourceType: 'image' as const, size: 10 };
    const html = renderMarketingCampaignEmail('Update', `<p>Before</p><img src="${flyer.url}" alt="${flyer.filename}" data-campaign-flyer="${flyer.publicId}"><p>After</p>`, '', '', [flyer]);
    const before = html.indexOf('Before');
    const placed = html.indexOf(`src="${flyer.url}"`);
    const after = html.indexOf('After');
    assert.ok(before < placed && placed < after);
    assert.equal(html.match(new RegExp(flyer.url, 'g'))?.length, 1);
});

test('keeps safe campaign links clickable in the email and rejects unsafe schemes', () => {
    const html = renderMarketingCampaignEmail('Links', '<p><a href="https://ifip.example/path?a=1&amp;b=2">Programme details</a> <a href="javascript:alert(1)">Bad link</a></p>', '', '', []);
    assert.match(html, /<a href="https:\/\/ifip\.example\/path\?a=1&amp;b=2"[^>]*>Programme details<\/a>/);
    assert.doesNotMatch(html, /href="javascript:/);
});

test('marks manual campaign test copies and keeps them out of the opted-in footer flow', () => {
    const html = renderMarketingCampaignEmail('Programme update', 'Please review this.', 'Sam', '', [], 'sam@example.com');
    assert.match(html, /CAMPAIGN TEST/);
    assert.match(html, /Sent to sam@example\.com/);
    assert.match(html, /one-off campaign test/);
    assert.doesNotMatch(html, /Unsubscribe from marketing emails/);
});

test('normalizes manually entered consented contacts and rejects invalid or duplicate addresses', () => {
    assert.deepEqual(normalizeManualMarketingContacts([{ email: ' Person@Example.com ', name: ' Sam ' }]), [{ email: 'person@example.com', name: 'Sam' }]);
    assert.throws(() => normalizeManualMarketingContacts([{ email: 'not-an-email' }]));
    assert.throws(() => normalizeManualMarketingContacts([{ email: 'Person@example.com' }, { email: 'person@example.com' }]));
    assert.throws(() => normalizeManualMarketingContacts(Array.from({ length: 101 }, (_, index) => ({ email: `p${index}@example.com` }))));
});

test('only excludes paid full learners, not people still at the application stage', () => {
    const emails = collectPaidLearnerEmails([
        { _id: 'user-applicant', email: 'applicant@example.com', role: 'applicant' },
        { _id: 'user-paid', email: 'paid@example.com', role: 'applicant' },
        { _id: 'user-learner', email: 'learner@example.com', role: 'participant' },
        { _id: 'user-withdrawn', email: 'withdrawn@example.com', role: 'applicant' },
    ], ['user-paid']);
    assert.deepEqual([...emails].sort(), ['learner@example.com', 'paid@example.com']);
    assert.equal(emails.has('applicant@example.com'), false);
    assert.equal(emails.has('withdrawn@example.com'), false);
});

test('downloads Cloudinary assets into Outbox attachment bytes once per batch', async () => {
    const attachment = {
        publicId: 'ifipp/marketing-campaigns/flyer',
        url: 'https://res.cloudinary.com/example/image/upload/v1/ifipp/marketing-campaigns/guide.pdf',
        filename: 'guide.pdf', contentType: 'application/pdf', resourceType: 'image' as const, size: 5,
    };
    let fetched = 0;
    const result = await downloadMarketingCampaignEmailAttachments([attachment], 'example', async (input) => {
        fetched++;
        assert.equal(String(input), attachment.url);
        return new Response('%PDF-', { status: 200 });
    });
    assert.equal(fetched, 1);
    assert.equal(result[0].filename, 'guide.pdf');
    assert.equal(result[0].contentType, 'application/pdf');
    assert.deepEqual(Array.from(result[0].content as Uint8Array), [0x25, 0x50, 0x44, 0x46, 0x2d]);
});

test('passes flyer image bytes to the email attachment payload', async () => {
    const flyer = { publicId: 'ifipp/marketing-campaigns/flyer', url: 'https://res.cloudinary.com/example/image/upload/v1/ifipp/marketing-campaigns/flyer.png', filename: 'flyer.png', contentType: 'image/png', resourceType: 'image' as const, size: 4 };
    const result = await downloadMarketingCampaignEmailAttachments([flyer], 'example', async () => new Response(new Uint8Array([1, 2, 3, 4])));
    assert.equal(result[0].filename, 'flyer.png');
    assert.equal(result[0].contentType, 'image/png');
    assert.deepEqual(Array.from(result[0].content as Uint8Array), [1, 2, 3, 4]);
});

test('refuses a mismatched Cloudinary host, account, folder, or stored file size before sending', async () => {
    const attachment = {
        publicId: 'ifipp/marketing-campaigns/flyer',
        url: 'https://res.cloudinary.com/example/raw/upload/v1/ifipp/marketing-campaigns/guide.pdf',
        filename: 'guide.pdf', contentType: 'application/pdf', resourceType: 'raw' as const, size: 5,
    };
    const shouldNotFetch = async () => { throw new Error('Unexpected fetch.'); };
    await assert.rejects(() => downloadMarketingCampaignEmailAttachments([{ ...attachment, url: 'https://attacker.invalid/example/ifipp/marketing-campaigns/guide.pdf' }], 'example', shouldNotFetch));
    await assert.rejects(() => downloadMarketingCampaignEmailAttachments([attachment], 'different-cloud', shouldNotFetch));
    await assert.rejects(() => downloadMarketingCampaignEmailAttachments([{ ...attachment, url: 'https://res.cloudinary.com/example/raw/upload/v1/ifipp/marketing-campaigns/guide.pdf' }], 'example', shouldNotFetch));
    await assert.rejects(() => downloadMarketingCampaignEmailAttachments([{ ...attachment, size: 6 }], 'example', async () => new Response('%PDF-', { status: 200 })));
});
