const escapeHtml = (value: string) => value.replace(/[&<>"']/g, (character) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[character]!));

const allowedTags = new Set(['p', 'h1', 'h2', 'h3', 'h4', 'ul', 'ol', 'li', 'blockquote', 'pre', 'table', 'thead', 'tbody', 'tr', 'th', 'td', 'br', 'strong', 'b', 'em', 'i', 'u', 's', 'code']);
const hasRichTags = /<\/?(?:p|h[1-4]|ul|ol|li|blockquote|pre|table|thead|tbody|tr|th|td|br|strong|b|em|i|u|s|code)\b/i;
const escapeText = (value: string) => escapeHtml(value).replace(/&amp;(?=(?:amp|lt|gt|quot|apos|#\d+|#x[0-9a-f]+);)/gi, '&');

export function announcementPlainText(message: string): string {
    if (!hasRichTags.test(message)) return message.trim();
    return message
        .replace(/<br\s*\/?>/gi, '\n')
        .replace(/<\/(?:p|h[1-4]|li|blockquote|tr)>/gi, '\n')
        .replace(/<[^>]*>/g, '')
        .replace(/&(?:amp|lt|gt|quot|#39);/g, (entity) => ({ '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'" }[entity] ?? entity))
        .replace(/\n{3,}/g, '\n\n')
        .trim();
}

export function announcementEmailHtml(message: string): string {
    if (!hasRichTags.test(message)) return escapeHtml(message).replace(/\r?\n/g, '<br>');
    let html = '';
    let cursor = 0;
    for (const match of message.matchAll(/<(\/?)([a-z][a-z0-9]*)\b[^>]*>/gi)) {
        html += escapeText(message.slice(cursor, match.index));
        const name = match[2].toLowerCase();
        html += allowedTags.has(name) ? (name === 'br' ? '<br>' : `<${match[1]}${name}>`) : escapeText(match[0]);
        cursor = match.index + match[0].length;
    }
    return html + escapeText(message.slice(cursor));
}

export { escapeHtml as escapeAnnouncementHtml };
