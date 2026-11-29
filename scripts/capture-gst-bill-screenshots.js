const { chromium, devices } = require('playwright');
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

  // ==========================================
  // 1. DESKTOP CONTEXT
  // ==========================================
  const desktopContext = await browser.newContext({
    viewport: { width: 1366, height: 900 },
    deviceScaleFactor: 1,
  });

  const desktopPage = await desktopContext.newPage();
  console.log('Logging in to distributor session (Desktop)...');
  await desktopPage.goto(`${BASE_URL}/d/login?lang=en`, { waitUntil: 'networkidle' });

  try {
    const demoBtn = desktopPage.locator('button:has-text("Quick 1-Click Demo Unlock"), button:has-text("डेमो अनलॉक")');
    if (await demoBtn.count() > 0) {
      await demoBtn.first().click();
      await desktopPage.waitForURL('**/d/dashboard**', { timeout: 10000 }).catch(() => {});
      await desktopPage.waitForTimeout(1000);
    }
  } catch (e) {
    console.log('Desktop login note:', e.message);
  }

  // --- CAPTURE 1: DESKTOP GST TAX INVOICE ---
  console.log('Navigating to bill page (Desktop)...');
  await desktopPage.goto(BILL_URL, { waitUntil: 'networkidle' });
  await desktopPage.waitForTimeout(1500);

  const gstBtn = desktopPage.locator('button:has-text("Apply HSN GST")');
  if (await gstBtn.count() > 0) {
    await gstBtn.click();
    await desktopPage.waitForTimeout(600);
  }

  const desktopGstPath = path.join(ARTIFACTS_DIR, 'gst_bill_desktop_view.png');
  console.log('Capturing Desktop GST View:', desktopGstPath);
  await desktopPage.screenshot({ path: desktopGstPath, fullPage: true });

  // --- CAPTURE 2: DESKTOP STANDARD BILL ---
  console.log('Switching to Standard Bill (Desktop)...');
  const stdBtn = desktopPage.locator('button:has-text("Standard Bill")');
  if (await stdBtn.count() > 0) {
    await stdBtn.click();
    await desktopPage.waitForTimeout(600);
  }

  const desktopStdPath = path.join(ARTIFACTS_DIR, 'standard_bill_desktop_view.png');
  console.log('Capturing Desktop Standard View:', desktopStdPath);
  await desktopPage.screenshot({ path: desktopStdPath, fullPage: true });

  await desktopContext.close();

  // ==========================================
  // 2. MOBILE CONTEXT (Strict iPhone 13 / 390x844 pixel-matching)
  // ==========================================
  const mobileContext = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
    userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 16_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.0 Mobile/15E148 Safari/604.1',
  });

  const mobilePage = await mobileContext.newPage();
  console.log('Logging in to distributor session (Mobile)...');
  await mobilePage.goto(`${BASE_URL}/d/login?lang=en`, { waitUntil: 'networkidle' });

  try {
    const demoBtn = mobilePage.locator('button:has-text("Quick 1-Click Demo Unlock"), button:has-text("डेमो अनलॉक")');
    if (await demoBtn.count() > 0) {
      await demoBtn.first().click();
      await mobilePage.waitForURL('**/d/dashboard**', { timeout: 10000 }).catch(() => {});
      await mobilePage.waitForTimeout(1000);
    }
  } catch (e) {
    console.log('Mobile login note:', e.message);
  }

  // --- CAPTURE 3: MOBILE GST TAX INVOICE ---
  console.log('Navigating to bill page (Mobile)...');
  await mobilePage.goto(BILL_URL, { waitUntil: 'networkidle' });
  await mobilePage.waitForTimeout(1500);

  const mGstBtn = mobilePage.locator('button:has-text("Apply HSN GST")');
  if (await mGstBtn.count() > 0) {
    await mGstBtn.click();
    await mobilePage.waitForTimeout(600);
  }

  // Viewport screenshot (matches exact screen size in user reference)
  const mobileGstPath = path.join(ARTIFACTS_DIR, 'gst_bill_mobile_view.png');
  console.log('Capturing Mobile GST Viewport:', mobileGstPath);
  await mobilePage.screenshot({ path: mobileGstPath, fullPage: false });

  // Full page scrolled screenshot
  const mobileGstFullPath = path.join(ARTIFACTS_DIR, 'gst_bill_mobile_full.png');
  console.log('Capturing Mobile GST Full Page:', mobileGstFullPath);
  await mobilePage.screenshot({ path: mobileGstFullPath, fullPage: true });

  // --- CAPTURE 4: MOBILE STANDARD BILL ---
  console.log('Switching to Standard Bill (Mobile)...');
  const mStdBtn = mobilePage.locator('button:has-text("Standard Bill")');
  if (await mStdBtn.count() > 0) {
    await mStdBtn.click();
    await mobilePage.waitForTimeout(600);
  }

  const mobileStdPath = path.join(ARTIFACTS_DIR, 'standard_bill_mobile_view.png');
  console.log('Capturing Mobile Standard Viewport:', mobileStdPath);
  await mobilePage.screenshot({ path: mobileStdPath, fullPage: false });

  const mobileStdFullPath = path.join(ARTIFACTS_DIR, 'standard_bill_mobile_full.png');
  console.log('Capturing Mobile Standard Full Page:', mobileStdFullPath);
  await mobilePage.screenshot({ path: mobileStdFullPath, fullPage: true });

  await mobileContext.close();
  await browser.close();
  console.log('All screenshots captured successfully!');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
