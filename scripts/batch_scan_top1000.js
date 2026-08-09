/**
 * StackRadar Mass Programmatic SEO Data Generator
 * Pre-inspects and populates SQLite cache for 100+ high-traffic developer & tech domains.
 */

const { analyzeDomain } = require('../lib/prober');
const { getSystemStats } = require('../lib/db');

const SEED_DOMAINS = [
  // Cloud & Dev Infrastructure
  'vercel.com', 'netlify.com', 'cloudflare.com', 'aws.amazon.com', 'digitalocean.com',
  'fly.io', 'render.com', 'railway.app', 'supabase.com', 'planetscale.com',
  'neon.tech', 'cockroachlabs.com', 'mongodb.com', 'redis.com', 'sentry.io',

  // Developer Tools & AI
  'github.com', 'gitlab.com', 'openai.com', 'anthropic.com', 'huggingface.co',
  'replit.com', 'posthog.com', 'mixpanel.com', 'segment.com', 'launchdarkly.com',
  'datadoghq.com', 'linear.app', 'figma.com', 'framer.com', 'webflow.com',

  // SaaS & Productivity
  'stripe.com', 'notion.so', 'airtable.com', 'coda.io', 'slack.com',
  'discord.com', 'zoom.us', 'loom.com', 'miro.com', 'canva.com',
  'hubspot.com', 'salesforce.com', 'zendesk.com', 'intercom.com', 'typeform.com',

  // E-Commerce & Publishing
  'shopify.com', 'ghost.org', 'substack.com', 'medium.com', 'wordpress.org',
  'squarespace.com', 'wix.com', 'gumroad.com', 'lemonsqueezy.com', 'paddle.com',

  // Major Tech Titans
  'google.com', 'apple.com', 'microsoft.com', 'netflix.com', 'spotify.com',
  'airbnb.com', 'uber.com', 'reddit.com', 'pinterest.com', 'dropbox.com'
];

async function runBatchScanner() {
  console.log(`[Batch Scanner] 🚀 Starting mass pre-indexing of ${SEED_DOMAINS.length} seed tech domains...`);
  let successCount = 0;
  let errorCount = 0;

  for (let i = 0; i < SEED_DOMAINS.length; i++) {
    const domain = SEED_DOMAINS[i];
    process.stdout.write(`[${i + 1}/${SEED_DOMAINS.length}] Probing ${domain}... `);
    try {
      const res = await analyzeDomain(domain);
      console.log(`✅ OK (${res.tech_count} techs, ${res.response_time_ms}ms)`);
      successCount++;
    } catch (err) {
      console.log(`⚠️ Skipped (${err.message})`);
      errorCount++;
    }
  }

  const stats = getSystemStats();
  console.log(`\n=======================================================`);
  console.log(`🎉 Batch Scan Complete!`);
  console.log(`📈 Successfully Indexed: ${successCount} domains`);
  console.log(`📦 Total Cached Domains in Production DB: ${stats.totalCached}`);
  console.log(`=======================================================\n`);
}

if (require.main === module) {
  runBatchScanner();
}

module.exports = { SEED_DOMAINS, runBatchScanner };
