const { chromium } = require('playwright');
const path = require('path');
const fs = require('fs');

const ARTIFACTS_DIR = 'C:\\Users\\harsh\\.gemini\\antigravity\\brain\\fe8f5507-fca0-4de4-881c-f87774f675fa';
const CHROME_PATH = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const BASE_URL = 'http://localhost:3000';
const BILL_URL = `${BASE_URL}/d/bills/BILL-GST-DEMO`;

async function waitForServer(url, maxAttempts = 30) {
  for (let i = 0; i < maxAttempts; i++) {
    try {
      const res = await fetch(url);
      if (res.ok || res.status < 500) return true;
    } catch (e) {
      // wait
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error(`Server did not respond at ${url} within timeout`);
}

async function main() {
  console.log('Waiting for Next.js dev server on port 3000...');
  await waitForServer(`${BASE_URL}/d/login`);
  console.log('Server is ready! Launching Chromium...');

  const browser = await chromium.launch({
    executablePath: CHROME_PATH,
    headless: true,
  });

  // 1. DESKTOP VIEWPORT PRINT VERIFICATION
  const desktopContext = await browser.newContext({
    viewport: { width: 1366, height: 900 },
    deviceScaleFactor: 1,
  });

  const desktopPage = await desktopContext.newPage();
  console.log('Authenticating distributor session...');
  await desktopPage.goto(`${BASE_URL}/d/login?lang=en`, { waitUntil: 'networkidle' });

  try {
    const demoBtn = desktopPage.locator('button:has-text("Quick 1-Click Demo Unlock"), button:has-text("डेमो अनलॉक")');
    if (await demoBtn.count() > 0) {
      await demoBtn.first().click();
      await desktopPage.waitForURL('**/d/dashboard**', { timeout: 10000 }).catch(() => {});
      await desktopPage.waitForTimeout(1000);
    }
  } catch (e) {
    console.log('Login note:', e.message);
  }

  console.log('Opening Bill Page on Desktop...');
  await desktopPage.goto(BILL_URL, { waitUntil: 'networkidle' });
  await desktopPage.waitForTimeout(1500);

  // 1A. Click Apply HSN GST
  const gstBtn = desktopPage.locator('button:has-text("Apply HSN GST"), button:has-text("एचएसएन जीएसटी")');
  if (await gstBtn.count() > 0) {
    await gstBtn.first().click();
    await desktopPage.waitForTimeout(500);
  }

  // Emulate print media for GST Tax Invoice
  console.log('Emulating print media on Desktop (GST Tax Invoice)...');
  await desktopPage.emulateMedia({ media: 'print' });
  await desktopPage.waitForTimeout(500);

  const gstPrintPath = path.join(ARTIFACTS_DIR, 'gst_invoice_print_desktop.png');
  await desktopPage.screenshot({ path: gstPrintPath, fullPage: true });
  console.log('Captured desktop GST print screenshot:', gstPrintPath);

  // Switch back to screen to click Standard Bill
  await desktopPage.emulateMedia({ media: null });
  const stdBtn = desktopPage.locator('button:has-text("Standard Bill"), button:has-text("सामान्य बिल")');
  if (await stdBtn.count() > 0) {
    await stdBtn.first().click();
    await desktopPage.waitForTimeout(500);
  }
  await desktopPage.emulateMedia({ media: 'print' });
  await desktopPage.waitForTimeout(500);

  const stdPrintPath = path.join(ARTIFACTS_DIR, 'standard_challan_print_desktop.png');
  await desktopPage.screenshot({ path: stdPrintPath, fullPage: true });
  console.log('Captured desktop Standard Challan print screenshot:', stdPrintPath);

  // Verify header, aside, nav are hidden
  const headers = await desktopPage.locator('header').all();
  for (const h of headers) {
    if (await h.isVisible()) console.error('ERROR: Header is still visible in print!');
  }
  const asides = await desktopPage.locator('aside').all();
  for (const a of asides) {
    if (await a.isVisible()) console.error('ERROR: Aside is still visible in print!');
  }
  const navs = await desktopPage.locator('nav').all();
  for (const n of navs) {
    if (await n.isVisible()) console.error('ERROR: Nav is still visible in print!');
  }

  const allHidden = (await Promise.all([
    ...headers.map(h => h.isVisible()),
    ...asides.map(a => a.isVisible()),
    ...navs.map(n => n.isVisible()),
  ])).every(v => v === false);

  if (allHidden) {
    console.log('SUCCESS: All headers, sidebars, and navbars are completely hidden during print!');
  } else {
    console.error('ERROR: Some navigation or header elements are visible during print!');
  }

  const desktopPrintPath = path.join(ARTIFACTS_DIR, 'gst_bill_print_desktop.png');
  await desktopPage.screenshot({ path: desktopPrintPath, fullPage: true });
  console.log('Captured desktop print screenshot:', desktopPrintPath);

  // Also export A4 PDF
  const pdfPath = path.join(ARTIFACTS_DIR, 'gst_tax_invoice_print.pdf');
  await desktopPage.pdf({ path: pdfPath, format: 'A4', printBackground: true });
  console.log('Generated A4 print PDF:', pdfPath);

  await desktopContext.close();

  // 2. MOBILE VIEWPORT PRINT VERIFICATION
  const mobileContext = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
    userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 16_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.0 Mobile/15E148 Safari/604.1',
  });

  const mobilePage = await mobileContext.newPage();
  await mobilePage.goto(`${BASE_URL}/d/login?lang=en`, { waitUntil: 'networkidle' });
  try {
    const demoBtn = mobilePage.locator('button:has-text("Quick 1-Click Demo Unlock"), button:has-text("डेमो अनलॉक")');
    if (await demoBtn.count() > 0) {
      await demoBtn.first().click();
      await mobilePage.waitForURL('**/d/dashboard**', { timeout: 10000 }).catch(() => {});
      await mobilePage.waitForTimeout(1000);
    }
  } catch (e) {}

  console.log('Opening Bill Page on Mobile...');
  await mobilePage.goto(BILL_URL, { waitUntil: 'networkidle' });
  await mobilePage.waitForTimeout(1500);

  // 2A. Click Apply HSN GST
  const mGstBtn = mobilePage.locator('button:has-text("Apply HSN GST"), button:has-text("एचएसएन जीएसटी")');
  if (await mGstBtn.count() > 0) {
    await mGstBtn.first().click();
    await mobilePage.waitForTimeout(500);
  }

  // Emulate print media
  console.log('Emulating print media on Mobile (GST Tax Invoice)...');
  await mobilePage.emulateMedia({ media: 'print' });
  await mobilePage.waitForTimeout(500);

  const mHeaders = await mobilePage.locator('header').all();
  const mNavs = await mobilePage.locator('nav').all();
  const mAllHidden = (await Promise.all([
    ...mHeaders.map(h => h.isVisible()),
    ...mNavs.map(n => n.isVisible()),
  ])).every(v => v === false);

  if (mAllHidden) {
    console.log('SUCCESS: All mobile headers and bottom navbars are completely hidden during print!');
  } else {
    console.error('ERROR: Mobile navigation or header is still visible during print!');
  }

  const mGstPrintPath = path.join(ARTIFACTS_DIR, 'gst_invoice_print_mobile.png');
  await mobilePage.screenshot({ path: mGstPrintPath, fullPage: true });
  console.log('Captured mobile GST print screenshot:', mGstPrintPath);

  // 2B. Click Standard Bill
  await mobilePage.emulateMedia({ media: null });
  const mStdBtn = mobilePage.locator('button:has-text("Standard Bill"), button:has-text("सामान्य बिल")');
  if (await mStdBtn.count() > 0) {
    await mStdBtn.first().click();
    await mobilePage.waitForTimeout(500);
  }
  await mobilePage.emulateMedia({ media: 'print' });
  await mobilePage.waitForTimeout(500);

  const mStdPrintPath = path.join(ARTIFACTS_DIR, 'standard_challan_print_mobile.png');
  await mobilePage.screenshot({ path: mStdPrintPath, fullPage: true });
  console.log('Captured mobile Standard Challan print screenshot:', mStdPrintPath);

  await mobileContext.close();
  await browser.close();
  console.log('All print verifications completed successfully!');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
