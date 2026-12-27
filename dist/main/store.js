"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.LauncherStore = void 0;
const node_fs_1 = __importDefault(require("node:fs"));
const node_path_1 = __importDefault(require("node:path"));
const node_os_1 = __importDefault(require("node:os"));
function resolveDefaultDataDir() {
    const base = process.env.APPDATA ||
        (process.platform === 'darwin'
            ? node_path_1.default.join(node_os_1.default.homedir(), 'Library', 'Application Support')
            : node_path_1.default.join(node_os_1.default.homedir(), '.local', 'share'));
    return node_path_1.default.join(base, 'ShirokiyLauncher');
}
class LauncherStore {
    rootDir;
    settingsPath;
    accountsPath;
    instancesPath;
    historyPath;
    constructor(customRoot) {
        this.rootDir = customRoot || resolveDefaultDataDir();
        node_fs_1.default.mkdirSync(this.rootDir, { recursive: true });
        this.settingsPath = node_path_1.default.join(this.rootDir, 'settings.json');
        this.accountsPath = node_path_1.default.join(this.rootDir, 'accounts.json');
        this.instancesPath = node_path_1.default.join(this.rootDir, 'instances.json');
        this.historyPath = node_path_1.default.join(this.rootDir, 'history.json');
        this.ensureSubdirs(this.getSettings().dataDir);
    }
    getRootDir() {
        return this.rootDir;
    }
    ensureSubdirs(dataDir) {
        const dirs = [
            dataDir,
            node_path_1.default.join(dataDir, 'versions'),
            node_path_1.default.join(dataDir, 'libraries'),
            node_path_1.default.join(dataDir, 'assets', 'indexes'),
            node_path_1.default.join(dataDir, 'assets', 'objects'),
            node_path_1.default.join(dataDir, 'instances'),
            node_path_1.default.join(dataDir, 'runtimes'),
            node_path_1.default.join(dataDir, 'authlib'),
            node_path_1.default.join(dataDir, 'cache'),
        ];
        for (const d of dirs) {
            node_fs_1.default.mkdirSync(d, { recursive: true });
        }
    }
    readJson(filePath, fallback) {
        try {
            if (!node_fs_1.default.existsSync(filePath))
                return fallback;
            const raw = node_fs_1.default.readFileSync(filePath, 'utf-8');
            return JSON.parse(raw);
        }
        catch {
            return fallback;
        }
    }
    writeJson(filePath, data) {
        node_fs_1.default.mkdirSync(node_path_1.default.dirname(filePath), { recursive: true });
        const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
        node_fs_1.default.writeFileSync(tmpPath, JSON.stringify(data, null, 2), 'utf-8');
        node_fs_1.default.renameSync(tmpPath, filePath);
    }
    getDefaultSettings() {
        const totalMemMb = Math.floor(node_os_1.default.totalmem() / (1024 * 1024));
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
    getSettings() {
        const defaults = this.getDefaultSettings();
        const saved = this.readJson(this.settingsPath, {});
        return { ...defaults, ...saved };
    }
    updateSettings(partial) {
        const next = { ...this.getSettings(), ...partial };
        this.ensureSubdirs(next.dataDir);
        this.writeJson(this.settingsPath, next);
        return next;
    }
    getAccounts() {
        return this.readJson(this.accountsPath, []);
    }
    saveAccounts(accounts) {
        this.writeJson(this.accountsPath, accounts);
    }
    getInstances() {
        return this.readJson(this.instancesPath, []);
    }
    saveInstances(instances) {
        this.writeJson(this.instancesPath, instances);
    }
    getHistory() {
        return this.readJson(this.historyPath, []);
    }
    appendHistory(entry) {
        const history = this.getHistory();
        history.unshift(entry);
        this.writeJson(this.historyPath, history.slice(0, 200));
    }
    updateLastHistoryExit(instanceId, launchedAt, exitCode, durationSec) {
        const history = this.getHistory();
        const idx = history.findIndex((h) => h.instanceId === instanceId && h.launchedAt === launchedAt);
        if (idx !== -1) {
            history[idx].exitCode = exitCode;
            history[idx].durationSec = durationSec;
            this.writeJson(this.historyPath, history);
        }
    }
    getAnalyticsSummary() {
        const instances = this.getInstances();
        const history = this.getHistory();
        let totalMods = 0;
        const loaderCounts = new Map();
        let mostPlayed = null;
        for (const inst of instances) {
            loaderCounts.set(inst.loader, (loaderCounts.get(inst.loader) || 0) + Math.max(1, inst.playCount || 0));
            if (!mostPlayed || (inst.playCount || 0) > (mostPlayed.playCount || 0)) {
                mostPlayed = inst;
            }
            const manifestPath = node_path_1.default.join(inst.dir, 'shirokiy-mods.json');
            if (node_fs_1.default.existsSync(manifestPath)) {
                try {
                    const items = JSON.parse(node_fs_1.default.readFileSync(manifestPath, 'utf-8'));
                    totalMods += items.filter((i) => !i.type || i.type === 'mod').length;
                }
                catch {
                    // Ignore malformed manifest
                }
            }
            else {
                const modsDir = node_path_1.default.join(inst.dir, 'mods');
                if (node_fs_1.default.existsSync(modsDir)) {
                    try {
                        totalMods += node_fs_1.default.readdirSync(modsDir).filter((f) => f.toLowerCase().endsWith('.jar')).length;
                    }
                    catch {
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
                if (entry.exitCode !== 0)
                    crashCount++;
            }
        }
        const totalLaunches = Math.max(history.length, instances.reduce((sum, i) => sum + (i.playCount || 0), 0));
        const successRatePct = completed > 0 ? Math.round(((completed - crashCount) / completed) * 100) : 100;
        let favoriteLoader = 'fabric';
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
exports.LauncherStore = LauncherStore;
