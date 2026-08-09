/**
 * StackRadar Technology Fingerprint Signatures Database
 * Contains pattern matchers for headers, HTML scripts/meta tags, cookies, and DNS records.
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

  // Analytics, Payments & Tools
  {
    name: 'Google Analytics',
    category: 'Analytics',
    icon: 'googleanalytics',
    confidence: 'high',
    htmlPatterns: [/googletagmanager\.com\/gtag\/js/, /google-analytics\.com\/analytics\.js/, /ga\('create'/],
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
  const headerKeys = Object.keys(headers).reduce((acc, k) => {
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

    // Check HTML if not already matched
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
