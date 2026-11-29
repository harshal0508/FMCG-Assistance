const { chromium } = require('playwright');
const path = require('path');
const fs = require('fs');

const ARTIFACTS_DIR = 'C:\\Users\\harsh\\.gemini\\antigravity\\brain\\fe8f5507-fca0-4de4-881c-f87774f675fa';
const CHROME_PATH = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const BASE_URL = 'http://localhost:3000';
const BILL_URL = `${BASE_URL}/d/bills/BILL-GST-DEMO`;

async function main() {
  console.log('Launching browser to capture live bill screenshots...');
  const browser = await chromium.launch({
    executablePath: CHROME_PATH,
    headless: true,
  });

  const context = await browser.newContext();

  // 1. Authenticate distributor
  console.log('Logging in to distributor session...');
  const page = await context.newPage();
  await page.goto(`${BASE_URL}/d/login?lang=en`, { waitUntil: 'networkidle' });

  try {
    const demoBtn = page.locator('button:has-text("Quick 1-Click Demo Unlock"), button:has-text("डेमो अनलॉक")');
    if (await demoBtn.count() > 0) {
      await demoBtn.first().click();
      await page.waitForURL('**/d/dashboard**', { timeout: 10000 }).catch(() => {});
      await page.waitForTimeout(1000);
    }
  } catch (e) {
    console.log('Login note:', e.message);
  }

  // --- CAPTURE 1: DESKTOP GST TAX INVOICE ---
  console.log('Navigating to bill page (Desktop)...');
  await page.setViewportSize({ width: 1366, height: 900 });
  await page.goto(BILL_URL, { waitUntil: 'networkidle' });
  await page.waitForTimeout(1500);

  // Ensure GST mode is active
  const gstBtn = page.locator('button:has-text("Apply HSN GST")');
  if (await gstBtn.count() > 0) {
    await gstBtn.click();
    await page.waitForTimeout(600);
  }

  const desktopGstPath = path.join(ARTIFACTS_DIR, 'gst_bill_desktop_view.png');
  console.log('Capturing Desktop GST View:', desktopGstPath);
  await page.screenshot({ path: desktopGstPath, fullPage: true });

  // --- CAPTURE 2: DESKTOP STANDARD BILL ---
  console.log('Switching to Standard Bill (Desktop)...');
  const stdBtn = page.locator('button:has-text("Standard Bill")');
  if (await stdBtn.count() > 0) {
    await stdBtn.click();
    await page.waitForTimeout(600);
  }

  const desktopStdPath = path.join(ARTIFACTS_DIR, 'standard_bill_desktop_view.png');
  console.log('Capturing Desktop Standard View:', desktopStdPath);
  await page.screenshot({ path: desktopStdPath, fullPage: true });

  // --- CAPTURE 3: MOBILE GST TAX INVOICE ---
  console.log('Switching to Mobile Viewport...');
  await page.setViewportSize({ width: 390, height: 844 });
  // Switch back to GST mode
  if (await gstBtn.count() > 0) {
    await gstBtn.click();
    await page.waitForTimeout(600);
  }

  const mobileGstPath = path.join(ARTIFACTS_DIR, 'gst_bill_mobile_view.png');
  console.log('Capturing Mobile GST View:', mobileGstPath);
  await page.screenshot({ path: mobileGstPath, fullPage: true });

  // --- CAPTURE 4: MOBILE STANDARD BILL ---
  if (await stdBtn.count() > 0) {
    await stdBtn.click();
    await page.waitForTimeout(600);
  }

  const mobileStdPath = path.join(ARTIFACTS_DIR, 'standard_bill_mobile_view.png');
  console.log('Capturing Mobile Standard View:', mobileStdPath);
  await page.screenshot({ path: mobileStdPath, fullPage: true });

  await browser.close();
  console.log('All screenshots captured successfully!');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
