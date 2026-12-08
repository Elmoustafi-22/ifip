export function safeEmailHref(tag: string): string | null {
    const match = tag.match(/\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i);
    const value = (match?.[1] ?? match?.[2] ?? match?.[3] ?? '').replace(/&amp;/gi, '&').trim();
    if (!/^(https?:\/\/|mailto:)/i.test(value) || /[\u0000-\u001f\u007f]/.test(value)) return null;
    try {
        const url = new URL(value);
        if ((url.protocol === 'http:' || url.protocol === 'https:') && url.hostname) return url.href;
        if (url.protocol === 'mailto:' && url.pathname.includes('@')) return url.href;
    } catch { /* Invalid links render as plain text. */ }
    return null;
}
