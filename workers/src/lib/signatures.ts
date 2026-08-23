/**
 * StackRadar Technology Fingerprint Signatures Database
 * Expanded catalog containing pattern matchers, categories, and estimated monthly software costs ($/mo).
 *
 * Honesty contract (customer-feedback plan):
 *  - `estimated_cost` is only set when a real basis exists; unknown costs are 0 and the budget
 *    model carries the disclaimer + confidence. Never fabricate.
 *  - `source` is a real reference (vendor docs, public response headers, public fingerprint research).
 *  - `evidence` lists example header/HTML patterns seen in the wild.
 */

export interface TechSignature {
  name: string;
  category: string;
  icon: string;
  confidence: string;
  estimated_cost: number;
  htmlPatterns?: RegExp[];
  headers?: Record<string, RegExp>;
  /**
   * CSP host-sources that count as detection evidence ONLY when validated, never
   * as a raw substring match against the whole policy. A host here is evidence
   * when it appears as a host-source in a strong directive (script-src /
   * connect-src / frame-src / worker-src) as a precise (non-wildcard) host. A
   * wildcard (`*.host`) or a weak-directive (img-src / media-src / font-src /
   * style-src / default-src / ...) appearance is only weak evidence and requires
   * a corroborating signal (HTML or a non-CSP header hit) before it is reported.
   * Passive directives (frame-ancestors, report-uri, report-to, base-uri,
   * form-action, ...) are never evidence. This kills the false positives that a
   * broad `content-security-policy` regex produced (e.g. stripe.com exposing
   * `app.contentful.com` in frame-ancestors, or vercel.com allowing `*.contentful.com`
   * in connect-src) without a trusted host-source validation.
   */
  cspHosts?: string[];
  /**
   * Optional hostname gate: when set, the signature is reported only if the
   * probed domain matches at least one of these regexes. Used where a header or
   * HTML pattern is not specific enough on its own — e.g. GitHub Pages is served
   * with the same `server: GitHub.com` header as github.com itself, so a `*.github.io`
   * hostname (or a github.io HTML reference) is required before the Pages label
   * is applied. Prevents a platform self-identifying as its own sub-product.
   */
  domainPatterns?: RegExp[];
  source: string;
  evidence: string[];
}

export interface TechSignatureMatch {
  name: string;
  category: string;
  icon: string;
  confidence: "low" | "medium" | "high";
  estimated_cost: number;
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
    headers: {},
    source: 'existing catalog (public fingerprint research)',
    evidence: ['data-reactroot', 'react-dom/client', 'window.__REACT_DEVTOOLS_GLOBAL_HOOK__']
  },
  {
    name: 'Next.js',
    category: 'Web Framework',
    icon: 'nextjs',
    confidence: 'high',
    estimated_cost: 200,
    htmlPatterns: [/__NEXT_DATA__/, /_next\/static/],
    headers: { 'x-nextjs-page': /.*/, 'x-powered-by': /Next\.js/i },
    source: 'existing catalog (public fingerprint research)',
    evidence: ['x-nextjs-page: /app', '_next/static/chunks', 'x-powered-by: Next.js']
  },
  {
    name: 'Vue.js',
    category: 'Frontend Framework',
    icon: 'vue',
    confidence: 'high',
    estimated_cost: 0,
    htmlPatterns: [/data-v-[a-f0-9]/, /vue-router/, /__vue__/],
    headers: {},
    source: 'existing catalog (public fingerprint research)',
    evidence: ['data-v-7ba5bd90', 'vue-router', 'window.__vue__']
  },
  {
    name: 'Nuxt.js',
    category: 'Web Framework',
    icon: 'nuxtjs',
    confidence: 'high',
    estimated_cost: 200,
    htmlPatterns: [/__NUXT__/, /_nuxt\//],
    headers: { 'x-powered-by': /Nuxt/i },
    source: 'existing catalog (public fingerprint research)',
    evidence: ['window.__NUXT__', '/_nuxt/', 'x-powered-by: Nuxt']
  },
  {
    name: 'Angular',
    category: 'Frontend Framework',
    icon: 'angular',
    confidence: 'high',
    estimated_cost: 0,
    htmlPatterns: [/ng-version=/, /ng-app=/, /data-ng-/, /_ngcontent-/],
    headers: {},
    source: 'existing catalog (public fingerprint research)',
    evidence: ['ng-version="15.2.0"', 'ng-app', '_ngcontent-ng-c123']
  },
  {
    name: 'Svelte / SvelteKit',
    category: 'Frontend Framework',
    icon: 'svelte',
    confidence: 'high',
    estimated_cost: 150,
    htmlPatterns: [/svelte-[a-z0-9]/, /__sveltekit/],
    headers: {},
    source: 'existing catalog (public fingerprint research)',
    evidence: ['svelte-1x2y3z', 'window.__sveltekit', 'svelte.dev']
  },
  {
    name: 'Astro',
    category: 'Web Framework',
    icon: 'astro',
    confidence: 'high',
    estimated_cost: 150,
    htmlPatterns: [/data-astro-cid/, /astro-island/],
    headers: {},
    source: 'existing catalog (public fingerprint research)',
    evidence: ['data-astro-cid-abcdef', 'astro-island', '/_astro/']
  },
  {
    name: 'Remix',
    category: 'Web Framework',
    icon: 'remix',
    confidence: 'high',
    estimated_cost: 200,
    htmlPatterns: [/__remixContext/],
    headers: {},
    source: 'existing catalog (public fingerprint research)',
    evidence: ['window.__remixContext', 'remix.run']
  },
  {
    name: 'Alpine.js',
    category: 'Frontend Library',
    icon: 'alpine',
    confidence: 'high',
    estimated_cost: 0,
    htmlPatterns: [/x-data=/, /x-init=/, /x-bind=/],
    headers: {},
    source: 'existing catalog (public fingerprint research)',
    evidence: ['x-data="{ open: true }"', 'x-init="..."', 'x-on:click']
  },
  {
    name: 'HTMX',
    category: 'Frontend Library',
    icon: 'htmx',
    confidence: 'high',
    estimated_cost: 0,
    htmlPatterns: [/hx-get=/, /hx-post=/, /hx-target=/, /htmx\.min\.js/],
    headers: {},
    source: 'existing catalog (public fingerprint research)',
    evidence: ['hx-get="/items"', 'hx-target="#list"', 'htmx.min.js']
  },
  {
    name: 'Tailwind CSS',
    category: 'UI Framework',
    icon: 'tailwind',
    confidence: 'medium',
    estimated_cost: 0,
    htmlPatterns: [/cdn\.tailwindcss\.com/, /tailwindcss\/dist\//, /tailwindcss(?:@|\.min\.css)/, /tailwind\.config\.(?:js|cjs|mjs|ts)/, /tailwindcss\.com\/docs/],
    headers: {},
    source: 'existing catalog (public fingerprint research)',
    evidence: ['cdn.tailwindcss.com', 'tailwindcss@3.4/dist/tailwind.min.css', 'tailwind.config.js', 'tailwindcss.com/docs']
  },
  {
    name: 'Bootstrap',
    category: 'UI Framework',
    icon: 'bootstrap',
    confidence: 'high',
    estimated_cost: 0,
    htmlPatterns: [/bootstrap(?:\.min)?\.(?:css|js)/i, /cdn\.jsdelivr\.net\/npm\/bootstrap/],
    headers: {},
    source: 'existing catalog (public fingerprint research)',
    evidence: ['bootstrap.min.css', 'bootstrap.bundle.min.js', 'cdn.jsdelivr.net/npm/bootstrap@5.3/dist/css/bootstrap.min.css']
  },

  // E-Commerce & CMS
  {
    name: 'Shopify',
    category: 'E-Commerce',
    icon: 'shopify',
    confidence: 'high',
    estimated_cost: 350,
    htmlPatterns: [/cdn\.shopify\.com/, /Shopify\.shop/, /Shopify\.theme/],
    headers: { 'x-shopify-stage': /.*/ },
    source: 'existing catalog (public fingerprint research)',
    evidence: ['cdn.shopify.com', 'Shopify.shop', 'x-shopify-stage: production']
  },
  {
    name: 'WordPress',
    category: 'CMS',
    icon: 'wordpress',
    confidence: 'high',
    estimated_cost: 100,
    htmlPatterns: [/wp-content\//, /wp-includes\//, /<meta name="generator" content="WordPress/i],
    headers: { 'x-pingback': /xmlrpc\.php/i },
    source: 'existing catalog (public fingerprint research)',
    evidence: ['/wp-content/', '/wp-includes/', 'x-pingback: /xmlrpc.php']
  },
  {
    name: 'Webflow',
    category: 'CMS / Site Builder',
    icon: 'webflow',
    confidence: 'high',
    estimated_cost: 250,
    htmlPatterns: [/assets\.website-files\.com/, /data-wf-page/, /html class="w-mod-/],
    headers: { 'x-webflow-dispatch': /.*/ },
    source: 'existing catalog (public fingerprint research)',
    evidence: ['assets.website-files.com', 'data-wf-page', 'x-webflow-dispatch']
  },
  {
    name: 'Ghost',
    category: 'CMS',
    icon: 'ghost',
    confidence: 'high',
    estimated_cost: 90,
    htmlPatterns: [/ghost-sdk/, /<meta name="generator" content="Ghost/i],
    headers: { 'x-ghost-cache-status': /.*/ },
    source: 'existing catalog (public fingerprint research)',
    evidence: ['ghost-sdk', '<meta name="generator" content="Ghost 5">', 'x-ghost-cache-status']
  },
  {
    name: 'Framer',
    category: 'Site Builder',
    icon: 'framer',
    confidence: 'high',
    estimated_cost: 150,
    htmlPatterns: [/framerusercontent\.com/, /data-framer-name/],
    headers: {},
    source: 'existing catalog (public fingerprint research)',
    evidence: ['framerusercontent.com', 'data-framer-name']
  },

  // Auth & Backend SaaS
  {
    name: 'Supabase',
    category: 'Backend / Database',
    icon: 'supabase',
    confidence: 'high',
    estimated_cost: 300,
    htmlPatterns: [/supabase-js/, /\.supabase\.co/],
    headers: {},
    source: 'existing catalog (public fingerprint research)',
    evidence: ['@supabase/supabase-js', '.supabase.co']
  },
  {
    name: 'Firebase',
    category: 'Backend / Auth',
    icon: 'firebase',
    confidence: 'high',
    estimated_cost: 250,
    htmlPatterns: [/firebasejs/, /firebaseapp\.com/],
    headers: {},
    source: 'existing catalog (public fingerprint research)',
    evidence: ['firebasejs', 'app.firebaseapp.com', 'firebaseapp.com']
  },
  {
    name: 'Clerk',
    category: 'Authentication',
    icon: 'clerk',
    confidence: 'high',
    estimated_cost: 400,
    htmlPatterns: [/clerk\.browser/, /clerk-db-/],
    headers: {},
    source: 'existing catalog (public fingerprint research)',
    evidence: ['clerk.browser.js', 'clerk-db-clerk_test']
  },
  {
    name: 'Auth0',
    category: 'Authentication',
    icon: 'auth0',
    confidence: 'high',
    estimated_cost: 500,
    htmlPatterns: [/auth0\.min\.js/, /\.auth0\.com/],
    headers: {},
    source: 'existing catalog (public fingerprint research)',
    evidence: ['auth0.min.js', 'tenant.auth0.com', 'auth0.openid-configuration']
  },

  // Hosting, Infrastructure & CDNs
  {
    name: 'Cloudflare',
    category: 'CDN & Security',
    icon: 'cloudflare',
    confidence: 'high',
    estimated_cost: 600,
    htmlPatterns: [/cf-email/, /__cf_email__/],
    headers: { 'server': /cloudflare/i, 'cf-ray': /.*/ },
    source: 'existing catalog (public fingerprint research)',
    evidence: ['server: cloudflare', 'cf-ray: 89b1f2a3', '__cf_email__']
  },
  {
    name: 'Vercel',
    category: 'Cloud Infrastructure',
    icon: 'vercel',
    confidence: 'high',
    estimated_cost: 400,
    htmlPatterns: [],
    headers: { 'server': /vercel/i, 'x-vercel-id': /.*/ },
    source: 'existing catalog (public fingerprint research)',
    evidence: ['server: Vercel', 'x-vercel-id: iad1::::', 'x-vercel-cache: HIT']
  },
  {
    name: 'Netlify',
    category: 'Cloud Infrastructure',
    icon: 'netlify',
    confidence: 'high',
    estimated_cost: 200,
    htmlPatterns: [],
    headers: { 'server': /netlify/i, 'x-nf-request-id': /.*/ },
    source: 'existing catalog (public fingerprint research)',
    evidence: ['server: Netlify', 'x-nf-request-id: xyz', 'x-nf-route: /']
  },
  {
    name: 'AWS CloudFront',
    category: 'CDN',
    icon: 'aws',
    confidence: 'high',
    estimated_cost: 1200,
    htmlPatterns: [],
    headers: { 'via': /cloudfront/i, 'x-amz-cf-id': /.*/ },
    source: 'existing catalog (public fingerprint research)',
    evidence: ['via: 1.1 xyz.cloudfront.net', 'x-amz-cf-id: AbC123', 'x-cache: Hit from cloudfront']
  },
  {
    name: 'Fastly',
    category: 'CDN',
    icon: 'fastly',
    confidence: 'high',
    estimated_cost: 2000,
    htmlPatterns: [],
    headers: { 'x-fastly-request-id': /.*/, 'via': /fastly/i },
    source: 'existing catalog (public fingerprint research)',
    evidence: ['x-fastly-request-id: 7a1b', 'via: 1.1 varnish (Fastly)']
  },
  {
    name: 'Pusher',
    category: 'Realtime / Infra',
    icon: 'pusher',
    confidence: 'medium',
    estimated_cost: 0,
    htmlPatterns: [/\.pusher\.com/, /pusher-js/],
    cspHosts: ['pusher.com'],
    source: 'vendor docs',
    evidence: ['ws-us3.pusher.com', 'sockjs-use3.pusher.com', 'pusher-js']
  },

  // Analytics, Monitoring & Tools
  {
    name: 'PostHog',
    category: 'Analytics',
    icon: 'posthog',
    confidence: 'high',
    estimated_cost: 450,
    htmlPatterns: [/posthog\.com\/static\/array\.js/],
    headers: {},
    source: 'existing catalog (public fingerprint research)',
    evidence: ['posthog.com/static/array.js', 'posthog.init(']
  },
  {
    name: 'Mixpanel',
    category: 'Analytics',
    icon: 'mixpanel',
    confidence: 'high',
    estimated_cost: 750,
    htmlPatterns: [/cdn\.mxpnl\.com\/libs\/mixpanel/],
    headers: {},
    source: 'existing catalog (public fingerprint research)',
    evidence: ['cdn.mxpnl.com/libs/mixpanel', 'mixpanel.init(']
  },
  {
    name: 'Google Analytics',
    category: 'Analytics',
    icon: 'googleanalytics',
    confidence: 'high',
    estimated_cost: 150,
    htmlPatterns: [/googletagmanager\.com\/gtag\/js/, /google-analytics\.com\/analytics\.js/, /ga\('create'/],
    headers: {},
    source: 'existing catalog (public fingerprint research)',
    evidence: ['googletagmanager.com/gtag/js?id=G-XXXX', 'google-analytics.com/analytics.js', "ga('create'"]
  },
  {
    name: 'Datadog',
    category: 'Monitoring',
    icon: 'datadog',
    confidence: 'high',
    estimated_cost: 2500,
    htmlPatterns: [/datadog-rum/],
    headers: {},
    source: 'existing catalog (public fingerprint research)',
    evidence: ['datadog-rum', 'datadoghq.com', 'DD_RUM']
  },
  {
    name: 'Sentry',
    category: 'Error Monitoring',
    icon: 'sentry',
    confidence: 'high',
    estimated_cost: 350,
    htmlPatterns: [/browser\.sentry-cdn\.com/, /sentry\.io/],
    cspHosts: ['ingest.sentry.io', 'sentry.io'],
    source: 'existing catalog (public fingerprint research)',
    evidence: ['browser.sentry-cdn.com/xxx.min.js', 'sentry.io', 'window.Sentry']
  },
  {
    name: 'Segment',
    category: 'Customer Data Platform',
    icon: 'segment',
    confidence: 'high',
    estimated_cost: 1200,
    htmlPatterns: [/cdn\.segment\.com\/analytics\.js/],
    headers: {},
    source: 'existing catalog (public fingerprint research)',
    evidence: ['cdn.segment.com/analytics.js', 'segment.com']
  },
  {
    name: 'Stripe',
    category: 'Payment Processor',
    icon: 'stripe',
    confidence: 'high',
    estimated_cost: 1500,
    htmlPatterns: [/js\.stripe\.com\/v3/, /checkout\.stripe\.com/],
    cspHosts: ['js.stripe.com', 'checkout.stripe.com'],
    source: 'existing catalog (public fingerprint research)',
    evidence: ['js.stripe.com/v3', 'checkout.stripe.com', 'stripe-js']
  },
  {
    name: 'LemonSqueezy',
    category: 'Payment Processor',
    icon: 'lemonsqueezy',
    confidence: 'high',
    estimated_cost: 500,
    htmlPatterns: [/assets\.lemonsqueezy\.com\/lemon\.js/],
    headers: {},
    source: 'existing catalog (public fingerprint research)',
    evidence: ['assets.lemonsqueezy.com/lemon.js', 'lemonsqueezy.com']
  },
  {
    name: 'Intercom',
    category: 'Customer Support',
    icon: 'intercom',
    confidence: 'high',
    estimated_cost: 1800,
    htmlPatterns: [/widget\.intercom\.io/, /IC\.settings/],
    headers: {},
    source: 'existing catalog (public fingerprint research)',
    evidence: ['widget.intercom.io/widget/xxx', 'window.intercomSettings']
  },
  {
    name: 'HubSpot',
    category: 'Marketing Automation',
    icon: 'hubspot',
    confidence: 'high',
    estimated_cost: 2200,
    htmlPatterns: [/js\.hs-scripts\.com/, /js\.hsforms\.net/],
    headers: {},
    source: 'existing catalog (public fingerprint research)',
    evidence: ['js.hs-scripts.com/xxx.js', 'js.hsforms.net/forms/v2.js', 'hs-analytics']
  },

  // CDNs & Security
  {
    name: 'Akamai',
    category: 'CDN & Security',
    icon: 'akamai',
    confidence: 'high',
    estimated_cost: 1200,
    htmlPatterns: [],
    headers: { 'x-akamai-transformed': /.*/ },
    source: 'existing catalog (public fingerprint research)',
    evidence: ['x-akamai-transformed: -', 'server: AkamaiGHost']
  },
  {
    name: 'Imperva',
    category: 'CDN & Security',
    icon: 'imperva',
    confidence: 'medium',
    estimated_cost: 1500,
    htmlPatterns: [],
    headers: { 'server': /Imperva/i },
    source: 'existing catalog (public fingerprint research)',
    evidence: ['server: Imperva', 'x-iinfo: 12345', 'incapsula']
  },
  {
    name: 'Sucuri',
    category: 'CDN & Security',
    icon: 'sucuri',
    confidence: 'high',
    estimated_cost: 250,
    htmlPatterns: [],
    headers: { 'server': /Sucuri/i },
    source: 'existing catalog (public fingerprint research)',
    evidence: ['server: Sucuri/Cloudproxy', 'x-sucuri-id']
  },
  {
    name: 'jsDelivr',
    category: 'CDN',
    icon: 'jsdelivr',
    confidence: 'high',
    estimated_cost: 0,
    htmlPatterns: [/cdn\.jsdelivr\.net/],
    headers: {},
    source: 'existing catalog (public fingerprint research)',
    evidence: ['cdn.jsdelivr.net/npm/jquery']
  },
  {
    name: 'Bunny',
    category: 'CDN',
    icon: 'bunny',
    confidence: 'high',
    estimated_cost: 100,
    htmlPatterns: [],
    headers: { 'server': /BunnyCDN/i },
    source: 'existing catalog (public fingerprint research)',
    evidence: ['server: BunnyCDN', 'x-bunny-region']
  },

  // Auth & Identity
  {
    name: 'Okta',
    category: 'Authentication',
    icon: 'okta',
    confidence: 'high',
    estimated_cost: 400,
    htmlPatterns: [/okta-sign-in/, /\.okta\.com/],
    headers: {},
    source: 'existing catalog (public fingerprint research)',
    evidence: ['okta-sign-in', 'tenant.okta.com', 'okta-tenant']
  },
  {
    name: 'Keycloak',
    category: 'Authentication',
    icon: 'keycloak',
    confidence: 'high',
    estimated_cost: 0,
    htmlPatterns: [/keycloak\.org/, /auth\/realms\//, /keycloak\.js/, /login\/keycloak/],
    headers: { 'x-keycloak': /.*/ },
    source: 'existing catalog (public fingerprint research)',
    evidence: ['keycloak.js', 'auth/realms', 'keycloak.org', 'user/login/keycloak']
  },
  {
    name: 'Amazon Cognito',
    category: 'Authentication',
    icon: 'aws',
    confidence: 'high',
    estimated_cost: 100,
    htmlPatterns: [/cognito-identity\.amazonaws\.com/, /amazoncognito\.com/],
    headers: {},
    source: 'existing catalog (public fingerprint research)',
    evidence: ['cognito-identity.us-east-1.amazonaws.com', 'amazoncognito.com']
  },

  // CMS
  {
    name: 'Drupal',
    category: 'CMS',
    icon: 'drupal',
    confidence: 'high',
    estimated_cost: 100,
    htmlPatterns: [/drupal\.js/, /drupal-settings-json/],
    headers: { 'x-generator': /Drupal/i },
    source: 'existing catalog (public fingerprint research)',
    evidence: ['drupal.js', 'drupal-settings-json', 'x-generator: Drupal']
  },
  {
    name: 'Docusaurus',
    category: 'CMS',
    icon: 'docusaurus',
    confidence: 'medium',
    estimated_cost: 0,
    htmlPatterns: [/docusaurus/],
    headers: {},
    source: 'existing catalog (public fingerprint research)',
    evidence: ['docusaurus', 'docs/docusaurus']
  },
  {
    name: 'Sanity',
    category: 'CMS / Headless',
    icon: 'sanity',
    confidence: 'high',
    estimated_cost: 300,
    htmlPatterns: [/\.sanity\.io/, /__sanity/],
    headers: {},
    source: 'existing catalog (public fingerprint research)',
    evidence: ['*.sanity.io', '__sanity', '@sanity/client']
  },
  {
    name: 'Contentful',
    category: 'CMS / Headless',
    icon: 'contentful',
    confidence: 'high',
    estimated_cost: 450,
    htmlPatterns: [/ctfassets\.net/, /cdn\.contentful\.com\/spaces\//, /app\.contentful\.com\/spaces\//, /contentful\.browser/, /@contentful\//],
    cspHosts: ['contentful.com', 'ctfassets.net'],
    source: 'existing catalog (public fingerprint research)',
    evidence: ['assets.ctfassets.net', 'images.ctfassets.net', 'cdn.contentful.com/spaces', 'app.contentful.com', '@contentful/rich-text']
  },

  // AI Tooling
  {
    name: 'OpenAI',
    category: 'AI Tooling',
    icon: 'openai',
    confidence: 'medium',
    estimated_cost: 500,
    htmlPatterns: [/openai\.com/, /chatgpt\.com/, /platform\.openai\.com/],
    headers: {},
    source: 'existing catalog (public fingerprint research)',
    evidence: ['platform.openai.com', 'chatgpt.com', 'openai.com']
  },
  {
    name: 'Anthropic',
    category: 'AI Tooling',
    icon: 'anthropic',
    confidence: 'medium',
    estimated_cost: 500,
    htmlPatterns: [/anthropic\.com/, /@anthropic-ai\//, /\bclaude\.ai\b/],
    headers: {},
    source: 'existing catalog (public fingerprint research)',
    evidence: ['@anthropic-ai/sdk', 'anthropic.com', 'claude.ai']
  },
  {
    name: 'LangChain',
    category: 'AI Tooling',
    icon: 'langchain',
    confidence: 'medium',
    estimated_cost: 250,
    htmlPatterns: [/langchain\.ai/, /@langchain\//, /langchain-js/],
    headers: {},
    source: 'existing catalog (public fingerprint research)',
    evidence: ['langchain-js', 'langchain.ai', '@langchain/core']
  },
  {
    name: 'Vercel AI SDK',
    category: 'AI Tooling',
    icon: 'vercel',
    confidence: 'medium',
    estimated_cost: 100,
    htmlPatterns: [/@ai-sdk\//],
    headers: {},
    source: 'existing catalog (public fingerprint research)',
    evidence: ['@ai-sdk/react', 'ai-sdk.vercel.ai']
  },

  // Monitoring
  {
    name: 'Grafana',
    category: 'Monitoring',
    icon: 'grafana',
    confidence: 'high',
    estimated_cost: 500,
    htmlPatterns: [/grafana\.com/, /grafana\/(?:public\/build|login)/],
    headers: {},
    source: 'existing catalog (public fingerprint research)',
    evidence: ['grafana.com', 'grafana/public/build']
  },
  {
    name: 'Kibana',
    category: 'Monitoring',
    icon: 'kibana',
    confidence: 'high',
    estimated_cost: 800,
    htmlPatterns: [/kibana\.js/, /elastic\.co\/kibana/, /kibana\/app/],
    headers: {},
    source: 'existing catalog (public fingerprint research)',
    evidence: ['kibana.js', 'elastic.co/kibana']
  },

  // Payments
  {
    name: 'Adyen',
    category: 'Payment Processor',
    icon: 'adyen',
    confidence: 'high',
    estimated_cost: 1000,
    htmlPatterns: [/adyen/],
    headers: { 'x-adyen-*': /.*/ },
    source: 'existing catalog (public fingerprint research)',
    evidence: ['adyen', 'checkoutshopper', 'x-adyen-*']
  },
  {
    name: 'PayPal',
    category: 'Payment Processor',
    icon: 'paypal',
    confidence: 'high',
    estimated_cost: 1500,
    htmlPatterns: [/paypal\.com/, /paypalobjects/],
    headers: { 'x-paypal-request-id': /.*/ },
    source: 'existing catalog (public fingerprint research)',
    evidence: ['paypal.com', 'paypalobjects.com', 'x-paypal-request-id: abc123']
  },

  // Data Platforms
  {
    name: 'Snowflake',
    category: 'Data Platform',
    icon: 'snowflake',
    confidence: 'high',
    estimated_cost: 0,
    htmlPatterns: [/cdn\.snowflake\.com/, /app\.snowflake\.com/],
    headers: { 'server': /snowflake/i },
    source: 'vendor docs',
    evidence: ['cdn.snowflake.com', 'app.snowflake.com', 'snowflakecomputing.com']
  },
  {
    name: 'Google BigQuery',
    category: 'Data Platform',
    icon: 'googlebigquery',
    confidence: 'medium',
    estimated_cost: 0,
    htmlPatterns: [/bigquery\.googleapis\.com/, /googleapis\.com\/bigquery/],
    headers: {},
    source: 'vendor docs',
    evidence: ['bigquery.googleapis.com/bigquery/v2']
  },
  {
    name: 'Amazon Redshift',
    category: 'Data Platform',
    icon: 'aws',
    confidence: 'medium',
    estimated_cost: 0,
    htmlPatterns: [/redshift\.amazonaws\.com/],
    headers: {},
    source: 'vendor docs',
    evidence: ['redshift.amazonaws.com']
  },
  {
    name: 'Databricks',
    category: 'Data Platform',
    icon: 'databricks',
    confidence: 'medium',
    estimated_cost: 0,
    htmlPatterns: [/databricks\.com/, /\.cloud\.databricks\.com/],
    headers: {},
    source: 'vendor docs',
    evidence: ['dbc-xxxx.cloud.databricks.com', 'databricks.com']
  },
  {
    name: 'ClickHouse',
    category: 'Data Platform',
    icon: 'clickhouse',
    confidence: 'high',
    estimated_cost: 0,
    htmlPatterns: [/clickhouse\.com/, /clickhouse\.tech/],
    headers: { 'x-clickhouse-server': /.*/ },
    source: 'public response headers observed on ClickHouse-hosted services',
    evidence: ['x-clickhouse-server: ClickHouse/23.8', 'clickhouse.com']
  },
  {
    name: 'Snowplow',
    category: 'Data Platform',
    icon: 'snowplow',
    confidence: 'high',
    estimated_cost: 0,
    htmlPatterns: [/snowplow\.js/, /snowplow\.io/],
    headers: {},
    source: 'vendor docs',
    evidence: ['snowplow.js', 'snowplow.io']
  },
  {
    name: 'RudderStack',
    category: 'Data Platform',
    icon: 'rudderstack',
    confidence: 'high',
    estimated_cost: 0,
    htmlPatterns: [/cdn\.rudderlabs\.com/, /rudderstack\.com/],
    headers: {},
    source: 'vendor docs',
    evidence: ['cdn.rudderlabs.com', 'rudderstack.com']
  },
  {
    name: 'Fivetran',
    category: 'Data Platform',
    icon: 'fivetran',
    confidence: 'medium',
    estimated_cost: 0,
    htmlPatterns: [/fivetran\.com/],
    headers: {},
    source: 'vendor docs',
    evidence: ['fivetran.com']
  },

  // Marketing Automation
  {
    name: 'Mailchimp',
    category: 'Marketing Automation',
    icon: 'mailchimp',
    confidence: 'high',
    estimated_cost: 0,
    htmlPatterns: [/chimpstatic\.com/, /mailchimp\.com/],
    headers: {},
    source: 'vendor docs',
    evidence: ['chimpstatic.com/mcjs-connected/js/mc-validate.js', 'mailchimp.com']
  },
  {
    name: 'Klaviyo',
    category: 'Marketing Automation',
    icon: 'klaviyo',
    confidence: 'high',
    estimated_cost: 0,
    htmlPatterns: [/klaviyo\.com/, /static\.klaviyo\.com/],
    headers: {},
    source: 'vendor docs',
    evidence: ['static.klaviyo.com/onsite/js/klaviyo', 'klaviyo.com']
  },
  {
    name: 'Marketo',
    category: 'Marketing Automation',
    icon: 'marketo',
    confidence: 'high',
    estimated_cost: 0,
    htmlPatterns: [/mktd\.net/, /munchkin\.marketo\.net/],
    headers: {},
    source: 'vendor docs',
    evidence: ['munchkin.marketo.net/munchkin.js', 'mktd.net', 'mktoMunchkin']
  },
  {
    name: 'ActiveCampaign',
    category: 'Marketing Automation',
    icon: 'activecampaign',
    confidence: 'high',
    estimated_cost: 0,
    htmlPatterns: [/activecampaign\.com/, /trackcmp\.com/],
    headers: {},
    source: 'vendor docs',
    evidence: ['trackcmp.com', 'activecampaign.com']
  },
  {
    name: 'Brevo',
    category: 'Marketing Automation',
    icon: 'brevo',
    confidence: 'high',
    estimated_cost: 0,
    htmlPatterns: [/brevo\.com/, /sibautomation\.com/],
    headers: {},
    source: 'vendor docs',
    evidence: ['sibautomation.com', 'brevo.com']
  },
  {
    name: 'Mailgun',
    category: 'Marketing Automation',
    icon: 'mailgun',
    confidence: 'medium',
    estimated_cost: 0,
    htmlPatterns: [/mailgun\.com/],
    headers: {},
    source: 'vendor docs',
    evidence: ['mailgun.com']
  },
  {
    name: 'SendGrid',
    category: 'Marketing Automation',
    icon: 'sendgrid',
    confidence: 'high',
    estimated_cost: 0,
    htmlPatterns: [/sendgrid\.com/, /sendgrid\.net/],
    headers: {},
    source: 'vendor docs',
    evidence: ['sendgrid.net/v3/mail', 'sendgrid.com']
  },
  {
    name: 'Customer.io',
    category: 'Marketing Automation',
    icon: 'customerio',
    confidence: 'high',
    estimated_cost: 0,
    htmlPatterns: [/customerio\.com/, /cio\.js/],
    headers: {},
    source: 'vendor docs',
    evidence: ['cio.js', 'customer.io']
  },

  // A/B Testing
  {
    name: 'Optimizely',
    category: 'A/B Testing',
    icon: 'optimizely',
    confidence: 'high',
    estimated_cost: 0,
    htmlPatterns: [/optimizely\.com/, /cdn\.optimizely\.com/],
    headers: {},
    source: 'vendor docs',
    evidence: ['cdn.optimizely.com/js/12345.js', 'window.optimizely']
  },
  {
    name: 'Google Optimize',
    category: 'A/B Testing',
    icon: 'googleoptimize',
    confidence: 'high',
    estimated_cost: 0,
    htmlPatterns: [/optimize\.google\.com/, /googleoptimize/],
    headers: {},
    source: 'vendor docs',
    evidence: ['optimize.google.com/optimize.js', 'googleoptimize']
  },
  {
    name: 'VWO',
    category: 'A/B Testing',
    icon: 'vwo',
    confidence: 'high',
    estimated_cost: 0,
    htmlPatterns: [/vwo\.com/, /visualwebsiteoptimizer\.com/],
    headers: {},
    source: 'vendor docs',
    evidence: ['dev.visualwebsiteoptimizer.com/lib/123.js', 'window._vwo_code']
  },
  {
    name: 'Convert',
    category: 'A/B Testing',
    icon: 'convert',
    confidence: 'high',
    estimated_cost: 0,
    htmlPatterns: [/convert\.com/, /cdn\.convert\.com/],
    headers: {},
    source: 'vendor docs',
    evidence: ['cdn.convert.com/convert.js', 'convert.com']
  },
  {
    name: 'Kameleoon',
    category: 'A/B Testing',
    icon: 'kameleoon',
    confidence: 'high',
    estimated_cost: 0,
    htmlPatterns: [/kameleoon\.com/, /kameleoon\.io/],
    headers: {},
    source: 'vendor docs',
    evidence: ['cdn.kameleoon.com', 'window.kameleoon']
  },
  {
    name: 'AB Tasty',
    category: 'A/B Testing',
    icon: 'abtasty',
    confidence: 'high',
    estimated_cost: 0,
    htmlPatterns: [/abtasty\.com/],
    headers: {},
    source: 'vendor docs',
    evidence: ['try.abtasty.com/12345.js', 'abtasty.com']
  },
  {
    name: 'Adobe Target',
    category: 'A/B Testing',
    icon: 'adobe',
    confidence: 'high',
    estimated_cost: 0,
    htmlPatterns: [/tt\.omtrdc\.net/, /adobetarget/],
    headers: {},
    source: 'vendor docs',
    evidence: ['tt.omtrdc.net', 'adobetarget']
  },
  {
    name: 'LaunchDarkly',
    category: 'A/B Testing',
    icon: 'launchdarkly',
    confidence: 'high',
    estimated_cost: 0,
    htmlPatterns: [/launchdarkly\.com/, /clientstream\.launchdarkly\.com/],
    headers: {},
    source: 'vendor docs',
    evidence: ['clientstream.launchdarkly.com', 'launchdarkly.com']
  },

  // Consent / Legal
  {
    name: 'OneTrust',
    category: 'Consent & Legal',
    icon: 'onetrust',
    confidence: 'high',
    estimated_cost: 0,
    htmlPatterns: [/onetrustcdn\.com/, /cookielaw\.org/, /OtAutoBlock\.js/, /window\.OneTrust\b/],
    headers: {},
    source: 'vendor docs',
    evidence: ['cdn.cookielaw.org/consent/xxx/OtAutoBlock.js', 'window.OneTrust', 'onetrustcdn.com']
  },
  {
    name: 'Cookiebot',
    category: 'Consent & Legal',
    icon: 'cookiebot',
    confidence: 'high',
    estimated_cost: 0,
    htmlPatterns: [/consent\.cookiebot\.com/],
    headers: {},
    source: 'vendor docs',
    evidence: ['consent.cookiebot.com/uc.js', 'Cookiebot']
  },
  {
    name: 'CookieYes',
    category: 'Consent & Legal',
    icon: 'cookieyes',
    confidence: 'high',
    estimated_cost: 0,
    htmlPatterns: [/cookieyes\.com/, /cdn-cookieyes\.com/],
    headers: {},
    source: 'vendor docs',
    evidence: ['cdn-cookieyes.com/client_data/xxx/script.js', 'cookieyes.com']
  },
  {
    name: 'Osano',
    category: 'Consent & Legal',
    icon: 'osano',
    confidence: 'high',
    estimated_cost: 0,
    htmlPatterns: [/osano\.com/],
    headers: {},
    source: 'vendor docs',
    evidence: ['osano.com', 'osano-cookie-consent']
  },
  {
    name: 'Termly',
    category: 'Consent & Legal',
    icon: 'termly',
    confidence: 'high',
    estimated_cost: 0,
    htmlPatterns: [/termly\.io/],
    headers: {},
    source: 'vendor docs',
    evidence: ['app.termly.io', 'termly.io']
  },
  {
    name: 'iubenda',
    category: 'Consent & Legal',
    icon: 'iubenda',
    confidence: 'high',
    estimated_cost: 0,
    htmlPatterns: [/iubenda\.com/],
    headers: {},
    source: 'vendor docs',
    evidence: ['cdn.iubenda.com/cs/stable/iubenda_cs.js', 'iubenda.com']
  },
  {
    name: 'Sourcepoint',
    category: 'Consent & Legal',
    icon: 'sourcepoint',
    confidence: 'high',
    estimated_cost: 0,
    htmlPatterns: [/sourcepoint\.com/],
    headers: {},
    source: 'vendor docs',
    evidence: ['sourcepoint.com', 'sp-load']
  },
  {
    name: 'Quantcast Choice',
    category: 'Consent & Legal',
    icon: 'quantcast',
    confidence: 'high',
    estimated_cost: 0,
    htmlPatterns: [/quantcast\.com\/choice/, /quantcast\.mgr\.consensu\.org/],
    headers: {},
    source: 'vendor docs',
    evidence: ['quantcast.mgr.consensu.org/tcfv2/123/main.js', 'quantcast.com/choice']
  },

  // Video & Audio
  {
    name: 'Vimeo',
    category: 'Video & Audio',
    icon: 'vimeo',
    confidence: 'high',
    estimated_cost: 0,
    htmlPatterns: [/player\.vimeo\.com/, /vimeo\.com\/api\/player\.js/],
    headers: {},
    source: 'vendor docs',
    evidence: ['player.vimeo.com/video/12345', 'vimeo.com/api/player.js']
  },
  {
    name: 'YouTube IFrame Player',
    category: 'Video & Audio',
    icon: 'youtube',
    confidence: 'high',
    estimated_cost: 0,
    htmlPatterns: [/youtube\.com\/iframe_api/, /youtube-nocookie\.com\/embed\//, /www\.youtube\.com\/embed\//],
    headers: {},
    source: 'vendor docs',
    evidence: ['www.youtube.com/iframe_api', 'youtube-nocookie.com/embed/abc123']
  },
  {
    name: 'JW Player',
    category: 'Video & Audio',
    icon: 'jwplayer',
    confidence: 'high',
    estimated_cost: 0,
    htmlPatterns: [/jwplayer/, /jwplatform\.com/],
    headers: {},
    source: 'vendor docs',
    evidence: ['cdn.jwplayer.com/players/xxxx.js', 'jwplayer.com']
  },
  {
    name: 'Brightcove',
    category: 'Video & Audio',
    icon: 'brightcove',
    confidence: 'high',
    estimated_cost: 0,
    htmlPatterns: [/brightcove\.com/, /players\.brightcove\.net/],
    headers: {},
    source: 'vendor docs',
    evidence: ['players.brightcove.net/1234/default_default/index.min.js', 'brightcove.com']
  },
  {
    name: 'Wistia',
    category: 'Video & Audio',
    icon: 'wistia',
    confidence: 'high',
    estimated_cost: 0,
    htmlPatterns: [/wistia\.com/, /fast\.wistia\.net/],
    headers: {},
    source: 'vendor docs',
    evidence: ['fast.wistia.net/assets/external/E-v1.js', 'wistia.com']
  },
  {
    name: 'Mux',
    category: 'Video & Audio',
    icon: 'mux',
    confidence: 'high',
    estimated_cost: 0,
    htmlPatterns: [/mux\.com/, /\.mux\.net/],
    headers: {},
    source: 'vendor docs',
    evidence: ['stream.mux.com', 'image.mux.com', 'mux.com']
  },
  {
    name: 'Vidyard',
    category: 'Video & Audio',
    icon: 'vidyard',
    confidence: 'high',
    estimated_cost: 0,
    htmlPatterns: [/vidyard\.com/],
    headers: {},
    source: 'vendor docs',
    evidence: ['play.vidyard.com', 'vidyard.com']
  },
  {
    name: 'Loom',
    category: 'Video & Audio',
    icon: 'loom',
    confidence: 'high',
    estimated_cost: 0,
    htmlPatterns: [/loom\.com/],
    headers: {},
    source: 'vendor docs',
    evidence: ['www.loom.com/embed/xxx', 'loom.com']
  },

  // Observability
  {
    name: 'New Relic',
    category: 'Observability',
    icon: 'newrelic',
    confidence: 'high',
    estimated_cost: 0,
    htmlPatterns: [/newrelic\.com/, /bam\.nr-data\.net/],
    headers: {},
    source: 'vendor docs',
    evidence: ['js-agent.newrelic.com/nr-123.min.js', 'bam.nr-data.net', 'NREUM']
  },
  {
    name: 'LogRocket',
    category: 'Observability',
    icon: 'logrocket',
    confidence: 'high',
    estimated_cost: 0,
    htmlPatterns: [/logrocket\.com/, /lr-ingest\.io/],
    headers: {},
    source: 'vendor docs',
    evidence: ['cdn.lr-ingest.io', 'logrocket.com', 'LogRocket.init(']
  },
  {
    name: 'Bugsnag',
    category: 'Observability',
    icon: 'bugsnag',
    confidence: 'high',
    estimated_cost: 0,
    htmlPatterns: [/bugsnag\.com/],
    headers: {},
    source: 'vendor docs',
    evidence: ['d2wy8f7a9ursnm.cloudfront.net', 'bugsnag.com', 'Bugsnag.start(']
  },
  {
    name: 'Rollbar',
    category: 'Observability',
    icon: 'rollbar',
    confidence: 'high',
    estimated_cost: 0,
    htmlPatterns: [/rollbar\.com/, /cdn\.rollbar\.com/],
    headers: {},
    source: 'vendor docs',
    evidence: ['cdn.rollbar.com/rollbarjs.min.js', 'rollbar.com']
  },
  {
    name: 'PagerDuty',
    category: 'Observability',
    icon: 'pagerduty',
    confidence: 'medium',
    estimated_cost: 0,
    htmlPatterns: [/pagerduty\.com/],
    headers: {},
    source: 'vendor docs',
    evidence: ['subdomain.pagerduty.com', 'pagerduty.com/incidents/']
  },
  {
    name: 'StatusPage.io',
    category: 'Observability',
    icon: 'statuspage',
    confidence: 'high',
    estimated_cost: 0,
    htmlPatterns: [/statuspage\.io/],
    headers: {},
    source: 'vendor docs',
    evidence: ['cdn.statuspage.io', 'statuspage.io']
  },
  {
    name: 'Honeycomb',
    category: 'Observability',
    icon: 'honeycomb',
    confidence: 'medium',
    estimated_cost: 0,
    htmlPatterns: [/honeycomb\.io/],
    headers: {},
    source: 'vendor docs',
    evidence: ['honeycomb.io', 'ui.honeycomb.io']
  },
  {
    name: 'UptimeRobot',
    category: 'Observability',
    icon: 'uptimerobot',
    confidence: 'medium',
    estimated_cost: 0,
    htmlPatterns: [/uptimerobot\.com/],
    headers: {},
    source: 'vendor docs',
    evidence: ['uptimerobot.com']
  },
  {
    name: 'Better Stack',
    category: 'Observability',
    icon: 'betterstack',
    confidence: 'medium',
    estimated_cost: 0,
    htmlPatterns: [/betterstack\.com/, /betteruptime\.com/],
    headers: {},
    source: 'vendor docs',
    evidence: ['betteruptime.com', 'status.betteruptime.com', 'betterstack.com']
  },
  {
    name: 'Checkly',
    category: 'Observability',
    icon: 'checkly',
    confidence: 'medium',
    estimated_cost: 0,
    htmlPatterns: [/checklyhq\.com/, /checkly\.com/],
    headers: {},
    source: 'vendor docs',
    evidence: ['checklyhq.com', 'checkly.com']
  },

  // Cloud Providers
  {
    name: 'AWS Elastic Load Balancer',
    category: 'Cloud Provider',
    icon: 'aws',
    confidence: 'high',
    estimated_cost: 0,
    htmlPatterns: [],
    headers: { 'server': /awselb\/?[0-9.]*/i },
    source: 'public response headers',
    evidence: ['server: awselb/2.0']
  },
  {
    name: 'Google Cloud Load Balancer',
    category: 'Cloud Provider',
    icon: 'gcp',
    confidence: 'high',
    estimated_cost: 0,
    htmlPatterns: [],
    headers: { 'server': /gfe\/?[0-9.]*/i, 'via': /1\.1 google/i },
    source: 'public response headers',
    evidence: ['server: GFE/2.0', 'via: 1.1 google']
  },
  {
    name: 'Microsoft Azure',
    category: 'Cloud Provider',
    icon: 'azure',
    confidence: 'high',
    estimated_cost: 0,
    htmlPatterns: [/azurewebsites\.net/],
    headers: { 'x-ms-request-id': /.*/ },
    source: 'public response headers + vendor docs',
    evidence: ['app.azurewebsites.net', 'x-ms-request-id: abc123']
  },
  {
    name: 'Alibaba Cloud',
    category: 'Cloud Provider',
    icon: 'alibaba',
    confidence: 'high',
    estimated_cost: 0,
    htmlPatterns: [],
    headers: { 'server': /Tengine\/?[0-9.]*/i, 'x-swift-save-time': /.*/ },
    source: 'public response headers',
    evidence: ['server: Tengine', 'x-swift-save-time: 0.001']
  },
  {
    name: 'Oracle Cloud',
    category: 'Cloud Provider',
    icon: 'oracle',
    confidence: 'medium',
    estimated_cost: 0,
    htmlPatterns: [],
    headers: { 'server': /Oracle/i },
    source: 'public response headers',
    evidence: ['server: Oracle-Weblogic', 'server: OCI']
  },
  {
    name: 'DigitalOcean',
    category: 'Cloud Provider',
    icon: 'digitalocean',
    confidence: 'high',
    estimated_cost: 0,
    htmlPatterns: [/digitaloceanspaces\.com/],
    headers: {},
    source: 'vendor docs',
    evidence: ['xyz.fra1.digitaloceanspaces.com']
  },
  {
    name: 'Linode',
    category: 'Cloud Provider',
    icon: 'linode',
    confidence: 'medium',
    estimated_cost: 0,
    htmlPatterns: [/linodeobjects\.com/],
    headers: {},
    source: 'vendor docs',
    evidence: ['bucket.us-east-1.linodeobjects.com']
  },
  {
    name: 'Vultr',
    category: 'Cloud Provider',
    icon: 'vultr',
    confidence: 'medium',
    estimated_cost: 0,
    htmlPatterns: [/vultr\.com/, /objects\.vultr\.com/],
    headers: {},
    source: 'vendor docs',
    evidence: ['objects.vultr.com', 'vultr.com']
  },
  {
    name: 'Hetzner',
    category: 'Cloud Provider',
    icon: 'hetzner',
    confidence: 'medium',
    estimated_cost: 0,
    htmlPatterns: [/hetzner\.cloud/],
    headers: {},
    source: 'vendor docs',
    evidence: ['hetzner.cloud']
  },
  {
    name: 'OVH',
    category: 'Cloud Provider',
    icon: 'ovh',
    confidence: 'medium',
    estimated_cost: 0,
    htmlPatterns: [/ovhcloud\.com/],
    headers: {},
    source: 'vendor docs',
    evidence: ['ovhcloud.com']
  },
  {
    name: 'Heroku',
    category: 'Cloud Provider',
    icon: 'heroku',
    confidence: 'high',
    estimated_cost: 0,
    htmlPatterns: [/herokuapp\.com/],
    headers: { 'server': /Cowboy/i },
    source: 'public response headers + vendor docs',
    evidence: ['app.herokuapp.com', 'server: Cowboy', 'via: 1.1 vegur']
  },
  {
    name: 'Fly.io',
    category: 'Cloud Provider',
    icon: 'flyio',
    confidence: 'high',
    estimated_cost: 0,
    htmlPatterns: [],
    headers: { 'fly-request-id': /.*/, 'server': /fly\.io/i },
    source: 'public response headers',
    evidence: ['fly-request-id: 01HZ...', 'server: Fly.io']
  },

  // Payment Providers
  {
    name: 'Square',
    category: 'Payment Provider',
    icon: 'square',
    confidence: 'high',
    estimated_cost: 0,
    htmlPatterns: [/squareup\.com/, /js\.square\.com/],
    headers: {},
    source: 'vendor docs',
    evidence: ['js.squareup.com/v2/paymentform', 'squareup.com']
  },
  {
    name: 'Braintree',
    category: 'Payment Provider',
    icon: 'braintree',
    confidence: 'high',
    estimated_cost: 0,
    htmlPatterns: [/braintreegateway\.com/, /braintree\.js/],
    headers: {},
    source: 'vendor docs',
    evidence: ['js.braintreegateway.com/web/3.x/js/client.min.js', 'braintree']
  },
  {
    name: 'Paddle',
    category: 'Payment Provider',
    icon: 'paddle',
    confidence: 'high',
    estimated_cost: 0,
    htmlPatterns: [/paddle\.com/, /cdn\.paddle\.com/],
    headers: {},
    source: 'vendor docs',
    evidence: ['cdn.paddle.com/paddle/paddle.js', 'Paddle.Checkout']
  },
  {
    name: 'Recurly',
    category: 'Payment Provider',
    icon: 'recurly',
    confidence: 'high',
    estimated_cost: 0,
    htmlPatterns: [/recurly\.com/],
    headers: {},
    source: 'vendor docs',
    evidence: ['js.recurly.com/v4/recurly.js', 'recurly.com']
  },
  {
    name: 'Chargebee',
    category: 'Payment Provider',
    icon: 'chargebee',
    confidence: 'high',
    estimated_cost: 0,
    htmlPatterns: [/chargebee\.com/],
    headers: {},
    source: 'vendor docs',
    evidence: ['js.chargebee.com', 'chargebee.com']
  },
  {
    name: 'Klarna',
    category: 'Payment Provider',
    icon: 'klarna',
    confidence: 'high',
    estimated_cost: 0,
    htmlPatterns: [/klarna\.com/],
    headers: {},
    source: 'vendor docs',
    evidence: ['js.klarna.com/web-sdk/v1/klarna.js', 'klarna.com']
  },
  {
    name: 'Razorpay',
    category: 'Payment Provider',
    icon: 'razorpay',
    confidence: 'high',
    estimated_cost: 0,
    htmlPatterns: [/razorpay\.com/, /checkout\.razorpay\.com/],
    headers: {},
    source: 'vendor docs',
    evidence: ['checkout.razorpay.com/v1/checkout.js', 'razorpay.com']
  },
  {
    name: 'MercadoPago',
    category: 'Payment Provider',
    icon: 'mercadopago',
    confidence: 'high',
    estimated_cost: 0,
    htmlPatterns: [/mercadopago\.com/],
    headers: {},
    source: 'vendor docs',
    evidence: ['sdk.mercadopago.com/js/v2', 'mercadopago.com']
  },
  {
    name: 'Mollie',
    category: 'Payment Provider',
    icon: 'mollie',
    confidence: 'high',
    estimated_cost: 0,
    htmlPatterns: [/mollie\.com/],
    headers: {},
    source: 'vendor docs',
    evidence: ['js.mollie.com', 'mollie.com']
  },
  {
    name: 'GoCardless',
    category: 'Payment Provider',
    icon: 'gocardless',
    confidence: 'high',
    estimated_cost: 0,
    htmlPatterns: [/gocardless\.com/],
    headers: {},
    source: 'vendor docs',
    evidence: ['pay.gocardless.com', 'gocardless.com']
  },
  {
    name: 'Gumroad',
    category: 'Payment Provider',
    icon: 'gumroad',
    confidence: 'high',
    estimated_cost: 0,
    htmlPatterns: [/gumroad\.com/, /gumroad\.app/],
    headers: {},
    source: 'vendor docs',
    evidence: ['app.gumroad.com', 'gumroad.com']
  },
  {
    name: 'Authorize.Net',
    category: 'Payment Provider',
    icon: 'authorize',
    confidence: 'high',
    estimated_cost: 0,
    htmlPatterns: [/authorize\.net/, /accept\.web\.authorize\.net/],
    headers: {},
    source: 'vendor docs',
    evidence: ['accept.web.authorize.net', 'authorize.net']
  },

  // Authentication (fill gaps)
  {
    name: 'WorkOS',
    category: 'Authentication',
    icon: 'workos',
    confidence: 'high',
    estimated_cost: 0,
    htmlPatterns: [/workos\.com/, /api\.workos\.com/],
    headers: {},
    source: 'vendor docs',
    evidence: ['api.workos.com', 'workos.com']
  },
  {
    name: 'OneLogin',
    category: 'Authentication',
    icon: 'onelogin',
    confidence: 'high',
    estimated_cost: 0,
    htmlPatterns: [/onelogin\.com/],
    headers: {},
    source: 'vendor docs',
    evidence: ['subdomain.onelogin.com', 'onelogin.com']
  },
  {
    name: 'Passport.js',
    category: 'Authentication',
    icon: 'passport',
    confidence: 'medium',
    estimated_cost: 0,
    htmlPatterns: [/passportjs/, /passport\.js/],
    headers: {},
    source: 'vendor docs',
    evidence: ['passportjs.org']
  },
  {
    name: 'NextAuth.js',
    category: 'Authentication',
    icon: 'nextauth',
    confidence: 'high',
    estimated_cost: 0,
    htmlPatterns: [/next-auth/, /api\/auth\/providers/],
    headers: {},
    source: 'vendor docs',
    evidence: ['/api/auth/providers', 'next-auth/react']
  },
  {
    name: 'Lucia',
    category: 'Authentication',
    icon: 'lucia',
    confidence: 'medium',
    estimated_cost: 0,
    htmlPatterns: [/lucia-auth/],
    headers: {},
    source: 'vendor docs',
    evidence: ['lucia-auth.com']
  },
  {
    name: 'SuperTokens',
    category: 'Authentication',
    icon: 'supertokens',
    confidence: 'medium',
    estimated_cost: 0,
    htmlPatterns: [/supertokens\.com/, /supertokens/],
    headers: {},
    source: 'vendor docs',
    evidence: ['supertokens.com', '/auth/recipe']
  },
  {
    name: 'JumpCloud',
    category: 'Authentication',
    icon: 'jumpcloud',
    confidence: 'medium',
    estimated_cost: 0,
    htmlPatterns: [/jumpcloud\.com/],
    headers: {},
    source: 'vendor docs',
    evidence: ['jumpcloud.com']
  },
  {
    name: 'Zitadel',
    category: 'Authentication',
    icon: 'zitadel',
    confidence: 'medium',
    estimated_cost: 0,
    htmlPatterns: [/zitadel\.cloud/],
    headers: {},
    source: 'vendor docs',
    evidence: ['issuer.zitadel.cloud', 'zitadel.cloud']
  },
  {
    name: 'FusionAuth',
    category: 'Authentication',
    icon: 'fusionauth',
    confidence: 'medium',
    estimated_cost: 0,
    htmlPatterns: [/fusionauth/],
    headers: {},
    source: 'vendor docs',
    evidence: ['fusionauth.io']
  },
  {
    name: 'Ory Kratos',
    category: 'Authentication',
    icon: 'ory',
    confidence: 'medium',
    estimated_cost: 0,
    htmlPatterns: [/ory\.sh/, /kratos/],
    headers: {},
    source: 'vendor docs',
    evidence: ['kratos', 'ory.sh']
  },

  // Analytics (fill gaps)
  {
    name: 'Amplitude',
    category: 'Analytics',
    icon: 'amplitude',
    confidence: 'high',
    estimated_cost: 0,
    htmlPatterns: [/amplitude\.com/, /cdn\.amplitude\.com/],
    headers: {},
    source: 'vendor docs',
    evidence: ['cdn.amplitude.com/libs/analytics-browser', 'amplitude.init(']
  },
  {
    name: 'Heap',
    category: 'Analytics',
    icon: 'heap',
    confidence: 'high',
    estimated_cost: 0,
    htmlPatterns: [/heapanalytics\.com/],
    headers: {},
    source: 'vendor docs',
    evidence: ['cdn.heapanalytics.com/js/heap-12345.js', 'heapanalytics.com']
  },
  {
    name: 'Hotjar',
    category: 'Analytics',
    icon: 'hotjar',
    confidence: 'high',
    estimated_cost: 0,
    htmlPatterns: [/hotjar\.com/, /static\.hotjar\.com/],
    headers: {},
    source: 'vendor docs',
    evidence: ['static.hotjar.com/c/hotjar-12345.js', 'hotjar.com']
  },
  {
    name: 'FullStory',
    category: 'Analytics',
    icon: 'fullstory',
    confidence: 'high',
    estimated_cost: 0,
    htmlPatterns: [/fullstory\.com/],
    headers: {},
    source: 'vendor docs',
    evidence: ['fullstory.com/s/init.js', 'window.FS']
  },
  {
    name: 'Smartlook',
    category: 'Analytics',
    icon: 'smartlook',
    confidence: 'high',
    estimated_cost: 0,
    htmlPatterns: [/smartlook\.com/, /smrtlx\.com/],
    headers: {},
    source: 'vendor docs',
    evidence: ['cdn.smrtlx.com', 'smartlook.com']
  },
  {
    name: 'Matomo',
    category: 'Analytics',
    icon: 'matomo',
    confidence: 'high',
    estimated_cost: 0,
    htmlPatterns: [/matomo\.js/, /piwik\.js/],
    headers: {},
    source: 'vendor docs',
    evidence: ['matomo.js', 'piwik.js', 'matomo.org']
  },
  {
    name: 'Plausible',
    category: 'Analytics',
    icon: 'plausible',
    confidence: 'high',
    estimated_cost: 0,
    htmlPatterns: [/plausible\.io/],
    headers: {},
    source: 'vendor docs',
    evidence: ['plausible.io/js/script.js', 'plausible.io']
  },
  {
    name: 'Fathom',
    category: 'Analytics',
    icon: 'fathom',
    confidence: 'high',
    estimated_cost: 0,
    htmlPatterns: [/usefathom\.com/, /cdn\.usefathom\.com/],
    headers: {},
    source: 'vendor docs',
    evidence: ['cdn.usefathom.com/tracker.js', 'usefathom.com']
  },
  {
    name: 'Umami',
    category: 'Analytics',
    icon: 'umami',
    confidence: 'high',
    estimated_cost: 0,
    htmlPatterns: [/umami\.js/, /umami\.is/],
    headers: {},
    source: 'vendor docs',
    evidence: ['umami.is/script.js', 'umami.js']
  },
  {
    name: 'Microsoft Clarity',
    category: 'Analytics',
    icon: 'microsoftclarity',
    confidence: 'high',
    estimated_cost: 0,
    htmlPatterns: [/clarity\.ms/, /clarity-project/],
    headers: {},
    source: 'vendor docs',
    evidence: ['clarity.ms/tag/12345', 'clarity-project']
  },
  {
    name: 'Meta Pixel',
    category: 'Analytics',
    icon: 'meta',
    confidence: 'high',
    estimated_cost: 0,
    htmlPatterns: [/connect\.facebook\.net/, /fbq\(/, /facebook\.com\/tr\//],
    headers: {},
    source: 'vendor docs',
    evidence: ['connect.facebook.net/en_US/fbevents.js', "fbq('track', 'PageView')"]
  },
  {
    name: 'LinkedIn Insight Tag',
    category: 'Analytics',
    icon: 'linkedin',
    confidence: 'high',
    estimated_cost: 0,
    htmlPatterns: [/snap\.licdn\.com/, /lnkd\.in/],
    headers: {},
    source: 'vendor docs',
    evidence: ['snap.licdn.com/li.lms-analytics/insight.min.js', 'linkedin.com/insight/']
  },
  {
    name: 'TikTok Pixel',
    category: 'Analytics',
    icon: 'tiktok',
    confidence: 'high',
    estimated_cost: 0,
    htmlPatterns: [/analytics\.tiktok\.com/],
    headers: {},
    source: 'vendor docs',
    evidence: ['analytics.tiktok.com/i18n/pixel/events.js', 'ttq.load(']
  },
  {
    name: 'Pinterest Tag',
    category: 'Analytics',
    icon: 'pinterest',
    confidence: 'high',
    estimated_cost: 0,
    htmlPatterns: [/s\.pinimg\.com\/ct/, /pintrk\(/],
    headers: {},
    source: 'vendor docs',
    evidence: ['s.pinimg.com/ct/core.js', "pintrk('track', 'pagevisit')"]
  },
  {
    name: 'Bing UET',
    category: 'Analytics',
    icon: 'bing',
    confidence: 'high',
    estimated_cost: 0,
    htmlPatterns: [/bat\.bing\.com/, /bing\.com\/u\/uet/],
    headers: {},
    source: 'vendor docs',
    evidence: ['bat.bing.com/bat.js', 'uet(']
  },
  {
    name: 'Adobe Analytics',
    category: 'Analytics',
    icon: 'adobe',
    confidence: 'high',
    estimated_cost: 0,
    htmlPatterns: [/omtrdc\.net/, /adobedtm\.com/],
    headers: {},
    source: 'vendor docs',
    evidence: ['assets.adobedtm.com', 'omtrdc.net']
  },
  {
    name: 'Piwik PRO',
    category: 'Analytics',
    icon: 'piwikpro',
    confidence: 'high',
    estimated_cost: 0,
    htmlPatterns: [/piwikpro\.com/, /piwikpro\.net/],
    headers: {},
    source: 'vendor docs',
    evidence: ['cdn.piwik.pro', 'piwikpro.com']
  },
  {
    name: 'GoatCounter',
    category: 'Analytics',
    icon: 'goatcounter',
    confidence: 'high',
    estimated_cost: 0,
    htmlPatterns: [/goatcounter\.com/],
    headers: {},
    source: 'vendor docs',
    evidence: ['gc.goatcounter.com/count', 'goatcounter.com']
  },
  {
    name: 'Simple Analytics',
    category: 'Analytics',
    icon: 'simpleanalytics',
    confidence: 'high',
    estimated_cost: 0,
    htmlPatterns: [/simpleanalyticscdn\.com/],
    headers: {},
    source: 'vendor docs',
    evidence: ['scripts.simpleanalyticscdn.com/latest.js', 'simpleanalytics.com']
  },
  {
    name: 'Clicky',
    category: 'Analytics',
    icon: 'clicky',
    confidence: 'high',
    estimated_cost: 0,
    htmlPatterns: [/getclicky\.com/, /clicky\.com/],
    headers: {},
    source: 'vendor docs',
    evidence: ['static.getclicky.com/inc/js/stats.js', 'clicky.com']
  },

  // CDNs & Edge
  {
    name: 'KeyCDN',
    category: 'CDN',
    icon: 'keycdn',
    confidence: 'high',
    estimated_cost: 0,
    htmlPatterns: [/keycdn\.com/],
    headers: { 'server': /KeyCDN/i, 'x-keycdn-zone': /.*/ },
    source: 'public response headers',
    evidence: ['server: KeyCDN', 'x-keycdn-zone: xxx']
  },
  {
    name: 'StackPath',
    category: 'CDN',
    icon: 'stackpath',
    confidence: 'high',
    estimated_cost: 0,
    htmlPatterns: [],
    headers: { 'server': /stackpath/i },
    source: 'public response headers',
    evidence: ['server: StackPath']
  },
  {
    name: 'Azure Front Door',
    category: 'CDN',
    icon: 'azure',
    confidence: 'high',
    estimated_cost: 0,
    htmlPatterns: [],
    headers: { 'x-azure-ref': /.*/, 'via': /1\.1 azurefd/i },
    source: 'public response headers',
    evidence: ['x-azure-ref: abc', 'via: 1.1 AzureFrontDoor']
  },
  {
    name: 'Cachefly',
    category: 'CDN',
    icon: 'cachefly',
    confidence: 'high',
    estimated_cost: 0,
    htmlPatterns: [],
    headers: { 'x-cachefly-cache': /.*/, 'server': /cachefly/i },
    source: 'public response headers',
    evidence: ['x-cachefly-cache: HIT', 'cachefly.net']
  },
  {
    name: 'CDN77',
    category: 'CDN',
    icon: 'cdn77',
    confidence: 'high',
    estimated_cost: 0,
    htmlPatterns: [],
    headers: { 'server': /cdn77/i },
    source: 'public response headers',
    evidence: ['server: CDN77']
  },
  {
    name: 'Edgecast',
    category: 'CDN',
    icon: 'edgecast',
    confidence: 'high',
    estimated_cost: 0,
    htmlPatterns: [],
    headers: { 'server': /ECS|Edgecast/i, 'x-ec-cache-status': /.*/ },
    source: 'public response headers',
    evidence: ['server: ECS (dcb/1234)', 'x-ec-cache-status: HIT']
  },
  {
    name: 'QUIC.cloud',
    category: 'CDN',
    icon: 'quiccloud',
    confidence: 'high',
    estimated_cost: 0,
    htmlPatterns: [],
    headers: { 'server': /quic\.cloud/i, 'x-qc-pop': /.*/ },
    source: 'public response headers',
    evidence: ['server: QUIC.cloud', 'x-qc-pop: AMS']
  },
  {
    name: 'Cloudinary',
    category: 'CDN',
    icon: 'cloudinary',
    confidence: 'high',
    estimated_cost: 0,
    htmlPatterns: [/cloudinary\.com/, /res\.cloudinary\.com/],
    headers: {},
    source: 'vendor docs',
    evidence: ['res.cloudinary.com/xxxx/image/upload/', 'cloudinary.com']
  },
  {
    name: 'Imgix',
    category: 'CDN',
    icon: 'imgix',
    confidence: 'high',
    estimated_cost: 0,
    htmlPatterns: [/imgix\.net/],
    headers: {},
    source: 'vendor docs',
    evidence: ['xxxx.imgix.net', 'imgix.net']
  },
  {
    name: 'ImageKit',
    category: 'CDN',
    icon: 'imagekit',
    confidence: 'high',
    estimated_cost: 0,
    htmlPatterns: [/imagekit\.io/],
    headers: {},
    source: 'vendor docs',
    evidence: ['ik.imagekit.io', 'imagekit.io']
  },
  {
    name: 'Twicpics',
    category: 'CDN',
    icon: 'twicpics',
    confidence: 'high',
    estimated_cost: 0,
    htmlPatterns: [/twicpics\.com/, /twic\.pics/],
    headers: {},
    source: 'vendor docs',
    evidence: ['img.twic.pics', 'twicpics.com']
  },
  {
    name: 'Amazon S3',
    category: 'CDN',
    icon: 'aws',
    confidence: 'high',
    estimated_cost: 0,
    htmlPatterns: [/src=["'][^"']*s3[.-][a-z0-9-]+\.amazonaws\.com/, /href=["'][^"']*s3[.-][a-z0-9-]+\.amazonaws\.com/, /src=["'][^"']*s3\.amazonaws\.com/],
    headers: { 'x-amz-request-id': /.*/, 'x-amz-bucket-region': /.*/ },
    source: 'public response headers + vendor docs',
    evidence: ['src="bucket.s3.amazonaws.com/...', 'x-amz-bucket-region: us-east-1', 'x-amz-request-id: xyz']
  },

  // Hosting Platforms
  {
    name: 'GitHub Pages',
    category: 'Hosting',
    icon: 'github',
    confidence: 'high',
    estimated_cost: 0,
    htmlPatterns: [/\.github\.io\//, /pages\.github\.com/, /<meta name="generator" content="Jekyll/i],
    headers: { 'server': /GitHub\.com/i },
    domainPatterns: [/\.github\.io$/],
    source: 'public response headers',
    evidence: ['server: GitHub.com', '<user>.github.io', 'pages.github.com']
  },
  {
    name: 'GitLab Pages',
    category: 'Hosting',
    icon: 'gitlab',
    confidence: 'high',
    estimated_cost: 0,
    htmlPatterns: [/\.gitlab\.io/],
    headers: { 'server': /GitLab\.com/i },
    source: 'public response headers',
    evidence: ['user.gitlab.io', 'server: GitLab.com']
  },
  {
    name: 'Cloudflare Pages',
    category: 'Hosting',
    icon: 'cloudflare',
    confidence: 'medium',
    estimated_cost: 0,
    htmlPatterns: [/\.pages\.dev/],
    headers: {},
    source: 'vendor docs',
    evidence: ['xxxx.pages.dev']
  },
  {
    name: 'Cloudflare Workers',
    category: 'Hosting',
    icon: 'cloudflare',
    confidence: 'medium',
    estimated_cost: 0,
    htmlPatterns: [/\.workers\.dev/],
    headers: {},
    source: 'vendor docs',
    evidence: ['xxxx.workers.dev']
  },
  {
    name: 'Firebase Hosting',
    category: 'Hosting',
    icon: 'firebase',
    confidence: 'high',
    estimated_cost: 0,
    htmlPatterns: [/\.web\.app/, /firebaseapp\.com/],
    headers: { 'server': /FirebaseStaticServer/i },
    source: 'public response headers + vendor docs',
    evidence: ['xxxx.web.app', 'server: FirebaseStaticServer']
  },
  {
    name: 'Surge.sh',
    category: 'Hosting',
    icon: 'surge',
    confidence: 'high',
    estimated_cost: 0,
    htmlPatterns: [/\.surge\.sh/],
    headers: { 'server': /surge\.sh/i },
    source: 'public response headers',
    evidence: ['xxxx.surge.sh', 'server: surge.sh']
  },
  {
    name: 'Render',
    category: 'Hosting',
    icon: 'render',
    confidence: 'high',
    estimated_cost: 0,
    htmlPatterns: [/onrender\.com/],
    headers: { 'server': /render\.com/i },
    source: 'public response headers',
    evidence: ['xxxx.onrender.com', 'server: Render']
  },
  {
    name: 'Railway',
    category: 'Hosting',
    icon: 'railway',
    confidence: 'high',
    estimated_cost: 0,
    htmlPatterns: [/up\.railway\.app/],
    headers: { 'server': /railway/i },
    source: 'public response headers',
    evidence: ['xxxx.up.railway.app', 'server: railway']
  },
  {
    name: 'Platform.sh',
    category: 'Hosting',
    icon: 'platformsh',
    confidence: 'high',
    estimated_cost: 0,
    htmlPatterns: [],
    headers: { 'server': /platform\.sh/i },
    source: 'public response headers',
    evidence: ['server: platform.sh']
  },
  {
    name: 'WP Engine',
    category: 'Hosting',
    icon: 'wpengine',
    confidence: 'high',
    estimated_cost: 0,
    htmlPatterns: [/wpengine\.com/],
    headers: { 'x-powered-by': /WP Engine|WPE/i },
    source: 'public response headers',
    evidence: ['x-powered-by: WP Engine', 'wpengine.com']
  },
  {
    name: 'Kinsta',
    category: 'Hosting',
    icon: 'kinsta',
    confidence: 'high',
    estimated_cost: 0,
    htmlPatterns: [],
    headers: { 'server': /Kinsta/i },
    source: 'public response headers',
    evidence: ['server: Kinsta']
  },
  {
    name: 'Pantheon',
    category: 'Hosting',
    icon: 'pantheon',
    confidence: 'high',
    estimated_cost: 0,
    htmlPatterns: [],
    headers: { 'server': /Pantheon/i, 'x-pantheon-styx-hostname': /.*/ },
    source: 'public response headers',
    evidence: ['server: Pantheon', 'x-pantheon-styx-hostname: xyz']
  },

  // CMS & Commerce (fill gaps)
  {
    name: 'Joomla',
    category: 'CMS',
    icon: 'joomla',
    confidence: 'high',
    estimated_cost: 0,
    htmlPatterns: [/joomla/i, /media\/system\/js\/core\.js/, /<meta name="generator" content="Joomla/i],
    headers: {},
    source: 'vendor docs',
    evidence: ['/media/system/js/core.js', '<meta name="generator" content="Joomla! 4">']
  },
  {
    name: 'TYPO3',
    category: 'CMS',
    icon: 'typo3',
    confidence: 'high',
    estimated_cost: 0,
    htmlPatterns: [/typo3conf/, /fileadmin\//],
    headers: {},
    source: 'vendor docs',
    evidence: ['typo3conf/ext/', 'fileadmin/']
  },
  {
    name: 'Magento',
    category: 'CMS',
    icon: 'magento',
    confidence: 'high',
    estimated_cost: 0,
    htmlPatterns: [/Magento_/, /static\/version[0-9]+\/mage\//],
    headers: {},
    source: 'vendor docs',
    evidence: ['Magento_Storefront', 'static/version123/mage/']
  },
  {
    name: 'PrestaShop',
    category: 'CMS',
    icon: 'prestashop',
    confidence: 'high',
    estimated_cost: 0,
    htmlPatterns: [/prestashop/],
    headers: {},
    source: 'vendor docs',
    evidence: ['prestashop.com', 'prestashop']
  },
  {
    name: 'OpenCart',
    category: 'CMS',
    icon: 'opencart',
    confidence: 'high',
    estimated_cost: 0,
    htmlPatterns: [/opencart/],
    headers: {},
    source: 'vendor docs',
    evidence: ['opencart.com', 'opencart']
  },
  {
    name: 'WooCommerce',
    category: 'E-Commerce',
    icon: 'woocommerce',
    confidence: 'high',
    estimated_cost: 0,
    htmlPatterns: [/wp-content\/plugins\/woocommerce/, /woocommerce\.com\/wp-content\//, /woocommerce\.com\/xmlrpc\.php/, /woocommerce-cart/, /woocommerce\/blocks/],
    headers: {},
    source: 'vendor docs',
    evidence: ['wp-content/plugins/woocommerce', 'woocommerce.com', 'woocommerce-cart']
  },
  {
    name: 'BigCommerce',
    category: 'E-Commerce',
    icon: 'bigcommerce',
    confidence: 'high',
    estimated_cost: 0,
    htmlPatterns: [/bigcommerce\.com/, /mybigcommerce\.com/],
    headers: {},
    source: 'vendor docs',
    evidence: ['store-xxxx.mybigcommerce.com', 'bigcommerce.com']
  },
  {
    name: 'Squarespace',
    category: 'Site Builder',
    icon: 'squarespace',
    confidence: 'high',
    estimated_cost: 0,
    htmlPatterns: [/squarespace\.com/, /static1\.squarespace\.com/],
    headers: {},
    source: 'vendor docs',
    evidence: ['static1.squarespace.com/static/xxx', 'squarespace.com']
  },
  {
    name: 'Wix',
    category: 'Site Builder',
    icon: 'wix',
    confidence: 'high',
    estimated_cost: 0,
    htmlPatterns: [/wixstatic\.com/, /wix\.com/, /wix-warmup-data/],
    headers: {},
    source: 'vendor docs',
    evidence: ['static.wixstatic.com/media/xxx', 'wix-warmup-data']
  },
  {
    name: 'Strapi',
    category: 'CMS / Headless',
    icon: 'strapi',
    confidence: 'high',
    estimated_cost: 0,
    htmlPatterns: [/strapi/],
    headers: { 'x-powered-by': /Strapi/i },
    source: 'public response headers + vendor docs',
    evidence: ['x-powered-by: Strapi', 'strapi.io']
  },
  {
    name: 'Directus',
    category: 'CMS / Headless',
    icon: 'directus',
    confidence: 'high',
    estimated_cost: 0,
    htmlPatterns: [/directus/],
    headers: { 'x-directus-project': /.*/ },
    source: 'public response headers',
    evidence: ['x-directus-project: xyz', 'directus.io']
  },
  {
    name: 'Payload CMS',
    category: 'CMS / Headless',
    icon: 'payload',
    confidence: 'medium',
    estimated_cost: 0,
    htmlPatterns: [/payloadcms/, /\/api\/globals/],
    headers: {},
    source: 'vendor docs',
    evidence: ['payloadcms.com', '/api/globals']
  },
  {
    name: 'Storyblok',
    category: 'CMS / Headless',
    icon: 'storyblok',
    confidence: 'high',
    estimated_cost: 0,
    htmlPatterns: [/storyblok\.com/, /\.storyblok\.com/],
    headers: {},
    source: 'vendor docs',
    evidence: ['a.storyblok.com', 'storyblok.com']
  },
  {
    name: 'Prismic',
    category: 'CMS / Headless',
    icon: 'prismic',
    confidence: 'high',
    estimated_cost: 0,
    htmlPatterns: [/prismic\.io/],
    headers: {},
    source: 'vendor docs',
    evidence: ['prismic.io', 'images.prismic.io']
  },
  {
    name: 'ButterCMS',
    category: 'CMS / Headless',
    icon: 'buttercms',
    confidence: 'medium',
    estimated_cost: 0,
    htmlPatterns: [/buttercms\.com/],
    headers: {},
    source: 'vendor docs',
    evidence: ['buttercms.com']
  },
  {
    name: 'Builder.io',
    category: 'CMS / Headless',
    icon: 'builderio',
    confidence: 'high',
    estimated_cost: 0,
    htmlPatterns: [/builder\.io/, /cdn\.builder\.io/],
    headers: {},
    source: 'vendor docs',
    evidence: ['cdn.builder.io/api/v1', 'builder.io']
  },

  // Static Site Generators
  {
    name: 'Gatsby',
    category: 'SSG',
    icon: 'gatsby',
    confidence: 'high',
    estimated_cost: 0,
    htmlPatterns: [/___gatsby/, /gatsbyjs\.com/, /gatsby\.min\.js/],
    headers: {},
    source: 'vendor docs',
    evidence: ['___gatsby', 'gatsbyjs.com']
  },
  {
    name: 'Eleventy (11ty)',
    category: 'SSG',
    icon: 'eleventy',
    confidence: 'medium',
    estimated_cost: 0,
    htmlPatterns: [/eleventy\.dev/, /11ty\.dev/],
    headers: {},
    source: 'vendor docs',
    evidence: ['11ty.dev', 'eleventy']
  },
  {
    name: 'Hugo',
    category: 'SSG',
    icon: 'hugo',
    confidence: 'high',
    estimated_cost: 0,
    htmlPatterns: [/<meta name="generator" content="Hugo/i],
    headers: {},
    source: 'vendor docs',
    evidence: ['<meta name="generator" content="Hugo 0.120">', 'hugo']
  },
  {
    name: 'Jekyll',
    category: 'SSG',
    icon: 'jekyll',
    confidence: 'high',
    estimated_cost: 0,
    htmlPatterns: [/jekyll/, /<meta name="generator" content="Jekyll/i],
    headers: {},
    source: 'vendor docs',
    evidence: ['<meta name="generator" content="Jekyll v4">', 'jekyll']
  },
  {
    name: 'MkDocs',
    category: 'SSG',
    icon: 'mkdocs',
    confidence: 'high',
    estimated_cost: 0,
    htmlPatterns: [/mkdocs/],
    headers: {},
    source: 'vendor docs',
    evidence: ['mkdocs.org', 'mkdocs']
  },
  {
    name: 'VitePress',
    category: 'SSG',
    icon: 'vitepress',
    confidence: 'high',
    estimated_cost: 0,
    htmlPatterns: [/vitepress/],
    headers: {},
    source: 'vendor docs',
    evidence: ['vitepress.dev', 'vitepress']
  },
  {
    name: 'VuePress',
    category: 'SSG',
    icon: 'vuepress',
    confidence: 'high',
    estimated_cost: 0,
    htmlPatterns: [/vuepress/],
    headers: {},
    source: 'vendor docs',
    evidence: ['vuepress', 'vuepress.vuejs.org']
  },
  {
    name: 'RedwoodJS',
    category: 'SSG',
    icon: 'redwoodjs',
    confidence: 'medium',
    estimated_cost: 0,
    htmlPatterns: [/redwoodjs/],
    headers: {},
    source: 'vendor docs',
    evidence: ['redwoodjs.com', 'redwood']
  },
  {
    name: 'Craft CMS',
    category: 'CMS',
    icon: 'craft',
    confidence: 'medium',
    estimated_cost: 0,
    htmlPatterns: [/craftcms/, /craftelements/],
    headers: {},
    source: 'vendor docs',
    evidence: ['craftcms.com']
  },
  {
    name: 'Sitecore',
    category: 'CMS',
    icon: 'sitecore',
    confidence: 'medium',
    estimated_cost: 0,
    htmlPatterns: [/sitecore/],
    headers: { 'x-sitecore-layout': /.*/ },
    source: 'public response headers + vendor docs',
    evidence: ['sitecore', 'x-sitecore-layout']
  },

  // Frontend Frameworks & Libraries (fill gaps)
  {
    name: 'SolidJS',
    category: 'Frontend Framework',
    icon: 'solidjs',
    confidence: 'medium',
    estimated_cost: 0,
    htmlPatterns: [/solid-js/, /solidjs/],
    headers: {},
    source: 'vendor docs',
    evidence: ['solid-js', 'solidjs.com']
  },
  {
    name: 'Preact',
    category: 'Frontend Framework',
    icon: 'preact',
    confidence: 'medium',
    estimated_cost: 0,
    htmlPatterns: [/preactjs\.com/, /preact\.(?:min\.)?js/, /preact\/dist/, /@preact\//],
    headers: {},
    source: 'vendor docs',
    evidence: ['preactjs.com', 'preact/dist/preact.min.js']
  },
  {
    name: 'Ember',
    category: 'Frontend Framework',
    icon: 'ember',
    confidence: 'medium',
    estimated_cost: 0,
    htmlPatterns: [/ember\.js/, /ember-data/],
    headers: {},
    source: 'vendor docs',
    evidence: ['ember.js', 'ember-data']
  },
  {
    name: 'Backbone',
    category: 'Frontend Framework',
    icon: 'backbone',
    confidence: 'medium',
    estimated_cost: 0,
    htmlPatterns: [/backbone\.js/],
    headers: {},
    source: 'vendor docs',
    evidence: ['backbone.js', 'backbonejs.org']
  },
  {
    name: 'jQuery',
    category: 'Frontend Library',
    icon: 'jquery',
    confidence: 'high',
    estimated_cost: 0,
    htmlPatterns: [/jquery(?:[-_.](?:\d[\w.-]*)?)?(?:\.min)?\.js/, /jquery\.com/, /\$\.ajax/],
    headers: {},
    source: 'vendor docs',
    evidence: ['jquery.min.js', 'jquery-3.7.1.min.js']
  },
  {
    name: 'Lit',
    category: 'Frontend Framework',
    icon: 'lit',
    confidence: 'medium',
    estimated_cost: 0,
    htmlPatterns: [/lit-html/, /lit-element/],
    headers: {},
    source: 'vendor docs',
    evidence: ['lit.dev', 'lit-html']
  },
  {
    name: 'Qwik',
    category: 'Frontend Framework',
    icon: 'qwik',
    confidence: 'medium',
    estimated_cost: 0,
    htmlPatterns: [/qwik/],
    headers: {},
    source: 'vendor docs',
    evidence: ['qwik.dev', 'qwik']
  },
  {
    name: 'Polymer',
    category: 'Frontend Framework',
    icon: 'polymer',
    confidence: 'medium',
    estimated_cost: 0,
    htmlPatterns: [/polymer/],
    headers: {},
    source: 'vendor docs',
    evidence: ['polymer-project.org', 'polymer']
  },
  {
    name: 'Stencil',
    category: 'Frontend Framework',
    icon: 'stencil',
    confidence: 'medium',
    estimated_cost: 0,
    htmlPatterns: [/stencil\.core/],
    headers: {},
    source: 'vendor docs',
    evidence: ['stencil.core', 'stenciljs.com']
  },
  {
    name: 'Mithril',
    category: 'Frontend Framework',
    icon: 'mithril',
    confidence: 'medium',
    estimated_cost: 0,
    htmlPatterns: [/mithril/],
    headers: {},
    source: 'vendor docs',
    evidence: ['mithril.js', 'mithril.js.org']
  },
  {
    name: 'Dojo',
    category: 'Frontend Framework',
    icon: 'dojo',
    confidence: 'medium',
    estimated_cost: 0,
    htmlPatterns: [/dojo\.js/, /dojotoolkit/],
    headers: {},
    source: 'vendor docs',
    evidence: ['dojo.js', 'dojotoolkit.org']
  },
  {
    name: 'Aurelia',
    category: 'Frontend Framework',
    icon: 'aurelia',
    confidence: 'medium',
    estimated_cost: 0,
    htmlPatterns: [/aurelia/],
    headers: {},
    source: 'vendor docs',
    evidence: ['aurelia.io', 'aurelia']
  },

  // JavaScript Libraries
  {
    name: 'Lodash',
    category: 'JavaScript Library',
    icon: 'lodash',
    confidence: 'medium',
    estimated_cost: 0,
    htmlPatterns: [/lodash\.(?:min\.)?js/, /lodash\.com/],
    headers: {},
    source: 'vendor docs',
    evidence: ['lodash.min.js', 'lodash.com']
  },
  {
    name: 'moment.js',
    category: 'JavaScript Library',
    icon: 'moment',
    confidence: 'medium',
    estimated_cost: 0,
    htmlPatterns: [/moment\.js/, /moment-with-locales/],
    headers: {},
    source: 'vendor docs',
    evidence: ['moment.min.js', 'moment-with-locales.min.js']
  },
  {
    name: 'dayjs',
    category: 'JavaScript Library',
    icon: 'dayjs',
    confidence: 'medium',
    estimated_cost: 0,
    htmlPatterns: [/dayjs\.(?:min\.)?js/, /dayjs\/dist/, /day\.js\.org/],
    headers: {},
    source: 'vendor docs',
    evidence: ['dayjs.min.js', 'day.js.org']
  },
  {
    name: 'Axios',
    category: 'JavaScript Library',
    icon: 'axios',
    confidence: 'medium',
    estimated_cost: 0,
    htmlPatterns: [/axios\.(?:min\.)?js/, /axios-http\.com/, /cdnjs\.cloudflare\.com\/ajax\/libs\/axios/],
    headers: {},
    source: 'vendor docs',
    evidence: ['axios.min.js', 'axios-http.com']
  },
  {
    name: 'SWR',
    category: 'JavaScript Library',
    icon: 'swr',
    confidence: 'medium',
    estimated_cost: 0,
    htmlPatterns: [/swr\.vercel\.app/, /useSWR\b/],
    headers: {},
    source: 'vendor docs',
    evidence: ['swr.vercel.app', 'useSWR']
  },
  {
    name: 'React Query',
    category: 'JavaScript Library',
    icon: 'reactquery',
    confidence: 'medium',
    estimated_cost: 0,
    htmlPatterns: [/react-query/, /tanstack\.com\/query/, /@tanstack\/react-query/],
    headers: {},
    source: 'vendor docs',
    evidence: ['@tanstack/react-query', 'tanstack.com/query']
  },
  {
    name: 'Redux',
    category: 'JavaScript Library',
    icon: 'redux',
    confidence: 'medium',
    estimated_cost: 0,
    htmlPatterns: [/redux\.(?:min\.)?js/, /@reduxjs\//, /reduxjs\.org/],
    headers: {},
    source: 'vendor docs',
    evidence: ['redux.min.js', 'reduxjs.org', '@reduxjs/toolkit']
  },
  {
    name: 'Zustand',
    category: 'JavaScript Library',
    icon: 'zustand',
    confidence: 'medium',
    estimated_cost: 0,
    htmlPatterns: [/zustand/],
    headers: {},
    source: 'vendor docs',
    evidence: ['zustand', 'zustand-demo']
  },
  {
    name: 'MobX',
    category: 'JavaScript Library',
    icon: 'mobx',
    confidence: 'medium',
    estimated_cost: 0,
    htmlPatterns: [/mobx/],
    headers: {},
    source: 'vendor docs',
    evidence: ['mobx.js', 'mobx.js.org']
  },
  {
    name: 'Jotai',
    category: 'JavaScript Library',
    icon: 'jotai',
    confidence: 'medium',
    estimated_cost: 0,
    htmlPatterns: [/jotai/],
    headers: {},
    source: 'vendor docs',
    evidence: ['jotai.org', 'jotai']
  },
  {
    name: 'D3.js',
    category: 'JavaScript Library',
    icon: 'd3',
    confidence: 'high',
    estimated_cost: 0,
    htmlPatterns: [/src=["'][^"']*d3(?:\.v\d+)?(?:\.min)?\.js/, /d3js\.org/],
    headers: {},
    source: 'vendor docs',
    evidence: ['src=".../d3.v7.min.js"', 'd3.min.js', 'd3js.org']
  },
  {
    name: 'Chart.js',
    category: 'JavaScript Library',
    icon: 'chartjs',
    confidence: 'high',
    estimated_cost: 0,
    htmlPatterns: [/chart\.js/],
    headers: {},
    source: 'vendor docs',
    evidence: ['chart.js', 'chartjs.org']
  },
  {
    name: 'GSAP',
    category: 'JavaScript Library',
    icon: 'gsap',
    confidence: 'medium',
    estimated_cost: 0,
    htmlPatterns: [/gsap\.(?:min\.)?js/, /cdnjs\.cloudflare\.com\/ajax\/libs\/gsap/],
    headers: {},
    source: 'vendor docs',
    evidence: ['gsap.min.js', 'cdnjs.cloudflare.com/ajax/libs/gsap']
  },
  {
    name: 'Three.js',
    category: 'JavaScript Library',
    icon: 'threejs',
    confidence: 'medium',
    estimated_cost: 0,
    htmlPatterns: [/three\.(?:min\.)?js/, /threejs/],
    headers: {},
    source: 'vendor docs',
    evidence: ['three.min.js', 'threejs.org']
  },

  // Backend Frameworks & Servers
  {
    name: 'Express',
    category: 'Backend Framework',
    icon: 'express',
    confidence: 'high',
    estimated_cost: 0,
    htmlPatterns: [],
    headers: { 'x-powered-by': /Express/i },
    source: 'public response headers',
    evidence: ['x-powered-by: Express']
  },
  {
    name: 'PHP',
    category: 'Backend Framework',
    icon: 'php',
    confidence: 'high',
    estimated_cost: 0,
    htmlPatterns: [],
    headers: { 'x-powered-by': /PHP\/[0-9.]+/i },
    source: 'public response headers',
    evidence: ['x-powered-by: PHP/8.2']
  },
  {
    name: 'ASP.NET',
    category: 'Backend Framework',
    icon: 'dotnet',
    confidence: 'high',
    estimated_cost: 0,
    htmlPatterns: [],
    headers: { 'x-aspnet-version': /.*/, 'x-powered-by': /ASP\.NET/i },
    source: 'public response headers',
    evidence: ['x-aspnet-version: 4.0.30319', 'x-powered-by: ASP.NET']
  },
  {
    name: 'Ruby on Rails',
    category: 'Backend Framework',
    icon: 'rails',
    confidence: 'high',
    estimated_cost: 0,
    htmlPatterns: [/csrf-param/, /csrf-token/],
    headers: { 'x-runtime': /.*/, 'x-powered-by': /Phusion Passenger/i },
    source: 'public response headers + vendor docs',
    evidence: ['x-runtime: 0.012', 'csrf-param', 'x-powered-by: Phusion Passenger']
  },
  {
    name: 'Laravel',
    category: 'Backend Framework',
    icon: 'laravel',
    confidence: 'high',
    estimated_cost: 0,
    htmlPatterns: [/laravel_session/, /csrf-token/],
    headers: { 'x-powered-by': /Laravel/i },
    source: 'public response headers + vendor docs',
    evidence: ['x-powered-by: Laravel', 'laravel_session']
  },
  {
    name: 'Django',
    category: 'Backend Framework',
    icon: 'django',
    confidence: 'high',
    estimated_cost: 0,
    htmlPatterns: [/csrfmiddlewaretoken/],
    headers: { 'server': /WSGIServer/i },
    source: 'public response headers + vendor docs',
    evidence: ['csrfmiddlewaretoken', 'server: WSGIServer/0.2']
  },
  {
    name: 'Flask',
    category: 'Backend Framework',
    icon: 'flask',
    confidence: 'high',
    estimated_cost: 0,
    htmlPatterns: [/flask/],
    headers: { 'server': /Werkzeug/i },
    source: 'public response headers + vendor docs',
    evidence: ['server: Werkzeug/2.3', 'flask']
  },
  {
    name: 'Nginx',
    category: 'Web Server',
    icon: 'nginx',
    confidence: 'medium',
    estimated_cost: 0,
    htmlPatterns: [],
    headers: { 'server': /nginx\/\d/i },
    source: 'public response headers',
    evidence: ['server: nginx/1.24.0']
  },
  {
    name: 'Apache HTTP Server',
    category: 'Web Server',
    icon: 'apache',
    confidence: 'high',
    estimated_cost: 0,
    htmlPatterns: [],
    headers: { 'server': /Apache\/?[0-9.]*/i },
    source: 'public response headers',
    evidence: ['server: Apache/2.4.57']
  },
  {
    name: 'Caddy',
    category: 'Web Server',
    icon: 'caddy',
    confidence: 'high',
    estimated_cost: 0,
    htmlPatterns: [],
    headers: { 'server': /Caddy/i },
    source: 'public response headers',
    evidence: ['server: Caddy']
  },
  {
    name: 'Microsoft IIS',
    category: 'Web Server',
    icon: 'iis',
    confidence: 'high',
    estimated_cost: 0,
    htmlPatterns: [],
    headers: { 'server': /Microsoft-IIS\/?[0-9.]*/i },
    source: 'public response headers',
    evidence: ['server: Microsoft-IIS/10.0']
  },
  {
    name: 'Apache Tomcat',
    category: 'Web Server',
    icon: 'tomcat',
    confidence: 'high',
    estimated_cost: 0,
    htmlPatterns: [],
    headers: { 'server': /Apache-Coyote\/?[0-9.]*/i },
    source: 'public response headers',
    evidence: ['server: Apache-Coyote/1.1']
  },
  {
    name: 'Gunicorn',
    category: 'Web Server',
    icon: 'gunicorn',
    confidence: 'high',
    estimated_cost: 0,
    htmlPatterns: [],
    headers: { 'server': /gunicorn\/?[0-9.]*/i },
    source: 'public response headers',
    evidence: ['server: gunicorn/21.2']
  },
  {
    name: 'Phusion Passenger',
    category: 'Web Server',
    icon: 'passenger',
    confidence: 'high',
    estimated_cost: 0,
    htmlPatterns: [],
    headers: { 'x-powered-by': /Phusion Passenger/i },
    source: 'public response headers',
    evidence: ['x-powered-by: Phusion Passenger']
  },
  {
    name: 'Node.js',
    category: 'Web Server',
    icon: 'nodejs',
    confidence: 'medium',
    estimated_cost: 0,
    htmlPatterns: [],
    headers: { 'x-powered-by': /Node\.js/i },
    source: 'public response headers',
    evidence: ['x-powered-by: Node.js']
  },
  {
    name: 'OpenResty',
    category: 'Web Server',
    icon: 'openresty',
    confidence: 'high',
    estimated_cost: 0,
    htmlPatterns: [],
    headers: { 'server': /openresty\/?[0-9.]*/i },
    source: 'public response headers',
    evidence: ['server: openresty/1.21']
  },
  {
    name: 'Traefik',
    category: 'Web Server',
    icon: 'traefik',
    confidence: 'high',
    estimated_cost: 0,
    htmlPatterns: [],
    headers: { 'server': /traefik/i },
    source: 'public response headers',
    evidence: ['server: traefik']
  },
  {
    name: 'HAProxy',
    category: 'Web Server',
    icon: 'haproxy',
    confidence: 'high',
    estimated_cost: 0,
    htmlPatterns: [],
    headers: { 'server': /HAProxy/i },
    source: 'public response headers',
    evidence: ['server: HAProxy']
  },
  {
    name: 'Varnish',
    category: 'Web Server',
    icon: 'varnish',
    confidence: 'medium',
    estimated_cost: 0,
    htmlPatterns: [],
    headers: { 'x-varnish': /.*/ },
    source: 'public response headers',
    evidence: ['x-varnish: 1234 5678']
  },
  {
    name: 'Uvicorn',
    category: 'Web Server',
    icon: 'uvicorn',
    confidence: 'high',
    estimated_cost: 0,
    htmlPatterns: [],
    headers: { 'server': /uvicorn/i },
    source: 'public response headers',
    evidence: ['server: uvicorn']
  },
  {
    name: 'Werkzeug',
    category: 'Web Server',
    icon: 'werkzeug',
    confidence: 'high',
    estimated_cost: 0,
    htmlPatterns: [],
    headers: { 'server': /Werkzeug/i },
    source: 'public response headers',
    evidence: ['server: Werkzeug/2.3.6']
  },
  {
    name: 'Tornado',
    category: 'Web Server',
    icon: 'tornado',
    confidence: 'high',
    estimated_cost: 0,
    htmlPatterns: [],
    headers: { 'server': /TornadoServer/i },
    source: 'public response headers',
    evidence: ['server: TornadoServer/6.3']
  },
  {
    name: 'Go net/http',
    category: 'Web Server',
    icon: 'go',
    confidence: 'medium',
    estimated_cost: 0,
    htmlPatterns: [],
    headers: { 'server': /Go-http-client/i },
    source: 'public response headers',
    evidence: ['server: Go-http-client/1.1']
  },
  {
    name: 'Bun',
    category: 'Web Server',
    icon: 'bun',
    confidence: 'high',
    estimated_cost: 0,
    htmlPatterns: [],
    headers: { 'server': /bun\/?[0-9.]*/i },
    source: 'public response headers',
    evidence: ['server: bun/1.0.0']
  },
  {
    name: 'Envoy Proxy',
    category: 'Web Server',
    icon: 'envoy',
    confidence: 'high',
    estimated_cost: 0,
    htmlPatterns: [],
    headers: { 'server': /envoy/i },
    source: 'public response headers',
    evidence: ['server: envoy']
  },

  // UI Frameworks (fill gaps)
  {
    name: 'Material UI',
    category: 'UI Framework',
    icon: 'mui',
    confidence: 'medium',
    estimated_cost: 0,
    htmlPatterns: [/material-ui/, /@mui\//, /Mui[A-Z]/],
    headers: {},
    source: 'vendor docs',
    evidence: ['@mui/material', 'MuiButton-root', 'material-ui']
  },
  {
    name: 'Chakra UI',
    category: 'UI Framework',
    icon: 'chakra',
    confidence: 'medium',
    estimated_cost: 0,
    htmlPatterns: [/chakra-ui/],
    headers: {},
    source: 'vendor docs',
    evidence: ['chakra-ui', '@chakra-ui/react']
  },
  {
    name: 'Radix UI',
    category: 'UI Framework',
    icon: 'radix',
    confidence: 'medium',
    estimated_cost: 0,
    htmlPatterns: [/@radix-ui/, /radix-ui\.com/],
    headers: {},
    source: 'vendor docs',
    evidence: ['@radix-ui/react', 'radix-ui.com']
  },
  {
    name: 'shadcn/ui',
    category: 'UI Framework',
    icon: 'shadcn',
    confidence: 'medium',
    estimated_cost: 0,
    htmlPatterns: [/shadcn/],
    headers: {},
    source: 'vendor docs',
    evidence: ['shadcn/ui', 'ui.shadcn.com']
  },
  {
    name: 'Bulma',
    category: 'UI Framework',
    icon: 'bulma',
    confidence: 'medium',
    estimated_cost: 0,
    htmlPatterns: [/bulma/],
    headers: {},
    source: 'vendor docs',
    evidence: ['bulma.min.css', 'bulma.io']
  },
  {
    name: 'Foundation',
    category: 'UI Framework',
    icon: 'foundation',
    confidence: 'medium',
    estimated_cost: 0,
    htmlPatterns: [/foundation\.min\.css/, /foundation\.js/],
    headers: {},
    source: 'vendor docs',
    evidence: ['foundation.min.css', 'foundation.zurb.com']
  },
  {
    name: 'Semantic UI',
    category: 'UI Framework',
    icon: 'semanticui',
    confidence: 'medium',
    estimated_cost: 0,
    htmlPatterns: [/semantic\.min\.css/, /semantic-ui/],
    headers: {},
    source: 'vendor docs',
    evidence: ['semantic.min.css', 'semantic-ui.com']
  },
  {
    name: 'Ant Design',
    category: 'UI Framework',
    icon: 'antd',
    confidence: 'medium',
    estimated_cost: 0,
    htmlPatterns: [/ant-design/, /ant-btn/, /antd\./],
    headers: {},
    source: 'vendor docs',
    evidence: ['antd.min.js', 'ant-btn', 'ant.design']
  },
  {
    name: 'Element Plus',
    category: 'UI Framework',
    icon: 'elementplus',
    confidence: 'medium',
    estimated_cost: 0,
    htmlPatterns: [/element-plus/],
    headers: {},
    source: 'vendor docs',
    evidence: ['element-plus', 'element-plus.org']
  },
  {
    name: 'Vuetify',
    category: 'UI Framework',
    icon: 'vuetify',
    confidence: 'medium',
    estimated_cost: 0,
    htmlPatterns: [/vuetify/],
    headers: {},
    source: 'vendor docs',
    evidence: ['vuetify.min.js', 'vuetifyjs.com']
  },
  {
    name: 'Quasar',
    category: 'UI Framework',
    icon: 'quasar',
    confidence: 'medium',
    estimated_cost: 0,
    htmlPatterns: [/quasar/],
    headers: {},
    source: 'vendor docs',
    evidence: ['quasar.dev', 'quasar']
  },
  {
    name: 'Mantine',
    category: 'UI Framework',
    icon: 'mantine',
    confidence: 'medium',
    estimated_cost: 0,
    htmlPatterns: [/mantine/],
    headers: {},
    source: 'vendor docs',
    evidence: ['mantine.dev', 'mantine']
  },

  // JavaScript Libraries (charts & widgets)
  {
    name: 'Highcharts',
    category: 'JavaScript Library',
    icon: 'highcharts',
    confidence: 'high',
    estimated_cost: 0,
    htmlPatterns: [/highcharts/],
    headers: {},
    source: 'vendor docs',
    evidence: ['code.highcharts.com/highcharts.js', 'highcharts']
  },
  {
    name: 'ECharts',
    category: 'JavaScript Library',
    icon: 'echarts',
    confidence: 'medium',
    estimated_cost: 0,
    htmlPatterns: [/echarts/],
    headers: {},
    source: 'vendor docs',
    evidence: ['echarts.min.js', 'echarts.apache.org']
  },
  {
    name: 'ApexCharts',
    category: 'JavaScript Library',
    icon: 'apexcharts',
    confidence: 'medium',
    estimated_cost: 0,
    htmlPatterns: [/apexcharts/],
    headers: {},
    source: 'vendor docs',
    evidence: ['apexcharts.js', 'apexcharts.com']
  },
  {
    name: 'PixiJS',
    category: 'JavaScript Library',
    icon: 'pixijs',
    confidence: 'medium',
    estimated_cost: 0,
    htmlPatterns: [/pixi\.js/, /pixijs/],
    headers: {},
    source: 'vendor docs',
    evidence: ['pixi.min.js', 'pixijs.com']
  },
  {
    name: 'Swiper',
    category: 'JavaScript Library',
    icon: 'swiper',
    confidence: 'medium',
    estimated_cost: 0,
    htmlPatterns: [/swiper-bundle\.(?:min\.)?js/, /swiper\.(?:min\.)?js/, /swiper@\d/],
    headers: {},
    source: 'vendor docs',
    evidence: ['swiper-bundle.min.js', 'assets/swiper.js', 'swiper@11/dist/swiper-bundle.min.js']
  },
  {
    name: 'Slick',
    category: 'JavaScript Library',
    icon: 'slick',
    confidence: 'medium',
    estimated_cost: 0,
    htmlPatterns: [/slick\.(?:min\.)?js/, /kenwheeler\.github\.io\/slick/],
    headers: {},
    source: 'vendor docs',
    evidence: ['slick.min.js', 'kenwheeler.github.io/slick']
  },
  {
    name: 'DataTables',
    category: 'JavaScript Library',
    icon: 'datatables',
    confidence: 'medium',
    estimated_cost: 0,
    htmlPatterns: [/dataTables\.(?:min\.)?js/, /jquery\.dataTables/],
    headers: {},
    source: 'vendor docs',
    evidence: ['jquery.dataTables.min.js', 'datatables.net']
  },
  {
    name: 'Select2',
    category: 'JavaScript Library',
    icon: 'select2',
    confidence: 'medium',
    estimated_cost: 0,
    htmlPatterns: [/select2\.(?:min\.)?js/],
    headers: {},
    source: 'vendor docs',
    evidence: ['select2.min.js', 'select2.org']
  },
  {
    name: 'TinyMCE',
    category: 'JavaScript Library',
    icon: 'tinymce',
    confidence: 'medium',
    estimated_cost: 0,
    htmlPatterns: [/tinymce\.(?:min\.)?js/, /tinymce\/js\/tinymce/],
    headers: {},
    source: 'vendor docs',
    evidence: ['tinymce.min.js', 'tinymce.com']
  },
  {
    name: 'CKEditor',
    category: 'JavaScript Library',
    icon: 'ckeditor',
    confidence: 'medium',
    estimated_cost: 0,
    htmlPatterns: [/ckeditor\.js/, /ckeditor5/],
    headers: {},
    source: 'vendor docs',
    evidence: ['ckeditor.js', 'ckeditor5']
  },
  {
    name: 'SweetAlert',
    category: 'JavaScript Library',
    icon: 'sweetalert',
    confidence: 'medium',
    estimated_cost: 0,
    htmlPatterns: [/sweetalert(?:2)?\.all(?:\.min)?\.js/, /sweetalert2@/],
    headers: {},
    source: 'vendor docs',
    evidence: ['sweetalert2.all.min.js', 'sweetalert2@11']
  },
  {
    name: 'Toastr',
    category: 'JavaScript Library',
    icon: 'toastr',
    confidence: 'medium',
    estimated_cost: 0,
    htmlPatterns: [/toastr\.(?:min\.)?js/],
    headers: {},
    source: 'vendor docs',
    evidence: ['toastr.min.js', 'toastr.js.org']
  },

  // Session Replay & Heatmaps
  {
    name: 'Kissmetrics',
    category: 'Analytics',
    icon: 'kissmetrics',
    confidence: 'medium',
    estimated_cost: 0,
    htmlPatterns: [/kissmetrics/],
    headers: {},
    source: 'vendor docs',
    evidence: ['kissmetrics.com', 'km.api']
  },
  {
    name: 'Chartbeat',
    category: 'Analytics',
    icon: 'chartbeat',
    confidence: 'high',
    estimated_cost: 0,
    htmlPatterns: [/chartbeat\.com/],
    headers: {},
    source: 'vendor docs',
    evidence: ['static.chartbeat.com/js/chartbeat.js', 'chartbeat.com']
  },
  {
    name: 'Parse.ly',
    category: 'Analytics',
    icon: 'parsely',
    confidence: 'medium',
    estimated_cost: 0,
    htmlPatterns: [/parsely\.com/],
    headers: {},
    source: 'vendor docs',
    evidence: ['d.parsely.com', 'parsely.com']
  },
  {
    name: 'StatCounter',
    category: 'Analytics',
    icon: 'statcounter',
    confidence: 'high',
    estimated_cost: 0,
    htmlPatterns: [/statcounter\.com/],
    headers: {},
    source: 'vendor docs',
    evidence: ['c.statcounter.com/counter.js', 'statcounter.com']
  },
  {
    name: 'Mouseflow',
    category: 'Analytics',
    icon: 'mouseflow',
    confidence: 'medium',
    estimated_cost: 0,
    htmlPatterns: [/mouseflow\.com/],
    headers: {},
    source: 'vendor docs',
    evidence: ['mouseflow.com', 'cdn.mouseflow.com']
  },
  {
    name: 'Crazy Egg',
    category: 'Analytics',
    icon: 'crazyegg',
    confidence: 'high',
    estimated_cost: 0,
    htmlPatterns: [/crazyegg\.com/],
    headers: {},
    source: 'vendor docs',
    evidence: ['script.crazyegg.com/pages/scripts/12345.js', 'crazyegg.com']
  },
  {
    name: 'Inspectlet',
    category: 'Analytics',
    icon: 'inspectlet',
    confidence: 'high',
    estimated_cost: 0,
    htmlPatterns: [/inspectlet\.com/],
    headers: {},
    source: 'vendor docs',
    evidence: ['cdn.inspectlet.com/inspectlet.js', 'inspectlet.com']
  },
  {
    name: 'Lucky Orange',
    category: 'Analytics',
    icon: 'luckyorange',
    confidence: 'medium',
    estimated_cost: 0,
    htmlPatterns: [/luckyorange\.com/],
    headers: {},
    source: 'vendor docs',
    evidence: ['luckyorange.com', 'cdn.luckyorange.com']
  },

  // Enterprise E-Commerce
  {
    name: 'Salesforce Commerce Cloud',
    category: 'E-Commerce',
    icon: 'salesforce',
    confidence: 'high',
    estimated_cost: 0,
    htmlPatterns: [/demandware/],
    headers: { 'server': /demandware/i },
    source: 'public response headers + vendor docs',
    evidence: ['demandware.edgesuite.net', 'server: demandware']
  },
  {
    name: 'SAP Commerce (Hybris)',
    category: 'E-Commerce',
    icon: 'sap',
    confidence: 'medium',
    estimated_cost: 0,
    htmlPatterns: [/hybris/, /sap-commerce/],
    headers: { 'server': /hybris/i },
    source: 'public response headers + vendor docs',
    evidence: ['hybris', 'sap-commerce']
  },
  {
    name: 'Kibo Commerce',
    category: 'E-Commerce',
    icon: 'kibo',
    confidence: 'medium',
    estimated_cost: 0,
    htmlPatterns: [/kibocommerce\.com/],
    headers: {},
    source: 'vendor docs',
    evidence: ['kibocommerce.com']
  },
  {
    name: 'VTEX',
    category: 'E-Commerce',
    icon: 'vtex',
    confidence: 'medium',
    estimated_cost: 0,
    htmlPatterns: [/vtex/],
    headers: {},
    source: 'vendor docs',
    evidence: ['vtex.com', 'vtexassets']
  },
  {
    name: 'Elastic Path',
    category: 'E-Commerce',
    icon: 'elasticpath',
    confidence: 'medium',
    estimated_cost: 0,
    htmlPatterns: [/elasticpath/],
    headers: {},
    source: 'vendor docs',
    evidence: ['elasticpath.com']
  },
  {
    name: 'commercetools',
    category: 'E-Commerce',
    icon: 'commercetools',
    confidence: 'medium',
    estimated_cost: 0,
    htmlPatterns: [/commercetools/],
    headers: {},
    source: 'vendor docs',
    evidence: ['commercetools.com']
  },

  // Databases
  {
    name: 'PlanetScale',
    category: 'Database',
    icon: 'planetscale',
    confidence: 'medium',
    estimated_cost: 0,
    htmlPatterns: [/planetscale\.com/],
    headers: { 'server': /planetscale/i },
    source: 'public response headers + vendor docs',
    evidence: ['planetscale.com', 'server: planetscale']
  },
  {
    name: 'Neon',
    category: 'Database',
    icon: 'neon',
    confidence: 'medium',
    estimated_cost: 0,
    htmlPatterns: [/neon\.tech/],
    headers: {},
    source: 'vendor docs',
    evidence: ['neon.tech', 'neon']
  },
  {
    name: 'CockroachDB',
    category: 'Database',
    icon: 'cockroachdb',
    confidence: 'medium',
    estimated_cost: 0,
    htmlPatterns: [/cockroachdb/],
    headers: { 'server': /CockroachDB/i },
    source: 'public response headers + vendor docs',
    evidence: ['server: CockroachDB', 'cockroachlabs.com']
  },
  {
    name: 'MongoDB Atlas',
    category: 'Database',
    icon: 'mongodb',
    confidence: 'medium',
    estimated_cost: 0,
    htmlPatterns: [/cloud\.mongodb\.com/, /\.mongodb\.net/],
    headers: {},
    source: 'vendor docs',
    evidence: ['cloud.mongodb.com', 'xxxx.mongodb.net']
  },
  {
    name: 'Hasura',
    category: 'Database',
    icon: 'hasura',
    confidence: 'high',
    estimated_cost: 0,
    htmlPatterns: [/hasura/],
    headers: { 'x-hasura-admin-secret': /.*/ },
    source: 'public response headers + vendor docs',
    evidence: ['x-hasura-admin-secret', 'hasura.io']
  },
  {
    name: 'PostgreSQL',
    category: 'Database',
    icon: 'postgresql',
    confidence: 'medium',
    estimated_cost: 0,
    htmlPatterns: [],
    headers: { 'server': /PostgreSQL\/?[0-9.]*/i, 'via': /PostgreSQL/i },
    source: 'public response headers',
    evidence: ['server: PostgreSQL 15', 'via: 1.1 PostgreSQL']
  },

  // Chat & Support
  {
    name: 'Drift',
    category: 'Customer Support',
    icon: 'drift',
    confidence: 'high',
    estimated_cost: 0,
    htmlPatterns: [/drift\.com/, /cdn\.drift\.com/],
    headers: {},
    source: 'vendor docs',
    evidence: ['cdn.drift.com/embed/xxx/drift.js', 'drift.com']
  },
  {
    name: 'Crisp',
    category: 'Customer Support',
    icon: 'crisp',
    confidence: 'high',
    estimated_cost: 0,
    htmlPatterns: [/crisp\.chat/, /client\.crisp\.chat/],
    headers: {},
    source: 'vendor docs',
    evidence: ['client.crisp.chat/l.js', 'crisp.chat']
  },
  {
    name: 'Tawk.to',
    category: 'Customer Support',
    icon: 'tawkto',
    confidence: 'high',
    estimated_cost: 0,
    htmlPatterns: [/tawk\.to/, /tawkto/],
    headers: {},
    source: 'vendor docs',
    evidence: ['embed.tawk.to/xxxx/default', 'tawk.to']
  },
  {
    name: 'LiveChat',
    category: 'Customer Support',
    icon: 'livechat',
    confidence: 'high',
    estimated_cost: 0,
    htmlPatterns: [/livechat\.com/, /cdn\.livechatinc\.com/],
    headers: {},
    source: 'vendor docs',
    evidence: ['cdn.livechatinc.com/tracking.js', 'livechat.com']
  },
  {
    name: 'Olark',
    category: 'Customer Support',
    icon: 'olark',
    confidence: 'medium',
    estimated_cost: 0,
    htmlPatterns: [/olark\.com/],
    headers: {},
    source: 'vendor docs',
    evidence: ['static.olark.com/jsclient/loader1.js', 'olark.com']
  },
  {
    name: 'Zendesk',
    category: 'Customer Support',
    icon: 'zendesk',
    confidence: 'high',
    estimated_cost: 0,
    htmlPatterns: [/zendesk\.com/, /static\.zdassets\.com/, /widget\.zopim\.com/],
    headers: {},
    source: 'vendor docs',
    evidence: ['static.zdassets.com/web_widget/xxx', 'zendesk.com']
  }
];

// Grade per-tech confidence by the volume of independent evidence that matched,
// not by the catalog's static `confidence` label. A signature that fires on one
// weak signal (e.g. a single HTML substring) is not "high" just because the
// catalog says so. Weight each matched header as stronger evidence than an HTML
// substring, and cap at the catalog's declared confidence (a signature can
// never over-claim beyond its own design intent).
function evidenceConfidence(sig: TechSignature, headerHits: number, htmlHits: number): "low" | "medium" | "high" {
  const score = headerHits * 2 + htmlHits;
  let level: "low" | "medium" | "high" = score >= 4 ? "high" : score >= 2 ? "medium" : "low";
  // Never over-claim relative to the catalog's declared ceiling.
  const capRank = { low: 1, medium: 2, high: 3 }[sig.confidence] || 1;
  const evRank = { low: 1, medium: 2, high: 3 }[level];
  if (evRank > capRank) {
    level = capRank >= 3 ? "high" : capRank === 2 ? "medium" : "low";
  }
  return level;
}

// CSP source-directive validation. A host-source in a strong directive (the site
// actually loads the vendor's code / endpoints) is real evidence; a wildcard or a
// weak-directive appearance (permitted, or just an image/font/fallback allowlist)
// is weak and needs corroboration before it is reported. Passive directives
// (frame-ancestors, report-*, base-uri, form-action, ...) are never evidence.
const STRONG_CSP_DIRECTIVES = new Set(["script-src", "connect-src", "frame-src", "worker-src"]);
const WEAK_CSP_DIRECTIVES = new Set(["default-src", "img-src", "media-src", "font-src", "style-src", "object-src", "child-src"]);

interface CspEvidence {
  strong: Set<string>;
  weak: Set<string>;
}

// Extract the bare hostname from a CSP source token. Returns null for keywords,
// hashes, schemes-only or otherwise non-host tokens.
function cspHostOfToken(token: string): string | null {
  let t = token.trim();
  if (!t || t.startsWith("'")) return null;
  const schemeIdx = t.indexOf("://");
  if (schemeIdx !== -1) t = t.slice(schemeIdx + 3);
  const slashIdx = t.indexOf("/");
  if (slashIdx !== -1) t = t.slice(0, slashIdx);
  const colonIdx = t.indexOf(":");
  if (colonIdx !== -1) t = t.slice(0, colonIdx);
  if (!t) return null;
  return t;
}

// Parse a Content-Security-Policy value into the set of hostnames that are
// genuine host-sources in strong directives vs. those that only appear as weak
// (wildcard or weak-directive) sources. Hostnames in passive directives are
// dropped entirely.
export function parseCsp(csp: string | undefined): CspEvidence {
  const strong = new Set<string>();
  const weak = new Set<string>();
  if (!csp) return { strong, weak };
  for (const block of csp.split(";")) {
    const trimmed = block.trim();
    if (!trimmed) continue;
    const spaceIdx = trimmed.indexOf(" ");
    const directive = spaceIdx === -1 ? trimmed : trimmed.slice(0, spaceIdx);
    const value = spaceIdx === -1 ? "" : trimmed.slice(spaceIdx + 1);
    const isStrong = STRONG_CSP_DIRECTIVES.has(directive);
    if (!isStrong && !WEAK_CSP_DIRECTIVES.has(directive)) continue;
    for (const token of value.split(/\s+/)) {
      const host = cspHostOfToken(token);
      if (!host) continue;
      if (host.startsWith("*.")) {
        // Wildcard source — permitted, but not proof of a precise integration.
        weak.add(host.slice(2));
      } else if (isStrong) {
        strong.add(host);
      } else {
        weak.add(host);
      }
    }
  }
  return { strong, weak };
}

function cspHostSourcePresent(set: Set<string>, host: string): boolean {
  if (set.has(host)) return true;
  const suffix = "." + host;
  for (const h of set) {
    if (h.endsWith(suffix)) return true;
  }
  return false;
}

// A host-shaped HTML pattern is a bare hostname mention (openai.com, mux.com,
// .sanity.io) with no resource-loading anchor (src=, href=, protocol, file
// extension, or CDN/path prefix). Left unchecked, these fire on any prose or
// footer link — "sponsor credits", "Powered by" lines, blog citations, and
// <link rel="dns-prefetch">/preconnect hints. None of those mean the vendor is
// actually loaded. Only a genuine resource reference (script/img/iframe src, or
// a resource <link>) is evidence of use, so host-shaped patterns are gated on
// that context. (Mirror of lib/signatures.js to keep scoreboard and gate in
// parity.)
const HOST_TLD = /\.(com|net|io|org|ai|dev|app|co|tech|cloud|site|so|js)\b/;
const RESOURCE_ANCHOR = /(?:src|href)\s*=\s*["']?(?:https?:)?(?:\/\/)?|https?:\/\/(?:www\.)?|\.(?:js|css|json|png|jpe?g|webp|gif|svg|woff2?)\b|\/[a-z0-9_.-]+\.(?:js|css)|cdn\.|static\.|js\.|assets\./i;

function isHostShaped(pattern: RegExp): boolean {
  const src = pattern.source;
  if (!HOST_TLD.test(src)) return false;
  if (RESOURCE_ANCHOR.test(src)) return false;
  return true;
}

// Returns true when a host-shaped pattern matches the HTML AND that occurrence
// is an actual loaded resource — script/img/iframe src, or a stylesheet/icon/
// font/preload <link>. Anchor navigation (<a href>) and prefetch/preconnect/
// prefetch hints are explicitly NOT resource loads.
function hostLoadedAsResource(html: string, pattern: RegExp): boolean {
  const body = pattern.source;
  // The host must sit inside a resource-loading attribute VALUE:
  //   src="//host/...", src='https://host/...', or a resource <link href="...">.
  // src= (script/img/iframe/video/source) is always a resource load.
  const srcRe = new RegExp(`\\bsrc\\s*=\\s*["'][^"']*?${body}`, "i");
  if (srcRe.test(html)) return true;
  // href= counts only for a resource <link> (stylesheet/icon/manifest/preload/
  // font) — never navigation <a> or prefetch/preconnect/prefetch hints.
  const linkRe = new RegExp(
    `<link\\b[^>]*?\\brel\\s*=\\s*["'](?:stylesheet|icon|apple-touch-icon|manifest|preload|font)[^"']*?["'][^>]*?\\bhref\\s*=\\s*["'][^"']*?${body}|<link\\b[^>]*?\\bhref\\s*=\\s*["'][^"']*?${body}[^>]*?\\brel\\s*=\\s*["'](?:stylesheet|icon|apple-touch-icon|manifest|preload|font)`,
    "i",
  );
  return linkRe.test(html);
}

export function matchSignatures(headers: Record<string, string>, html: string, domain?: string): TechSignatureMatch[] {
  const matches: TechSignatureMatch[] = [];
  const headerKeys: Record<string, string> = Object.keys(headers || {}).reduce<Record<string, string>>((acc, k) => {
    acc[k.toLowerCase()] = headers[k];
    return acc;
  }, {});
  const csp = parseCsp(headerKeys["content-security-policy"]);

  for (const sig of SIGNATURES) {
    let matched = false;
    let headerHits = 0;
    let htmlHits = 0;
    let strongCsp = false;
    let weakCsp = false;
    let weakCspHosts = 0;

    // Hostname gate: when a signature declares domainPatterns, the probed domain
    // must match one of them or the signature is skipped entirely. This keeps a
    // platform (e.g. github.com sending `server: GitHub.com`) from being labelled
    // as its own sub-product (GitHub Pages) when the hostname says otherwise.
    if (sig.domainPatterns && sig.domainPatterns.length) {
      const host = (domain || "").toLowerCase();
      const gateOk = sig.domainPatterns.some((re) => re.test(host));
      if (!gateOk) continue;
    }

    // Check non-CSP headers. The content-security-policy header is handled via
    // validated cspHosts below, never as a raw substring regex.
    for (const [hKey, hRegex] of Object.entries(sig.headers || {})) {
      if (hKey.toLowerCase() === "content-security-policy") continue;
      const val = headerKeys[hKey.toLowerCase()];
      if (val && hRegex.test(val)) {
        matched = true;
        headerHits += 1;
      }
    }

    // Validate CSP host-sources. A precise host-source in a strong directive is
    // independent evidence; a weak appearance needs a corroborating signal.
    for (const host of sig.cspHosts || []) {
      if (cspHostSourcePresent(csp.strong, host)) {
        strongCsp = true;
        headerHits += 1;
      } else if (cspHostSourcePresent(csp.weak, host)) {
        weakCsp = true;
        weakCspHosts += 1;
      }
    }

    // Check HTML (independent of header matches, so both can contribute evidence)
    if (html) {
      for (const pattern of sig.htmlPatterns || []) {
        // Host-shaped patterns must appear as an actually-loaded resource, not
        // a prose/footer/anchor/prefetch mention (see hostLoadedAsResource).
        const hit = isHostShaped(pattern) ? hostLoadedAsResource(html, pattern) : pattern.test(html);
        if (hit) {
          matched = true;
          htmlHits += 1;
        }
      }
    }

    // A weak CSP appearance is only reported when corroborated by an independent
    // signal (HTML or a non-CSP header), so a permitted-but-unused wildcard or
    // image-CDN source can never surface as a confident logo on its own.
    const corroborated = headerHits - weakCspHosts > 0 || htmlHits > 0;
    if (strongCsp || (weakCsp && corroborated)) matched = true;

    if (matched) {
      matches.push({
        name: sig.name,
        category: sig.category,
        icon: sig.icon,
        confidence: evidenceConfidence(sig, headerHits, htmlHits),
        estimated_cost: sig.estimated_cost || 0
      });
    }
  }

  return matches;
}
