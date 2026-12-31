import test from 'node:test';
import assert from 'node:assert/strict';
import { formatInterviewDate, parseProgrammeDate } from '../src/utils/dateFormat.js';

test('10 am WAT remains 10 am in interview emails', () => {
    const instant = parseProgrammeDate('2026-12-31T10:00');
    assert.equal(instant?.toISOString(), '2026-12-31T09:00:00.000Z');
    assert.match(formatInterviewDate(instant!), /10:00\s*am WAT/i);
});

test('explicit offsets are preserved and midnight rolls over correctly', () => {
    const instant = parseProgrammeDate('2026-12-31T23:30:00Z');
    assert.equal(instant?.toISOString(), '2026-12-31T23:30:00.000Z');
    assert.match(formatInterviewDate(instant!), /1 Jan 2027.*12:30\s*am WAT/i);
    assert.equal(parseProgrammeDate('invalid'), null);
});
