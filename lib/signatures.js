/**
 * StackRadar Technology Fingerprint Signatures Database
 * Expanded catalog containing pattern matchers for headers, HTML scripts/meta tags, and cookies.
 */

const SIGNATURES = [
  // Frontend Frameworks & Libraries
  {
    name: 'React',
    category: 'Frontend Framework',
    icon: 'react',
    confidence: 'high',
    htmlPatterns: [/data-reactroot/, /_reactListening/, /__NEXT_DATA__/, /react-dom/i],
    headers: {}
  },
  {
    name: 'Next.js',
    category: 'Web Framework',
    icon: 'nextjs',
    confidence: 'high',
    htmlPatterns: [/__NEXT_DATA__/, /_next\/static/],
    headers: { 'x-nextjs-page': /.*/, 'x-powered-by': /Next\.js/i }
  },
  {
    name: 'Vue.js',
    category: 'Frontend Framework',
    icon: 'vue',
    confidence: 'high',
    htmlPatterns: [/data-v-[a-f0-9]/, /vue-router/, /__vue__/],
    headers: {}
  },
  {
    name: 'Nuxt.js',
    category: 'Web Framework',
    icon: 'nuxtjs',
    confidence: 'high',
    htmlPatterns: [/__NUXT__/, /_nuxt\//],
    headers: { 'x-powered-by': /Nuxt/i }
  },
  {
    name: 'Angular',
    category: 'Frontend Framework',
    icon: 'angular',
    confidence: 'high',
    htmlPatterns: [/ng-version=/, /ng-app=/, /data-ng-/, /_ngcontent-/],
    headers: {}
  },
  {
    name: 'Svelte / SvelteKit',
    category: 'Frontend Framework',
    icon: 'svelte',
    confidence: 'high',
    htmlPatterns: [/svelte-[a-z0-9]/, /__sveltekit/],
    headers: {}
  },
  {
    name: 'Astro',
    category: 'Web Framework',
    icon: 'astro',
    confidence: 'high',
    htmlPatterns: [/data-astro-cid/, /astro-island/],
    headers: {}
  },
  {
    name: 'Remix',
    category: 'Web Framework',
    icon: 'remix',
    confidence: 'high',
    htmlPatterns: [/__remixContext/],
    headers: {}
  },
  {
    name: 'Alpine.js',
    category: 'Frontend Library',
    icon: 'alpine',
    confidence: 'high',
    htmlPatterns: [/x-data=/, /x-init=/, /x-bind=/],
    headers: {}
  },
  {
    name: 'HTMX',
    category: 'Frontend Library',
    icon: 'htmx',
    confidence: 'high',
    htmlPatterns: [/hx-get=/, /hx-post=/, /hx-target=/, /htmx\.min\.js/],
    headers: {}
  },
  {
    name: 'Tailwind CSS',
    category: 'UI Framework',
    icon: 'tailwind',
    confidence: 'medium',
    htmlPatterns: [/tailwind/i, /class="[^"]*(?:flex|grid|hidden|px-|py-|text-|bg-|shadow-)[^"]*"/],
    headers: {}
  },
  {
    name: 'Bootstrap',
    category: 'UI Framework',
    icon: 'bootstrap',
    confidence: 'high',
    htmlPatterns: [/bootstrap(?:\.min)?\.(?:css|js)/i, /class="[^"]*(?:container|row|col-md-|btn-primary)[^"]*"/],
    headers: {}
  },

  // E-Commerce & CMS
  {
    name: 'Shopify',
    category: 'E-Commerce',
    icon: 'shopify',
    confidence: 'high',
    htmlPatterns: [/cdn\.shopify\.com/, /Shopify\.shop/, /Shopify\.theme/],
    headers: { 'x-shopify-stage': /.*/, 'server': /cloudflare/i }
  },
  {
    name: 'WordPress',
    category: 'CMS',
    icon: 'wordpress',
    confidence: 'high',
    htmlPatterns: [/wp-content\//, /wp-includes\//, /<meta name="generator" content="WordPress/i],
    headers: { 'x-pingback': /xmlrpc\.php/i }
  },
  {
    name: 'Webflow',
    category: 'CMS / Site Builder',
    icon: 'webflow',
    confidence: 'high',
    htmlPatterns: [/assets\.website-files\.com/, /data-wf-page/, /html class="w-mod-/],
    headers: { 'x-webflow-dispatch': /.*/ }
  },
  {
    name: 'Ghost',
    category: 'CMS',
    icon: 'ghost',
    confidence: 'high',
    htmlPatterns: [/ghost-sdk/, /<meta name="generator" content="Ghost/i],
    headers: { 'x-ghost-cache-status': /.*/ }
  },
  {
    name: 'Framer',
    category: 'Site Builder',
    icon: 'framer',
    confidence: 'high',
    htmlPatterns: [/framerusercontent\.com/, /data-framer-name/],
    headers: {}
  },

  // Auth & Backend SaaS
  {
    name: 'Supabase',
    category: 'Backend / Database',
    icon: 'supabase',
    confidence: 'high',
    htmlPatterns: [/supabase-js/, /\.supabase\.co/],
    headers: {}
  },
  {
    name: 'Firebase',
    category: 'Backend / Auth',
    icon: 'firebase',
    confidence: 'high',
    htmlPatterns: [/firebasejs/, /firebaseapp\.com/],
    headers: {}
  },
  {
    name: 'Clerk',
    category: 'Authentication',
    icon: 'clerk',
    confidence: 'high',
    htmlPatterns: [/clerk\.browser/, /clerk-db-/],
    headers: {}
  },
  {
    name: 'Auth0',
    category: 'Authentication',
    icon: 'auth0',
    confidence: 'high',
    htmlPatterns: [/auth0\.min\.js/, /\.auth0\.com/],
    headers: {}
  },

  // Hosting, Infrastructure & CDNs
  {
    name: 'Cloudflare',
    category: 'CDN & Security',
    icon: 'cloudflare',
    confidence: 'high',
    htmlPatterns: [/cf-email/, /__cf_email__/],
    headers: { 'server': /cloudflare/i, 'cf-ray': /.*/ }
  },
  {
    name: 'Vercel',
    category: 'Cloud Infrastructure',
    icon: 'vercel',
    confidence: 'high',
    htmlPatterns: [],
    headers: { 'server': /vercel/i, 'x-vercel-id': /.*/ }
  },
  {
    name: 'Netlify',
    category: 'Cloud Infrastructure',
    icon: 'netlify',
    confidence: 'high',
    htmlPatterns: [],
    headers: { 'server': /netlify/i, 'x-nf-request-id': /.*/ }
  },
  {
    name: 'AWS CloudFront',
    category: 'CDN',
    icon: 'aws',
    confidence: 'high',
    htmlPatterns: [],
    headers: { 'via': /cloudfront/i, 'x-amz-cf-id': /.*/ }
  },
  {
    name: 'Fastly',
    category: 'CDN',
    icon: 'fastly',
    confidence: 'high',
    htmlPatterns: [],
    headers: { 'x-fastly-request-id': /.*/, 'via': /fastly/i }
  },

  // Analytics, Monitoring & Tools
  {
    name: 'PostHog',
    category: 'Analytics',
    icon: 'posthog',
    confidence: 'high',
    htmlPatterns: [/posthog\.com\/static\/array\.js/],
    headers: {}
  },
  {
    name: 'Mixpanel',
    category: 'Analytics',
    icon: 'mixpanel',
    confidence: 'high',
    htmlPatterns: [/cdn\.mxpnl\.com\/libs\/mixpanel/],
    headers: {}
  },
  {
    name: 'Google Analytics',
    category: 'Analytics',
    icon: 'googleanalytics',
    confidence: 'high',
    htmlPatterns: [/googletagmanager\.com\/gtag\/js/, /google-analytics\.com\/analytics\.js/, /ga\('create'/],
    headers: {}
  },
  {
    name: 'Datadog',
    category: 'Monitoring',
    icon: 'datadog',
    confidence: 'high',
    htmlPatterns: [/datadog-rum/],
    headers: {}
  },
  {
    name: 'Sentry',
    category: 'Error Monitoring',
    icon: 'sentry',
    confidence: 'high',
    htmlPatterns: [/browser\.sentry-cdn\.com/, /sentry\.io/],
    headers: {}
  },
  {
    name: 'Segment',
    category: 'Customer Data Platform',
    icon: 'segment',
    confidence: 'high',
    htmlPatterns: [/cdn\.segment\.com\/analytics\.js/],
    headers: {}
  },
  {
    name: 'Stripe',
    category: 'Payment Processor',
    icon: 'stripe',
    confidence: 'high',
    htmlPatterns: [/js\.stripe\.com\/v3/, /checkout\.stripe\.com/],
    headers: {}
  },
  {
    name: 'LemonSqueezy',
    category: 'Payment Processor',
    icon: 'lemonsqueezy',
    confidence: 'high',
    htmlPatterns: [/assets\.lemonsqueezy\.com\/lemon\.js/],
    headers: {}
  },
  {
    name: 'Intercom',
    category: 'Customer Support',
    icon: 'intercom',
    confidence: 'high',
    htmlPatterns: [/widget\.intercom\.io/, /IC\.settings/],
    headers: {}
  },
  {
    name: 'HubSpot',
    category: 'Marketing Automation',
    icon: 'hubspot',
    confidence: 'high',
    htmlPatterns: [/js\.hs-scripts\.com/, /js\.hsforms\.net/],
    headers: {}
  }
];

function matchSignatures(headers, html) {
  const matches = [];
  const headerKeys = Object.keys(headers || {}).reduce((acc, k) => {
    acc[k.toLowerCase()] = headers[k];
    return acc;
  }, {});

  for (const sig of SIGNATURES) {
    let matched = false;

    // Check headers
    for (const [hKey, hRegex] of Object.entries(sig.headers)) {
      const val = headerKeys[hKey.toLowerCase()];
      if (val && hRegex.test(val)) {
        matched = true;
        break;
      }
    }

    // Check HTML if not matched
    if (!matched && html) {
      for (const pattern of sig.htmlPatterns) {
        if (pattern.test(html)) {
          matched = true;
          break;
        }
      }
    }

    if (matched) {
      matches.push({
        name: sig.name,
        category: sig.category,
        icon: sig.icon,
        confidence: sig.confidence
      });
    }
  }

  return matches;
}

module.exports = {
  SIGNATURES,
  matchSignatures
};
