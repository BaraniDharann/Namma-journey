/**
 * The public-demo flow with advances off, recorded to video:
 * traveller books a Trip -> owner assigns -> driver starts and ends it -> cash -> COMPLETED.
 *
 * Needs a throwaway stack: backend :8081 on database namma_e2e with TRIP_ADVANCE_PERCENT=0 and
 * TRIP_OWNER_CODES=NJO-0002, Vite on :5174, and DB_USERNAME / DB_PASSWORD in the environment.
 *
 *   node live/demo-cash-flow.js                 (from playwright-tests/)
 */
const { chromium } = require('@playwright/test');
const { Client } = require('pg');
const fs = require('fs');
const path = require('path');

const WEB = process.env.E2E_WEB_BASE || 'http://localhost:5174';
const OUT = path.join(__dirname, 'recordings');
const SIZE = { width: 1280, height: 800 };
fs.mkdirSync(OUT, { recursive: true });

let n = 0;
let caption = '';
const shot = async (page, name) => {
  n += 1;
  await page.screenshot({ path: path.join(OUT, `${String(n).padStart(2, '0')}-${name}.png`) });
};

/** A banner naming the step, so the video explains itself. */
async function say(page, text) {
  caption = text;
  console.log(`> ${text}`);
  await page.evaluate((t) => {
    let el = document.getElementById('demo-caption');
    if (!el) {
      el = document.createElement('div');
      el.id = 'demo-caption';
      el.style.cssText = 'position:fixed;left:50%;bottom:14px;transform:translateX(-50%);z-index:2147483647;'
        + 'background:#0b3b3c;color:#fff;font:700 16px sans-serif;padding:10px 18px;border-radius:10px;pointer-events:none';
      document.body.appendChild(el);
    }
    el.textContent = t;
  }, text);
  await page.waitForTimeout(1200);
}

async function signIn(page, url, fill, landing) {
  await page.context().clearCookies();
  await page.evaluate(() => { localStorage.clear(); sessionStorage.clear(); }).catch(() => {});
  await page.goto(`${WEB}${url}`);
  await fill();
  await page.getByPlaceholder('Enter your password').press('Enter');
  await page.waitForURL(landing, { timeout: 60000 });
}

async function pickPlace(page, placeholder, text) {
  const box = page.getByPlaceholder(placeholder);
  await box.click();
  await box.pressSequentially(text, { delay: 80 });
  const first = page.locator('div[style*="z-index: 50"] > div').first();
  await first.waitFor({ timeout: 45000 });
  await first.click();
}

(async () => {
  const db = new Client({
    host: 'localhost', database: 'namma_e2e',
    user: process.env.DB_USERNAME, password: process.env.DB_PASSWORD,
  });
  await db.connect();
  const booking = async (id) => (await db.query(
    'select b.status, b.advance_amount, b.hold_expires_at, b.driver_id, d.mobile, o.owner_code '
    + 'from travel_bookings b left join drivers d on d.id = b.driver_id join owners o on o.id = b.owner_id where b.id = $1', [id])).rows[0];
  // Earlier runs must not keep today's cars busy.
  await db.query("update travel_bookings set status = 'CANCELLED' where status in ('PENDING','CONFIRMED','STARTED') "
    + 'and from_date <= current_date + 1 and to_date >= current_date');

  const browser = await chromium.launch({
    channel: 'chrome', slowMo: 250,
    args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'],
  });
  const context = await browser.newContext({
    viewport: SIZE, recordVideo: { dir: OUT, size: SIZE },
    permissions: ['geolocation', 'camera'], geolocation: { latitude: 13.0827, longitude: 80.2707 },
  });
  const page = await context.newPage();
  page.setDefaultTimeout(45000);
  page.on('response', (r) => { if (r.url().includes('/api/') && r.status() >= 400) console.log(`  api ${r.status()} ${r.url()}`); });
  let failed = null;
  try {
    await signIn(page, '/login', async () => {
      await page.locator('input[type="email"]').first().fill('testuser@nammajourneys.site');
      await page.getByPlaceholder('Enter your password').fill('TestUser@123');
    }, /\/user\//);
    await page.goto(`${WEB}/user/bookings/new?mode=city`);
    await say(page, '1. Traveller books Chennai to Madurai');
    await pickPlace(page, /pick you up|Search your city/, 'Chennai');
    await pickPlace(page, /Where are you going|Search temple/, 'Madurai');
    await page.getByRole('button', { name: 'Book as Trip' }).click();
    await page.getByRole('radio', { name: /1 day/ }).first().click();
    const d = new Date();
    await page.locator('#trip-pickup').fill(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`);
    const cards = page.getByRole('list', { name: 'Owner prices' }).getByRole('listitem');
    await cards.first().waitFor();
    console.log(`  owner price cards: ${await cards.count()}`);
    await say(page, '2. One demo owner, no advance asked');
    await shot(page, 'owner-price');
    const posted = page.waitForResponse((r) => r.request().method() === 'POST' && /\/bookings?($|\?)/.test(r.url()));
    await cards.first().getByRole('button', { name: /^Book / }).click();
    const res = await posted;
    const body = await res.json();
    const id = body.bookingId;
    let row = await booking(id);
    console.log('  booked:', res.status(), row.status, 'advance', row.advance_amount, 'hold', row.hold_expires_at, row.owner_code);
    if (body.advanceDue || row.advance_amount !== null || row.owner_code !== 'NJO-0002') throw new Error('advance or wrong owner');
    await page.waitForTimeout(2500);
    await shot(page, 'booked');

    await signIn(page, '/owner/login', async () => {
      await page.getByPlaceholder(/NJO-0002 or owner/).fill('testowner@nammajourneys.site');
      await page.getByPlaceholder('Enter your password').fill('TestOwner@123');
    }, /\/owner\/(?!login)/);
    await page.goto(`${WEB}/owner/bookings`);
    await say(page, '3. Owner sees the booking and gives it a driver and car');
    await shot(page, 'owner-bookings');
    if (!row.driver_id) {
      await page.getByRole('button', { name: 'Assign', exact: true }).first().click();
      const driver = page.locator('#assign-driver');
      await driver.locator('option').nth(1).waitFor({ state: 'attached' });
      await driver.selectOption({ index: 1 });
      const car = page.locator('#assign-car');
      await car.locator('option').nth(1).waitFor({ state: 'attached' });
      if (!(await car.inputValue())) await car.selectOption({ index: 1 });
      await page.locator('.modal-box button:not(.pc-btn-ghost)').last().click();
      await page.locator('#assign-driver').waitFor({ state: 'detached' });
    }
    row = await booking(id);
    console.log('  assigned:', row.status, row.mobile);
    if (!row.mobile) throw new Error('no driver assigned');
    await page.waitForTimeout(1500);
    await shot(page, 'assigned');

    await signIn(page, '/driver/login', async () => {
      await page.getByPlaceholder('9876543210').first().fill(row.mobile);
      await page.getByPlaceholder('Enter your password').fill('TestDriver@123');
    }, /\/driver\/(?!login)/);
    await page.goto(`${WEB}/driver/bookings`);
    if (row.status === 'PENDING') {
      await say(page, '4. Driver accepts');
      await page.getByRole('button', { name: 'Accept' }).first().click();
    }
    await say(page, '5. Driver starts the trip');
    await page.getByRole('button', { name: 'Start trip' }).first().click();
    await page.getByRole('button', { name: 'Close live navigation' }).click({ timeout: 15000 }).catch(() => {});
    await shot(page, 'started');
    await say(page, '6. Driver ends the trip (photo check)');
    await page.getByRole('button', { name: 'End trip' }).first().click();
    // Capturing before the camera delivers a frame uploads an empty photo.
    await page.waitForFunction(() => document.querySelector('.modal-overlay video')?.videoWidth > 0);
    await page.getByRole('button', { name: 'Capture Photo' }).click();
    await page.getByRole('button', { name: /Submit & End Trip/ }).click();
    await page.getByRole('button', { name: 'Capture Photo' }).waitFor({ state: 'detached' });
    await page.waitForTimeout(4000);
    await shot(page, 'ended');
    // The end-of-trip QR dialog, when Razorpay gives one, is closed: this traveller pays cash.
    const close = page.locator('.modal-overlay').getByRole('button', { name: 'Close', exact: true });
    if (await close.waitFor({ timeout: 20000 }).then(() => true, () => false)) {
      await shot(page, 'razorpay-qr');
      await close.click();
    }
    await say(page, '7. Driver collects cash');
    await page.getByRole('button', { name: 'Cash received' }).first().click();
    await page.waitForTimeout(4000);
    await shot(page, 'cash-received');

    row = await booking(id);
    const pay = (await db.query("select payment_method, status from payments where booking_id = $1", [id])).rows;
    console.log('  final:', row.status, JSON.stringify(pay));
    if (row.status !== 'COMPLETED' || !pay.some((p) => p.payment_method === 'CASH' && p.status === 'VERIFIED')) throw new Error('not completed by cash');

    await signIn(page, '/login', async () => {
      await page.locator('input[type="email"]').first().fill('testuser@nammajourneys.site');
      await page.getByPlaceholder('Enter your password').fill('TestUser@123');
    }, /\/user\//);
    await page.goto(`${WEB}/user/bookings`);
    await say(page, '8. Traveller sees the trip completed');
    await shot(page, 'traveller-completed');
    await page.waitForTimeout(3000);
    console.log('PASSED');
  } catch (e) {
    failed = e;
    console.error(`FAILED at "${caption}":`, e.message.split('\n').slice(0, 6).join(' | '));
    await shot(page, 'failure').catch(() => {});
  } finally {
    const video = page.video();
    await context.close();
    await video.saveAs(path.join(OUT, 'demo-cash-flow.webm'));
    await video.delete();
    await browser.close();
    await db.end();
  }
  process.exit(failed ? 1 : 0);
})();
