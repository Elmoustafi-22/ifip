/**
 * Format an interview timestamp in the recipient's IANA timezone.
 * Falls back to 'Africa/Lagos' if no valid timezone is provided.
 */
export function formatInterviewDate(date: Date | string, timeZone?: string): string {
    const d = typeof date === 'string' ? new Date(date) : date;
    const tz = timeZone && timeZone.trim() ? timeZone.trim() : 'Africa/Lagos';

    try {
        return d.toLocaleString('en-GB', {
            day: 'numeric',
            month: 'short',
            year: 'numeric',
            hour: '2-digit',
            minute: '2-digit',
            timeZone: tz,
            timeZoneName: 'short',
        });
    } catch {
        return d.toLocaleString('en-GB', {
            day: 'numeric',
            month: 'short',
            year: 'numeric',
            hour: '2-digit',
            minute: '2-digit',
            timeZone: 'Africa/Lagos',
            timeZoneName: 'short',
        });
    }
}
