import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {
  Account,
  InstanceConfig,
  LaunchHistoryEntry,
  LauncherAnalyticsSummary,
  LauncherSettings,
  LoaderType,
} from '../shared/types';

function resolveDefaultDataDir(): string {
  const base =
    process.env.APPDATA ||
    (process.platform === 'darwin'
      ? path.join(os.homedir(), 'Library', 'Application Support')
      : path.join(os.homedir(), '.local', 'share'));
  return path.join(base, 'ShirokiyLauncher');
}

export class LauncherStore {
  private rootDir: string;
  private settingsPath: string;
  private accountsPath: string;
  private instancesPath: string;
  private historyPath: string;

  constructor(customRoot?: string) {
    this.rootDir = customRoot || resolveDefaultDataDir();
    fs.mkdirSync(this.rootDir, { recursive: true });
    this.settingsPath = path.join(this.rootDir, 'settings.json');
    this.accountsPath = path.join(this.rootDir, 'accounts.json');
    this.instancesPath = path.join(this.rootDir, 'instances.json');
    this.historyPath = path.join(this.rootDir, 'history.json');
    this.ensureSubdirs(this.getSettings().dataDir);
  }

  public getRootDir(): string {
    return this.rootDir;
  }

  public ensureSubdirs(dataDir: string): void {
    const dirs = [
      dataDir,
      path.join(dataDir, 'versions'),
      path.join(dataDir, 'libraries'),
      path.join(dataDir, 'assets', 'indexes'),
      path.join(dataDir, 'assets', 'objects'),
      path.join(dataDir, 'instances'),
      path.join(dataDir, 'runtimes'),
      path.join(dataDir, 'authlib'),
      path.join(dataDir, 'cache'),
    ];
    for (const d of dirs) {
      fs.mkdirSync(d, { recursive: true });
    }
  }

  private readJson<T>(filePath: string, fallback: T): T {
    try {
      if (!fs.existsSync(filePath)) return fallback;
      const raw = fs.readFileSync(filePath, 'utf-8');
      return JSON.parse(raw) as T;
    } catch {
      return fallback;
    }
  }

  private writeJson(filePath: string, data: unknown): void {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), 'utf-8');
    fs.renameSync(tmpPath, filePath);
  }

  public getDefaultSettings(): LauncherSettings {
    const totalMemMb = Math.floor(os.totalmem() / (1024 * 1024));
    const recommendedRam = Math.min(8192, Math.max(2048, Math.floor((totalMemMb * 0.4) / 512) * 512));
    return {
      dataDir: this.rootDir,
      defaultRamMb: recommendedRam,
      defaultJvmArgs: '-XX:+UseG1GC -XX:+UnlockExperimentalVMOptions -XX:G1NewSizePercent=20 -XX:G1ReservePercent=20 -XX:MaxGCPauseMillis=50 -XX:G1HeapRegionSize=32M',
      curseforgeApiKey: '',
      // Official Microsoft/Mojang public desktop client ID overrideable by user
      microsoftClientId: '00000000402b5328',
      closeBehavior: 'keep',
      concurrentDownloads: 8,
      boreServer: 'bore.pub',
      borePort: 7835,
      showSnapshots: false,
    };
  }

  public getSettings(): LauncherSettings {
    const defaults = this.getDefaultSettings();
    const saved = this.readJson<Partial<LauncherSettings>>(this.settingsPath, {});
    return { ...defaults, ...saved };
  }

  public updateSettings(partial: Partial<LauncherSettings>): LauncherSettings {
    const next = { ...this.getSettings(), ...partial };
    this.ensureSubdirs(next.dataDir);
    this.writeJson(this.settingsPath, next);
    return next;
  }

  public getAccounts(): Account[] {
    return this.readJson<Account[]>(this.accountsPath, []);
  }

  public saveAccounts(accounts: Account[]): void {
    this.writeJson(this.accountsPath, accounts);
  }

  public getInstances(): InstanceConfig[] {
    return this.readJson<InstanceConfig[]>(this.instancesPath, []);
  }

  public saveInstances(instances: InstanceConfig[]): void {
    this.writeJson(this.instancesPath, instances);
  }

  public getHistory(): LaunchHistoryEntry[] {
    return this.readJson<LaunchHistoryEntry[]>(this.historyPath, []);
  }

  public appendHistory(entry: LaunchHistoryEntry): void {
    const history = this.getHistory();
    history.unshift(entry);
    this.writeJson(this.historyPath, history.slice(0, 200));
  }

  public updateLastHistoryExit(instanceId: string, launchedAt: string, exitCode: number, durationSec: number): void {
    const history = this.getHistory();
    const idx = history.findIndex((h) => h.instanceId === instanceId && h.launchedAt === launchedAt);
    if (idx !== -1) {
      history[idx].exitCode = exitCode;
      history[idx].durationSec = durationSec;
      this.writeJson(this.historyPath, history);
    }
  }

  public getAnalyticsSummary(): LauncherAnalyticsSummary {
    const instances = this.getInstances();
    const history = this.getHistory();
    let totalMods = 0;
    const loaderCounts = new Map<LoaderType, number>();
    let mostPlayed: InstanceConfig | null = null;

    for (const inst of instances) {
      loaderCounts.set(inst.loader, (loaderCounts.get(inst.loader) || 0) + Math.max(1, inst.playCount || 0));
      if (!mostPlayed || (inst.playCount || 0) > (mostPlayed.playCount || 0)) {
        mostPlayed = inst;
      }
      const manifestPath = path.join(inst.dir, 'shirokiy-mods.json');
      if (fs.existsSync(manifestPath)) {
        try {
          const items = JSON.parse(fs.readFileSync(manifestPath, 'utf-8')) as { type?: string }[];
          totalMods += items.filter((i) => !i.type || i.type === 'mod').length;
        } catch {
          // Ignore malformed manifest
        }
      } else {
        const modsDir = path.join(inst.dir, 'mods');
        if (fs.existsSync(modsDir)) {
          try {
            totalMods += fs.readdirSync(modsDir).filter((f) => f.toLowerCase().endsWith('.jar')).length;
          } catch {
            // Ignore unreadable directory
          }
        }
      }
    }

    let totalPlaytimeSec = 0;
    let completed = 0;
    let crashCount = 0;
    for (const entry of history) {
      if (typeof entry.durationSec === 'number' && entry.durationSec > 0) {
        totalPlaytimeSec += entry.durationSec;
      }
      if (typeof entry.exitCode === 'number') {
        completed++;
        if (entry.exitCode !== 0) crashCount++;
      }
    }

    const totalLaunches = Math.max(
      history.length,
      instances.reduce((sum, i) => sum + (i.playCount || 0), 0)
    );
    const successRatePct = completed > 0 ? Math.round(((completed - crashCount) / completed) * 100) : 100;

    let favoriteLoader: LoaderType = 'fabric';
    let maxLoaderScore = -1;
    for (const [loader, score] of loaderCounts.entries()) {
      if (score > maxLoaderScore) {
        maxLoaderScore = score;
        favoriteLoader = loader;
      }
    }

    return {
      totalInstances: instances.length,
      totalMods,
      totalLaunches,
      totalPlaytimeSec,
      crashCount,
      successRatePct,
      mostPlayedInstanceName: mostPlayed && (mostPlayed.playCount || 0) > 0 ? mostPlayed.name : instances[0]?.name || null,
      favoriteLoader,
      recentLaunches: history.slice(0, 8),
    };
  }
}
