/**
 * Shared Dev DB Ephemeral Test Cleanup Helpers
 *
 * Enforces zero test-user flooding and FK-safe teardown across all integration
 * and E2E test suites targeting the Development Supabase project
 * (`vlmxciuogczumumrwyot`).
 *
 * Deletion order mirrors live foreign keys and immutability guards
 * (Migrations 201 + 277 for `approval_events`, and service_role bypass on
 * `machine_hour_logs`), and explicitly fails if `auth.admin.deleteUser()`
 * returns an unexpected error instead of leaking auth rows silently.
 */

function assertSafeDevTarget(adminClient) {
  const url = String(adminClient?.supabaseUrl || '');
  const isSafe =
    !url ||
    url.includes('vlmxciuogczumumrwyot') ||
    url.includes('127.0.0.1') ||
    url.includes('localhost');
  if (!isSafe) {
    throw new Error(`Refusing ephemeral test cleanup against non-dev Supabase URL: ${url}`);
  }
}

async function must(promise, label) {
  const res = await promise;
  if (res?.error) {
    throw new Error(`[dev-test-cleanup] ${label}: ${res.error.message}`);
  }
  return res;
}

function chunks(items, size = 25) {
  const result = [];
  for (let i = 0; i < items.length; i += size) {
    result.push(items.slice(i, i + size));
  }
  return result;
}

export async function deleteEphemeralUsersByIds(adminClient, rawIds) {
  assertSafeDevTarget(adminClient);
  const userIds = [...new Set((rawIds || []).filter(Boolean))];
  if (userIds.length === 0) return 0;

  for (const batch of chunks(userIds, 25)) {
    const { data: docs } = await must(
      adminClient.from('user_documents').select('storage_path, thumb_path').in('user_id', batch),
      'fetch user_documents'
    );
    const storagePaths = (docs || [])
      .flatMap((d) => [d.storage_path, d.thumb_path])
      .filter(Boolean);
    if (storagePaths.length > 0) {
      await adminClient.storage.from('user_files').remove(storagePaths);
    }

    const { data: reqs } = await must(
      adminClient
        .from('approval_requests')
        .select('id')
        .or(`requested_by.in.(${batch.join(',')}),subject_id.in.(${batch.join(',')}),decided_by.in.(${batch.join(',')})`),
      'fetch approval_requests'
    );
    const reqIds = (reqs || []).map((r) => r.id);
    if (reqIds.length > 0) {
      await must(adminClient.from('approval_decisions').delete().in('request_id', reqIds), 'delete approval_decisions');
      await must(adminClient.from('approval_events').delete().in('request_id', reqIds), 'delete approval_events');
      await must(adminClient.from('approval_outbox').delete().in('request_id', reqIds), 'delete approval_outbox');
      await must(adminClient.from('approval_requests').delete().in('id', reqIds), 'delete approval_requests');
    }

    await must(adminClient.from('approval_decisions').delete().in('approver_id', batch), 'delete approver decisions');
    await must(adminClient.from('approval_events').delete().in('actor_id', batch), 'delete actor events');

    const { data: notifs } = await must(
      adminClient.from('notifications').select('id').in('user_id', batch),
      'fetch notifications'
    );
    const notifIds = (notifs || []).map((n) => n.id);
    for (const nc of chunks(notifIds, 50)) {
      await must(adminClient.from('push_tickets').delete().in('notification_id', nc), 'delete push_tickets');
      await must(adminClient.from('notifications').delete().in('id', nc), 'delete notifications');
    }

    await Promise.all([
      must(adminClient.from('push_devices').delete().in('user_id', batch), 'delete push_devices'),
      must(adminClient.from('user_notification_preferences').delete().in('user_id', batch), 'delete user_notification_preferences'),
      must(adminClient.from('machine_log_reviews').delete().in('reviewed_by', batch), 'delete machine_log_reviews'),
      must(adminClient.from('machine_hour_logs').delete().in('operator_id', batch), 'delete operator machine_hour_logs'),
      must(adminClient.from('machine_hour_logs').delete().in('entered_by', batch), 'delete entered_by machine_hour_logs'),
      must(adminClient.from('operator_shift_ranges').delete().in('operator_id', batch), 'delete operator_shift_ranges'),
      must(adminClient.from('operator_machine_assignments').delete().in('operator_id', batch), 'delete operator_machine_assignments'),
      must(adminClient.from('machine_log_imports').delete().in('admin_user_id', batch), 'delete machine_log_imports'),
      must(adminClient.from('client_operator_assignments').delete().in('operator_id', batch), 'delete client_operator_assignments'),
      must(adminClient.from('client_supervisors').delete().in('supervisor_id', batch), 'delete client_supervisors'),
      must(adminClient.from('document_change_requests').delete().in('user_id', batch), 'delete document_change_requests'),
      must(adminClient.from('profile_change_requests').delete().in('user_id', batch), 'delete profile_change_requests'),
      must(adminClient.from('account_deletion_requests').delete().in('user_id', batch), 'delete account_deletion_requests'),
      must(adminClient.from('idempotency_keys').delete().in('user_id', batch), 'delete idempotency_keys'),
      must(adminClient.from('user_documents').delete().in('user_id', batch), 'delete user_documents'),
      must(adminClient.from('user_supervisors').delete().in('user_id', batch), 'delete user_supervisors user_id'),
      must(adminClient.from('user_supervisors').delete().in('supervisor_id', batch), 'delete user_supervisors supervisor_id'),
      must(adminClient.from('operator_payrolls').delete().in('operator_id', batch), 'delete operator_payrolls'),
      must(adminClient.from('audit_logs').delete().in('user_id', batch), 'delete audit_logs user_id'),
      must(adminClient.from('audit_logs').delete().in('target_user_id', batch), 'delete audit_logs target_user_id'),
      must(adminClient.from('audit_logs').delete().in('entity_id', batch), 'delete audit_logs entity_id'),
    ]);

    await must(adminClient.from('users').delete().in('id', batch), 'delete public.users');
  }

  for (const uid of userIds) {
    const { error } = await adminClient.auth.admin.deleteUser(uid);
    if (error && !String(error.message || '').toLowerCase().includes('not found')) {
      throw new Error(`[dev-test-cleanup] auth.admin.deleteUser(${uid}): ${error.message}`);
    }
  }

  return userIds.length;
}

export async function sweepStaleTestUsersByEmailPrefixes(adminClient, prefixes) {
  assertSafeDevTarget(adminClient);
  const normalizedPrefixes = (prefixes || []).map((p) => String(p).toLowerCase()).filter(Boolean);
  if (normalizedPrefixes.length === 0) return 0;

  const staleIds = new Set();

  for (const prefix of normalizedPrefixes) {
    const { data: pubRows } = await must(
      adminClient.from('users').select('id, email').ilike('email', `${prefix}%`),
      `scan public.users prefix ${prefix}`
    );
    for (const row of pubRows || []) {
      staleIds.add(row.id);
    }
  }

  for (let page = 1; page <= 20; page++) {
    const { data: list, error } = await adminClient.auth.admin.listUsers({ page, perPage: 200 });
    if (error) {
      throw new Error(`[dev-test-cleanup] auth.admin.listUsers(page=${page}): ${error.message}`);
    }
    const users = list?.users || [];
    for (const u of users) {
      const email = String(u.email || '').toLowerCase();
      if (normalizedPrefixes.some((prefix) => email.startsWith(prefix))) {
        staleIds.add(u.id);
      }
    }
    if (users.length < 200) break;
  }

  return deleteEphemeralUsersByIds(adminClient, [...staleIds]);
}

export async function deleteEphemeralMachines(adminClient, rawIds) {
  assertSafeDevTarget(adminClient);
  const machineIds = [...new Set((rawIds || []).filter(Boolean))];
  if (machineIds.length === 0) return 0;

  for (const batch of chunks(machineIds, 50)) {
    const { data: logs } = await must(
      adminClient.from('machine_hour_logs').select('id').in('machine_id', batch),
      'fetch machine logs'
    );
    const logIds = (logs || []).map((l) => l.id);
    for (const lc of chunks(logIds, 100)) {
      await must(adminClient.from('machine_log_reviews').delete().in('log_id', lc), 'delete machine_log_reviews');
    }
    await must(adminClient.from('machine_hour_logs').delete().in('machine_id', batch), 'delete machine_hour_logs');
    await must(adminClient.from('machine_day_rollups').delete().in('machine_id', batch), 'delete machine_day_rollups');
    await must(adminClient.from('operator_shift_ranges').delete().in('machine_id', batch), 'delete operator_shift_ranges');
    await must(adminClient.from('operator_machine_assignments').delete().in('machine_id', batch), 'delete operator_machine_assignments');
    await must(adminClient.from('machine_log_imports').delete().in('machine_id', batch), 'delete machine_log_imports');
    await must(adminClient.from('audit_logs').delete().in('entity_id', batch), 'delete machine audit_logs');
    await must(adminClient.from('machines').delete().in('id', batch), 'delete machines');
  }

  return machineIds.length;
}

export async function deleteEphemeralClients(adminClient, rawIds) {
  assertSafeDevTarget(adminClient);
  const clientIds = [...new Set((rawIds || []).filter(Boolean))];
  if (clientIds.length === 0) return 0;

  for (const batch of chunks(clientIds, 50)) {
    await must(adminClient.from('client_operator_assignments').delete().in('client_id', batch), 'delete client_operator_assignments');
    await must(adminClient.from('client_supervisors').delete().in('client_id', batch), 'delete client_supervisors');
    await must(adminClient.from('client_shift_codes').delete().in('client_id', batch), 'delete client_shift_codes');
    await must(adminClient.from('client_sites').delete().in('client_id', batch), 'delete client_sites');
    await must(adminClient.from('audit_logs').delete().in('entity_id', batch), 'delete client audit_logs');
    await must(adminClient.from('clients').delete().in('id', batch), 'delete clients');
  }

  return clientIds.length;
}

export async function createEphemeralTestUser(adminClient, { emailPrefix, fullName, role = 'supervisor' }) {
  assertSafeDevTarget(adminClient);
  const email = `${emailPrefix}-${Date.now()}-${Math.floor(Math.random() * 10000)}@test.invalid`;
  const phone = `98${Math.floor(10000000 + Math.random() * 89999999)}`;
  const { data: created, error: authErr } = await adminClient.auth.admin.createUser({
    email,
    password: `TmpTest!${Math.random().toString(36).slice(2)}A1`,
    email_confirm: true,
    user_metadata: {
      full_name: fullName,
      role: role === 'admin' || role === 'super_admin' ? 'operator' : role,
      phone,
      city: 'Mumbai',
      district: 'Mumbai',
      state: 'Maharashtra',
    },
  });
  if (authErr || !created?.user?.id) {
    throw new Error(`[dev-test-cleanup] createUser(${email}): ${authErr?.message}`);
  }
  const uid = created.user.id;
  const { error: updateErr } = await adminClient
    .from('users')
    .update({ role, status: 'active' })
    .eq('id', uid);
  if (updateErr) {
    await deleteEphemeralUsersByIds(adminClient, [uid]);
    throw new Error(`[dev-test-cleanup] activate user(${uid}): ${updateErr.message}`);
  }
  return uid;
}

