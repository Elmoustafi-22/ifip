/** Convert a stored instant to the WAT wall time used by datetime-local inputs. */
export function programmeDateTimeInput(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return new Date(date.getTime() + 60 * 60 * 1000).toISOString().slice(0, 16);
}
