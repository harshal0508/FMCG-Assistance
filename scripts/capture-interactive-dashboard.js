const { chromium } = require('playwright');
const path = require('path');
const fs = require('fs');

const ARTIFACTS_DIR = 'C:\\Users\\harsh\\.gemini\\antigravity\\brain\\fe8f5507-fca0-4de4-881c-f87774f675fa';
const CHROME_PATH = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const BASE_URL = 'http://localhost:3000';

async function main() {
  console.log('Launching browser...');
  const browser = await chromium.launch({
    executablePath: CHROME_PATH,
    headless: true,
  });

  const context = await browser.newContext({
    viewport: { width: 1280, height: 900 }
  });

  const page = await context.newPage();

  console.log('Logging into distributor portal...');
  await page.goto(`${BASE_URL}/d/login?lang=en`, { waitUntil: 'networkidle' });

  try {
    const demoBtn = page.locator('button:has-text("Quick 1-Click Demo Unlock")');
    if (await demoBtn.count() > 0) {
      await demoBtn.click();
      await page.waitForURL('**/d/dashboard**', { timeout: 10000 }).catch(() => {});
      await page.waitForTimeout(1000);
    }
  } catch (e) {
    console.log('Login note:', e.message);
  }

  await page.goto(`${BASE_URL}/d/dashboard?lang=en`, { waitUntil: 'networkidle' });
  await page.waitForTimeout(1000);

  // 1. Capture Dashboard initial view
  console.log('Capturing dashboard overview...');
  await page.screenshot({
    path: path.join(ARTIFACTS_DIR, 'dashboard_interactive_overview.png'),
    fullPage: false,
  });

  // 2. Click "Orders Today" card
  console.log('Testing Orders Today card...');
  const ordersTodayCard = page.locator('[data-testid="metric-orders-today"]');
  if (await ordersTodayCard.count() > 0) {
    await ordersTodayCard.click();
    await page.waitForSelector('[data-testid="drilldown-drawer"]', { timeout: 3000 });
    await page.waitForTimeout(500);
    await page.screenshot({
      path: path.join(ARTIFACTS_DIR, 'dashboard_orders_today_drawer.png'),
    });
    // Close modal
    await page.locator('[data-testid="close-drawer-btn"]').click();
    await page.waitForTimeout(400);
  }

  // 3. Click "To Pack" card
  console.log('Testing To Pack card...');
  const toPackCard = page.locator('[data-testid="metric-to-pack"]');
  if (await toPackCard.count() > 0) {
    await toPackCard.click();
    await page.waitForSelector('[data-testid="drilldown-drawer"]', { timeout: 3000 });
    await page.waitForTimeout(500);
    await page.screenshot({
      path: path.join(ARTIFACTS_DIR, 'dashboard_to_pack_drawer.png'),
    });
    await page.locator('[data-testid="close-drawer-btn"]').click();
    await page.waitForTimeout(400);
  }

  // 4. Click "Pending Collection" card
  console.log('Testing Pending Collection card...');
  const pendingCollectionCard = page.locator('[data-testid="metric-pending-collection"]');
  if (await pendingCollectionCard.count() > 0) {
    await pendingCollectionCard.click();
    await page.waitForSelector('[data-testid="drilldown-drawer"]', { timeout: 3000 });
    await page.waitForTimeout(500);
    await page.screenshot({
      path: path.join(ARTIFACTS_DIR, 'dashboard_pending_collection_drawer.png'),
    });
    await page.locator('[data-testid="close-drawer-btn"]').click();
    await page.waitForTimeout(400);
  }

  // 5. Click "Quiet Shops" card
  console.log('Testing Quiet Shops card...');
  const quietShopsCard = page.locator('[data-testid="metric-quiet-shops"]');
  if (await quietShopsCard.count() > 0) {
    await quietShopsCard.click();
    await page.waitForSelector('[data-testid="drilldown-drawer"]', { timeout: 3000 });
    await page.waitForTimeout(500);
    await page.screenshot({
      path: path.join(ARTIFACTS_DIR, 'dashboard_quiet_shops_drawer.png'),
    });
    await page.locator('[data-testid="close-drawer-btn"]').click();
    await page.waitForTimeout(400);
  }

  // 6. Click a week in the Weekly Order Volume chart
  console.log('Testing Weekly Order Volume chart bar...');
  const weekBars = page.locator('[data-testid^="week-bar-"]');
  const weekBarCount = await weekBars.count();
  console.log(`Found ${weekBarCount} week bars.`);
  if (weekBarCount > 0) {
    // Click week bar 6 (e.g. Wk -1)
    await weekBars.nth(Math.min(6, weekBarCount - 1)).click();
    await page.waitForSelector('[data-testid="drilldown-drawer"]', { timeout: 3000 });
    await page.waitForTimeout(500);
    await page.screenshot({
      path: path.join(ARTIFACTS_DIR, 'dashboard_weekly_trend_drawer.png'),
    });
    await page.locator('[data-testid="close-drawer-btn"]').click();
    await page.waitForTimeout(400);
  }

  // 7. Click a market area in Revenue by Market Area
  console.log('Testing Revenue by Market Area row...');
  const areaRows = page.locator('[data-testid^="area-row-"]');
  const areaRowCount = await areaRows.count();
  console.log(`Found ${areaRowCount} market area rows.`);
  if (areaRowCount > 0) {
    await areaRows.first().click();
    await page.waitForSelector('[data-testid="drilldown-drawer"]', { timeout: 3000 });
    await page.waitForTimeout(500);
    await page.screenshot({
      path: path.join(ARTIFACTS_DIR, 'dashboard_area_revenue_drawer.png'),
    });
    await page.locator('[data-testid="close-drawer-btn"]').click();
    await page.waitForTimeout(400);
  }

  // 8. Capture mobile drawer view (e.g. Pending Collection on iPhone viewport)
  console.log('Testing mobile drawer view...');
  const mobilePage = await context.newPage();
  await mobilePage.setViewportSize({ width: 390, height: 844 });
  await mobilePage.goto(`${BASE_URL}/d/dashboard?lang=en`, { waitUntil: 'networkidle' });
  await mobilePage.waitForTimeout(800);

  const mobilePendingCard = mobilePage.locator('[data-testid="metric-pending-collection"]');
  if (await mobilePendingCard.count() > 0) {
    await mobilePendingCard.click();
    await mobilePage.waitForSelector('[data-testid="drilldown-drawer"]', { timeout: 3000 });
    await mobilePage.waitForTimeout(500);
    await mobilePage.screenshot({
      path: path.join(ARTIFACTS_DIR, 'dashboard_pending_collection_mobile.png'),
    });
  }

  await browser.close();
  console.log('All interactive screenshots captured successfully!');
}

main().catch((err) => {
  console.error('Error running capture:', err);
  process.exit(1);
});
