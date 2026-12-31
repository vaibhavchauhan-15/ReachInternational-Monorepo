import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createClient } from '@supabase/supabase-js';
import { loadDevSupabaseEnv } from '../../../scripts/lib/load-dev-env.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const args = process.argv.slice(2);
const APPLY = args.includes('--apply') && !args.includes('--dry-run');

const { supabaseUrl, serviceKey } = loadDevSupabaseEnv({
  requireServiceKey: true,
});

const supabase = createClient(supabaseUrl, serviceKey, {
  auth: { persistSession: false },
});

const dataFile = path.resolve(__dirname, '../../../scratch/data/relational/villages.json');

async function seed() {
  console.log("Starting villages table seed (Dev-only)...");
  console.log(`Connecting to ${supabaseUrl}`);
  if (!APPLY) {
    console.log("[DRY RUN] Read-only preview active. Pass --apply to upsert into Dev.");
  }

  console.log("Reading villages dataset...");
  const villages = JSON.parse(fs.readFileSync(dataFile, 'utf8'));
  console.log(`Total villages ${APPLY ? 'to seed' : 'in dataset'}: ${villages.length.toLocaleString()}`);

  if (!APPLY) {
    console.log("✓ [DRY RUN] Villages seed preview complete (no database writes performed).");
    return;
  }

  const CHUNK_SIZE = 2000;
  const CONCURRENCY = 4;

  for (let i = 0; i < villages.length; i += CHUNK_SIZE * CONCURRENCY) {
    const batchPromises = [];
    for (let c = 0; c < CONCURRENCY; c++) {
      const start = i + c * CHUNK_SIZE;
      if (start < villages.length) {
        const chunk = villages.slice(start, start + CHUNK_SIZE);
        batchPromises.push(
          supabase.from('villages').upsert(chunk, { onConflict: 'id' }).then(({ error }) => {
            if (error) {
              throw new Error(`Villages chunk ${start} failed: ${error.message || error}`);
            }
          })
        );
      }
    }
    await Promise.all(batchPromises);
    const completed = Math.min(i + CHUNK_SIZE * CONCURRENCY, villages.length);
    process.stdout.write(`  Inserted ${completed.toLocaleString()}/${villages.length.toLocaleString()} villages\r`);
  }

  console.log(`\n✓ Seeded all ${villages.length.toLocaleString()} villages successfully.`);
}

seed().catch((err) => {
  console.error("Fatal seed error:", err);
  process.exit(1);
});
