import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createClient } from '@supabase/supabase-js';
import { loadDevSupabaseEnv } from '../../../scripts/lib/load-dev-env.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const args = process.argv.slice(2);
const APPLY = args.includes('--apply') && !args.includes('--dry-run');
const REPLACE_MASTER_LOCATION = args.includes('--replace-master-location');

const { supabaseUrl, serviceKey } = loadDevSupabaseEnv({
  requireServiceKey: true,
});

const supabase = createClient(supabaseUrl, serviceKey, {
  auth: { persistSession: false },
});

const dataDir = path.resolve(__dirname, '../../../scratch/data');

async function seed() {
  console.log("Starting legacy master location seed (Dev-only)...");
  console.log(`Connecting to ${supabaseUrl}`);
  if (!APPLY) {
    console.log("[DRY RUN] Read-only preview active. Pass --apply to upsert into Dev (never deletes rows without --replace-master-location).");
  }

  // 1. Seed States
  const states = JSON.parse(fs.readFileSync(path.join(dataDir, 'states.json'), 'utf8'));
  console.log(`\n1. ${APPLY ? 'Seeding' : '[DRY RUN] Would upsert'} ${states.length} states/UTs into master_states...`);
  const stateRecords = states.map((s) => ({
    name: s.name,
    type: s.type,
    state_code: s.code || null,
    lgd_code: s.lgd || null,
    census_code: s.census || null,
    status: 'active',
  }));

  if (APPLY) {
    const { error: stErr } = await supabase.from('master_states').upsert(stateRecords, { onConflict: 'name' });
    if (stErr) {
      console.error("Error upserting states:", stErr);
      process.exit(1);
    }
    console.log(`✓ Seeded ${states.length} states successfully.`);
  }

  // 2. Seed Districts
  const districts = JSON.parse(fs.readFileSync(path.join(dataDir, 'districts.json'), 'utf8'));
  console.log(`\n2. ${APPLY ? 'Seeding' : '[DRY RUN] Would upsert'} ${districts.length} districts into master_districts...`);
  const distRecords = districts.map((d) => ({
    state_name: d.state_name,
    district_name: d.district_name,
    district_lgd_code: d.district_lgd_code || null,
    short_name: d.short_name || null,
    census_code: d.census_code || null,
    status: 'active',
  }));

  const CHUNK_SIZE = 300;
  if (APPLY) {
    for (let i = 0; i < distRecords.length; i += CHUNK_SIZE) {
      const chunk = distRecords.slice(i, i + CHUNK_SIZE);
      const { error: dErr } = await supabase
        .from('master_districts')
        .upsert(chunk, { onConflict: 'state_name,district_name' });
      if (dErr) {
        console.error(`Error upserting district batch ${i}:`, dErr);
        process.exit(1);
      }
      process.stdout.write(`  Upserted districts ${i + chunk.length}/${distRecords.length}\r`);
    }
    console.log(`\n✓ Seeded ${districts.length} districts successfully.`);
  }

  // 3. Seed Cities (non-destructive idempotent upsert — never deletes rows)
  const cities = JSON.parse(fs.readFileSync(path.join(dataDir, 'cities.json'), 'utf8'));
  console.log(`\n3. ${APPLY ? 'Seeding' : '[DRY RUN] Would upsert'} ${cities.length} cities, towns & tehsils into master_cities...`);

  const cityRecords = cities.map((c) => ({
    state_name: c.state_name,
    district_name: c.district_name,
    city_name: c.city_name,
    town_type: c.town_type || 'Town',
    town_code: c.town_code || null,
    status: 'active',
  }));

  if (APPLY) {
    for (let i = 0; i < cityRecords.length; i += CHUNK_SIZE) {
      const chunk = cityRecords.slice(i, i + CHUNK_SIZE);
      const { error: cErr } = await supabase
        .from('master_cities')
        .upsert(chunk, { onConflict: 'state_name,district_name,city_name,town_code' });
      if (cErr) {
        console.error(`Error upserting cities batch ${i}:`, cErr);
        process.exit(1);
      }
      process.stdout.write(`  Upserted cities ${i + chunk.length}/${cityRecords.length}\r`);
    }
    console.log(`\n✓ Seeded ${cities.length} cities & towns successfully.`);
  }

  // 4. Legacy Unified master_location (explicit --replace-master-location required even on Dev)
  console.log(`\n4. Legacy master_location table (${cities.length} records prepared)...`);
  if (!APPLY || !REPLACE_MASTER_LOCATION) {
    console.log(
      "  [SKIPPED] master_location rebuild skipped (table has no natural upsert key and requires destructive reset; pass --apply --replace-master-location on Dev if needed)."
    );
  } else {
    const utSet = new Set(states.filter((s) => s.type === 'union_territory').map((s) => s.name));
    const { error: delErr } = await supabase
      .from('master_location')
      .delete()
      .neq('id', '00000000-0000-0000-0000-000000000000');
    if (delErr) {
      console.error("Error clearing legacy master_location on Dev:", delErr);
      process.exit(1);
    }

    const locRecords = cities.map((c) => {
      const isUt = utSet.has(c.state_name);
      return {
        state: c.state_name,
        union_territory: isUt ? c.state_name : null,
        location_type: isUt ? 'union_territory' : 'state',
        district: c.district_name,
        city_town: c.city_name,
        town_type: c.town_type || 'Town',
        town_code: c.town_code || null,
        district_code: c.dist_code || null,
        state_code: c.st_code || null,
        status: 'active',
      };
    });

    for (let i = 0; i < locRecords.length; i += CHUNK_SIZE) {
      const chunk = locRecords.slice(i, i + CHUNK_SIZE);
      const { error: lErr } = await supabase.from('master_location').insert(chunk);
      if (lErr) {
        console.error(`Error inserting master_location batch ${i}:`, lErr);
        process.exit(1);
      }
      process.stdout.write(`  Inserted master_location ${i + chunk.length}/${locRecords.length}\r`);
    }
    console.log(`\n✓ Seeded ${locRecords.length} master_location rows successfully.`);
  }

  console.log("\n========================================");
  console.log("MASTER LOCATION DATABASE SEED COMPLETED");
  console.log("========================================");
}

seed().catch((err) => {
  console.error("Fatal seed error:", err);
  process.exit(1);
});
