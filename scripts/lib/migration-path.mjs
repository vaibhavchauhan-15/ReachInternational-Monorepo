#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
export const MONOREPO_ROOT = path.resolve(__dirname, '../..');

/**
 * Resolves a migration filename across active (`supabase/migrations`),
 * archived (`supabase/migrations_archive`), and rollback (`supabase/rollbacks`) directories.
 */
export function resolveMigrationPath(fileNameOrRelPath, rootDir = MONOREPO_ROOT) {
  const cleanName = path.basename(String(fileNameOrRelPath || '').trim());
  const direct = path.isAbsolute(fileNameOrRelPath)
    ? fileNameOrRelPath
    : path.resolve(rootDir, fileNameOrRelPath);
  if (fs.existsSync(direct)) return direct;

  const candidates = [
    path.join(rootDir, 'supabase', 'migrations', cleanName),
    path.join(rootDir, 'supabase', 'migrations_archive', cleanName),
    path.join(rootDir, 'supabase', 'rollbacks', cleanName),
  ];

  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate;
  }

  return direct;
}
