const puppeteer = require('puppeteer');

(async () => {
  console.log('🚀 Starting Full E2E Headless Chrome Test against Production...');
  const browser = await puppeteer.launch({
    headless: true,
    args: ['--no-sandbox', '--disable-setuid-sandbox']
  });

  const page = await browser.newPage();

  try {
    // Step 1: Load Production Home Page
    console.log('📍 1. Loading https://hopeful-chandrasekhar.vercel.app...');
    await page.goto('https://hopeful-chandrasekhar.vercel.app', { waitUntil: 'networkidle2', timeout: 30000 });
    const title = await page.title();
    console.log(`   ✓ Page Title: "${title}"`);

    // Step 2: Test Hero Domain Scanner Form
    console.log('📍 2. Testing Hero Domain Scanner with "stripe.com"...');
    await page.type('#domain-input', 'stripe.com');
    await page.click('#scan-btn');
    await page.waitForSelector('#live-result.active', { timeout: 15000 });
    console.log('   ✓ Domain scan completed! Live scan results rendered on page.');

    // Step 3: Test Pricing & Checkout Modal Opening
    console.log('📍 3. Navigating to Pricing and clicking "Subscribe Starter"...');
    await page.evaluate(() => {
      document.querySelector("button[onclick=\"requestKey('starter')\"]").click();
    });

    await page.waitForSelector('#checkout-modal', { visible: true, timeout: 5000 });
    console.log('   ✓ Glassmorphic checkout modal opened smoothly!');

    // Step 4: Submit Checkout Form
    const testEmail = `e2e_tester_${Date.now()}@stackradar.io`;
    console.log(`📍 4. Submitting checkout form with email: ${testEmail}...`);
    await page.type('#modal-email-input', testEmail);
    await page.click('#modal-submit-btn');

    // Step 5: Verify In-Page Success State
    await page.waitForSelector('#modal-success-state', { visible: true, timeout: 15000 });
    const generatedKey = await page.$eval('#modal-key-output', el => el.value);
    console.log(`   ✓ Checkout Success! API Key Provisioned: ${generatedKey}`);

    // Step 6: Verify Developer Portal Auto-Load & Key Persistence
    console.log('📍 5. Navigating to Developer Portal /dashboard.html...');
    await page.goto('https://hopeful-chandrasekhar.vercel.app/dashboard.html', { waitUntil: 'networkidle2' });
    
    const dashboardKey = await page.$eval('#dash-key-display', el => el.value);
    console.log(`   ✓ Dashboard loaded! Active Key Display: ${dashboardKey}`);

    if (dashboardKey === generatedKey) {
      console.log('🎉 Full E2E User Flow Test PASSED 100%! API key successfully persisted & loaded into dashboard.');
    } else {
      console.error(`❌ Mismatch: Dashboard key (${dashboardKey}) != Generated key (${generatedKey})`);
    }

  } catch (err) {
    console.error('❌ E2E Test Error:', err.message);
  } finally {
    await browser.close();
  }
})();
