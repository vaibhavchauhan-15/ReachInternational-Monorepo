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

const dataDir = path.resolve(__dirname, '../../../scratch/data/relational');

async function seed() {
  console.log("Starting relational locations hierarchy seed (states, districts, cities, towns)...");
  console.log(`Connecting to ${supabaseUrl}`);
  if (!APPLY) {
    console.log("[DRY RUN] Read-only preview active. Pass --apply to upsert into Dev.");
  }

  // 1. Seed States
  const states = JSON.parse(fs.readFileSync(path.join(dataDir, 'states.json'), 'utf8'));
  console.log(`\n1. ${APPLY ? 'Seeding' : '[DRY RUN] Would upsert'} ${states.length} states/UTs...`);
  if (APPLY) {
    const { error: stErr } = await supabase.from('states').upsert(states, { onConflict: 'id' });
    if (stErr) {
      console.error("Error inserting states:", stErr);
      process.exit(1);
    }
    console.log(`✓ Seeded ${states.length} states successfully.`);
  }

  // 2. Seed Districts
  const districts = JSON.parse(fs.readFileSync(path.join(dataDir, 'districts.json'), 'utf8'));
  console.log(`\n2. ${APPLY ? 'Seeding' : '[DRY RUN] Would upsert'} ${districts.length} districts in batches...`);
  const CHUNK_SIZE = 500;
  if (APPLY) {
    for (let i = 0; i < districts.length; i += CHUNK_SIZE) {
      const chunk = districts.slice(i, i + CHUNK_SIZE);
      const { error: dErr } = await supabase.from('districts').upsert(chunk, { onConflict: 'id' });
      if (dErr) {
        console.error(`Error inserting district batch ${i}:`, dErr);
        process.exit(1);
      }
      process.stdout.write(`  Inserted districts ${i + chunk.length}/${districts.length}\r`);
    }
    console.log(`\n✓ Seeded ${districts.length} districts successfully.`);
  }

  // 3. Seed Cities
  const cities = JSON.parse(fs.readFileSync(path.join(dataDir, 'cities.json'), 'utf8'));
  console.log(`\n3. ${APPLY ? 'Seeding' : '[DRY RUN] Would upsert'} ${cities.length} cities in batches...`);
  if (APPLY) {
    for (let i = 0; i < cities.length; i += CHUNK_SIZE) {
      const chunk = cities.slice(i, i + CHUNK_SIZE);
      const { error: cErr } = await supabase.from('cities').upsert(chunk, { onConflict: 'id' });
      if (cErr) {
        console.error(`Error inserting cities batch ${i}:`, cErr);
        process.exit(1);
      }
      process.stdout.write(`  Inserted cities ${i + chunk.length}/${cities.length}\r`);
    }
    console.log(`\n✓ Seeded ${cities.length} cities successfully.`);
  }

  // 4. Seed Towns
  const towns = JSON.parse(fs.readFileSync(path.join(dataDir, 'towns.json'), 'utf8'));
  console.log(`\n4. ${APPLY ? 'Seeding' : '[DRY RUN] Would upsert'} ${towns.length} towns in batches...`);
  if (APPLY) {
    for (let i = 0; i < towns.length; i += CHUNK_SIZE) {
      const chunk = towns.slice(i, i + CHUNK_SIZE);
      const { error: tErr } = await supabase.from('towns').upsert(chunk, { onConflict: 'id' });
      if (tErr) {
        console.error(`Error inserting towns batch ${i}:`, tErr);
        process.exit(1);
      }
      process.stdout.write(`  Inserted towns ${i + chunk.length}/${towns.length}\r`);
    }
    console.log(`\n✓ Seeded ${towns.length} towns successfully.`);
  }

  console.log("\n========================================================");
  console.log("RELATIONAL LOCATIONS HIERARCHY SEED COMPLETED");
  console.log("========================================================");
}

seed().catch((err) => {
  console.error("Fatal seed error:", err);
  process.exit(1);
});
