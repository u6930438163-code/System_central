import fs from 'node:fs';
import path from 'node:path';
import type { AiStudioProjectSnapshot } from '../types/mitekBridge.ts';

const MAX_MANIFEST_BYTES = 128 * 1024;
const MAX_DIR_ENTRIES = 40;

const BLOCKED_ENTRY_NAMES = new Set([
  'node_modules',
  '.git',
  'data',
  'dist',
  'encrypted_vault',
  'tmp',
]);

function isSafeVisibleEntryName(name: string): boolean {
  if (!name || name.startsWith('.') || BLOCKED_ENTRY_NAMES.has(name)) {
    return false;
  }
  const lower = name.toLowerCase();
  if (
    lower.includes('secret') ||
    lower.includes('shadow-admin-auth') ||
    lower.includes('mitek-bridge-state') ||
    lower.endsWith('.conf') ||
    lower.startsWith('screenshot') ||
    lower.endsWith('.pem') ||
    lower.endsWith('.key') ||
    lower.endsWith('.p12') ||
    lower.endsWith('.pfx') ||
    lower.endsWith('.jwk')
  ) {
    return false;
  }
  return true;
}

function resolveConfinedPath(baseDir: string, relativePath: string): string | null {
  const normalizedBase = path.resolve(baseDir);
  const candidate = path.resolve(normalizedBase, relativePath);
  if (candidate !== normalizedBase && !candidate.startsWith(normalizedBase + path.sep)) {
    return null;
  }
  return candidate;
}

function readConfinedJson(baseDir: string, relativePath: string): Record<string, unknown> | null {
  const target = resolveConfinedPath(baseDir, relativePath);
  if (!target) return null;
  try {
    const stat = fs.lstatSync(target);
    if (!stat.isFile() || stat.nlink !== 1 || fs.realpathSync(target) !== target || stat.size <= 0 || stat.size > MAX_MANIFEST_BYTES) {
      return null;
    }
    const parsed = JSON.parse(fs.readFileSync(target, 'utf8'));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

function listConfinedEntries(baseDir: string, relativeDir: string): string[] {
  const targetDir = relativeDir ? resolveConfinedPath(baseDir, relativeDir) : path.resolve(baseDir);
  if (!targetDir) return [];
  try {
    const stat = fs.lstatSync(targetDir);
    if (!stat.isDirectory() || fs.realpathSync(targetDir) !== targetDir) return [];
    const entries = fs.readdirSync(targetDir, { withFileTypes: true });
    const result: string[] = [];
    for (const entry of entries) {
      if (entry.isSymbolicLink() || !isSafeVisibleEntryName(entry.name)) {
        continue;
      }
      if (entry.isDirectory()) {
        result.push(`${entry.name}/`);
      } else if (entry.isFile()) {
        result.push(entry.name);
      }
      if (result.length >= MAX_DIR_ENTRIES) break;
    }
    return result.sort((a, b) => a.localeCompare(b));
  } catch {
    return [];
  }
}

export function collectAiStudioProjectSnapshot(
  workspaceRoot = process.cwd(),
  projectName = 'Linux_shadow_si_vm',
  projectHost = 'Statek Mitek_1',
): AiStudioProjectSnapshot {
  const baseDir = path.resolve(workspaceRoot);
  const metaJson = readConfinedJson(baseDir, 'metadata.json');
  const pkgJson = readConfinedJson(baseDir, 'package.json');

  const metadataName =
    typeof metaJson?.name === 'string' && metaJson.name.trim()
      ? metaJson.name.trim().slice(0, 120)
      : null;
  const packageName =
    typeof pkgJson?.name === 'string' && pkgJson.name.trim()
      ? pkgJson.name.trim().slice(0, 120)
      : null;

  const scriptsObj =
    pkgJson?.scripts && typeof pkgJson.scripts === 'object' && !Array.isArray(pkgJson.scripts)
      ? (pkgJson.scripts as Record<string, unknown>)
      : {};
  const scripts = Object.keys(scriptsObj)
    .filter((k) => typeof k === 'string' && /^[a-z0-9:_-]{1,40}$/i.test(k))
    .slice(0, 20);

  const topLevelEntries = listConfinedEntries(baseDir, '');
  const srcCoreEntries = listConfinedEntries(baseDir, path.join('src', 'core')).map(
    (name) => `src/core/${name}`,
  );
  const scriptEntries = listConfinedEntries(baseDir, 'scripts').map((name) => `scripts/${name}`);
  const coreModules = [...srcCoreEntries, ...scriptEntries].slice(0, MAX_DIR_ENTRIES);

  return {
    projectName,
    projectHost,
    metadataName,
    packageName,
    scripts,
    topLevelEntries,
    coreModules,
    observedAt: new Date().toISOString(),
  };
}
