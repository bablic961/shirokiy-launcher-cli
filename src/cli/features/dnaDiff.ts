import fs from 'node:fs';
import path from 'node:path';
import { InstanceConfig } from '../../shared/types';
import { MinecraftCore } from '../../main/minecraftCore';

export interface ModDiffEntry {
  key: string;
  name: string;
  verA?: string;
  verB?: string;
  fileA?: string;
  fileB?: string;
}

export interface DnaDiffReport {
  a: InstanceConfig;
  b: InstanceConfig;
  sameMcVersion: boolean;
  sameLoader: boolean;
  ramDiffMb: number;
  onlyInA: ModDiffEntry[];
  onlyInB: ModDiffEntry[];
  versionDiff: ModDiffEntry[];
  identicalCount: number;
  configOnlyInA: string[];
  configOnlyInB: string[];
}

function listConfigFiles(instDir: string): Set<string> {
  const cfgDir = path.join(instDir, 'config');
  const out = new Set<string>();
  if (!fs.existsSync(cfgDir)) return out;
  const walk = (d: string, prefix: string) => {
    for (const ent of fs.readdirSync(d, { withFileTypes: true })) {
      const full = path.join(d, ent.name);
      const rel = prefix ? `${prefix}/${ent.name}` : ent.name;
      if (ent.isDirectory()) walk(full, rel);
      else if (ent.isFile()) out.add(rel);
    }
  };
  walk(cfgDir, '');
  return out;
}

function normalizeModKey(name: string): string {
  return name
    .toLowerCase()
    .replace(/\.disabled$/i, '')
    .replace(/\.jar$/i, '')
    .replace(/[-_+]v?\d[\d.\-+a-z]*$/i, '')
    .replace(/[^a-z0-9]+/g, '');
}

export function diffInstances(mcCore: MinecraftCore, idA: string, idB: string): DnaDiffReport {
  const a = mcCore.getInstance(idA);
  const b = mcCore.getInstance(idB);
  if (!a || !b) throw new Error('Одна из выбранных сборок не найдена.');

  const modsA = mcCore.getInstalledContent(a.id).filter((m) => m.type === 'mod');
  const modsB = mcCore.getInstalledContent(b.id).filter((m) => m.type === 'mod');

  const mapA = new Map<string, ModDiffEntry>();
  const mapB = new Map<string, ModDiffEntry>();

  for (const m of modsA) {
    const key = m.slug || normalizeModKey(m.fileName || m.name);
    mapA.set(key, { key, name: m.name, verA: m.versionNumber || m.fileName, fileA: m.fileName });
  }
  for (const m of modsB) {
    const key = m.slug || normalizeModKey(m.fileName || m.name);
    mapB.set(key, { key, name: m.name, verB: m.versionNumber || m.fileName, fileB: m.fileName });
  }

  const onlyInA: ModDiffEntry[] = [];
  const onlyInB: ModDiffEntry[] = [];
  const versionDiff: ModDiffEntry[] = [];
  let identicalCount = 0;

  for (const [k, ea] of mapA.entries()) {
    const eb = mapB.get(k);
    if (!eb) {
      onlyInA.push(ea);
    } else if ((ea.verA || '').toLowerCase() === (eb.verB || '').toLowerCase()) {
      identicalCount++;
    } else {
      versionDiff.push({ key: k, name: ea.name, verA: ea.verA, verB: eb.verB, fileA: ea.fileA, fileB: eb.fileB });
    }
  }
  for (const [k, eb] of mapB.entries()) {
    if (!mapA.has(k)) onlyInB.push(eb);
  }

  const cfgA = listConfigFiles(a.dir);
  const cfgB = listConfigFiles(b.dir);
  const configOnlyInA = [...cfgA].filter((x) => !cfgB.has(x)).sort();
  const configOnlyInB = [...cfgB].filter((x) => !cfgA.has(x)).sort();

  return {
    a,
    b,
    sameMcVersion: a.mcVersion === b.mcVersion,
    sameLoader: a.loader === b.loader,
    ramDiffMb: a.ramMb - b.ramMb,
    onlyInA,
    onlyInB,
    versionDiff,
    identicalCount,
    configOnlyInA,
    configOnlyInB,
  };
}

export function syncMissingModsAToB(mcCore: MinecraftCore, idA: string, idB: string): number {
  const report = diffInstances(mcCore, idA, idB);
  const modsADir = path.join(report.a.dir, 'mods');
  const modsBDir = path.join(report.b.dir, 'mods');
  fs.mkdirSync(modsBDir, { recursive: true });
  let copied = 0;
  for (const entry of report.onlyInA) {
    if (!entry.fileA) continue;
    const src = path.join(modsADir, entry.fileA);
    const dst = path.join(modsBDir, entry.fileA);
    if (fs.existsSync(src) && !fs.existsSync(dst)) {
      fs.copyFileSync(src, dst);
      copied++;
    }
  }
  return copied;
}
