import assert from 'node:assert/strict';
import test from 'node:test';
import { announcementEmailHtml, announcementPlainText } from '../src/utils/announcementMessage.js';

test('announcement formatting stays in email while notifications remain plain text', () => {
    const message = '<h2>Programme update</h2><p><strong>Apply now</strong> &amp; share this.</p><ul><li>First step</li></ul>';
    assert.match(announcementEmailHtml(message), /<h2>Programme update<\/h2>/);
    assert.match(announcementEmailHtml(message), /<strong>Apply now<\/strong>/);
    assert.match(announcementEmailHtml(message), /Apply now<\/strong> &amp; share this/);
    assert.equal(announcementPlainText(message), 'Programme update\nApply now & share this.\nFirst step');
});

test('announcement HTML drops attributes and escapes unsafe tags', () => {
    const html = announcementEmailHtml('<p onclick="alert(1)">Hello <img src=x onerror=alert(1)><script>alert(1)</script></p>');
    assert.match(html, /<p>Hello /);
    assert.doesNotMatch(html, /<script>|<img|<p\s+[^>]*onclick=/);
    assert.match(html, /&lt;script&gt;/);
});

test('plain announcements escape HTML in email', () => {
    assert.equal(announcementEmailHtml('Hello <person>\nNext line'), 'Hello &lt;person&gt;<br>Next line');
});

test('keeps safe announcement links clickable and rejects script links', () => {
    const html = announcementEmailHtml('<p><a href="mailto:hello@ifip.example">Email us</a> <a href="javascript:alert(1)">Unsafe</a></p>');
    assert.match(html, /<a href="mailto:hello@ifip\.example"[^>]*>Email us<\/a>/);
    assert.doesNotMatch(html, /href="javascript:/);
});
