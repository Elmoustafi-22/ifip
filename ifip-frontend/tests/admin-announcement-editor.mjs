import assert from 'node:assert/strict';
import { chromium } from '@playwright/test';

const base = 'http://localhost:3110';
const browser = await chromium.launch({ headless: true });
const context = await browser.newContext({ viewport: { width: 1280, height: 1000 } });
await context.addInitScript(() => { if (window.top === window) localStorage.setItem('accessToken', 'fixture-admin-token'); });
let sent;
let previewed;

try {
  await context.route('**/api/v1/**', async route => {
    const request = route.request();
    const path = new URL(request.url()).pathname.replace('/api/v1', '');
    const json = (body, status = 200) => route.fulfill({ status, contentType: 'application/json', headers: { 'access-control-allow-origin': base, 'access-control-allow-credentials': 'true', 'access-control-allow-methods': 'GET, POST, OPTIONS', 'access-control-allow-headers': '*' }, body: JSON.stringify(body) });
    if (request.method() === 'OPTIONS') return json({});
    if (path === '/applications/me') return json({ role: 'admin', fullName: 'Fixture Admin' });
    if (path === '/admin/cohorts' || path === '/notifications' || path === '/admin/notifications/broadcasts') return json([]);
    if (path === '/admin/notifications/broadcast' && request.method() === 'POST') {
      sent = JSON.parse(request.postData() ?? '{}');
      return json({ message: 'Notification broadcast queued successfully.' });
    }
    if (path === '/admin/notifications/preview' && request.method() === 'POST') {
      previewed = JSON.parse(request.postData() ?? '{}');
      return json({ html: `<html><body><h1>${previewed.title}</h1>${previewed.message}</body></html>` });
    }
    return json({});
  });

  const page = await context.newPage();
  const pageErrors = [];
  page.on('pageerror', error => pageErrors.push(error.message));
  await page.goto(`${base}/admin/announcements`, { waitUntil: 'domcontentloaded', timeout: 120_000 });
  await page.getByRole('heading', { name: 'Send Announcements' }).waitFor();
  const editor = page.locator('.ProseMirror');
  await editor.waitFor();
  assert.equal(await editor.locator('h1').count(), 0);
  await editor.focus();
  await page.keyboard.type('# Plain text');
  assert.match(await editor.innerHTML(), /^<p># Plain text<\/p>$/);
  await editor.fill('Hello ');
  await page.locator('button[title="Bold (Ctrl+B)"]').click();
  await page.keyboard.type('team');
  assert.match(await editor.innerHTML(), /<strong>team<\/strong>/);
  await page.keyboard.type(' https://ifip.example ');
  assert.equal(await editor.locator('a[href^="https://ifip.example"]').count(), 1);
  await page.getByRole('button', { name: 'Insert or edit link' }).click();
  await page.getByLabel('Link URL').fill('mailto:hello@ifip.example');
  await page.getByRole('button', { name: 'Apply link' }).click();
  assert.equal(await editor.locator('a[href="mailto:hello@ifip.example"]').count(), 1);
  await page.getByLabel('Announcement Title').fill('Editor fixture');
  await page.getByRole('button', { name: 'Preview email', exact: true }).click();
  await page.locator('iframe[title="Announcement message email preview"]').waitFor();
  assert.equal(previewed.title, 'Editor fixture');
  assert.match(previewed.message, /<strong>team\s*<\/strong>/);
  assert.match(previewed.message, /href="https:\/\/ifip\.example\/?"/);
  await page.getByRole('button', { name: /Individual User/ }).click();
  await page.getByLabel('Recipient Email Address').fill('fixture@example.com');
  await page.getByRole('button', { name: 'Broadcast Announcement' }).click();
  await page.getByRole('button', { name: 'Confirm & Send' }).click();
  await page.getByText('Announcement broadcast has been successfully queued.').waitFor();
  assert.equal(await editor.locator('h1').count(), 0);
  assert.equal(await editor.locator('p').count(), 1);
  assert.equal(sent.targetType, 'individual');
  assert.equal(sent.targetEmail, 'fixture@example.com');
  assert.match(sent.message, /<strong>team\s*<\/strong>/);
  assert.deepEqual(pageErrors, []);
  console.log('Announcement editor browser flow passed: plain default, manual bold formatting, email preview, and formatted broadcast payload.');
} finally {
  await context.close();
  await browser.close();
}
