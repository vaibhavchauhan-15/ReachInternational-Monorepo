import { createClient } from '@supabase/supabase-js';
import fs from 'fs';
import path from 'path';
import { loadDevSupabaseEnv } from '../scripts/lib/load-dev-env.mjs';

const { supabaseUrl: SUPABASE_URL, serviceKey: SUPABASE_SECRET_KEY } = loadDevSupabaseEnv();

const admin = createClient(SUPABASE_URL, SUPABASE_SECRET_KEY);

async function run() {
  console.log("Checking database connection and running migration 033_todo_task_management.sql...");
  const sql = fs.readFileSync(path.resolve(process.cwd(), 'supabase/migrations/033_todo_task_management.sql'), 'utf8');

  // Try RPC if available
  const { data, error } = await admin.rpc('exec_sql', { sql_query: sql });
  if (error) {
    console.log("RPC exec_sql error:", error.message);
  } else {
    console.log("RPC exec_sql success!");
  }
}

run();
