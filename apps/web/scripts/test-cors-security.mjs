import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isAllowedCorsOrigin, buildCorsHeaders } from '../lib/security/cors.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

console.log('🔒 Testing API Route CORS & Origin Validation Security...\n');

// 1. Untrusted third-party & arbitrary Vercel origins must be rejected
assert.strictEqual(
  isAllowedCorsOrigin('https://attacker.evil.com', { nodeEnv: 'production' }),
  false,
  'Must NOT allow arbitrary external domain'
);
assert.strictEqual(
  isAllowedCorsOrigin('https://reachinternational.co.in.evil.com', { nodeEnv: 'production' }),
  false,
  'Subdomain spoofing must NOT be allowed'
);
assert.strictEqual(
  isAllowedCorsOrigin('https://evil-attacker.vercel.app', { nodeEnv: 'production' }),
  false,
  'Arbitrary third-party *.vercel.app origins must NOT be allowed'
);

const blockedHeaders = buildCorsHeaders(
  new Request('https://www.reachinternational.co.in/api/users/1', {
    headers: { origin: 'https://evil-attacker.vercel.app' },
  })
);
assert.strictEqual(blockedHeaders['Access-Control-Allow-Origin'], undefined);
assert.strictEqual(blockedHeaders['Access-Control-Allow-Credentials'], undefined);
console.log('  ✓ Untrusted, spoofed & arbitrary *.vercel.app origins rejected cleanly');

// 2. Localhost gated strictly to non-production
assert.strictEqual(
  isAllowedCorsOrigin('http://localhost:3000', { nodeEnv: 'production' }),
  false,
  'localhost must be rejected when NODE_ENV=production'
);
assert.strictEqual(
  isAllowedCorsOrigin('http://127.0.0.1:8081', { nodeEnv: 'production' }),
  false,
  '127.0.0.1 must be rejected when NODE_ENV=production'
);
assert.strictEqual(
  isAllowedCorsOrigin('http://localhost:3000', { nodeEnv: 'development' }),
  true,
  'localhost allowed in development'
);
assert.strictEqual(
  isAllowedCorsOrigin('http://localhost:8081', { nodeEnv: 'development' }),
  true,
  'Metro bundler localhost:8081 allowed in development'
);
console.log('  ✓ Localhost origins blocked in production and allowed in development');

// 3. Trusted Production & Reach Vercel preview domains
assert.strictEqual(
  isAllowedCorsOrigin('https://www.reachinternational.co.in', { nodeEnv: 'production' }),
  true
);
assert.strictEqual(
  isAllowedCorsOrigin('https://dashboard.reachinternational.co.in', { nodeEnv: 'production' }),
  true
);
assert.strictEqual(
  isAllowedCorsOrigin('https://dashboard-reachinternational.vercel.app', { nodeEnv: 'production' }),
  true
);
assert.strictEqual(
  isAllowedCorsOrigin('https://dashboard-reachinternational-preview-abc123.vercel.app', { nodeEnv: 'production' }),
  true
);
const prodReqHeaders = buildCorsHeaders(
  new Request('https://www.reachinternational.co.in/api/users/1', {
    headers: { origin: 'https://www.reachinternational.co.in' },
  })
);
assert.strictEqual(prodReqHeaders['Access-Control-Allow-Origin'], 'https://www.reachinternational.co.in');
assert.strictEqual(prodReqHeaders['Access-Control-Allow-Credentials'], 'true');
console.log('  ✓ Production domain & Reach-owned Vercel previews allowed with credentials');

// 4. No Origin header (Native Mobile / direct SSR)
const noOrigin = buildCorsHeaders(null);
assert.strictEqual(noOrigin['Access-Control-Allow-Origin'], undefined);
assert.strictEqual(noOrigin['Access-Control-Allow-Credentials'], undefined);
console.log('  ✓ Requests without Origin header handled cleanly');

// 5. Verify all API CORS consumers delegate to lib/security/cors.ts
for (const rel of [
  '../lib/api/users-auth.ts',
  '../app/api/users/[id]/route.ts',
  '../app/api/operations/export/route.ts',
]) {
  const src = fs.readFileSync(path.resolve(__dirname, rel), 'utf8');
  assert(src.includes('@/lib/security/cors'), `${rel} must import shared CORS helper`);
  assert(!src.includes('vercel\\.app'), `${rel} must not inline permissive vercel.app wildcard regex`);
}
console.log('  ✓ All 3 API CORS consumers delegate to lib/security/cors.ts');

console.log('\n🎉 ALL CORS & ORIGIN SECURITY CHECKS PASSED PERFECTLY!');
