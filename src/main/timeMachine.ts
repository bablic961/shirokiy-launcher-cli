import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import AdmZip from 'adm-zip';
import { InstalledContentItem, SnapshotDiff, SnapshotSummary } from '../shared/types';
import { MinecraftCore } from './minecraftCore';

interface ModStateEntry {
  baseName: string;
  enabled: boolean;
}

interface SnapshotRecord extends SnapshotSummary {
  mods: ModStateEntry[];
}

export class TimeMachine {
  private mcCore: MinecraftCore;

  constructor(mcCore: MinecraftCore) {
    this.mcCore = mcCore;
  }

  private snapDir(instanceDir: string): string {
    const dir = path.join(instanceDir, '.shirokiy-snapshots');
    fs.mkdirSync(dir, { recursive: true });
    return dir;
  }

  private indexPath(instanceDir: string): string {
    return path.join(this.snapDir(instanceDir), 'index.json');
  }

  private readIndex(instanceDir: string): SnapshotRecord[] {
    const p = this.indexPath(instanceDir);
    if (!fs.existsSync(p)) return [];
    try {
      return JSON.parse(fs.readFileSync(p, 'utf-8')) as SnapshotRecord[];
    } catch {
      return [];
    }
  }

  private writeIndex(instanceDir: string, list: SnapshotRecord[]): void {
    fs.writeFileSync(this.indexPath(instanceDir), JSON.stringify(list, null, 2), 'utf-8');
  }

  private currentModsState(instanceDir: string): ModStateEntry[] {
    const modsDir = path.join(instanceDir, 'mods');
    if (!fs.existsSync(modsDir)) return [];
    const entries: ModStateEntry[] = [];
    for (const fname of fs.readdirSync(modsDir).sort()) {
      if (!/\.jar(\.disabled)?$/i.test(fname)) continue;
      const enabled = !fname.toLowerCase().endsWith('.disabled');
      const baseName = enabled ? fname : fname.slice(0, -'.disabled'.length);
      entries.push({ baseName, enabled });
    }
    return entries;
  }

  private addFolderToZip(zip: AdmZip, folderPath: string, zipPrefix: string): void {
    if (!fs.existsSync(folderPath)) return;
    const walk = (dir: string) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          walk(full);
        } else if (entry.isFile()) {
          const rel = path.relative(folderPath, full).replace(/\\/g, '/');
          zip.addLocalFile(full, path.posix.dirname(`${zipPrefix}/${rel}`), path.basename(full));
        }
      }
    };
    walk(folderPath);
  }

  public listSnapshots(instanceId: string): SnapshotSummary[] {
    const inst = this.mcCore.getInstance(instanceId);
    if (!inst) return [];
    return this.readIndex(inst.dir).map(({ mods: _m, ...summary }) => summary);
  }

  public createSnapshot(instanceId: string, label: string, includeWorlds = false): SnapshotSummary {
    const inst = this.mcCore.getInstance(instanceId);
    if (!inst) throw new Error('Сборка не найдена');

    const id = `snap-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`;
    const dir = this.snapDir(inst.dir);
    const zipPath = path.join(dir, `${id}.zip`);
    const mods = this.currentModsState(inst.dir);

    const zip = new AdmZip();
    this.addFolderToZip(zip, path.join(inst.dir, 'config'), 'config');

    for (const single of ['options.txt', 'servers.dat', 'shirokiy-mods.json']) {
      const full = path.join(inst.dir, single);
      if (fs.existsSync(full)) {
        zip.addLocalFile(full, '');
      }
    }

    if (includeWorlds) {
      this.addFolderToZip(zip, path.join(inst.dir, 'saves'), 'saves');
    }

    zip.addFile('__snapshot_mods.json', Buffer.from(JSON.stringify(mods, null, 2), 'utf-8'));
    zip.writeZip(zipPath);

    const sizeBytes = fs.statSync(zipPath).size;
    const record: SnapshotRecord = {
      id,
      label: label.trim() || `Снимок от ${new Date().toLocaleString('ru-RU')}`,
      createdAt: new Date().toISOString(),
      modCount: mods.length,
      enabledModCount: mods.filter((m) => m.enabled).length,
      includesWorlds: includeWorlds,
      sizeBytes,
      mods,
    };

    const list = this.readIndex(inst.dir);
    list.unshift(record);
    this.writeIndex(inst.dir, list);

    const { mods: _m, ...summary } = record;
    return summary;
  }

  public diffSnapshot(instanceId: string, snapshotId: string): SnapshotDiff {
    const inst = this.mcCore.getInstance(instanceId);
    if (!inst) throw new Error('Сборка не найдена');
    const record = this.readIndex(inst.dir).find((s) => s.id === snapshotId);
    if (!record) throw new Error('Снимок не найден');

    const current = this.currentModsState(inst.dir);
    const snapMap = new Map(record.mods.map((m) => [m.baseName, m.enabled]));
    const curMap = new Map(current.map((m) => [m.baseName, m.enabled]));

    const addedMods: string[] = [];
    const removedMods: string[] = [];
    const toggledMods: { fileName: string; from: boolean; to: boolean }[] = [];

    for (const [name, curEnabled] of curMap.entries()) {
      if (!snapMap.has(name)) {
        addedMods.push(name);
      } else if (snapMap.get(name) !== curEnabled) {
        toggledMods.push({ fileName: name, from: Boolean(snapMap.get(name)), to: curEnabled });
      }
    }
    for (const name of snapMap.keys()) {
      if (!curMap.has(name)) {
        removedMods.push(name);
      }
    }

    return { snapshotId, addedMods, removedMods, toggledMods };
  }

  public restoreSnapshot(instanceId: string, snapshotId: string, restoreWorlds = false): { message: string } {
    const inst = this.mcCore.getInstance(instanceId);
    if (!inst) throw new Error('Сборка не найдена');
    const record = this.readIndex(inst.dir).find((s) => s.id === snapshotId);
    if (!record) throw new Error('Снимок не найден');

    const zipPath = path.join(this.snapDir(inst.dir), `${snapshotId}.zip`);
    if (!fs.existsSync(zipPath)) {
      throw new Error('Архив снимка повреждён или удалён.');
    }

    const zip = new AdmZip(zipPath);
    // Restore configs & launcher files
    const configDir = path.join(inst.dir, 'config');
    const hasConfigs = zip.getEntries().some((e) => e.entryName.replace(/\\/g, '/').startsWith('config/'));
    if (hasConfigs) {
      fs.rmSync(configDir, { recursive: true, force: true });
      fs.mkdirSync(configDir, { recursive: true });
    }

    const restoreSaves = restoreWorlds && record.includesWorlds;
    if (restoreSaves) {
      const savesDir = path.join(inst.dir, 'saves');
      fs.rmSync(savesDir, { recursive: true, force: true });
      fs.mkdirSync(savesDir, { recursive: true });
    }

    for (const entry of zip.getEntries()) {
      if (entry.isDirectory) continue;
      const norm = entry.entryName.replace(/\\/g, '/');
      if (norm === '__snapshot_mods.json') continue;
      if (norm.includes('..')) continue;
      if (norm.startsWith('saves/') && !restoreSaves) continue;
      const dest = path.join(inst.dir, norm);
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.writeFileSync(dest, entry.getData());
    }

    // Restore exact enabled/disabled state for every mod present in snapshot
    const modsDir = path.join(inst.dir, 'mods');
    const snapMap = new Map(record.mods.map((m) => [m.baseName, m.enabled]));
    if (fs.existsSync(modsDir)) {
      for (const fname of fs.readdirSync(modsDir)) {
        if (!/\.jar(\.disabled)?$/i.test(fname)) continue;
        const isDisabled = fname.toLowerCase().endsWith('.disabled');
        const baseName = isDisabled ? fname.slice(0, -'.disabled'.length) : fname;
        if (!snapMap.has(baseName)) continue;
        const wantEnabled = snapMap.get(baseName)!;
        if (wantEnabled && isDisabled) {
          fs.renameSync(path.join(modsDir, fname), path.join(modsDir, baseName));
        } else if (!wantEnabled && !isDisabled) {
          fs.renameSync(path.join(modsDir, fname), path.join(modsDir, `${baseName}.disabled`));
        }
      }

      // Sync shirokiy-mods.json flags with restored state
      const manifestPath = path.join(inst.dir, 'shirokiy-mods.json');
      if (fs.existsSync(manifestPath)) {
        try {
          const items = JSON.parse(fs.readFileSync(manifestPath, 'utf-8')) as InstalledContentItem[];
          for (const it of items) {
            if (it.type !== 'mod') continue;
            const base = it.fileName.replace(/\.disabled$/i, '');
            if (snapMap.has(base)) {
              const want = snapMap.get(base)!;
              it.enabled = want;
              it.fileName = want ? base : `${base}.disabled`;
            }
          }
          fs.writeFileSync(manifestPath, JSON.stringify(items, null, 2), 'utf-8');
        } catch {
          // Ignore malformed manifest
        }
      }
    }

    return {
      message: `Сборка откачена к снимку «${record.label}»${restoreSaves ? ' (включая миры)' : ' (конфиги и состояния модов)'}.`,
    };
  }

  public deleteSnapshot(instanceId: string, snapshotId: string): SnapshotSummary[] {
    const inst = this.mcCore.getInstance(instanceId);
    if (!inst) return [];
    const list = this.readIndex(inst.dir);
    const next = list.filter((s) => s.id !== snapshotId);
    fs.rmSync(path.join(this.snapDir(inst.dir), `${snapshotId}.zip`), { force: true });
    this.writeIndex(inst.dir, next);
    return next.map(({ mods: _m, ...summary }) => summary);
  }
}
