const { chromium, devices } = require('playwright');
const path = require('path');
const fs = require('fs');

const ARTIFACTS_DIR = 'C:\\Users\\harsh\\.gemini\\antigravity\\brain\\fe8f5507-fca0-4de4-881c-f87774f675fa';
const CHROME_PATH = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const BASE_URL = 'http://localhost:3000';
const BILL_URL = `${BASE_URL}/d/bills/cmwvz9ilj03qsfb8fa8stxv63`;

async function main() {
  console.log('Launching browser to capture improved bill screenshots...');
  const browser = await chromium.launch({
    executablePath: CHROME_PATH,
    headless: true,
  });

  // ==========================================
  // 1. MOBILE CONTEXT (Matching user's mobile phone)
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

  // --- CAPTURE 1: MOBILE GST TAX INVOICE ---
  console.log('Navigating to bill page (Mobile)...');
  await mobilePage.goto(BILL_URL, { waitUntil: 'networkidle' });
  await mobilePage.waitForTimeout(1000);

  const mGstBtn = mobilePage.locator('button:has-text("Apply HSN GST"), button:has-text("एचएसएन जीएसटी")');
  if (await mGstBtn.count() > 0) {
    await mGstBtn.click();
    await mobilePage.waitForTimeout(500);
  }

  const mobileGstPath = path.join(ARTIFACTS_DIR, 'bill_improved_mobile_gst.png');
  console.log('Capturing Mobile GST Viewport:', mobileGstPath);
  await mobilePage.screenshot({ path: mobileGstPath, fullPage: false });

  const mobileGstFullPath = path.join(ARTIFACTS_DIR, 'bill_improved_mobile_gst_full.png');
  console.log('Capturing Mobile GST Full Page:', mobileGstFullPath);
  await mobilePage.screenshot({ path: mobileGstFullPath, fullPage: true });

  // --- CAPTURE 2: MOBILE STANDARD BILL ---
  console.log('Switching to Standard Bill (Mobile)...');
  const mStdBtn = mobilePage.locator('button:has-text("Standard Bill"), button:has-text("सामान्य")');
  if (await mStdBtn.count() > 0) {
    await mStdBtn.click();
    await mobilePage.waitForTimeout(500);
  }

  const mobileStdPath = path.join(ARTIFACTS_DIR, 'bill_improved_mobile_standard.png');
  console.log('Capturing Mobile Standard Viewport:', mobileStdPath);
  await mobilePage.screenshot({ path: mobileStdPath, fullPage: false });

  await mobileContext.close();

  // ==========================================
  // 2. DESKTOP CONTEXT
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
  } catch (e) {}

  console.log('Navigating to bill page (Desktop)...');
  await desktopPage.goto(BILL_URL, { waitUntil: 'networkidle' });
  await desktopPage.waitForTimeout(1000);

  const desktopGstPath = path.join(ARTIFACTS_DIR, 'bill_improved_desktop_gst.png');
  console.log('Capturing Desktop GST View:', desktopGstPath);
  await desktopPage.screenshot({ path: desktopGstPath, fullPage: true });

  await desktopContext.close();
  await browser.close();
  console.log('All improved screenshots captured successfully!');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
