#!/usr/bin/env node
/**
 * Backend Test Suite: Push Dispatcher & Receipt Reconciliation (§13.2)
 * Imports REAL production code (`auth.ts`, `expo-sender.ts`, `webpush-sender.ts`,
 * `send-all.ts`, and `app/api/notify/dispatch/route.ts`) with mocked network/DB SDKs.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire, isBuiltin, registerHooks } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const WEB_ROOT = path.resolve(__dirname, '..');
const MONOREPO_ROOT = path.resolve(WEB_ROOT, '../..');
const webRequire = createRequire(path.join(WEB_ROOT, 'package.json'));

const state = (globalThis.__PUSH_DISPATCH_TEST_STATE__ = {
  claimedBatches: [],
  rpcCalls: [],
  expoTickets: [],
  expoThrows: null,
  sentExpoChunks: [],
  webPushResults: [],
  webPushSent: [],
});

function resolveWithExtension(basePath) {
  for (const candidate of [
    basePath,
    `${basePath}.ts`,
    `${basePath}.tsx`,
    `${basePath}.js`,
    `${basePath}.mjs`,
    path.join(basePath, 'index.ts'),
  ]) {
    try {
      if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
        return pathToFileURL(candidate).href;
      }
    } catch {
      // ignore
    }
  }
  return null;
}

const VIRTUAL_MOCKS = {
  'server-only': `export {};`,
  'expo-server-sdk': `
    export class Expo {
      static isExpoPushToken(tok) {
        return typeof tok === 'string' && tok.startsWith('ExponentPushToken[') && tok.endsWith(']');
      }
      chunkPushNotifications(messages) {
        const chunks = [];
        for (let i = 0; i < messages.length; i += 100) chunks.push(messages.slice(i, i + 100));
        return chunks;
      }
      async sendPushNotificationsAsync(chunk) {
        const st = globalThis.__PUSH_DISPATCH_TEST_STATE__;
        st.sentExpoChunks.push(chunk);
        if (st.expoThrows) throw st.expoThrows;
        return st.expoTickets.splice(0, chunk.length);
      }
    }
  `,
  'web-push': `
    export function setVapidDetails() {}
    export async function sendNotification(sub, payloadStr, opts) {
      const st = globalThis.__PUSH_DISPATCH_TEST_STATE__;
      st.webPushSent.push({ sub, payloadStr, opts });
      const next = st.webPushResults.shift();
      if (next instanceof Error || (next && next.statusCode)) throw next;
      return { statusCode: 201 };
    }
  `,
  '@/lib/supabase/admin': `
    export function createSupabaseAdminClient() {
      const st = globalThis.__PUSH_DISPATCH_TEST_STATE__;
      return {
        async rpc(fnName, params) {
          st.rpcCalls.push({ fnName, params });
          if (fnName === 'claim_push_batch') {
            const batch = st.claimedBatches.shift() || [];
            return { data: batch, error: null };
          }
          return { data: null, error: null };
        },
      };
    }
  `,
};

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (Object.hasOwn(VIRTUAL_MOCKS, specifier)) {
      return {
        url: `push-dispatch-mock://${encodeURIComponent(specifier)}`,
        shortCircuit: true,
        format: 'module',
      };
    }
    if (isBuiltin(specifier)) {
      return nextResolve(specifier, context);
    }
    if (specifier.startsWith('@/')) {
      const target = resolveWithExtension(path.join(WEB_ROOT, specifier.slice(2)));
      if (target) return { url: target, shortCircuit: true };
    }
    if (specifier.startsWith('@reachinternational/')) {
      const pkg = specifier.slice('@reachinternational/'.length);
      const target = resolveWithExtension(path.join(MONOREPO_ROOT, 'packages', pkg, 'src/index.ts'));
      if (target) return { url: target, shortCircuit: true };
    }
    if (
      (specifier.startsWith('./') || specifier.startsWith('../')) &&
      context.parentURL?.startsWith('file:') &&
      !context.parentURL.includes(`${path.sep}node_modules${path.sep}`)
    ) {
      const parentDir = path.dirname(fileURLToPath(context.parentURL));
      const target = resolveWithExtension(path.resolve(parentDir, specifier));
      if (target) return { url: target, shortCircuit: true };
    }
    return {
      url: pathToFileURL(webRequire.resolve(specifier)).href,
      shortCircuit: true,
    };
  },
  load(url, context, nextLoad) {
    if (url.startsWith('push-dispatch-mock://')) {
      const key = decodeURIComponent(url.slice('push-dispatch-mock://'.length));
      return { format: 'module', source: VIRTUAL_MOCKS[key], shortCircuit: true };
    }
    return nextLoad(url, context);
  },
});

const { assertBearer } = await import('../lib/notifications/auth.ts');
const { resolveAndroidChannel, sendExpoBatch } = await import('../lib/notifications/expo-sender.ts');
const { sendWebPushBatch } = await import('../lib/notifications/webpush-sender.ts');
const { sendAll } = await import('../lib/notifications/send-all.ts');
const { POST } = await import('../app/api/notify/dispatch/route.ts');

function resetState() {
  state.claimedBatches = [];
  state.rpcCalls = [];
  state.expoTickets = [];
  state.expoThrows = null;
  state.sentExpoChunks = [];
  state.webPushResults = [];
  state.webPushSent = [];
}

function makeRow(overrides = {}) {
  return {
    notification_id: '11111111-1111-4111-8111-111111111111',
    user_id: '22222222-2222-4222-8222-222222222222',
    device_id: '33333333-3333-4333-8333-333333333333',
    platform: 'android',
    provider: 'expo',
    token: 'ExponentPushToken[test_device_token]',
    web_keys: null,
    title: 'Shift Reminder',
    body: 'Shift S1 on TM-01 ended.',
    deep_link: '/operations',
    category: 'shift_reminder',
    priority: 'high',
    ttl_seconds: 3600,
    ...overrides,
  };
}

test('assertBearer from auth.ts validates constant-time Bearer header across valid & invalid inputs', () => {
  const secret = 'test-mock-notify-secret-for-unit-testing-12345';
  assert.throws(
    () => assertBearer(new Request('http://localhost/api/notify/dispatch'), secret),
    /Missing or malformed Bearer header/
  );
  assert.throws(
    () =>
      assertBearer(
        new Request('http://localhost/api/notify/dispatch', {
          headers: { authorization: 'Bearer wrong-secret' },
        }),
        secret
      ),
    /Invalid Bearer secret/
  );
  assert.doesNotThrow(() =>
    assertBearer(
      new Request('http://localhost/api/notify/dispatch', {
        headers: { Authorization: `Bearer ${secret}` },
      }),
      secret
    )
  );
});

test('resolveAndroidChannel & sendExpoBatch map channels, collapseId, deep links, and outcomes', async () => {
  resetState();
  assert.equal(resolveAndroidChannel('breakdown'), 'breakdown_alerts');
  assert.equal(resolveAndroidChannel('shift_reminder'), 'shift_reminders');
  assert.equal(resolveAndroidChannel('assignment'), 'assignment_updates');
  assert.equal(resolveAndroidChannel('admin'), 'general_updates');

  state.expoTickets = [
    { status: 'ok', id: 'ticket-ok-1' },
    { status: 'error', details: { error: 'DeviceNotRegistered' } },
    { status: 'error', details: { error: 'MessageRateExceeded' } },
    { status: 'error', details: { error: 'MessageTooBig' } },
  ];

  const results = await sendExpoBatch([
    makeRow({ device_id: 'd-invalid', token: 'bad-token' }),
    makeRow({ device_id: 'd-ok', deep_link: 'https://evil.example.com/phish' }),
    makeRow({ device_id: 'd-dead', token: 'ExponentPushToken[dead]' }),
    makeRow({ device_id: 'd-retry', token: 'ExponentPushToken[rate]' }),
    makeRow({ device_id: 'd-big', token: 'ExponentPushToken[big]' }),
  ]);

  assert.equal(results.find((r) => r.device_id === 'd-invalid')?.outcome, 'dead');
  assert.equal(results.find((r) => r.device_id === 'd-ok')?.outcome, 'ok');
  assert.equal(results.find((r) => r.device_id === 'd-dead')?.outcome, 'dead');
  assert.equal(results.find((r) => r.device_id === 'd-retry')?.outcome, 'retry');
  assert.equal(results.find((r) => r.device_id === 'd-big')?.outcome, 'skip');

  const sentMsg = state.sentExpoChunks[0][0];
  assert.equal(sentMsg.channelId, 'shift_reminders');
  assert.equal(sentMsg.priority, 'high');
  assert.equal(sentMsg.data.link, '/dashboard', 'Disallowed external deep link must sanitize to /dashboard');
});

test('sendWebPushBatch enforces 2KB payload guard and 410/503 status outcome semantics', async () => {
  resetState();
  process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY = 'BTestPublicKeyForVapid';
  process.env.VAPID_PRIVATE_KEY = 'TestPrivateKeyForVapid';

  state.webPushResults = [
    null,
    Object.assign(new Error('Gone'), { statusCode: 410 }),
    Object.assign(new Error('Service Unavailable'), { statusCode: 503 }),
  ];

  const webKeys = { p256dh: 'p256dh-key', auth: 'auth-key' };
  const results = await sendWebPushBatch([
    makeRow({ device_id: 'w-huge', provider: 'webpush', web_keys: webKeys, token: 'https://push.example/1', body: 'A'.repeat(3000) }),
    makeRow({ device_id: 'w-missing', provider: 'webpush', web_keys: null, token: 'https://push.example/2' }),
    makeRow({ device_id: 'w-ok', provider: 'webpush', web_keys: webKeys, token: 'https://push.example/3' }),
    makeRow({ device_id: 'w-410', provider: 'webpush', web_keys: webKeys, token: 'https://push.example/4' }),
    makeRow({ device_id: 'w-503', provider: 'webpush', web_keys: webKeys, token: 'https://push.example/5' }),
  ]);

  assert.equal(results.find((r) => r.device_id === 'w-huge')?.error, 'PayloadExceeds2KB');
  assert.equal(results.find((r) => r.device_id === 'w-huge')?.outcome, 'skip');
  assert.equal(results.find((r) => r.device_id === 'w-missing')?.outcome, 'dead');
  assert.equal(results.find((r) => r.device_id === 'w-ok')?.outcome, 'ok');
  assert.equal(results.find((r) => r.device_id === 'w-410')?.outcome, 'dead');
  assert.equal(results.find((r) => r.device_id === 'w-503')?.outcome, 'retry');
});

test('sendAll enforces category kill-switch and provider failure isolation', async () => {
  resetState();
  process.env.PUSH_DISABLED_CATEGORIES = 'marketing,promo';
  process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY = 'BTestPublicKeyForVapid';
  process.env.VAPID_PRIVATE_KEY = 'TestPrivateKeyForVapid';
  state.expoThrows = new Error('Expo network down');
  state.webPushResults = [null];

  const results = await sendAll([
    makeRow({ device_id: 'd-skip', category: 'marketing' }),
    makeRow({ device_id: 'd-expo', provider: 'expo', category: 'shift_reminder' }),
    makeRow({
      device_id: 'd-web',
      provider: 'webpush',
      category: 'breakdown',
      token: 'https://push.example/ok',
      web_keys: { p256dh: 'p256dh', auth: 'auth' },
    }),
  ]);

  delete process.env.PUSH_DISABLED_CATEGORIES;

  const skipped = results.find((r) => r.device_id === 'd-skip');
  assert.equal(skipped?.outcome, 'skip');
  assert.equal(skipped?.error, 'CategoryDisabledByKillSwitch');
  assert.equal(results.find((r) => r.device_id === 'd-expo')?.outcome, 'retry');
  assert.equal(results.find((r) => r.device_id === 'd-web')?.outcome, 'ok');
});

test('POST /api/notify/dispatch enforces Bearer auth, kill-switch, schema validation, and batch RPC flow', async () => {
  resetState();
  process.env.NOTIFY_SECRET = 'test-notify-secret-xyz';
  process.env.PUSH_ENABLED = 'false';

  const unauthRes = await POST(new Request('http://localhost/api/notify/dispatch', { method: 'POST' }));
  assert.equal(unauthRes.status, 401);

  const disabledRes = await POST(
    new Request('http://localhost/api/notify/dispatch', {
      method: 'POST',
      headers: { authorization: 'Bearer test-notify-secret-xyz' },
      body: JSON.stringify({}),
    })
  );
  assert.equal(disabledRes.status, 200);
  const disabledJson = await disabledRes.json();
  assert.equal(disabledJson.disabled, true);

  process.env.PUSH_ENABLED = 'true';
  state.claimedBatches = [[makeRow({ device_id: 'd-route-1' })]];
  state.expoTickets = [{ status: 'ok', id: 'route-ticket-1' }];

  const badBodyRes = await POST(
    new Request('http://localhost/api/notify/dispatch', {
      method: 'POST',
      headers: { authorization: 'Bearer test-notify-secret-xyz' },
      body: JSON.stringify({ ids: ['not-a-guid'] }),
    })
  );
  assert.equal(badBodyRes.status, 400);

  const okRes = await POST(
    new Request('http://localhost/api/notify/dispatch', {
      method: 'POST',
      headers: { authorization: 'Bearer test-notify-secret-xyz' },
      body: JSON.stringify({ ids: ['11111111-1111-4111-8111-111111111111'] }),
    })
  );
  assert.equal(okRes.status, 200);
  const okJson = await okRes.json();
  assert.equal(okJson.success, true);
  assert.equal(okJson.processed, 1);
  assert.deepEqual(
    state.rpcCalls.map((c) => c.fnName),
    ['claim_push_batch', 'begin_push_send', 'finish_push_batch']
  );
});
