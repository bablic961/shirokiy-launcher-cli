import fs from 'node:fs';
import path from 'node:path';
import { RustMigrationItem, RustMigrationResult } from '../shared/types';
import { MinecraftCore } from './minecraftCore';

const BUILTIN_EQUIVALENTS: { match: RegExp; note: string }[] = [
  { match: /sodium|embeddium|rubidium|optifine/i, note: 'Оптимизация рендера уже встроена в нативный движок Rust.' },
  { match: /lithium|radium|canary|starlight|phosphor/i, note: 'Оптимизация тиков/света не нужна в нативном Rust-клиенте.' },
  { match: /ferritecore|ferrite-core|modernfix|memoryleakfix/i, note: 'Экономия ОЗУ обеспечивается нативным управлением памятью Rust (без JVM).' },
  { match: /immediatelyfast|entityculling|moreculling|c2me/i, note: 'Нативный рендер Rust уже оптимизирован без JVM-накладных расходов.' },
  { match: /fabric-api|fabric-language-kotlin|architectury|cloth-config|yacl|yet_another_config_lib|placeholder-api|modmenu|connector|forgified/i, note: 'Служебная библиотека JVM — в Rust-клиенте не требуется.' },
];

function copyDirRecursive(src: string, dest: string): number {
  if (!fs.existsSync(src)) return 0;
  let count = 0;
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, entry.name);
    const d = path.join(dest, entry.name);
    if (entry.isDirectory()) {
      copyDirRecursive(s, d);
      count++;
    } else if (entry.isFile()) {
      fs.copyFileSync(s, d);
      count++;
    }
  }
  return count;
}

export class RustMigrator {
  private mcCore: MinecraftCore;

  constructor(mcCore: MinecraftCore) {
    this.mcCore = mcCore;
  }

  public async migrateInstanceToRust(
    sourceInstanceId: string,
    target: 'horizon' | 'pomme' = 'horizon'
  ): Promise<RustMigrationResult> {
    const src = this.mcCore.getInstance(sourceInstanceId);
    if (!src) throw new Error('Исходная Java-сборка не найдена.');
    if (src.loader === 'rust' || src.loader === 'bedrock') {
      throw new Error('Миграция доступна только для Java-сборок.');
    }

    const repo = target === 'pomme' ? 'PommeMC/Client' : 'horizon-rust/horizon';
    const label = target === 'pomme' ? 'Pomme' : 'Horizon';

    const newInst = this.mcCore.createInstance({
      name: `${src.name} (${label} Rust)`,
      mcVersion: 'Rust',
      loader: 'rust',
      rustClientId: target,
      rustRepo: repo,
      description: `Перенесены совместимые ресурсы и миры из Java-сборки «${src.name}» (${src.mcVersion} / ${src.loader}). Исходная сборка не изменена.`,
    });

    // Copy compatible non-JVM assets safely (never mutating the original Java instance)
    let copiedWorlds = 0;
    const savesSrc = path.join(src.dir, 'saves');
    if (fs.existsSync(savesSrc)) {
      const worlds = fs.readdirSync(savesSrc, { withFileTypes: true }).filter((d) => d.isDirectory());
      for (const w of worlds) {
        copyDirRecursive(path.join(savesSrc, w.name), path.join(newInst.dir, 'saves', w.name));
        copiedWorlds++;
      }
    }

    let copiedResourcePacks = 0;
    const rpSrc = path.join(src.dir, 'resourcepacks');
    if (fs.existsSync(rpSrc)) {
      const rps = fs.readdirSync(rpSrc);
      fs.mkdirSync(path.join(newInst.dir, 'resourcepacks'), { recursive: true });
      for (const f of rps) {
        const sf = path.join(rpSrc, f);
        const df = path.join(newInst.dir, 'resourcepacks', f);
        if (fs.statSync(sf).isDirectory()) copyDirRecursive(sf, df);
        else fs.copyFileSync(sf, df);
        copiedResourcePacks++;
      }
    }

    let copiedShaderPacks = 0;
    const spSrc = path.join(src.dir, 'shaderpacks');
    if (fs.existsSync(spSrc)) {
      const sps = fs.readdirSync(spSrc);
      fs.mkdirSync(path.join(newInst.dir, 'shaderpacks'), { recursive: true });
      for (const f of sps) {
        const sf = path.join(spSrc, f);
        const df = path.join(newInst.dir, 'shaderpacks', f);
        if (fs.statSync(sf).isDirectory()) copyDirRecursive(sf, df);
        else fs.copyFileSync(sf, df);
        copiedShaderPacks++;
      }
    }

    let copiedServersDat = false;
    const serversDatSrc = path.join(src.dir, 'servers.dat');
    if (fs.existsSync(serversDatSrc)) {
      fs.copyFileSync(serversDatSrc, path.join(newInst.dir, 'servers.dat'));
      copiedServersDat = true;
    }

    // Honest audit of every Java mod JAR in the source instance
    const installed = this.mcCore.getInstalledContent(src.id);
    const nameByFile = new Map(installed.map((i) => [i.fileName.replace(/\.disabled$/i, ''), i.name]));
    const modsDir = path.join(src.dir, 'mods');
    const items: RustMigrationItem[] = [];
    let builtinCount = 0;
    let incompatibleCount = 0;

    if (fs.existsSync(modsDir)) {
      for (const fname of fs.readdirSync(modsDir).sort()) {
        if (!/\.jar(\.disabled)?$/i.test(fname)) continue;
        const base = fname.replace(/\.disabled$/i, '');
        const displayName = nameByFile.get(base) || base.replace(/\.jar$/i, '');
        const eq = BUILTIN_EQUIVALENTS.find((r) => r.match.test(base) || r.match.test(displayName));
        if (eq) {
          builtinCount++;
          items.push({ fileName: fname, name: displayName, status: 'builtin', note: eq.note });
        } else {
          incompatibleCount++;
          items.push({
            fileName: fname,
            name: displayName,
            status: 'incompatible',
            note: 'Java-байткод / Mixin (JVM): нельзя автоматически перекомпилировать в Rust — оставьте для Java-сборки.',
          });
        }
      }
    }

    const reportPath = path.join(newInst.dir, 'rust-migration-report.json');
    const result: RustMigrationResult = {
      instance: newInst,
      copiedWorlds,
      copiedResourcePacks,
      copiedShaderPacks,
      copiedServersDat,
      items,
      summary: { builtinCount, incompatibleCount },
    };
    fs.writeFileSync(reportPath, JSON.stringify(result, null, 2), 'utf-8');

    // Auto-download the selected Rust client binary right away
    try {
      const updated = await this.mcCore.installRustClient(newInst.id);
      result.instance = updated;
    } catch {
      // Keep the migrated instance created; clicking Play will retry download
    }

    return result;
  }
}
