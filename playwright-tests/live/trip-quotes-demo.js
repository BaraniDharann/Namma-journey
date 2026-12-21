/**
 * Headed demo of the multi-owner Trip flow, in a VISIBLE Google Chrome window:
 *
 *   traveller logs in -> Chennai to Madurai -> ">100 km" popup -> Book as Trip -> 2 days
 *   -> both owners' prices side by side (+ buses) -> books the cheapest
 *   -> the chosen owner signs in and sees the booking.
 *
 * Runs against a throwaway stack (backend :8081, Vite :5174, database namma_e2e), never the
 * dev database. Override with E2E_WEB_BASE.
 *
 *   node live/trip-quotes-demo.js                 (from playwright-tests/)
 *   SLOWMO=0 node live/trip-quotes-demo.js        (fast)
 *   USER_EMAIL=... USER_PASSWORD=... node live/trip-quotes-demo.js
 */
const { chromium } = require('@playwright/test');
const fs = require('fs');
const path = require('path');

const WEB = process.env.E2E_WEB_BASE || 'http://localhost:5174';
const SLOWMO = process.env.SLOWMO !== undefined ? Number(process.env.SLOWMO) : 400;
const USER_EMAIL = process.env.USER_EMAIL || 'tlokeshthiru123@gmail.com';
const USER_PASSWORD = process.env.USER_PASSWORD || 'Lokesh123@';
const OWNER_EMAIL = process.env.OWNER_EMAIL || 'testowner2@nammajourneys.site';
const OWNER_PASSWORD = process.env.OWNER_PASSWORD || 'TestOwner@123';
const SHOTS = path.join(__dirname, 'shots', 'trip-quotes-demo');
fs.mkdirSync(SHOTS, { recursive: true });

let n = 0;
const shot = async (page, name) => {
  n += 1;
  const file = path.join(SHOTS, `${String(n).padStart(2, '0')}-${name}.png`);
  await page.screenshot({ path: file, fullPage: false });
  console.log(`  screenshot ${path.basename(file)}`);
};
const step = (msg) => console.log(`\n> ${msg}`);

async function pickPlace(page, placeholder, text) {
  const box = page.getByPlaceholder(placeholder);
  await box.click();
  await box.fill('');
  await box.pressSequentially(text, { delay: 120 });
  const first = page.locator('div[style*="z-index: 50"] > div').first();
  await first.waitFor({ timeout: 30000 });
  await first.click();
}

(async () => {
  const browser = await chromium.launch({
    channel: 'chrome', headless: false, slowMo: SLOWMO,
    args: ['--disable-blink-features=AutomationControlled', '--window-size=1440,960'],
  });
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 } });
  const page = await ctx.newPage();
  let failed = null;
  try {
    step(`Traveller signs in as ${USER_EMAIL}`);
    await page.goto(`${WEB}/login`);
    await page.locator('input[type="email"]').first().fill(USER_EMAIL);
    await page.getByPlaceholder('Enter your password').fill(USER_PASSWORD);
    await page.keyboard.press('Enter');
    await page.waitForURL(/\/user\//, { timeout: 30000 });
    await page.goto(`${WEB}/user/bookings/new?mode=city`);
    await shot(page, 'booking-page');

    step('City ride mode: Chennai -> Madurai (about 460 km)');
    const cityBtn = page.getByRole('button', { name: /^City ride/ }).first();
    if (await cityBtn.count()) await cityBtn.click().catch(() => {});
    await pickPlace(page, /pick you up|Search your city/, 'Chennai');
    await pickPlace(page, /Where are you going|Search temple/, 'Madurai');

    step('Over 100 km: the popup suggests a Trip');
    const dialog = page.locator('body');
    await page.getByText('Book this as a Trip?').waitFor({ timeout: 60000 });
    await shot(page, 'over-100km-popup');
    await page.getByRole('button', { name: 'Book as Trip' }).click();

    step('Choose 2 days and a pickup date');
    await page.getByRole('radio', { name: /2 days/ }).click();
    const d = new Date(); d.setDate(d.getDate() + Number(process.env.PICKUP_DAYS || 5));
    const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    await page.locator('#trip-pickup').fill(iso);

    step('Both owners\' prices, then buses');
    const cards = page.getByRole('list', { name: 'Owner prices' }).getByRole('listitem');
    await cards.first().waitFor({ timeout: 60000 });
    console.log(`  owner price cards: ${await cards.count()}`);
    for (let i = 0; i < await cards.count(); i++) console.log('   -', (await cards.nth(i).innerText()).replace(/\s+/g, ' ').slice(0, 140));
    await shot(page, 'owner-prices');
    await page.mouse.wheel(0, 900);
    await page.waitForTimeout(1500);
    await shot(page, 'buses-below');
    await page.mouse.wheel(0, -900);

    step('Book the cheapest owner');
    await cards.first().getByRole('button', { name: /^Book / }).click();
    await page.waitForTimeout(4000);
    await shot(page, 'after-booking');
    await page.getByRole('button', { name: /pay|later|view bookings|close|not now/i }).first().click({ timeout: 4000 }).catch(() => {});
    await page.goto(`${WEB}/user/bookings`);
    await page.waitForTimeout(2500);
    await shot(page, 'my-bookings');

    step('The chosen owner signs in and sees the new booking');
    const op = await (await browser.newContext({ viewport: { width: 1400, height: 900 } })).newPage();
    await op.goto(`${WEB}/owner/login`);
    await op.getByPlaceholder(/NJO-0002 or owner/).fill(OWNER_EMAIL);
    await op.getByPlaceholder('Enter your password').fill(OWNER_PASSWORD);
    await op.keyboard.press('Enter');
    await op.waitForURL(/\/owner\/(?!login)/, { timeout: 30000 });
    await op.goto(`${WEB}/owner/bookings`);
    await op.waitForTimeout(3000);
    await shot(op, 'owner-bookings');
    console.log('\nDone. Window stays open 20 s so you can look around.');
    await page.waitForTimeout(20000);
  } catch (e) {
    failed = e;
    console.error('\nFAILED:', e.message.split('\n')[0]);
    await shot(page, 'failure').catch(() => {});
    await page.waitForTimeout(15000);
  } finally {
    await browser.close();
  }
  process.exit(failed ? 1 : 0);
})();
