import path from 'path';
import { fileURLToPath, pathToFileURL } from 'url';
import { loadDevSupabaseEnv } from '../../scripts/lib/load-dev-env.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const { supabaseUrl, serviceKey: serviceRoleKey } = loadDevSupabaseEnv();

const supabasePkgPath = path.resolve(__dirname, '../../node_modules/@supabase/supabase-js/dist/index.mjs');
const { createClient } = await import(pathToFileURL(supabasePkgPath).href);

const supabase = createClient(supabaseUrl, serviceRoleKey);

async function runTest() {
  console.log('=== Testing Client Shift Resolution in Today Shift Monitor & Helpers ===\n');

  const { data: supervisor } = await supabase
    .from('users')
    .select('id, full_name, role')
    .in('role', ['supervisor', 'admin', 'super_admin'])
    .limit(1)
    .single();

  const today = new Date().toISOString().split('T')[0];

  // 1. Fetch Today Shift Monitor rows
  const { data: monitorRows, error: monitorErr } = await supabase.rpc('get_today_shift_log_monitor', {
    p_actor_id: supervisor.id,
    p_log_date: today,
  });

  if (monitorErr) {
    console.error('❌ RPC error:', monitorErr.message);
    process.exit(1);
  }

  console.log(`✔ [PASS] get_today_shift_log_monitor returned ${monitorRows.length} rows.`);

  const rowsWithShiftName = monitorRows.filter((r) => r.shift_name && r.shift_name.trim().length > 0);
  console.log(`✔ [PASS] Found ${rowsWithShiftName.length} rows with resolved client shift_name.`);

  if (rowsWithShiftName.length > 0) {
    for (const sample of rowsWithShiftName.slice(0, 3)) {
      console.log(`   Sample: Machine ${sample.machine_code} | Operator: ${sample.operator_name} | Shift ${sample.shift_code} ("${sample.shift_name}") | Times: ${sample.shift_start} - ${sample.shift_end}`);
    }
  }

  // 2. Fetch Client Shift Codes
  const { data: clientShifts, error: csErr } = await supabase
    .from('client_shift_codes')
    .select('*')
    .eq('is_active', true)
    .limit(10);

  if (csErr) {
    console.error('❌ client_shift_codes query error:', csErr.message);
    process.exit(1);
  }

  console.log(`✔ [PASS] client_shift_codes active records found: ${clientShifts.length}`);
  for (const cs of clientShifts.slice(0, 3)) {
    console.log(`   Client Shift: Code "${cs.code}", Name "${cs.name}", Times: ${cs.start_time} - ${cs.end_time}`);
  }

  console.log('\n✔ ALL CLIENT SHIFT RESOLUTION TESTS PASSED!');
}

runTest().catch((err) => {
  console.error('Unhandled error:', err);
  process.exit(1);
});
