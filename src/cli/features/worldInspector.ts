import fs from 'node:fs';
import path from 'node:path';
import { MinecraftCore } from '../../main/minecraftCore';
import { parseNbtBuffer, NbtValue } from './nbt';

export interface WorldMetadata {
  folderName: string;
  dir: string;
  levelName: string;
  seed: string;
  gameMode: string;
  hardcore: boolean;
  allowCommands: boolean;
  mcVersion: string;
  spawn: string;
  xpLevel?: number;
  health?: number;
  sizeBytes: number;
  lastPlayedIso: string;
}

const GAME_TYPES = ['Выживание', 'Творческий', 'Приключение', 'Наблюдатель'];

function folderSize(dir: string): number {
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

export function parseLevelDat(levelDatBuffer: Buffer, folderName: string, dir: string): WorldMetadata {
  const root = parseNbtBuffer(levelDatBuffer);
  const data = (root.value.Data || root.value) as { [key: string]: NbtValue };

  const levelName = typeof data.LevelName === 'string' ? data.LevelName : folderName;
  const worldGen = data.WorldGenSettings as { seed?: bigint } | undefined;
  const rawSeed =
    typeof worldGen?.seed === 'bigint'
      ? worldGen.seed
      : typeof data.RandomSeed === 'bigint'
      ? data.RandomSeed
      : undefined;
  const seed = rawSeed !== undefined ? rawSeed.toString() : 'неизвестен';

  const gt = typeof data.GameType === 'number' ? data.GameType : 0;
  const gameMode = GAME_TYPES[gt] || `Режим ${gt}`;
  const hardcore = Boolean(data.hardcore);
  const allowCommands = Boolean(data.allowCommands);

  const verObj = data.Version as { Name?: string } | undefined;
  const mcVersion = typeof verObj?.Name === 'string' ? verObj.Name : 'неизвестна';

  const sx = typeof data.SpawnX === 'number' ? data.SpawnX : 0;
  const sy = typeof data.SpawnY === 'number' ? data.SpawnY : 64;
  const sz = typeof data.SpawnZ === 'number' ? data.SpawnZ : 0;

  const player = data.Player as { XpLevel?: number; Health?: number } | undefined;
  const lastPlayedMs =
    typeof data.LastPlayed === 'bigint' ? Number(data.LastPlayed) : Date.now();

  return {
    folderName,
    dir,
    levelName,
    seed,
    gameMode,
    hardcore,
    allowCommands,
    mcVersion,
    spawn: `${sx}, ${sy}, ${sz}`,
    xpLevel: typeof player?.XpLevel === 'number' ? player.XpLevel : undefined,
    health: typeof player?.Health === 'number' ? Math.round(player.Health) : undefined,
    sizeBytes: fs.existsSync(dir) ? folderSize(dir) : 0,
    lastPlayedIso: new Date(lastPlayedMs).toISOString(),
  };
}

export function inspectInstanceWorlds(mcCore: MinecraftCore, instanceId: string): WorldMetadata[] {
  const inst = mcCore.getInstance(instanceId);
  if (!inst) throw new Error('Сборка не найдена.');
  const savesDir = path.join(inst.dir, 'saves');
  if (!fs.existsSync(savesDir)) return [];

  const worlds: WorldMetadata[] = [];
  for (const ent of fs.readdirSync(savesDir, { withFileTypes: true })) {
    if (!ent.isDirectory()) continue;
    const wDir = path.join(savesDir, ent.name);
    const levelDat = path.join(wDir, 'level.dat');
    if (!fs.existsSync(levelDat)) continue;
    try {
      worlds.push(parseLevelDat(fs.readFileSync(levelDat), ent.name, wDir));
    } catch {
      worlds.push({
        folderName: ent.name,
        dir: wDir,
        levelName: ent.name,
        seed: 'ошибка чтения NBT',
        gameMode: '—',
        hardcore: false,
        allowCommands: false,
        mcVersion: inst.mcVersion,
        spawn: '—',
        sizeBytes: folderSize(wDir),
        lastPlayedIso: new Date().toISOString(),
      });
    }
  }
  return worlds.sort((a, b) => b.lastPlayedIso.localeCompare(a.lastPlayedIso));
}
