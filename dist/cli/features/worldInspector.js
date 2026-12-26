"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.parseLevelDat = parseLevelDat;
exports.inspectInstanceWorlds = inspectInstanceWorlds;
const node_fs_1 = __importDefault(require("node:fs"));
const node_path_1 = __importDefault(require("node:path"));
const nbt_1 = require("./nbt");
const GAME_TYPES = ['Выживание', 'Творческий', 'Приключение', 'Наблюдатель'];
function folderSize(dir) {
    let total = 0;
    const walk = (d) => {
        let entries;
        try {
            entries = node_fs_1.default.readdirSync(d, { withFileTypes: true });
        }
        catch {
            return;
        }
        for (const ent of entries) {
            const full = node_path_1.default.join(d, ent.name);
            if (ent.isDirectory())
                walk(full);
            else if (ent.isFile()) {
                try {
                    total += node_fs_1.default.statSync(full).size;
                }
                catch {
                    // ignore
                }
            }
        }
    };
    walk(dir);
    return total;
}
function parseLevelDat(levelDatBuffer, folderName, dir) {
    const root = (0, nbt_1.parseNbtBuffer)(levelDatBuffer);
    const data = (root.value.Data || root.value);
    const levelName = typeof data.LevelName === 'string' ? data.LevelName : folderName;
    const worldGen = data.WorldGenSettings;
    const rawSeed = typeof worldGen?.seed === 'bigint'
        ? worldGen.seed
        : typeof data.RandomSeed === 'bigint'
            ? data.RandomSeed
            : undefined;
    const seed = rawSeed !== undefined ? rawSeed.toString() : 'неизвестен';
    const gt = typeof data.GameType === 'number' ? data.GameType : 0;
    const gameMode = GAME_TYPES[gt] || `Режим ${gt}`;
    const hardcore = Boolean(data.hardcore);
    const allowCommands = Boolean(data.allowCommands);
    const verObj = data.Version;
    const mcVersion = typeof verObj?.Name === 'string' ? verObj.Name : 'неизвестна';
    const sx = typeof data.SpawnX === 'number' ? data.SpawnX : 0;
    const sy = typeof data.SpawnY === 'number' ? data.SpawnY : 64;
    const sz = typeof data.SpawnZ === 'number' ? data.SpawnZ : 0;
    const player = data.Player;
    const lastPlayedMs = typeof data.LastPlayed === 'bigint' ? Number(data.LastPlayed) : Date.now();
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
        sizeBytes: node_fs_1.default.existsSync(dir) ? folderSize(dir) : 0,
        lastPlayedIso: new Date(lastPlayedMs).toISOString(),
    };
}
function inspectInstanceWorlds(mcCore, instanceId) {
    const inst = mcCore.getInstance(instanceId);
    if (!inst)
        throw new Error('Сборка не найдена.');
    const savesDir = node_path_1.default.join(inst.dir, 'saves');
    if (!node_fs_1.default.existsSync(savesDir))
        return [];
    const worlds = [];
    for (const ent of node_fs_1.default.readdirSync(savesDir, { withFileTypes: true })) {
        if (!ent.isDirectory())
            continue;
        const wDir = node_path_1.default.join(savesDir, ent.name);
        const levelDat = node_path_1.default.join(wDir, 'level.dat');
        if (!node_fs_1.default.existsSync(levelDat))
            continue;
        try {
            worlds.push(parseLevelDat(node_fs_1.default.readFileSync(levelDat), ent.name, wDir));
        }
        catch {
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
