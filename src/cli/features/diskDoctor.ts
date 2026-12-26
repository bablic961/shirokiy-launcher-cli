import fs from 'node:fs';
import path from 'node:path';
import { LauncherStore } from '../../main/store';
import { MinecraftCore } from '../../main/minecraftCore';
import { computeFileHash } from '../../main/downloader';

export interface DiskAuditReport {
  cacheBytes: number;
  logsBytes: number;
  crashReportsBytes: number;
  orphanedVersions: { id: string; bytes: number }[];
  duplicateModGroups: { sha1: string; files: string[]; reclaimableBytes: number }[];
  totalReclaimableBytes: number;
}

function dirBytes(dir: string): number {
  if (!fs.existsSync(dir)) return 0;
  let total = 0;
  const walk = (d: string) => {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(d, { withFileTypes: true });
    } catch {
      return;
    }
    for (const ent of entries) {
      const full = path.join(d, ent.name);
      if (ent.isDirectory()) walk(full);
      else if (ent.isFile()) {
        try {
          total += fs.statSync(full).size;
        } catch {
          // ignore
        }
      }
    }
  };
  walk(dir);
  return total;
}

export async function auditLauncherDisk(store: LauncherStore, mcCore: MinecraftCore): Promise<DiskAuditReport> {
  const dataDir = store.getSettings().dataDir;
  const instances = mcCore.getInstances();

  const cacheBytes = dirBytes(path.join(dataDir, 'cache'));
  let logsBytes = 0;
  let crashReportsBytes = 0;

  const bySha = new Map<string, { size: number; files: string[] }>();
  for (const inst of instances) {
    logsBytes += dirBytes(path.join(inst.dir, 'logs'));
    crashReportsBytes += dirBytes(path.join(inst.dir, 'crash-reports'));
    const modsDir = path.join(inst.dir, 'mods');
    if (fs.existsSync(modsDir)) {
      for (const f of fs.readdirSync(modsDir)) {
        if (!f.toLowerCase().endsWith('.jar')) continue;
        const full = path.join(modsDir, f);
        try {
          const st = fs.statSync(full);
          const h = await computeFileHash(full, 'sha1');
          const grp = bySha.get(h) || { size: st.size, files: [] };
          grp.files.push(full);
          bySha.set(h, grp);
        } catch {
          // ignore
        }
      }
    }
  }

  const duplicateModGroups: DiskAuditReport['duplicateModGroups'] = [];
  for (const [sha1, grp] of bySha.entries()) {
    if (grp.files.length > 1) {
      duplicateModGroups.push({
        sha1,
        files: grp.files,
        reclaimableBytes: grp.size * (grp.files.length - 1),
      });
    }
  }

  // Orphaned versions not referenced by any instance
  const usedVers = new Set<string>(['26.3']);
  for (const inst of instances) {
    usedVers.add(inst.mcVersion);
    if (inst.loader === 'fabric') usedVers.add(`fabric-loader-${inst.loaderVersion}-${inst.mcVersion}`);
    if (inst.loader === 'quilt') usedVers.add(`quilt-loader-${inst.loaderVersion}-${inst.mcVersion}`);
    if (inst.loader === 'neoforge') usedVers.add(`neoforge-${inst.loaderVersion}`);
    if (inst.loader === 'forge') usedVers.add(`${inst.mcVersion}-forge-${inst.loaderVersion}`);
  }
  const versionsDir = path.join(dataDir, 'versions');
  const orphanedVersions: { id: string; bytes: number }[] = [];
  if (fs.existsSync(versionsDir)) {
    for (const ent of fs.readdirSync(versionsDir, { withFileTypes: true })) {
      if (!ent.isDirectory()) continue;
      if (!usedVers.has(ent.name)) {
        orphanedVersions.push({ id: ent.name, bytes: dirBytes(path.join(versionsDir, ent.name)) });
      }
    }
  }

  const totalReclaimableBytes =
    cacheBytes + logsBytes + crashReportsBytes + orphanedVersions.reduce((a, v) => a + v.bytes, 0);

  return {
    cacheBytes,
    logsBytes,
    crashReportsBytes,
    orphanedVersions,
    duplicateModGroups,
    totalReclaimableBytes,
  };
}

export function cleanSafeGarbage(store: LauncherStore, mcCore: MinecraftCore): { freedBytes: number } {
  const dataDir = store.getSettings().dataDir;
  let freedBytes = 0;

  const cacheDir = path.join(dataDir, 'cache');
  if (fs.existsSync(cacheDir)) {
    freedBytes += dirBytes(cacheDir);
    fs.rmSync(cacheDir, { recursive: true, force: true });
    fs.mkdirSync(cacheDir, { recursive: true });
  }

  for (const inst of mcCore.getInstances()) {
    for (const sub of ['logs', 'crash-reports']) {
      const target = path.join(inst.dir, sub);
      if (fs.existsSync(target)) {
        freedBytes += dirBytes(target);
        fs.rmSync(target, { recursive: true, force: true });
        fs.mkdirSync(target, { recursive: true });
      }
    }
  }

  return { freedBytes };
}
