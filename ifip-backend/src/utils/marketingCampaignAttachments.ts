import type { Attachment } from '@getoutbox/sdk';
import { testCloudFolder } from './localTestMode.js';

export const MAX_MARKETING_ATTACHMENT_BYTES = 5 * 1024 * 1024;
export const MAX_MARKETING_CAMPAIGN_ATTACHMENT_BYTES = 5 * 1024 * 1024;
export const MAX_MARKETING_CAMPAIGN_ATTACHMENTS = 10;

export interface MarketingCampaignAttachment {
    publicId: string;
    url: string;
    filename: string;
    contentType: string;
    resourceType: 'image' | 'raw';
    size: number;
}

const supportedTypes: Record<string, { contentType: string; resourceType: 'image' | 'raw' }> = {
    '.jpg': { contentType: 'image/jpeg', resourceType: 'image' },
    '.jpeg': { contentType: 'image/jpeg', resourceType: 'image' },
    '.png': { contentType: 'image/png', resourceType: 'image' },
    '.gif': { contentType: 'image/gif', resourceType: 'image' },
    '.webp': { contentType: 'image/webp', resourceType: 'image' },
    '.pdf': { contentType: 'application/pdf', resourceType: 'image' },
    '.docx': { contentType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', resourceType: 'raw' },
};

export function inspectMarketingCampaignUpload(file: { originalname: string; mimetype: string; buffer: Uint8Array; size: number }) {
    const filename = file.originalname.replace(/[\\/]/g, '/').split('/').pop()?.replace(/[\u0000-\u001f\u007f]/g, '').trim() ?? '';
    const extension = filename.slice(filename.lastIndexOf('.')).toLowerCase();
    const supported = supportedTypes[extension];
    if (!supported) throw new Error('Choose a flyer image (JPG, PNG, GIF, or WebP), PDF, or DOCX file.');
    if (file.size <= 0 || file.size > MAX_MARKETING_ATTACHMENT_BYTES) throw new Error('Each attachment must be 5 MB or smaller.');
    if (file.mimetype !== supported.contentType && file.mimetype !== 'application/octet-stream') throw new Error('The file type does not match its extension. Choose a supported image, PDF, or DOCX file.');

    const bytes = file.buffer;
    const starts = (...signature: number[]) => signature.every((value, index) => bytes[index] === value);
    const valid = extension === '.jpg' || extension === '.jpeg' ? starts(0xff, 0xd8, 0xff)
        : extension === '.png' ? starts(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)
        : extension === '.gif' ? String.fromCharCode(...bytes.subarray(0, 6)) === 'GIF87a' || String.fromCharCode(...bytes.subarray(0, 6)) === 'GIF89a'
        : extension === '.webp' ? String.fromCharCode(...bytes.subarray(0, 4)) === 'RIFF' && String.fromCharCode(...bytes.subarray(8, 12)) === 'WEBP'
        : extension === '.pdf' ? String.fromCharCode(...bytes.subarray(0, 5)) === '%PDF-'
        : starts(0x50, 0x4b, 0x03, 0x04);
    if (!valid) throw new Error('The file content does not match its extension. Choose a valid supported file.');

    return { filename: filename.slice(0, 180), contentType: supported.contentType, resourceType: supported.resourceType };
}

export function validateMarketingCampaignAttachments(value: unknown, cloudName: string): MarketingCampaignAttachment[] {
    if (value === undefined) return [];
    if (!Array.isArray(value) || value.length > MAX_MARKETING_CAMPAIGN_ATTACHMENTS) throw new Error('A campaign can include up to 10 attachments.');
    const attachments = value as MarketingCampaignAttachment[];
    const totalSize = attachments.reduce((sum, attachment) => sum + (Number.isSafeInteger(attachment?.size) ? attachment.size : 0), 0);
    if (totalSize > MAX_MARKETING_CAMPAIGN_ATTACHMENT_BYTES) throw new Error('All campaign attachments together must total 5 MB or less.');
    const seen = new Set<string>();
    for (const attachment of attachments) {
        const extension = typeof attachment?.filename === 'string' ? attachment.filename.slice(attachment.filename.lastIndexOf('.')).toLowerCase() : '';
        const supported = supportedTypes[extension];
        if (!attachment || typeof attachment.publicId !== 'string' || !attachment.publicId.startsWith(testCloudFolder('ifipp/marketing-campaigns') + '/') ||
            typeof attachment.filename !== 'string' || !attachment.filename.trim() || attachment.filename.length > 180 ||
            !supported || supported.contentType !== attachment.contentType || supported.resourceType !== attachment.resourceType ||
            !Number.isSafeInteger(attachment.size) || attachment.size <= 0 || attachment.size > MAX_MARKETING_ATTACHMENT_BYTES ||
            !Object.values(supportedTypes).some((type) => type.contentType === attachment.contentType) ||
            typeof attachment.url !== 'string') throw new Error('One or more attachments are invalid. Remove them and upload the files again.');
        let parsed: URL;
        try { parsed = new URL(attachment.url); } catch { throw new Error('One or more attachment links are invalid.'); }
        if (parsed.protocol !== 'https:' || parsed.hostname !== 'res.cloudinary.com' ||
            !parsed.pathname.startsWith(`/${cloudName}/${attachment.resourceType}/upload/`) || !parsed.pathname.includes('/' + testCloudFolder('ifipp/marketing-campaigns') + '/')) {
            throw new Error('One or more attachment links are invalid. Upload the files again.');
        }
        if (seen.has(attachment.publicId)) throw new Error('The same attachment cannot be added more than once.');
        seen.add(attachment.publicId);
    }
    return attachments;
}
export async function downloadMarketingCampaignEmailAttachments(
    attachments: MarketingCampaignAttachment[],
    cloudName: string,
    fetcher: typeof fetch = fetch,
): Promise<Attachment[]> {
    return Promise.all(attachments.map(async (attachment) => {
        const url = new URL(attachment.url);
        if (url.protocol !== 'https:' || url.hostname !== 'res.cloudinary.com' ||
            !url.pathname.startsWith(`/${cloudName}/${attachment.resourceType}/upload/`) || !url.pathname.includes('/' + testCloudFolder('ifipp/marketing-campaigns') + '/')) {
            throw new Error('Campaign attachment URL is invalid.');
        }
        const response = await fetcher(url, { signal: AbortSignal.timeout(30_000) });
        if (!response.ok) throw new Error('Campaign attachment could not be downloaded from storage.');
        const bytes = new Uint8Array(await response.arrayBuffer());
        if (!bytes.length || bytes.byteLength !== attachment.size || bytes.byteLength > MAX_MARKETING_ATTACHMENT_BYTES) {
            throw new Error('Campaign attachment size changed or exceeds the allowed limit.');
        }
        return { filename: attachment.filename, contentType: attachment.contentType, content: bytes };
    }));
}
