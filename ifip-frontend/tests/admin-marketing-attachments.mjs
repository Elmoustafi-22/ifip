import assert from 'node:assert/strict';
import { chromium } from '@playwright/test';

const base = 'http://localhost:3110';
const browser = await chromium.launch({ headless: true });
const context = await browser.newContext({ viewport: { width: 1280, height: 1400 } });
await context.addInitScript(() => localStorage.setItem('accessToken', 'fixture-admin-token'));
const uploaded = [];
let createdCampaign;
let updatedCampaignPayload;
let testSendPayload;
let draftPreviewPayload;

try {
  await context.route('**/api/v1/**', async route => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname.replace('/api/v1', '');
    const json = (body, status = 200) => route.fulfill({
      status, contentType: 'application/json',
      headers: { 'access-control-allow-origin': base, 'access-control-allow-credentials': 'true', 'access-control-allow-methods': 'GET, POST, PUT, DELETE, OPTIONS', 'access-control-allow-headers': '*' },
      body: JSON.stringify(body),
    });
    if (request.method() === 'OPTIONS') return json({});
    if (path === '/applications/me') return json({ role: 'admin', fullName: 'Fixture Admin' });
    if (path === '/admin/cohorts') return json([]);
    if (path === '/notifications') return json([]);
    if (path === '/admin/marketing-subscribers') return json({ contacts: [
      { _id: '000000000000000000000001', email: 'applicant@example.com', name: 'Application Stage', status: 'subscribed', isFullLearner: false },
      { _id: '000000000000000000000002', email: 'paid@example.com', name: 'Full Learner', status: 'subscribed', isFullLearner: true },
    ], total: 2, offset: 0, limit: 50 });
    if (path === '/admin/marketing-campaigns' && request.method() === 'GET') return json({ campaigns: createdCampaign ? [createdCampaign] : [] });
    if (path === '/admin/marketing-campaigns/preview-draft' && request.method() === 'POST') {
      draftPreviewPayload = JSON.parse(request.postData() ?? '{}');
      return json({ html: `<html><body><h1>${draftPreviewPayload.subject}</h1>${draftPreviewPayload.message}</body></html>` });
    }
    if (path === '/admin/marketing-campaign-attachments' && request.method() === 'POST') {
      const body = request.postDataBuffer()?.toString('latin1') ?? '';
      const match = body.match(/filename="([^"]+)"/);
      assert.ok(match, 'upload request includes a filename');
      const filename = match[1];
      if (filename === 'temp-icon.png') await new Promise(resolve => setTimeout(resolve, 900));
      const kind = filename.endsWith('.docx') ? 'raw' : 'image';
      const contentType = filename.endsWith('.png') ? 'image/png' : filename.endsWith('.pdf') ? 'application/pdf' : 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
      const attachment = { publicId: `ifipp/marketing-campaigns/${filename}`, url: `https://res.cloudinary.com/fixture/${kind}/upload/v1/ifipp/marketing-campaigns/${filename}`, filename, contentType, resourceType: kind, size: 8 };
      uploaded.push(attachment);
      return json({ attachment }, 201);
    }
    if (path === '/admin/marketing-campaigns' && request.method() === 'POST') {
      const payload = JSON.parse(request.postData() ?? '{}');
      assert.equal(payload.attachments.length, 3);
      assert.deepEqual(payload.attachments.map(item => item.filename), ['flyer.png', 'guide.pdf', 'agenda.docx']);
      assert.deepEqual(payload.subscriberIds, ['000000000000000000000001']);
      assert.deepEqual(payload.manualContacts, [{ email: 'personal@example.com', name: 'Fixture Person' }]);
      assert.equal(payload.manualConsentConfirmed, true);
      assert.equal(payload.manualConsentDate, '2026-12-05');
      createdCampaign = { id: 'fixture-campaign', name: payload.name, subject: payload.subject, message: payload.message, attachments: payload.attachments, batchSize: 10, audienceMode: payload.audienceMode, excludeRegistered: true, status: 'draft', total: 2, accepted: 0, failed: 0, skipped: 0, remaining: 2, unknown: 0, removed: 0, registeredSkipped: 0, sending: 0, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
      return json({ campaign: createdCampaign, excludedRegistered: 0 }, 201);
    }
    if (path === '/admin/marketing-campaigns/fixture-campaign' && request.method() === 'PUT') {
      updatedCampaignPayload = JSON.parse(request.postData() ?? '{}');
      createdCampaign = { ...createdCampaign, ...updatedCampaignPayload, updatedAt: new Date().toISOString() };
      return json({ campaign: createdCampaign });
    }
    if (path === '/admin/marketing-campaigns/fixture-campaign/preview') {
      return json({ html: '<html><body><img src="https://res.cloudinary.com/fixture/image/upload/v1/ifipp/marketing-campaigns/flyer.png" alt="flyer.png"><a href="https://res.cloudinary.com/fixture/image/upload/v1/ifipp/marketing-campaigns/guide.pdf">guide.pdf</a></body></html>' });
    }
    if (path === '/admin/marketing-campaigns/fixture-campaign/test-send' && request.method() === 'POST') {
      testSendPayload = JSON.parse(request.postData() ?? '{}');
      return json({ message: `Campaign test queued for ${testSendPayload.email}. It was not added to the contact list or campaign audience.` });
    }
    return json({});
  });
  await context.route('https://res.cloudinary.com/fixture/**', async route => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith('.png')) return route.fulfill({ status: 200, contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="180" height="120"><rect width="180" height="120" fill="#dbeafe"/></svg>' });
    return route.fulfill({ status: 200, contentType: 'application/pdf', body: Buffer.from('%PDF-1.4 fixture') });
  });
  await context.route('https://view.officeapps.live.com/**', route => route.fulfill({ status: 200, contentType: 'text/html', body: '<html><body>Fixture document preview</body></html>' }));

  const page = await context.newPage();
  const unexpectedPageErrors = [];
  page.on('pageerror', error => { if (!error.message.includes('document is sandboxed')) unexpectedPageErrors.push(error.message); });
  await page.goto(`${base}/admin/marketing`, { waitUntil: 'domcontentloaded', timeout: 120_000 });
  await page.getByRole('heading', { name: 'Email campaigns' }).waitFor({ timeout: 15000 }).catch(async error => {
    console.error('Admin page content:', (await page.locator('body').innerText()).slice(0, 1200));
    throw error;
  });
  assert.equal(await page.locator('.ProseMirror > p').count(), 1);
  assert.equal(await page.locator('.ProseMirror > h1').count(), 0);
  await page.locator('.ProseMirror').focus();
  await page.keyboard.type('# Still plain');
  assert.match(await page.locator('.ProseMirror').innerHTML(), /^<p># Still plain<\/p>$/);
  await page.locator('form').filter({ hasText: 'Create campaign' }).locator('select').first().selectOption('selected');
  await page.getByLabel(/Exclude paid full learners/).check();
  await page.getByRole('checkbox', { name: /applicant@example.com/ }).waitFor();
  assert.equal(await page.getByRole('checkbox', { name: /applicant@example.com/ }).isEnabled(), true);
  assert.equal(await page.getByRole('checkbox', { name: /paid@example.com/ }).isEnabled(), false);
  await page.getByRole('checkbox', { name: /applicant@example.com/ }).check();
  await page.getByLabel('Email address').first().fill('personal@example.com');
  await page.getByLabel('Name (optional)').fill('Fixture Person');
  await page.getByRole('button', { name: 'Add contact', exact: true }).click();
  await page.getByLabel('Consent date (optional)').fill('2026-12-05');
  await page.getByLabel(/Consent confirmed/).check();
  await page.getByLabel('Campaign name').fill('Attachment fixture');
  await page.getByLabel('Email subject').fill('Your programme flyer');
  await page.locator('.ProseMirror').fill('Please review the attached programme materials.');
  await page.getByLabel('Batch size').fill('10');
  await page.locator('input[type="file"]').nth(1).setInputFiles([
    { name: 'flyer.png', mimeType: 'image/png', buffer: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]) },
    { name: 'guide.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-fixture') },
    { name: 'agenda.docx', mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', buffer: Buffer.from([0x50, 0x4b, 0x03, 0x04]) },
  ]);
  await page.getByRole('status').filter({ hasText: '3 attachments uploaded' }).waitFor();
  await page.getByRole('button', { name: 'Preview file' }).first().waitFor();
  await page.getByRole('status').filter({ hasText: '3 attachments uploaded' }).waitFor();
  assert.equal(uploaded.length, 3);
  assert.equal(uploaded.find(item => item.filename === 'guide.pdf')?.resourceType, 'image');
  await page.locator('.ProseMirror img[alt="flyer.png"]').waitFor();
  await page.keyboard.type(' Text below the flyer.');
  assert.equal(await page.locator('.ProseMirror img[alt="flyer.png"]').count(), 1);
  assert.match(await page.locator('.ProseMirror').innerText(), /Text below the flyer/);
  await page.locator('.ProseMirror p').first().click();
  await page.keyboard.press('Home');
  await page.keyboard.type('Text above the flyer. ');
  assert.equal(await page.locator('.ProseMirror img[alt="flyer.png"]').count(), 1);
  const flyerImage = page.locator('.ProseMirror img[alt="flyer.png"]');
  await flyerImage.dragTo(page.locator('.ProseMirror p').filter({ hasText: 'Text below the flyer' }), { sourcePosition: { x: 24, y: 70 }, targetPosition: { x: 100, y: 20 } });
  const reordered = await page.locator('.ProseMirror').innerHTML();
  assert.ok(reordered.indexOf('alt="flyer.png"') > reordered.indexOf('Text below the flyer'), 'drag moves the flyer below the later text');
  await page.getByRole('button', { name: 'Move flyer.png up', exact: true }).click();
  const movedUp = await page.locator('.ProseMirror').innerHTML();
  assert.ok(movedUp.indexOf('alt="flyer.png"') < movedUp.indexOf('Text below the flyer'), 'move control places flyer above text');
  await page.locator('.ProseMirror').focus();
  await page.keyboard.press('Control+End');
  await page.keyboard.type(' https://ifip.example ');
  assert.equal(await page.locator('.ProseMirror a[href^="https://ifip.example"]').count(), 1);
  await page.getByRole('button', { name: 'Preview email', exact: true }).click();
  const draftPreview = page.locator('iframe[title="Campaign message email preview"]');
  await draftPreview.waitFor();
  assert.equal(draftPreviewPayload.subject, 'Your programme flyer');
  assert.equal(draftPreviewPayload.attachments.find(item => item.filename === 'flyer.png')?.contentType, 'image/png');
  assert.match(draftPreviewPayload.message, /data-campaign-flyer="ifipp\/marketing-campaigns\/flyer.png"/);
  assert.match(await draftPreview.getAttribute('srcdoc') ?? '', /alt="flyer.png"/);
  await page.getByLabel('Email subject').fill('Updated draft subject');
  await page.getByRole('status').filter({ hasText: 'Content changed. Refresh the preview' }).waitFor();
  await page.getByRole('button', { name: 'Refresh preview' }).click();
  assert.equal(draftPreviewPayload.subject, 'Updated draft subject');
  await page.getByLabel('Email subject').fill('Your programme flyer');
  await page.getByRole('button', { name: 'Preview file: guide.pdf' }).focus();
  await page.keyboard.press('Space');
  await page.locator('iframe[title="PDF preview: guide.pdf"]').waitFor({ state: 'attached' });
  await page.getByRole('button', { name: 'Preview file: agenda.docx' }).focus();
  await page.keyboard.press('Enter');
  await page.locator('iframe[title="DOCX preview: agenda.docx"]').waitFor({ state: 'attached' });
  assert.match(await page.locator('iframe[title="DOCX preview: agenda.docx"]').getAttribute('src'), /view\.officeapps\.live\.com/);

  await page.locator('.ProseMirror p').last().click();
  await page.evaluate(() => {
    const clipboard = new DataTransfer();
    clipboard.items.add(new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])], 'clipboard.png', { type: 'image/png' }));
    document.querySelector('.ProseMirror')?.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: clipboard }));
  });
  const pastedImage = page.locator('.ProseMirror img[alt="clipboard.png"]');
  await pastedImage.waitFor();
  await page.keyboard.type(' Text after pasted image.');
  assert.equal(await pastedImage.count(), 1);
  assert.match(await page.locator('.ProseMirror').innerText(), /Text after pasted image/);
  await page.getByRole('button', { name: 'Delete clipboard.png', exact: true }).click();
  await pastedImage.waitFor({ state: 'detached' });

  for (const [filename, key] of [['temp-delete.png', 'Delete'], ['temp-backspace.png', 'Backspace']]) {
    await page.locator('.ProseMirror p').first().click();
    await page.keyboard.press('End');
    await page.locator('input[type="file"]').nth(1).setInputFiles({ name: filename, mimeType: 'image/png', buffer: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]) });
    const image = page.locator(`.ProseMirror img[alt="${filename}"]`);
    await image.waitFor();
    await image.click();
    await image.focus();
    await page.keyboard.press(key);
    await image.waitFor({ state: 'detached' });
  }

  await page.locator('.ProseMirror p').first().click();
  await page.keyboard.press('End');
  await page.locator('input[type="file"]').nth(1).setInputFiles({ name: 'temp-icon.png', mimeType: 'image/png', buffer: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]) });
  await page.getByRole('button', { name: 'Uploading attachment', exact: true }).waitFor();
  const iconImage = page.locator('.ProseMirror img[alt="temp-icon.png"]');
  await iconImage.waitFor();
  assert.doesNotMatch(await iconImage.locator('..').getAttribute('class') ?? '', /\bborder\b/);
  await page.getByRole('button', { name: 'Delete temp-icon.png', exact: true }).click();
  await iconImage.waitFor({ state: 'detached' });

  await page.getByRole('button', { name: 'Save campaign' }).click();
  await page.getByRole('heading', { name: 'Attachment fixture' }).waitFor();
  await page.getByRole('button', { name: 'Review email content' }).click();
  const savedContent = page.locator('.ProseMirror[contenteditable="false"]');
  await savedContent.waitFor();
  assert.match(await savedContent.innerText(), /Text below the flyer/);
  assert.equal(await savedContent.locator('img[alt="flyer.png"]').count(), 1);
  assert.equal(await savedContent.locator('a[href^="https://ifip.example"]').count(), 1);
  assert.equal(await savedContent.getByRole('button', { name: 'Delete flyer.png' }).count(), 0);
  assert.doesNotMatch(await savedContent.innerText(), /<p>|<img|data-campaign-flyer/);
  await page.getByRole('button', { name: 'Hide email content' }).click();
  assert.equal(await page.locator('.ProseMirror > p').count(), 1);
  await page.locator('button[title="Heading 1"]').click();
  assert.equal(await page.locator('.ProseMirror > h1').count(), 1);
  await page.getByRole('button', { name: 'Edit campaign' }).click();
  await page.getByRole('heading', { name: 'Edit campaign' }).waitFor();
  assert.equal(await page.locator('.ProseMirror > h1').count(), 0);
  await page.getByLabel('Email subject').fill('Updated programme flyer');
  await page.locator('.ProseMirror').fill('Updated copy for the next batch.');
  await page.getByRole('button', { name: 'Save changes' }).click();
  await page.getByRole('status').filter({ hasText: 'Campaign updated. Changes apply to future batches.' }).waitFor();
  assert.equal(await page.locator('.ProseMirror > p').count(), 1);
  assert.equal(await page.locator('.ProseMirror > h1').count(), 0);
  await page.locator('.ProseMirror').focus();
  await page.keyboard.type('Plain text by default.');
  assert.match(await page.locator('.ProseMirror').innerHTML(), /^<p>Plain text by default\.<\/p>$/);
  assert.equal(updatedCampaignPayload.subject, 'Updated programme flyer');
  assert.match(updatedCampaignPayload.message, /Updated copy for the next batch\./);
  assert.deepEqual(updatedCampaignPayload.attachments.map(item => item.filename), ['guide.pdf', 'agenda.docx']);
  await page.getByRole('button', { name: 'Preview email' }).click();
  await page.locator('iframe[title="Branded email preview: Attachment fixture"]').waitFor();
  await page.getByRole('button', { name: 'Enter test address' }).click();
  await page.getByLabel('Email address').fill('personal@example.com');
  await page.getByLabel('Name for greeting (optional)').fill('Fixture Person');
  await page.getByRole('button', { name: 'Send test' }).click();
  await page.getByRole('status').filter({ hasText: 'Campaign test queued for personal@example.com' }).waitFor();
  assert.deepEqual(testSendPayload, { email: 'personal@example.com', name: 'Fixture Person' });
  createdCampaign.message = '<table class="tiptap-table"><tbody><tr><th><p>ID</p></th><th><p>Objective</p></th></tr><tr><td><p>BO-01</p></td><td><p>Centralize records</p></td></tr></tbody></table>';
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.getByRole('heading', { name: 'Attachment fixture' }).waitFor();
  await page.getByRole('button', { name: 'Review email content' }).click();
  const tableReview = page.locator('.ProseMirror[contenteditable="false"]');
  await tableReview.locator('table').waitFor();
  assert.match(await tableReview.innerText(), /Centralize records/);
  assert.doesNotMatch(await tableReview.innerText(), /<table|<td/);
  assert.deepEqual(unexpectedPageErrors, []);
  console.log('Campaign browser flow passed: upload, draft email preview with flyer, preview refresh, PDF/DOCX preview, campaign save/edit, and one-off test recipient.');
} finally {
  await context.close();
  await browser.close();
}
