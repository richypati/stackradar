/**
 * StackRadar Technology Fingerprint Signatures Database
 * Expanded catalog containing pattern matchers, categories, and estimated monthly software costs ($/mo).
 */

export interface TechSignature {
  name: string;
  category: string;
  icon: string;
  confidence: string;
  estimated_cost: number;
  htmlPatterns?: RegExp[];
  headers?: Record<string, RegExp>;
}

export const SIGNATURES: TechSignature[] = [
  // Frontend Frameworks & Libraries
  {
    name: 'React',
    category: 'Frontend Framework',
    icon: 'react',
    confidence: 'high',
    estimated_cost: 0,
    htmlPatterns: [/data-reactroot/, /_reactListening/, /__NEXT_DATA__/, /react-dom/i],
    headers: {}
  },
  {
    name: 'Next.js',
    category: 'Web Framework',
    icon: 'nextjs',
    confidence: 'high',
    estimated_cost: 200,
    htmlPatterns: [/__NEXT_DATA__/, /_next\/static/],
    headers: { 'x-nextjs-page': /.*/, 'x-powered-by': /Next\.js/i }
  },
  {
    name: 'Vue.js',
    category: 'Frontend Framework',
    icon: 'vue',
    confidence: 'high',
    estimated_cost: 0,
    htmlPatterns: [/data-v-[a-f0-9]/, /vue-router/, /__vue__/],
    headers: {}
  },
  {
    name: 'Nuxt.js',
    category: 'Web Framework',
    icon: 'nuxtjs',
    confidence: 'high',
    estimated_cost: 200,
    htmlPatterns: [/__NUXT__/, /_nuxt\//],
    headers: { 'x-powered-by': /Nuxt/i }
  },
  {
    name: 'Angular',
    category: 'Frontend Framework',
    icon: 'angular',
    confidence: 'high',
    estimated_cost: 0,
    htmlPatterns: [/ng-version=/, /ng-app=/, /data-ng-/, /_ngcontent-/],
    headers: {}
  },
  {
    name: 'Svelte / SvelteKit',
    category: 'Frontend Framework',
    icon: 'svelte',
    confidence: 'high',
    estimated_cost: 150,
    htmlPatterns: [/svelte-[a-z0-9]/, /__sveltekit/],
    headers: {}
  },
  {
    name: 'Astro',
    category: 'Web Framework',
    icon: 'astro',
    confidence: 'high',
    estimated_cost: 150,
    htmlPatterns: [/data-astro-cid/, /astro-island/],
    headers: {}
  },
  {
    name: 'Remix',
    category: 'Web Framework',
    icon: 'remix',
    confidence: 'high',
    estimated_cost: 200,
    htmlPatterns: [/__remixContext/],
    headers: {}
  },
  {
    name: 'Alpine.js',
    category: 'Frontend Library',
    icon: 'alpine',
    confidence: 'high',
    estimated_cost: 0,
    htmlPatterns: [/x-data=/, /x-init=/, /x-bind=/],
    headers: {}
  },
  {
    name: 'HTMX',
    category: 'Frontend Library',
    icon: 'htmx',
    confidence: 'high',
    estimated_cost: 0,
    htmlPatterns: [/hx-get=/, /hx-post=/, /hx-target=/, /htmx\.min\.js/],
    headers: {}
  },
  {
    name: 'Tailwind CSS',
    category: 'UI Framework',
    icon: 'tailwind',
    confidence: 'medium',
    estimated_cost: 0,
    htmlPatterns: [/tailwind/i, /class="[^"]*(?:flex|grid|hidden|px-|py-|text-|bg-|shadow-)[^"]*"/],
    headers: {}
  },
  {
    name: 'Bootstrap',
    category: 'UI Framework',
    icon: 'bootstrap',
    confidence: 'high',
    estimated_cost: 0,
    htmlPatterns: [/bootstrap(?:\.min)?\.(?:css|js)/i, /class="[^"]*(?:container|row|col-md-|btn-primary)[^"]*"/],
    headers: {}
  },

  // E-Commerce & CMS
  {
    name: 'Shopify',
    category: 'E-Commerce',
    icon: 'shopify',
    confidence: 'high',
    estimated_cost: 350,
    htmlPatterns: [/cdn\.shopify\.com/, /Shopify\.shop/, /Shopify\.theme/],
    headers: { 'x-shopify-stage': /.*/, 'server': /cloudflare/i }
  },
  {
    name: 'WordPress',
    category: 'CMS',
    icon: 'wordpress',
    confidence: 'high',
    estimated_cost: 100,
    htmlPatterns: [/wp-content\//, /wp-includes\//, /<meta name="generator" content="WordPress/i],
    headers: { 'x-pingback': /xmlrpc\.php/i }
  },
  {
    name: 'Webflow',
    category: 'CMS / Site Builder',
    icon: 'webflow',
    confidence: 'high',
    estimated_cost: 250,
    htmlPatterns: [/assets\.website-files\.com/, /data-wf-page/, /html class="w-mod-/],
    headers: { 'x-webflow-dispatch': /.*/ }
  },
  {
    name: 'Ghost',
    category: 'CMS',
    icon: 'ghost',
    confidence: 'high',
    estimated_cost: 90,
    htmlPatterns: [/ghost-sdk/, /<meta name="generator" content="Ghost/i],
    headers: { 'x-ghost-cache-status': /.*/ }
  },
  {
    name: 'Framer',
    category: 'Site Builder',
    icon: 'framer',
    confidence: 'high',
    estimated_cost: 150,
    htmlPatterns: [/framerusercontent\.com/, /data-framer-name/],
    headers: {}
  },

  // Auth & Backend SaaS
  {
    name: 'Supabase',
    category: 'Backend / Database',
    icon: 'supabase',
    confidence: 'high',
    estimated_cost: 300,
    htmlPatterns: [/supabase-js/, /\.supabase\.co/],
    headers: {}
  },
  {
    name: 'Firebase',
    category: 'Backend / Auth',
    icon: 'firebase',
    confidence: 'high',
    estimated_cost: 250,
    htmlPatterns: [/firebasejs/, /firebaseapp\.com/],
    headers: {}
  },
  {
    name: 'Clerk',
    category: 'Authentication',
    icon: 'clerk',
    confidence: 'high',
    estimated_cost: 400,
    htmlPatterns: [/clerk\.browser/, /clerk-db-/],
    headers: {}
  },
  {
    name: 'Auth0',
    category: 'Authentication',
    icon: 'auth0',
    confidence: 'high',
    estimated_cost: 500,
    htmlPatterns: [/auth0\.min\.js/, /\.auth0\.com/],
    headers: {}
  },

  // Hosting, Infrastructure & CDNs
  {
    name: 'Cloudflare',
    category: 'CDN & Security',
    icon: 'cloudflare',
    confidence: 'high',
    estimated_cost: 600,
    htmlPatterns: [/cf-email/, /__cf_email__/],
    headers: { 'server': /cloudflare/i, 'cf-ray': /.*/ }
  },
  {
    name: 'Vercel',
    category: 'Cloud Infrastructure',
    icon: 'vercel',
    confidence: 'high',
    estimated_cost: 400,
    htmlPatterns: [],
    headers: { 'server': /vercel/i, 'x-vercel-id': /.*/ }
  },
  {
    name: 'Netlify',
    category: 'Cloud Infrastructure',
    icon: 'netlify',
    confidence: 'high',
    estimated_cost: 200,
    htmlPatterns: [],
    headers: { 'server': /netlify/i, 'x-nf-request-id': /.*/ }
  },
  {
    name: 'AWS CloudFront',
    category: 'CDN',
    icon: 'aws',
    confidence: 'high',
    estimated_cost: 1200,
    htmlPatterns: [],
    headers: { 'via': /cloudfront/i, 'x-amz-cf-id': /.*/ }
  },
  {
    name: 'Fastly',
    category: 'CDN',
    icon: 'fastly',
    confidence: 'high',
    estimated_cost: 2000,
    htmlPatterns: [],
    headers: { 'x-fastly-request-id': /.*/, 'via': /fastly/i }
  },

  // Analytics, Monitoring & Tools
  {
    name: 'PostHog',
    category: 'Analytics',
    icon: 'posthog',
    confidence: 'high',
    estimated_cost: 450,
    htmlPatterns: [/posthog\.com\/static\/array\.js/],
    headers: {}
  },
  {
    name: 'Mixpanel',
    category: 'Analytics',
    icon: 'mixpanel',
    confidence: 'high',
    estimated_cost: 750,
    htmlPatterns: [/cdn\.mxpnl\.com\/libs\/mixpanel/],
    headers: {}
  },
  {
    name: 'Google Analytics',
    category: 'Analytics',
    icon: 'googleanalytics',
    confidence: 'high',
    estimated_cost: 150,
    htmlPatterns: [/googletagmanager\.com\/gtag\/js/, /google-analytics\.com\/analytics\.js/, /ga\('create'/],
    headers: {}
  },
  {
    name: 'Datadog',
    category: 'Monitoring',
    icon: 'datadog',
    confidence: 'high',
    estimated_cost: 2500,
    htmlPatterns: [/datadog-rum/],
    headers: {}
  },
  {
    name: 'Sentry',
    category: 'Error Monitoring',
    icon: 'sentry',
    confidence: 'high',
    estimated_cost: 350,
    htmlPatterns: [/browser\.sentry-cdn\.com/, /sentry\.io/],
    headers: {}
  },
  {
    name: 'Segment',
    category: 'Customer Data Platform',
    icon: 'segment',
    confidence: 'high',
    estimated_cost: 1200,
    htmlPatterns: [/cdn\.segment\.com\/analytics\.js/],
    headers: {}
  },
  {
    name: 'Stripe',
    category: 'Payment Processor',
    icon: 'stripe',
    confidence: 'high',
    estimated_cost: 1500,
    htmlPatterns: [/js\.stripe\.com\/v3/, /checkout\.stripe\.com/],
    headers: {}
  },
  {
    name: 'LemonSqueezy',
    category: 'Payment Processor',
    icon: 'lemonsqueezy',
    confidence: 'high',
    estimated_cost: 500,
    htmlPatterns: [/assets\.lemonsqueezy\.com\/lemon\.js/],
    headers: {}
  },
  {
    name: 'Intercom',
    category: 'Customer Support',
    icon: 'intercom',
    confidence: 'high',
    estimated_cost: 1800,
    htmlPatterns: [/widget\.intercom\.io/, /IC\.settings/],
    headers: {}
  },
  {
    name: 'HubSpot',
    category: 'Marketing Automation',
    icon: 'hubspot',
    confidence: 'high',
    estimated_cost: 2200,
    htmlPatterns: [/js\.hs-scripts\.com/, /js\.hsforms\.net/],
    headers: {}
  },

  // CDNs & Security
  {
    name: 'Akamai',
    category: 'CDN & Security',
    icon: 'akamai',
    confidence: 'high',
    estimated_cost: 1200,
    htmlPatterns: [],
    headers: { 'x-akamai-transformed': /.*/ }
  },
  {
    name: 'Imperva',
    category: 'CDN & Security',
    icon: 'imperva',
    confidence: 'medium',
    estimated_cost: 1500,
    htmlPatterns: [],
    headers: { 'x-request-id': /.*/, 'server': /Imperva/i }
  },
  {
    name: 'Sucuri',
    category: 'CDN & Security',
    icon: 'sucuri',
    confidence: 'high',
    estimated_cost: 250,
    htmlPatterns: [],
    headers: { 'server': /Sucuri/i }
  },
  {
    name: 'jsDelivr',
    category: 'CDN',
    icon: 'jsdelivr',
    confidence: 'high',
    estimated_cost: 0,
    htmlPatterns: [/cdn\.jsdelivr\.net/],
    headers: {}
  },
  {
    name: 'Bunny',
    category: 'CDN',
    icon: 'bunny',
    confidence: 'high',
    estimated_cost: 100,
    htmlPatterns: [],
    headers: { 'server': /BunnyCDN/i }
  },

  // Auth & Identity
  {
    name: 'Okta',
    category: 'Authentication',
    icon: 'okta',
    confidence: 'high',
    estimated_cost: 400,
    htmlPatterns: [/okta-sign-in/, /\.okta\.com/],
    headers: {}
  },
  {
    name: 'Keycloak',
    category: 'Authentication',
    icon: 'keycloak',
    confidence: 'high',
    estimated_cost: 0,
    htmlPatterns: [/keycloak/],
    headers: { 'x-keycloak': /.*/ }
  },
  {
    name: 'Amazon Cognito',
    category: 'Authentication',
    icon: 'aws',
    confidence: 'high',
    estimated_cost: 100,
    htmlPatterns: [/cognito-identity\.amazonaws\.com/, /amazoncognito\.com/],
    headers: {}
  },

  // CMS
  {
    name: 'Drupal',
    category: 'CMS',
    icon: 'drupal',
    confidence: 'high',
    estimated_cost: 100,
    htmlPatterns: [/drupal\.js/, /drupal-settings-json/],
    headers: { 'x-generator': /Drupal/i }
  },
  {
    name: 'Docusaurus',
    category: 'CMS',
    icon: 'docusaurus',
    confidence: 'medium',
    estimated_cost: 0,
    htmlPatterns: [/docusaurus/],
    headers: {}
  },
  {
    name: 'Sanity',
    category: 'CMS / Headless',
    icon: 'sanity',
    confidence: 'high',
    estimated_cost: 300,
    htmlPatterns: [/\.sanity\.io/, /__sanity/],
    headers: {}
  },
  {
    name: 'Contentful',
    category: 'CMS / Headless',
    icon: 'contentful',
    confidence: 'high',
    estimated_cost: 450,
    htmlPatterns: [/contentful/],
    headers: {}
  },

  // AI Tooling
  {
    name: 'OpenAI',
    category: 'AI Tooling',
    icon: 'openai',
    confidence: 'medium',
    estimated_cost: 500,
    htmlPatterns: [/openai/, /chatgpt/],
    headers: {}
  },
  {
    name: 'Anthropic',
    category: 'AI Tooling',
    icon: 'anthropic',
    confidence: 'medium',
    estimated_cost: 500,
    htmlPatterns: [/anthropic/, /claude/],
    headers: {}
  },
  {
    name: 'LangChain',
    category: 'AI Tooling',
    icon: 'langchain',
    confidence: 'medium',
    estimated_cost: 250,
    htmlPatterns: [/langchain/],
    headers: {}
  },
  {
    name: 'Vercel AI SDK',
    category: 'AI Tooling',
    icon: 'vercel',
    confidence: 'medium',
    estimated_cost: 100,
    htmlPatterns: [/ai-sdk/],
    headers: {}
  },

  // Monitoring
  {
    name: 'Grafana',
    category: 'Monitoring',
    icon: 'grafana',
    confidence: 'high',
    estimated_cost: 500,
    htmlPatterns: [/grafana/],
    headers: {}
  },
  {
    name: 'Kibana',
    category: 'Monitoring',
    icon: 'kibana',
    confidence: 'high',
    estimated_cost: 800,
    htmlPatterns: [/kibana/],
    headers: {}
  },

  // Payments
  {
    name: 'Adyen',
    category: 'Payment Processor',
    icon: 'adyen',
    confidence: 'high',
    estimated_cost: 1000,
    htmlPatterns: [/adyen/],
    headers: { 'x-adyen-*': /.*/ }
  },
  {
    name: 'PayPal',
    category: 'Payment Processor',
    icon: 'paypal',
    confidence: 'high',
    estimated_cost: 1500,
    htmlPatterns: [/paypal\.com/, /paypalobjects/],
    headers: { 'x-paypal-request-id': /.*/ }
  }
];

export function matchSignatures(headers: Record<string, string>, html: string): TechSignature[] {
  const matches: TechSignature[] = [];
  const headerKeys: Record<string, string> = Object.keys(headers || {}).reduce<Record<string, string>>((acc, k) => {
    acc[k.toLowerCase()] = headers[k];
    return acc;
  }, {});

  for (const sig of SIGNATURES) {
    let matched = false;

    // Check headers
    for (const [hKey, hRegex] of Object.entries(sig.headers || {})) {
      const val = headerKeys[hKey.toLowerCase()];
      if (val && hRegex.test(val)) {
        matched = true;
        break;
      }
    }

    // Check HTML if not matched
    if (!matched && html) {
      for (const pattern of sig.htmlPatterns || []) {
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
        confidence: sig.confidence,
        estimated_cost: sig.estimated_cost || 0
      });
    }
  }

  return matches;
}
