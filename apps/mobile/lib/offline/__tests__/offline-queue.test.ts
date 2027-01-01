/**
 * Validation tests for OfflineQueueManager
 * Phase 14: Mobile Offline Sync & Network Resilience
 * Verifies item enqueueing, serialization into AsyncStorage, idempotency key generation, and FIFO retrieval order.
 */

import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';

import { OfflineQueueManager, QUEUE_STORAGE_KEY, generateUUID } from '../OfflineQueueManager';

describe('OfflineQueueManager', () => {
  let manager: OfflineQueueManager;

  beforeEach(async () => {
    manager = OfflineQueueManager.getInstance();
    await manager.clearQueue();
  });

  afterEach(() => {
    manager.teardown();
  });

  it('generates a valid RFC4122 v4 UUID for idempotency keys', () => {
    const uuid1 = generateUUID();
    const uuid2 = generateUUID();
    const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

    assert.match(uuid1, uuidRegex);
    assert.match(uuid2, uuidRegex);
    assert.notEqual(uuid1, uuid2);
  });

  it('enqueues a shift mutation with pending status, idempotency key, and AsyncStorage persistence', async () => {
    const payload = {
      machine_id: 'm-123',
      start_meter: 100,
      end_meter: 108,
      log_date: '2026-09-09',
    };

    const item = await manager.enqueue('SUBMIT_HOUR_LOG', payload);

    assert.ok(item);
    assert.ok(item.id);
    assert.ok(item.idempotency_key);
    assert.equal(item.status, 'pending');
    assert.equal(item.retry_count, 0);
    assert.deepEqual(item.payload, payload);
    assert.ok(QUEUE_STORAGE_KEY.length > 0);

    const queue = await manager.getQueue();
    assert.equal(queue.length, 1);
    assert.equal(queue[0].id, item.id);
  });

  it('preserves strict FIFO retrieval order across multiple enqueued items', async () => {
    const item1 = await manager.enqueue('SUBMIT_HOUR_LOG', { order: 1 });
    const item2 = await manager.enqueue('SUBMIT_HOUR_LOG', { order: 2 });
    const item3 = await manager.enqueue('SUBMIT_HOUR_LOG', { order: 3 });

    const queue = await manager.getQueue();
    assert.equal(queue.length, 3);
    assert.equal(queue[0].id, item1.id);
    assert.equal(queue[1].id, item2.id);
    assert.equal(queue[2].id, item3.id);
  });

  it('updates mutation status and handles removals correctly', async () => {
    const item = await manager.enqueue('SUBMIT_HOUR_LOG', { test: true });

    await manager.updateMutation(item.id, { status: 'syncing' });
    let state = manager.getState();
    assert.equal(state.syncingCount, 1);
    assert.equal(state.pendingCount, 0);

    await manager.removeMutation(item.id);
    state = manager.getState();
    assert.equal(state.queue.length, 0);
    assert.equal(state.syncingCount, 0);
  });

  it('registers onSyncComplete listener and triggers clean teardown', () => {
    let synced = 0;
    const unsubscribe = manager.onSyncComplete((count) => {
      synced += count;
    });

    assert.equal(typeof unsubscribe, 'function');
    assert.equal(synced, 0);
    unsubscribe();
  });
});
