/** Programme scheduling uses West Africa Time (UTC+01:00, no daylight saving). */
export const PROGRAMME_TIME_ZONE = 'Africa/Lagos';

/** Interpret datetime-local values as WAT. Preserve explicit offsets and UTC. */
export function parseProgrammeDate(value: unknown): Date | null {
    if (typeof value !== 'string') return null;
    const input = value.trim();
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})?$/.test(input)) return null;
    const hasOffset = /(?:Z|[+-]\d{2}:\d{2})$/.test(input);
    const date = new Date(hasOffset ? input : `${input}+01:00`);
    return Number.isNaN(date.getTime()) ? null : date;
}

/** All programme interview emails show the same WAT time. */
export function formatInterviewDate(date: Date | string): string {
    const d = typeof date === 'string' ? new Date(date) : date;
    return `${d.toLocaleString('en-GB', {
        day: 'numeric', month: 'short', year: 'numeric',
        hour: 'numeric', minute: '2-digit', hour12: true,
        timeZone: PROGRAMME_TIME_ZONE,
    })} WAT`;
}
