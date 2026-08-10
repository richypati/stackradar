const assert = require('assert');
const { isSafeDomain, normalizeDomain } = require('../lib/prober');
const { matchSignatures } = require('../lib/signatures');
const { escapeHTML } = require('../lib/seo');

console.log('🧪 Starting StackRadar Automated Test Suite...\n');

// Test 1: SSRF Domain Safety Verification
console.log('Testing SSRF Domain Safety Validator...');
assert.strictEqual(isSafeDomain('stripe.com'), true, 'stripe.com should be safe');
assert.strictEqual(isSafeDomain('127.0.0.1'), false, '127.0.0.1 should be blocked');
assert.strictEqual(isSafeDomain('localhost'), false, 'localhost should be blocked');
assert.strictEqual(isSafeDomain('169.254.169.254'), false, 'AWS IMDS IP should be blocked');
assert.strictEqual(isSafeDomain('internal.local'), false, '.local TLD should be blocked');
console.log('✓ SSRF Protection Tests Passed!\n');

// Test 2: Domain Normalization
console.log('Testing Domain Normalization...');
assert.strictEqual(normalizeDomain('HTTPS://WWW.VERCEL.COM/pricing'), 'vercel.com', 'Normalized domain should be vercel.com');
assert.strictEqual(normalizeDomain('  github.com/  '), 'github.com', 'Normalized domain should be github.com');
console.log('✓ Domain Normalization Tests Passed!\n');

// Test 3: Signature Matching & Spend Calculator
console.log('Testing Signature Matcher...');
const sampleHeaders = { 'x-powered-by': 'Next.js', 'server': 'Vercel' };
const sampleHtml = '<div data-reactroot="">__NEXT_DATA__</div>';
const matches = matchSignatures(sampleHeaders, sampleHtml);
assert(matches.some(m => m.name === 'Next.js'), 'Next.js signature should match');
assert(matches.some(m => m.name === 'Vercel'), 'Vercel signature should match');
console.log('✓ Tech Signature Matcher Tests Passed!\n');

// Test 4: XSS Entity Escaper
console.log('Testing XSS Entity Escaper...');
const unsafe = '<script>alert("xss")</script>';
const safe = escapeHTML(unsafe);
assert.strictEqual(safe.includes('<script>'), false, 'Script tags should be escaped');
assert.strictEqual(safe.includes('&lt;script&gt;'), true, 'Script tags should be converted to HTML entities');
console.log('✓ XSS Sanitizer Tests Passed!\n');

// Test 5: DB Path Resolution (Vercel / Render / local / explicit override)
console.log('Testing DB Path Resolver...');
const path = require('path');
const { resolveDbPath } = require('../lib/db');
assert.strictEqual(resolveDbPath({ DB_PATH: '/custom/db.sqlite' }), '/custom/db.sqlite', 'Explicit DB_PATH should win');
assert.strictEqual(resolveDbPath({ VERCEL: '1' }), '/tmp/stackradar.db', 'Vercel should default to /tmp');
assert.strictEqual(resolveDbPath({ RENDER: '1' }), '/var/data/stackradar.db', 'Render should default to /var/data');
assert.strictEqual(resolveDbPath({}), path.join(__dirname, '..', 'stackradar.db'), 'Local should default to repo stackradar.db');
console.log('✓ DB Path Resolver Tests Passed!\n');

console.log('🎉 ALL TESTS PASSED SUCCESSFULLY!');
