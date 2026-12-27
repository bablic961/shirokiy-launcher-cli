"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.MinecraftCore = void 0;
const node_fs_1 = __importDefault(require("node:fs"));
const node_path_1 = __importDefault(require("node:path"));
const node_crypto_1 = __importDefault(require("node:crypto"));
const node_child_process_1 = require("node:child_process");
const adm_zip_1 = __importDefault(require("adm-zip"));
const downloader_1 = require("./downloader");
const javaManager_1 = require("./javaManager");
const INSTANCE_COLORS = [
    '#2f8f5b',
    '#3e6b89',
    '#7c6848',
    '#4e5d6c',
    '#6a5c7a',
    '#8c5a46',
    '#3f7a72',
];
function mavenToPath(coord) {
    const [groupArtifact, extPart] = coord.split('@');
    const ext = extPart || 'jar';
    const parts = groupArtifact.split(':');
    const group = parts[0].replace(/\./g, '/');
    const artifact = parts[1];
    const version = parts[2];
    const classifier = parts[3] ? `-${parts[3]}` : '';
    return `${group}/${artifact}/${version}/${artifact}-${version}${classifier}.${ext}`;
}
function libraryArtifactKey(coord) {
    const [groupArtifact] = coord.split('@');
    const parts = groupArtifact.split(':');
    const group = parts[0] || '';
    const artifact = parts[1] || '';
    const classifier = parts[3] || '';
    return `${group}:${artifact}:${classifier}`.toLowerCase();
}
function currentMojangOs() {
    if (process.platform === 'win32')
        return 'windows';
    if (process.platform === 'darwin')
        return 'osx';
    return 'linux';
}
function isCompatiblePlatformNative(nameOrPath) {
    const lower = nameOrPath.toLowerCase();
    const hasWin = lower.includes('natives-windows');
    const hasLinux = lower.includes('natives-linux');
    const hasMac = lower.includes('natives-macos') || lower.includes('natives-osx');
    if (!hasWin && !hasLinux && !hasMac)
        return true;
    const osName = currentMojangOs();
    if (osName === 'windows' && !hasWin)
        return false;
    if (osName === 'osx' && !hasMac)
        return false;
    if (osName === 'linux' && !hasLinux)
        return false;
    if (lower.includes('-arm64') || lower.includes('-aarch64'))
        return process.arch === 'arm64';
    if (lower.includes('-x86') && !lower.includes('x86_64'))
        return process.arch === 'ia32';
    // Generic platform natives jar matches x64/arm64 on modern LWJGL 3
    return process.arch === 'x64' || process.arch === 'arm64';
}
function rulesAllow(rules, enabledFeatures = {}) {
    if (!rules || rules.length === 0)
        return true;
    const osName = currentMojangOs();
    let allowed = false;
    for (const rule of rules) {
        let matches = true;
        if (rule.os) {
            if (rule.os.name && rule.os.name !== osName)
                matches = false;
            if (rule.os.arch) {
                const is64 = process.arch === 'x64' || process.arch === 'arm64';
                if (rule.os.arch === 'x86' && is64)
                    matches = false;
                if (rule.os.arch === 'x64' && !is64)
                    matches = false;
            }
        }
        if (rule.features) {
            for (const [k, v] of Object.entries(rule.features)) {
                if (Boolean(enabledFeatures[k]) !== v)
                    matches = false;
            }
        }
        if (matches) {
            allowed = rule.action === 'allow';
        }
    }
    return allowed;
}
function parseLogLevel(line) {
    if (/\bFATAL\b|OutOfMemoryError|EXCEPTION_ACCESS_VIOLATION/i.test(line))
        return 'FATAL';
    if (/\bERROR\b|Exception|Crash report|Traceback/i.test(line))
        return 'ERROR';
    if (/\bWARN\b|WARNING/i.test(line))
        return 'WARN';
    if (/\bDEBUG\b/i.test(line))
        return 'DEBUG';
    return 'INFO';
}
function compareMcVersion(a, b) {
    const pa = a.split('.').map((n) => parseInt(n, 10) || 0);
    const pb = b.split('.').map((n) => parseInt(n, 10) || 0);
    for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
        const diff = (pa[i] || 0) - (pb[i] || 0);
        if (diff !== 0)
            return diff;
    }
    return 0;
}
function extractXuidFromJwt(token) {
    try {
        const parts = token.split('.');
        if (parts.length < 2)
            return '';
        const b64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
        const padded = b64 + '='.repeat((4 - (b64.length % 4)) % 4);
        const payload = JSON.parse(Buffer.from(padded, 'base64').toString('utf-8'));
        return String(payload.xuid || payload.xid || '');
    }
    catch {
        return '';
    }
}
class MinecraftCore {
    store;
    downloader;
    javaManager;
    authManager;
    skinServer;
    onLog;
    onExit;
    runningProcesses = new Map();
    runningStartedAt = new Map();
    logsByInstance = new Map();
    manifestCache = null;
    rustReleaseCache = null;
    constructor(store, downloader, javaManager, authManager, onLog, onExit, skinServer) {
        this.store = store;
        this.downloader = downloader;
        this.javaManager = javaManager;
        this.authManager = authManager;
        this.skinServer = skinServer;
        this.onLog = onLog;
        this.onExit = onExit;
    }
    getInstances() {
        return this.store.getInstances();
    }
    getInstance(id) {
        return this.store.getInstances().find((i) => i.id === id);
    }
    createInstance(params) {
        const settings = this.store.getSettings();
        const safeSlug = params.name
            .trim()
            .toLowerCase()
            .replace(/[^a-z0-9а-яё_-]+/gi, '-')
            .replace(/^-+|-+$/g, '') || 'instance';
        const id = `${safeSlug}-${node_crypto_1.default.randomBytes(3).toString('hex')}`;
        const dir = node_path_1.default.join(settings.dataDir, 'instances', id);
        for (const sub of ['mods', 'config', 'resourcepacks', 'shaderpacks', 'saves', 'natives', 'logs']) {
            node_fs_1.default.mkdirSync(node_path_1.default.join(dir, sub), { recursive: true });
        }
        const inst = {
            id,
            name: params.name.trim() || `Minecraft ${params.mcVersion}`,
            mcVersion: params.mcVersion,
            loader: params.loader,
            loaderVersion: params.loaderVersion || '',
            ramMb: params.ramMb || settings.defaultRamMb,
            jvmArgs: params.jvmArgs ?? settings.defaultJvmArgs,
            nativeExecutablePath: params.nativeExecutablePath,
            nativeArgs: params.nativeArgs,
            rustClientId: params.rustClientId,
            rustRepo: params.rustRepo,
            iconColor: params.iconColor || INSTANCE_COLORS[Math.floor(Math.random() * INSTANCE_COLORS.length)],
            createdAt: new Date().toISOString(),
            playCount: 0,
            dir,
            description: params.description,
        };
        const list = this.store.getInstances();
        list.unshift(inst);
        this.store.saveInstances(list);
        return inst;
    }
    updateInstance(id, partial) {
        const list = this.store.getInstances();
        const idx = list.findIndex((i) => i.id === id);
        if (idx === -1)
            throw new Error('Сборка не найдена');
        list[idx] = { ...list[idx], ...partial, id: list[idx].id, dir: list[idx].dir };
        this.store.saveInstances(list);
        return list[idx];
    }
    deleteInstance(id) {
        const list = this.store.getInstances();
        const target = list.find((i) => i.id === id);
        if (target) {
            if (this.runningProcesses.has(id)) {
                this.killInstance(id);
            }
            node_fs_1.default.rmSync(target.dir, { recursive: true, force: true });
        }
        this.store.saveInstances(list.filter((i) => i.id !== id));
    }
    getInstalledContent(instanceId) {
        const inst = this.getInstance(instanceId);
        if (!inst)
            return [];
        const manifestPath = node_path_1.default.join(inst.dir, 'shirokiy-mods.json');
        if (!node_fs_1.default.existsSync(manifestPath))
            return [];
        try {
            return JSON.parse(node_fs_1.default.readFileSync(manifestPath, 'utf-8'));
        }
        catch {
            return [];
        }
    }
    saveInstalledContent(instanceId, items) {
        const inst = this.getInstance(instanceId);
        if (!inst)
            return;
        node_fs_1.default.writeFileSync(node_path_1.default.join(inst.dir, 'shirokiy-mods.json'), JSON.stringify(items, null, 2), 'utf-8');
    }
    folderForContentType(type) {
        switch (type) {
            case 'mod':
                return 'mods';
            case 'resourcepack':
                return 'resourcepacks';
            case 'shader':
                return 'shaderpacks';
            case 'world':
                return 'saves';
            default:
                return 'mods';
        }
    }
    toggleInstalledContent(instanceId, itemId, enabled) {
        const inst = this.getInstance(instanceId);
        if (!inst)
            throw new Error('Сборка не найдена');
        const items = this.getInstalledContent(instanceId);
        const target = items.find((it) => it.id === itemId);
        if (!target)
            return items;
        const folder = node_path_1.default.join(inst.dir, this.folderForContentType(target.type));
        const currentFile = node_path_1.default.join(folder, target.fileName);
        if (target.type === 'mod' && node_fs_1.default.existsSync(currentFile)) {
            let nextName = target.fileName;
            if (!enabled && !nextName.endsWith('.disabled')) {
                nextName = `${nextName}.disabled`;
            }
            else if (enabled && nextName.endsWith('.disabled')) {
                nextName = nextName.slice(0, -'.disabled'.length);
            }
            if (nextName !== target.fileName) {
                node_fs_1.default.renameSync(currentFile, node_path_1.default.join(folder, nextName));
                target.fileName = nextName;
            }
        }
        target.enabled = enabled;
        this.saveInstalledContent(instanceId, items);
        return items;
    }
    removeInstalledContent(instanceId, itemId) {
        const inst = this.getInstance(instanceId);
        if (!inst)
            throw new Error('Сборка не найдена');
        const items = this.getInstalledContent(instanceId);
        const target = items.find((it) => it.id === itemId);
        if (target) {
            const targetPath = node_path_1.default.join(inst.dir, this.folderForContentType(target.type), target.fileName);
            node_fs_1.default.rmSync(targetPath, { recursive: true, force: true });
        }
        const next = items.filter((it) => it.id !== itemId);
        this.saveInstalledContent(instanceId, next);
        return next;
    }
    async fetchManifest() {
        if (this.manifestCache && Date.now() - this.manifestCache.fetchedAt < 10 * 60_000) {
            return this.manifestCache.versions;
        }
        const res = await fetch('https://piston-meta.mojang.com/mc/game/version_manifest_v2.json', {
            headers: { 'User-Agent': downloader_1.USER_AGENT },
        });
        if (!res.ok) {
            throw new Error(`Не удалось получить манифест версий Mojang (${res.status})`);
        }
        const data = (await res.json());
        this.manifestCache = { fetchedAt: Date.now(), versions: data.versions };
        return data.versions;
    }
    async getMcVersions(includeSnapshots = false) {
        const versions = await this.fetchManifest();
        return versions
            .filter((v) => includeSnapshots || v.type === 'release')
            .map((v) => ({
            id: v.id,
            type: v.type,
            releaseTime: v.releaseTime,
        }));
    }
    async getLoaderVersions(mcVersion, loader) {
        if (loader === 'vanilla')
            return [mcVersion];
        if (loader === 'fabric') {
            const res = await fetch(`https://meta.fabricmc.net/v2/versions/loader/${encodeURIComponent(mcVersion)}`, {
                headers: { 'User-Agent': downloader_1.USER_AGENT },
            });
            if (!res.ok)
                return [];
            const data = (await res.json());
            return data.map((d) => d.loader.version);
        }
        if (loader === 'quilt') {
            const res = await fetch(`https://meta.quiltmc.org/v3/versions/loader/${encodeURIComponent(mcVersion)}`, {
                headers: { 'User-Agent': downloader_1.USER_AGENT },
            });
            if (!res.ok)
                return [];
            const data = (await res.json());
            return data.map((d) => d.loader.version);
        }
        if (loader === 'forge') {
            const res = await fetch('https://files.minecraftforge.net/net/minecraftforge/forge/promotions_slim.json', {
                headers: { 'User-Agent': downloader_1.USER_AGENT },
            });
            if (!res.ok)
                return [];
            const data = (await res.json());
            const list = [];
            const rec = data.promos[`${mcVersion}-recommended`];
            const lat = data.promos[`${mcVersion}-latest`];
            if (rec)
                list.push(rec);
            if (lat && lat !== rec)
                list.push(lat);
            return list;
        }
        if (loader === 'neoforge') {
            const res = await fetch('https://maven.neoforged.net/releases/net/neoforged/neoforge/maven-metadata.xml', {
                headers: { 'User-Agent': downloader_1.USER_AGENT },
            });
            if (!res.ok)
                return [];
            const xml = await res.text();
            const matches = [...xml.matchAll(/<version>([^<]+)<\/version>/g)].map((m) => m[1]);
            const parts = mcVersion.split('.');
            const prefix = parts.length >= 2 ? `${parts[1]}.${parts[2] || '0'}.` : '';
            return matches
                .filter((v) => (prefix ? v.startsWith(prefix) : true))
                .reverse()
                .slice(0, 20);
        }
        return [];
    }
    async ensureVanillaVersionJson(mcVersion) {
        const dataDir = this.store.getSettings().dataDir;
        const versionDir = node_path_1.default.join(dataDir, 'versions', mcVersion);
        const jsonPath = node_path_1.default.join(versionDir, `${mcVersion}.json`);
        if (node_fs_1.default.existsSync(jsonPath)) {
            return JSON.parse(node_fs_1.default.readFileSync(jsonPath, 'utf-8'));
        }
        const manifest = await this.fetchManifest();
        const entry = manifest.find((v) => v.id === mcVersion);
        if (!entry)
            throw new Error(`Версия Minecraft ${mcVersion} не найдена в манифесте Mojang.`);
        node_fs_1.default.mkdirSync(versionDir, { recursive: true });
        const res = await fetch(entry.url, { headers: { 'User-Agent': downloader_1.USER_AGENT } });
        if (!res.ok)
            throw new Error(`Не удалось скачать JSON версии ${mcVersion} (${res.status})`);
        const text = await res.text();
        node_fs_1.default.writeFileSync(jsonPath, text, 'utf-8');
        return JSON.parse(text);
    }
    mergeVersionJsons(base, overlay) {
        return {
            ...base,
            ...overlay,
            id: overlay.id,
            mainClass: overlay.mainClass || base.mainClass,
            javaVersion: overlay.javaVersion || base.javaVersion,
            assetIndex: overlay.assetIndex || base.assetIndex,
            assets: overlay.assets || base.assets,
            downloads: overlay.downloads?.client ? overlay.downloads : base.downloads,
            libraries: [...overlay.libraries, ...base.libraries],
            minecraftArguments: overlay.minecraftArguments || base.minecraftArguments,
            arguments: {
                game: [...(base.arguments?.game || []), ...(overlay.arguments?.game || [])],
                jvm: [...(base.arguments?.jvm || []), ...(overlay.arguments?.jvm || [])],
            },
        };
    }
    async runJavaCommand(javaExe, args, cwd) {
        return new Promise((resolve, reject) => {
            (0, node_child_process_1.execFile)(javaExe, args, { cwd, maxBuffer: 10 * 1024 * 1024, windowsHide: true }, (err, stdout, stderr) => {
                if (err) {
                    reject(new Error(`Ошибка Java-процессора: ${stderr || stdout || err.message}`));
                    return;
                }
                resolve();
            });
        });
    }
    async ensureInstallerLoader(mcVersion, loader, loaderVersion, javaExe, taskId) {
        const dataDir = this.store.getSettings().dataDir;
        const versions = loaderVersion ? [loaderVersion] : await this.getLoaderVersions(mcVersion, loader);
        const chosen = versions[0];
        if (!chosen) {
            throw new Error(`Для Minecraft ${mcVersion} не найдена версия загрузчика ${loader}.`);
        }
        const profileId = loader === 'forge' ? `${mcVersion}-forge-${chosen}` : `neoforge-${chosen}`;
        const versionDir = node_path_1.default.join(dataDir, 'versions', profileId);
        const versionJsonPath = node_path_1.default.join(versionDir, `${profileId}.json`);
        if (node_fs_1.default.existsSync(versionJsonPath)) {
            return JSON.parse(node_fs_1.default.readFileSync(versionJsonPath, 'utf-8'));
        }
        const installerUrl = loader === 'forge'
            ? `https://maven.minecraftforge.net/net/minecraftforge/forge/${mcVersion}-${chosen}/forge-${mcVersion}-${chosen}-installer.jar`
            : `https://maven.neoforged.net/releases/net/neoforged/neoforge/${chosen}/neoforge-${chosen}-installer.jar`;
        const installerPath = node_path_1.default.join(dataDir, 'cache', `${profileId}-installer.jar`);
        this.downloader.emit({
            taskId,
            title: `Установка ${loader.toUpperCase()} ${chosen}`,
            phase: 'Скачивание установщика загрузчика...',
            downloadedBytes: 0,
            totalBytes: 1,
            completedFiles: 0,
            totalFiles: 1,
            speedBytesPerSec: 0,
            status: 'active',
        });
        await this.downloader.downloadSingle(installerUrl, installerPath);
        const zip = new adm_zip_1.default(installerPath);
        const versionEntry = zip.getEntry('version.json');
        const profileEntry = zip.getEntry('install_profile.json');
        if (!versionEntry || !profileEntry) {
            throw new Error(`Установщик ${loader} не содержит version.json или install_profile.json`);
        }
        node_fs_1.default.mkdirSync(versionDir, { recursive: true });
        const versionJson = JSON.parse(versionEntry.getData().toString('utf-8'));
        const profile = JSON.parse(profileEntry.getData().toString('utf-8'));
        const vanillaJson = await this.ensureVanillaVersionJson(mcVersion);
        const clientJarPath = node_path_1.default.join(dataDir, 'versions', mcVersion, `${mcVersion}.jar`);
        if (vanillaJson.downloads?.client?.url) {
            await this.downloader.downloadSingle(vanillaJson.downloads.client.url, clientJarPath, {
                sha1: vanillaJson.downloads.client.sha1,
            });
        }
        const libDir = node_path_1.default.join(dataDir, 'libraries');
        const libDownloads = [];
        for (const lib of profile.libraries || []) {
            const art = lib.downloads?.artifact;
            if (art?.path && art.url) {
                libDownloads.push({
                    url: art.url,
                    dest: node_path_1.default.join(libDir, art.path),
                    sha1: art.sha1,
                    size: art.size,
                });
            }
        }
        if (libDownloads.length > 0) {
            await this.downloader.downloadBatch(taskId, `Установка ${loader.toUpperCase()} ${chosen}`, 'Загрузка библиотек установщика...', libDownloads, this.store.getSettings().concurrentDownloads);
        }
        const embeddedPrefix = 'maven/';
        for (const entry of zip.getEntries()) {
            if (entry.entryName.startsWith(embeddedPrefix) && !entry.isDirectory) {
                const rel = entry.entryName.slice(embeddedPrefix.length);
                const dest = node_path_1.default.join(libDir, rel);
                if (!node_fs_1.default.existsSync(dest)) {
                    node_fs_1.default.mkdirSync(node_path_1.default.dirname(dest), { recursive: true });
                    node_fs_1.default.writeFileSync(dest, entry.getData());
                }
            }
        }
        const extractDir = node_path_1.default.join(dataDir, 'cache', `${profileId}-data`);
        node_fs_1.default.rmSync(extractDir, { recursive: true, force: true });
        node_fs_1.default.mkdirSync(extractDir, { recursive: true });
        const dataMap = {
            SIDE: 'client',
            MINECRAFT_JAR: clientJarPath,
            INSTALLER: installerPath,
            ROOT: dataDir,
            LIBRARY_DIR: libDir,
        };
        for (const [key, val] of Object.entries(profile.data || {})) {
            const raw = val.client || '';
            if (raw.startsWith('[') && raw.endsWith(']')) {
                dataMap[key] = node_path_1.default.join(libDir, mavenToPath(raw.slice(1, -1)));
            }
            else if (raw.startsWith('/')) {
                const zipEntry = zip.getEntry(raw.slice(1));
                if (zipEntry) {
                    const outFile = node_path_1.default.join(extractDir, node_path_1.default.basename(raw));
                    node_fs_1.default.writeFileSync(outFile, zipEntry.getData());
                    dataMap[key] = outFile;
                }
            }
            else {
                dataMap[key] = raw.replace(/^'(.*)'$/, '$1');
            }
        }
        const resolveArg = (arg) => {
            let out = arg.replace(/\{([^}]+)\}/g, (_, k) => dataMap[k] ?? `{${k}}`);
            if (out.startsWith('[') && out.endsWith(']')) {
                out = node_path_1.default.join(libDir, mavenToPath(out.slice(1, -1)));
            }
            return out;
        };
        const clientProcessors = (profile.processors || []).filter((p) => !p.sides || p.sides.includes('client'));
        for (let i = 0; i < clientProcessors.length; i++) {
            const proc = clientProcessors[i];
            this.downloader.emit({
                taskId,
                title: `Установка ${loader.toUpperCase()} ${chosen}`,
                phase: `Патчинг клиента (${i + 1}/${clientProcessors.length})...`,
                downloadedBytes: i,
                totalBytes: Math.max(1, clientProcessors.length),
                completedFiles: i,
                totalFiles: clientProcessors.length,
                speedBytesPerSec: 0,
                status: 'active',
            });
            const jarFile = node_path_1.default.join(libDir, mavenToPath(proc.jar));
            if (!node_fs_1.default.existsSync(jarFile))
                continue;
            const procZip = new adm_zip_1.default(jarFile);
            const manifestEntry = procZip.getEntry('META-INF/MANIFEST.MF');
            const manifestText = manifestEntry ? manifestEntry.getData().toString('utf-8') : '';
            const mainClassMatch = manifestText.match(/Main-Class:\s*([^\r\n]+)/);
            if (!mainClassMatch)
                continue;
            const mainClass = mainClassMatch[1].trim();
            const cp = [jarFile, ...proc.classpath.map((c) => node_path_1.default.join(libDir, mavenToPath(c)))].join(node_path_1.default.delimiter);
            const args = ['-cp', cp, mainClass, ...proc.args.map(resolveArg)];
            await this.runJavaCommand(javaExe, args, dataDir);
        }
        node_fs_1.default.rmSync(extractDir, { recursive: true, force: true });
        // Persist profile JSON only after all client processors succeeded so partial failures never poison the cache
        node_fs_1.default.writeFileSync(versionJsonPath, JSON.stringify(versionJson, null, 2), 'utf-8');
        return versionJson;
    }
    async resolveVersionJson(instance, javaExe, taskId) {
        const vanilla = await this.ensureVanillaVersionJson(instance.mcVersion);
        if (instance.loader === 'vanilla')
            return vanilla;
        const dataDir = this.store.getSettings().dataDir;
        if (instance.loader === 'fabric' || instance.loader === 'quilt') {
            const versions = instance.loaderVersion
                ? [instance.loaderVersion]
                : await this.getLoaderVersions(instance.mcVersion, instance.loader);
            const chosen = versions[0];
            if (!chosen) {
                throw new Error(`Для ${instance.mcVersion} не найден ${instance.loader}`);
            }
            const profileId = `${instance.loader}-loader-${chosen}-${instance.mcVersion}`;
            const jsonPath = node_path_1.default.join(dataDir, 'versions', profileId, `${profileId}.json`);
            let overlay;
            if (node_fs_1.default.existsSync(jsonPath)) {
                overlay = JSON.parse(node_fs_1.default.readFileSync(jsonPath, 'utf-8'));
            }
            else {
                const metaUrl = instance.loader === 'fabric'
                    ? `https://meta.fabricmc.net/v2/versions/loader/${encodeURIComponent(instance.mcVersion)}/${encodeURIComponent(chosen)}/profile/json`
                    : `https://meta.quiltmc.org/v3/versions/loader/${encodeURIComponent(instance.mcVersion)}/${encodeURIComponent(chosen)}/profile/json`;
                const res = await fetch(metaUrl, { headers: { 'User-Agent': downloader_1.USER_AGENT } });
                if (!res.ok) {
                    throw new Error(`Ошибка получения профиля ${instance.loader} (${res.status})`);
                }
                overlay = (await res.json());
                node_fs_1.default.mkdirSync(node_path_1.default.dirname(jsonPath), { recursive: true });
                node_fs_1.default.writeFileSync(jsonPath, JSON.stringify(overlay, null, 2), 'utf-8');
            }
            if (!instance.loaderVersion) {
                this.updateInstance(instance.id, { loaderVersion: chosen });
            }
            return this.mergeVersionJsons(vanilla, overlay);
        }
        if (instance.loader === 'forge' || instance.loader === 'neoforge') {
            const overlay = await this.ensureInstallerLoader(instance.mcVersion, instance.loader, instance.loaderVersion, javaExe, taskId);
            return this.mergeVersionJsons(vanilla, overlay);
        }
        return vanilla;
    }
    collectLibraryPlan(versionJson, libDir) {
        const downloads = [];
        const classpathSet = new Set();
        const nativeJars = [];
        const seenArtifactKeys = new Set();
        const seenDownloadPaths = new Set();
        const queueDownload = (item) => {
            const key = item.dest.toLowerCase();
            if (seenDownloadPaths.has(key))
                return;
            seenDownloadPaths.add(key);
            downloads.push(item);
        };
        for (const lib of versionJson.libraries) {
            if (!rulesAllow(lib.rules))
                continue;
            if (!isCompatiblePlatformNative(lib.name))
                continue;
            const artKey = libraryArtifactKey(lib.name);
            if (lib.downloads?.artifact) {
                const art = lib.downloads.artifact;
                const relPath = art.path || mavenToPath(lib.name);
                if (!isCompatiblePlatformNative(relPath))
                    continue;
                if (!seenArtifactKeys.has(artKey)) {
                    seenArtifactKeys.add(artKey);
                    const full = node_path_1.default.join(libDir, relPath);
                    if (art.url && art.url.trim().length > 0) {
                        queueDownload({ url: art.url, dest: full, sha1: art.sha1, size: art.size });
                    }
                    // Keep matched natives-windows jars on classpath for LWJGL 3 SharedLibraryLoader
                    classpathSet.add(full);
                    if (relPath.toLowerCase().includes('natives-')) {
                        nativeJars.push(full);
                    }
                }
            }
            else if (lib.url) {
                if (!seenArtifactKeys.has(artKey)) {
                    seenArtifactKeys.add(artKey);
                    const relPath = mavenToPath(lib.name);
                    const baseUrl = lib.url.endsWith('/') ? lib.url : `${lib.url}/`;
                    const full = node_path_1.default.join(libDir, relPath);
                    queueDownload({ url: `${baseUrl}${relPath}`, dest: full });
                    classpathSet.add(full);
                }
            }
            // Legacy native classifiers
            const nativeKey = lib.natives?.[currentMojangOs()];
            if (nativeKey && lib.downloads?.classifiers) {
                const resolvedKey = nativeKey.replace('${arch}', process.arch === 'x64' ? '64' : '32');
                const nativeArt = lib.downloads.classifiers[resolvedKey];
                if (nativeArt) {
                    const relPath = nativeArt.path || mavenToPath(lib.name);
                    const full = node_path_1.default.join(libDir, relPath);
                    queueDownload({ url: nativeArt.url, dest: full, sha1: nativeArt.sha1, size: nativeArt.size });
                    nativeJars.push(full);
                }
            }
        }
        return {
            downloads,
            classpath: Array.from(classpathSet),
            nativeJars,
        };
    }
    async launchInstance(instanceId, options) {
        const instance = this.getInstance(instanceId);
        if (!instance)
            throw new Error('Сборка не найдена');
        if (this.runningProcesses.has(instanceId)) {
            throw new Error('Эта сборка уже запущена.');
        }
        const taskId = `launch-${instanceId}`;
        const settings = this.store.getSettings();
        const dataDir = settings.dataDir;
        const libDir = node_path_1.default.join(dataDir, 'libraries');
        const assetsDir = node_path_1.default.join(dataDir, 'assets');
        const nativesDir = node_path_1.default.join(instance.dir, 'natives');
        node_fs_1.default.mkdirSync(nativesDir, { recursive: true });
        for (const sub of ['mods', 'config', 'resourcepacks', 'shaderpacks', 'saves', 'logs']) {
            node_fs_1.default.mkdirSync(node_path_1.default.join(instance.dir, sub), { recursive: true });
        }
        this.logsByInstance.set(instanceId, []);
        const pushLog = (raw) => {
            const lines = raw.split(/\r?\n/).filter((l) => l.length > 0);
            const buf = this.logsByInstance.get(instanceId) || [];
            for (const line of lines) {
                const entry = {
                    instanceId,
                    timestamp: new Date().toLocaleTimeString('ru-RU'),
                    level: parseLogLevel(line),
                    line,
                };
                buf.push(entry);
                if (buf.length > 2000)
                    buf.shift();
                this.onLog(entry);
            }
            this.logsByInstance.set(instanceId, buf);
        };
        const emitPrep = (phase) => {
            this.downloader.emit({
                taskId,
                title: `Запуск «${instance.name}»`,
                phase,
                downloadedBytes: 0,
                totalBytes: 1,
                completedFiles: 0,
                totalFiles: 1,
                speedBytesPerSec: 0,
                status: 'active',
            });
        };
        this.downloader.createTask(taskId);
        try {
            // Special path: Native Rust Minecraft Client (no JVM required, auto-downloads & prepares resources!)
            if (instance.loader === 'rust') {
                let exe = instance.nativeExecutablePath;
                if ((!exe || !node_fs_1.default.existsSync(exe)) && (instance.rustRepo || instance.rustClientId === 'horizon' || instance.rustClientId === 'pomme')) {
                    pushLog(`[ShirokiyLauncher] Rust-клиент не установлен — скачиваем автоматически...`);
                    const updated = await this.installRustClient(instance.id);
                    exe = updated.nativeExecutablePath;
                }
                if (!exe || !node_fs_1.default.existsSync(exe)) {
                    throw new Error('Не найден исполняемый файл Rust-клиента (.exe). Выберите Horizon/Pomme или локальный .exe.');
                }
                node_fs_1.default.mkdirSync(instance.dir, { recursive: true });
                let activeAcc = this.authManager.getActiveAccount();
                if (activeAcc.type === 'microsoft') {
                    try {
                        activeAcc = await this.authManager.refreshAccountIfNeeded(activeAcc);
                    }
                    catch (err) {
                        pushLog(`[ShirokiyLauncher] Предупреждение: не удалось обновить токен Microsoft (${err.message}).`);
                    }
                }
                const exeNameLower = node_path_1.default.basename(exe).toLowerCase();
                const isHorizon = instance.rustClientId === 'horizon' || exeNameLower.includes('horizon');
                const isPomme = instance.rustClientId === 'pomme' || exeNameLower.includes('pomme');
                const rawUserArgs = (instance.nativeArgs || '')
                    .replace(/\{username\}/g, activeAcc.username)
                    .replace(/\{server\}/g, options?.quickPlayServer || '')
                    .trim();
                const userArgs = rawUserArgs ? rawUserArgs.split(/\s+/) : [];
                let args = [];
                if (isHorizon) {
                    const preparedDir = await this.prepareHorizonResources(exe, taskId, pushLog);
                    if (preparedDir && !userArgs.includes('--resources')) {
                        args.push('--resources', preparedDir);
                    }
                    if (activeAcc.type === 'microsoft' &&
                        activeAcc.accessToken &&
                        activeAcc.accessToken !== '0' &&
                        !userArgs.includes('--session-file')) {
                        const sessionPath = node_path_1.default.join(instance.dir, `.horizon-session-${Date.now()}.json`);
                        const sessionPayload = {
                            name: activeAcc.username,
                            uuid: activeAcc.uuid,
                            xuid: extractXuidFromJwt(activeAcc.accessToken),
                            user_type: 'msa',
                            access_token: activeAcc.accessToken,
                        };
                        node_fs_1.default.writeFileSync(sessionPath, JSON.stringify(sessionPayload), 'utf-8');
                        args.push('--session-file', sessionPath);
                        pushLog(`[ShirokiyLauncher] Передана лицензионная сессия Microsoft для ${activeAcc.username} (--session-file).`);
                    }
                    if (!userArgs.includes('--name')) {
                        args.push('--name', activeAcc.username);
                    }
                    if (options?.quickPlayServer && !userArgs.includes('--server') && !userArgs.includes('--quickPlayMultiplayer')) {
                        args.push('--server', options.quickPlayServer);
                    }
                    args.push(...userArgs);
                }
                else if (isPomme) {
                    const pommeArgs = await this.preparePommeLaunch(instance, activeAcc, options?.quickPlayServer, taskId, pushLog);
                    args.push(...pommeArgs, ...userArgs);
                }
                else {
                    args.push(...userArgs);
                }
                const childEnv = { ...process.env };
                if (process.platform === 'win32' &&
                    !childEnv.VK_DRIVER_FILES &&
                    !childEnv.VK_ADD_DRIVER_FILES &&
                    !childEnv.VK_ICD_FILENAMES) {
                    const icd = this.detectWindowsVulkanIcd();
                    if (icd) {
                        childEnv.VK_DRIVER_FILES = icd;
                        childEnv.VK_ADD_DRIVER_FILES = icd;
                        childEnv.VK_ICD_FILENAMES = icd;
                        pushLog(`[ShirokiyLauncher] Vulkan ICD: ${icd}`);
                    }
                }
                pushLog(`[ShirokiyLauncher] Запуск нативного Rust-клиента: ${exe}`);
                if (args.length > 0)
                    pushLog(`[ShirokiyLauncher] Аргументы: ${args.join(' ')}`);
                const startTime = Date.now();
                const launchedAt = new Date(startTime).toISOString();
                this.store.appendHistory({
                    instanceId: instance.id,
                    instanceName: instance.name,
                    mcVersion: instance.mcVersion,
                    loader: 'rust',
                    launchedAt,
                });
                this.updateInstance(instance.id, {
                    lastPlayedAt: launchedAt,
                    playCount: (instance.playCount || 0) + 1,
                });
                const child = (0, node_child_process_1.spawn)(exe, args, {
                    cwd: instance.dir,
                    env: childEnv,
                    windowsHide: false,
                    stdio: ['ignore', 'pipe', 'pipe'],
                });
                let vulkanHintShown = false;
                const handleRustChunk = (chunk) => {
                    const text = chunk.toString('utf-8');
                    pushLog(text);
                    if (!vulkanHintShown && /ErrorIncompatibleDriver|Found no drivers|Vulkan error/i.test(text)) {
                        vulkanHintShown = true;
                        pushLog('[ShirokiyLauncher] Подсказка: Vulkan-драйвер не зарегистрирован в Windows (или терминал запущен от Администратора, где Vulkan Loader игнорирует VK_DRIVER_FILES). Для Pomme переустановите драйвер GPU (чистая установка) либо запускайте терминал без прав Администратора; Horizon умеет работать через DirectX 12.');
                    }
                };
                this.runningProcesses.set(instanceId, child);
                this.runningStartedAt.set(instanceId, startTime);
                child.stdout?.on('data', handleRustChunk);
                child.stderr?.on('data', handleRustChunk);
                child.on('error', (err) => pushLog(`[ShirokiyLauncher] Ошибка Rust-клиента: ${err.message}`));
                child.on('exit', (code) => {
                    const dur = Math.round((Date.now() - startTime) / 1000);
                    this.runningProcesses.delete(instanceId);
                    this.runningStartedAt.delete(instanceId);
                    this.store.updateLastHistoryExit(instanceId, launchedAt, code ?? -1, dur);
                    pushLog(`[ShirokiyLauncher] Rust-клиент завершился с кодом ${code ?? 'unknown'} (${dur} сек.)`);
                    this.onExit(instanceId, code);
                });
                this.downloader.emit({
                    taskId,
                    title: `Запуск «${instance.name}»`,
                    phase: 'Rust-клиент запущен',
                    downloadedBytes: 1,
                    totalBytes: 1,
                    completedFiles: 1,
                    totalFiles: 1,
                    speedBytesPerSec: 0,
                    status: 'done',
                });
                return { pid: child.pid || 0, instanceId };
            }
            // Special path: Official Minecraft Bedrock Edition (strict Microsoft license check)
            if (instance.loader === 'bedrock') {
                const res = await this.launchBedrockEdition();
                pushLog(`[ShirokiyLauncher] ${res.message}`);
                return { pid: 0, instanceId };
            }
            emitPrep('Загрузка манифеста версии Mojang...');
            pushLog(`[ShirokiyLauncher] Подготовка сборки "${instance.name}" (${instance.mcVersion} / ${instance.loader})`);
            // 1. Fetch Vanilla JSON first so we know exact javaVersion.majorVersion required by Mojang
            const vanillaJson = await this.ensureVanillaVersionJson(instance.mcVersion);
            const manifestJavaMajor = vanillaJson.javaVersion?.majorVersion;
            // 2. Ensure matching Java runtime
            emitPrep(`Проверка Java (${manifestJavaMajor || 'auto'})...`);
            const java = await this.javaManager.ensureJavaForMc(instance.mcVersion, instance.javaPath, manifestJavaMajor);
            pushLog(`[ShirokiyLauncher] Java: ${java.javawPath} (${java.version}, ${java.vendor})`);
            // 3. Refresh account if Microsoft token needs renewal
            const activeAcc = await this.authManager.refreshAccountIfNeeded(this.authManager.getActiveAccount());
            // 4. Resolve loader profile merged over Vanilla
            emitPrep('Подготовка профиля загрузчика...');
            const versionJson = await this.resolveVersionJson(instance, java.path, taskId);
            const clientJarPath = node_path_1.default.join(dataDir, 'versions', instance.mcVersion, `${instance.mcVersion}.jar`);
            const libPlan = this.collectLibraryPlan(versionJson, libDir);
            const downloads = [...libPlan.downloads];
            if (versionJson.downloads?.client?.url) {
                downloads.unshift({
                    url: versionJson.downloads.client.url,
                    dest: clientJarPath,
                    sha1: versionJson.downloads.client.sha1,
                    size: versionJson.downloads.client.size,
                });
            }
            // 5. Download client JAR & libraries
            await this.downloader.downloadBatch(taskId, `Подготовка ${instance.name}`, 'Загрузка клиента и библиотек...', downloads, settings.concurrentDownloads);
            // 6. Extract native DLLs for x64
            for (const jarPath of libPlan.nativeJars) {
                if (!node_fs_1.default.existsSync(jarPath))
                    continue;
                try {
                    const zip = new adm_zip_1.default(jarPath);
                    for (const entry of zip.getEntries()) {
                        if (entry.isDirectory || entry.entryName.startsWith('META-INF/'))
                            continue;
                        if (!/\.(dll|so|dylib)$/i.test(entry.entryName))
                            continue;
                        const outFile = node_path_1.default.join(nativesDir, node_path_1.default.basename(entry.entryName));
                        if (!node_fs_1.default.existsSync(outFile)) {
                            node_fs_1.default.writeFileSync(outFile, entry.getData());
                        }
                    }
                }
                catch {
                    // Skip malformed optional native archive
                }
            }
            // 7. Download assets
            const assetIndexId = versionJson.assetIndex?.id || versionJson.assets || instance.mcVersion;
            if (versionJson.assetIndex?.url) {
                emitPrep('Загрузка индекса ассетов...');
                const indexPath = node_path_1.default.join(assetsDir, 'indexes', `${assetIndexId}.json`);
                await this.downloader.downloadSingle(versionJson.assetIndex.url, indexPath, {
                    sha1: versionJson.assetIndex.sha1,
                });
                const indexJson = JSON.parse(node_fs_1.default.readFileSync(indexPath, 'utf-8'));
                const assetDownloads = [];
                const seenHash = new Set();
                for (const obj of Object.values(indexJson.objects)) {
                    if (seenHash.has(obj.hash))
                        continue;
                    seenHash.add(obj.hash);
                    const prefix = obj.hash.slice(0, 2);
                    assetDownloads.push({
                        url: `https://resources.download.minecraft.net/${prefix}/${obj.hash}`,
                        dest: node_path_1.default.join(assetsDir, 'objects', prefix, obj.hash),
                        sha1: obj.hash,
                        size: obj.size,
                    });
                }
                await this.downloader.downloadBatch(taskId, `Подготовка ${instance.name}`, 'Загрузка ассетов Minecraft...', assetDownloads, Math.max(8, settings.concurrentDownloads));
            }
            const classpath = [...libPlan.classpath, clientJarPath].join(node_path_1.default.delimiter);
            const vars = {
                auth_player_name: activeAcc.username,
                version_name: instance.mcVersion,
                game_directory: instance.dir,
                assets_root: assetsDir,
                assets_index_name: assetIndexId,
                auth_uuid: activeAcc.uuid.replace(/-/g, ''),
                auth_access_token: activeAcc.accessToken || '0',
                user_type: activeAcc.type === 'microsoft' ? 'msa' : 'mojang',
                version_type: 'ShirokiyLauncher',
                natives_directory: nativesDir,
                launcher_name: 'ShirokiyLauncher',
                launcher_version: '1.0.0',
                classpath,
                classpath_separator: node_path_1.default.delimiter,
                library_directory: libDir,
                user_properties: '{}',
                clientid: '0',
                auth_xuid: '0',
            };
            const expandVars = (s) => s.replace(/\$\{([^}]+)\}/g, (_, k) => vars[k] ?? '');
            const jvmArgs = [
                `-Xms${Math.min(1024, instance.ramMb)}M`,
                `-Xmx${instance.ramMb}M`,
            ];
            if ((activeAcc.type === 'elyby' || activeAcc.type === 'custom') && activeAcc.authServerUrl) {
                const injectorJar = await this.authManager.ensureAuthlibInjector();
                jvmArgs.push(`-javaagent:${injectorJar}=${activeAcc.authServerUrl}`);
            }
            else if (activeAcc.type === 'offline' && activeAcc.skin?.localPath && this.skinServer) {
                const skinUrl = await this.skinServer.start();
                const injectorJar = await this.authManager.ensureAuthlibInjector();
                jvmArgs.push(`-javaagent:${injectorJar}=${skinUrl}`);
                pushLog(`[ShirokiyLauncher] Подключён локальный сервер скинов для оффлайн-аккаунта (${skinUrl})`);
            }
            if (instance.jvmArgs.trim()) {
                jvmArgs.push(...instance.jvmArgs.trim().split(/\s+/));
            }
            if (versionJson.arguments?.jvm) {
                for (const item of versionJson.arguments.jvm) {
                    if (typeof item === 'string') {
                        jvmArgs.push(expandVars(item));
                    }
                    else if (rulesAllow(item.rules)) {
                        const vals = Array.isArray(item.value) ? item.value : [item.value];
                        jvmArgs.push(...vals.map(expandVars));
                    }
                }
            }
            else {
                jvmArgs.push(`-Djava.library.path=${nativesDir}`, '-cp', classpath);
            }
            if (!jvmArgs.some((a) => a === '-cp' || a === '-classpath')) {
                jvmArgs.push('-cp', classpath);
            }
            const gameArgs = [];
            if (versionJson.arguments?.game) {
                for (const item of versionJson.arguments.game) {
                    if (typeof item === 'string') {
                        gameArgs.push(expandVars(item));
                    }
                    else if (rulesAllow(item.rules)) {
                        const vals = Array.isArray(item.value) ? item.value : [item.value];
                        gameArgs.push(...vals.map(expandVars));
                    }
                }
            }
            else if (versionJson.minecraftArguments) {
                gameArgs.push(...versionJson.minecraftArguments.split(/\s+/).map(expandVars));
            }
            if (options?.quickPlayServer) {
                const [host, portStr] = options.quickPlayServer.split(':');
                if (compareMcVersion(instance.mcVersion, '1.20') >= 0) {
                    gameArgs.push('--quickPlayMultiplayer', options.quickPlayServer);
                }
                else {
                    gameArgs.push('--server', host, '--port', portStr || '25565');
                }
            }
            const finalArgs = [...jvmArgs, versionJson.mainClass, ...gameArgs];
            pushLog(`[ShirokiyLauncher] Аккаунт: ${activeAcc.username} (${activeAcc.type})`);
            pushLog(`[ShirokiyLauncher] Выделено ОЗУ: ${instance.ramMb} МБ`);
            const startTime = Date.now();
            const launchedAt = new Date(startTime).toISOString();
            this.store.appendHistory({
                instanceId: instance.id,
                instanceName: instance.name,
                mcVersion: instance.mcVersion,
                loader: instance.loader,
                launchedAt,
            });
            this.updateInstance(instance.id, {
                lastPlayedAt: launchedAt,
                playCount: (instance.playCount || 0) + 1,
            });
            const executable = java.javawPath || java.path;
            const child = (0, node_child_process_1.spawn)(executable, finalArgs, {
                cwd: instance.dir,
                windowsHide: false,
                stdio: ['ignore', 'pipe', 'pipe'],
            });
            this.runningProcesses.set(instanceId, child);
            this.runningStartedAt.set(instanceId, startTime);
            child.stdout?.on('data', (chunk) => pushLog(chunk.toString('utf-8')));
            child.stderr?.on('data', (chunk) => pushLog(chunk.toString('utf-8')));
            child.on('error', (err) => {
                pushLog(`[ShirokiyLauncher] Ошибка процесса: ${err.message}`);
            });
            child.on('exit', (code) => {
                const dur = Math.round((Date.now() - startTime) / 1000);
                this.runningProcesses.delete(instanceId);
                this.runningStartedAt.delete(instanceId);
                this.store.updateLastHistoryExit(instanceId, launchedAt, code ?? -1, dur);
                pushLog(`[ShirokiyLauncher] Игра завершилась с кодом ${code ?? 'unknown'} (${dur} сек.)`);
                this.onExit(instanceId, code);
            });
            return { pid: child.pid || 0, instanceId };
        }
        catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            pushLog(`[ShirokiyLauncher] ERROR: ${msg}`);
            this.downloader.emit({
                taskId,
                title: `Ошибка запуска «${instance.name}»`,
                phase: msg,
                downloadedBytes: 0,
                totalBytes: 1,
                completedFiles: 0,
                totalFiles: 1,
                speedBytesPerSec: 0,
                status: 'error',
                error: msg,
            });
            throw err;
        }
        finally {
            this.downloader.finishTask(taskId);
        }
    }
    async checkBedrockInstalled() {
        if (process.platform !== 'win32')
            return { installed: false };
        return new Promise((resolve) => {
            (0, node_child_process_1.execFile)('powershell.exe', [
                '-NoProfile',
                '-NonInteractive',
                '-Command',
                '$p = Get-AppxPackage -Name Microsoft.MinecraftUWP -ErrorAction SilentlyContinue; if ($p) { Write-Output $p.Version }',
            ], { timeout: 8000, windowsHide: true }, (err, stdout) => {
                const ver = (stdout || '').trim();
                if (!err && ver)
                    resolve({ installed: true, version: ver });
                else
                    resolve({ installed: false });
            });
        });
    }
    async launchBedrockEdition() {
        const activeAcc = await this.authManager.refreshAccountIfNeeded(this.authManager.getActiveAccount());
        if (activeAcc.type !== 'microsoft' || !activeAcc.accessToken || activeAcc.accessToken === '0') {
            throw new Error('Minecraft Bedrock Edition запускается только с официальным лицензионным аккаунтом Microsoft. Переключитесь на Microsoft-аккаунт в меню аккаунтов.');
        }
        // Verify license token is still accepted by Microsoft Services
        const profRes = await fetch('https://api.minecraftservices.com/minecraft/profile', {
            headers: { Authorization: `Bearer ${activeAcc.accessToken}`, 'User-Agent': downloader_1.USER_AGENT },
        });
        if (!profRes.ok) {
            throw new Error('Не удалось подтвердить лицензию Microsoft для запуска Bedrock Edition. Войдите в аккаунт Microsoft заново.');
        }
        const pkg = await this.checkBedrockInstalled();
        if (!pkg.installed) {
            throw new Error('Minecraft Bedrock Edition (Microsoft.MinecraftUWP) не установлен на этом ПК. Установите его из Microsoft Store или Xbox App.');
        }
        try {
            const electron = require('electron');
            if (electron?.shell?.openExternal) {
                await electron.shell.openExternal('minecraft://');
            }
            else {
                throw new Error('no-electron-shell');
            }
        }
        catch {
            const proc = (0, node_child_process_1.spawn)('cmd.exe', ['/c', 'start', '', 'minecraft://'], {
                detached: true,
                stdio: 'ignore',
                windowsHide: true,
            });
            proc.unref();
        }
        return {
            ok: true,
            message: `Лицензия ${activeAcc.username} подтверждена. Запущен Minecraft Bedrock Edition (${pkg.version || 'UWP'}).`,
        };
    }
    async fetchRustClientReleases() {
        if (this.rustReleaseCache && Date.now() - this.rustReleaseCache.fetchedAt < 5 * 60_000) {
            return this.rustReleaseCache.releases;
        }
        const specs = [
            {
                id: 'horizon',
                repo: 'horizon-rust/horizon',
                name: 'Horizon (Rust)',
                description: 'Нативный клиент Minecraft Java Edition на Rust без JVM.',
                fallback: {
                    id: 'horizon',
                    repo: 'horizon-rust/horizon',
                    name: 'Horizon (Rust)',
                    tag: 'v0.2.97',
                    downloadUrl: 'https://github.com/horizon-rust/horizon/releases/download/v0.2.97/horizon-windows-x64.zip',
                    fileName: 'horizon-windows-x64.zip',
                    sha256Url: 'https://github.com/horizon-rust/horizon/releases/download/v0.2.97/SHA256SUMS',
                    description: 'Нативный клиент Minecraft Java Edition на Rust без JVM.',
                },
            },
            {
                id: 'pomme',
                repo: 'PommeMC/Client',
                name: 'Pomme (Rust)',
                description: 'Нативный Minecraft-клиент на Rust + Vulkan.',
                fallback: {
                    id: 'pomme',
                    repo: 'PommeMC/Client',
                    name: 'Pomme (Rust)',
                    tag: 'client-v0.2.16+26.3',
                    downloadUrl: 'https://github.com/PommeMC/Client/releases/download/client-v0.2.16%2B26.3/pomme-client-windows-x64.zip',
                    fileName: 'pomme-client-windows-x64.zip',
                    sha256Url: 'https://github.com/PommeMC/Client/releases/download/client-v0.2.16%2B26.3/sha256sums.txt',
                    description: 'Нативный Minecraft-клиент на Rust + Vulkan.',
                },
            },
        ];
        const results = [];
        for (const s of specs) {
            let resolved = null;
            for (let attempt = 0; attempt < 2 && !resolved; attempt++) {
                try {
                    const latestRes = await fetch(`https://github.com/${s.repo}/releases/latest`, {
                        headers: { 'User-Agent': downloader_1.USER_AGENT },
                        redirect: 'follow',
                    });
                    let tag = '';
                    if (latestRes.ok && latestRes.url.includes('/releases/tag/')) {
                        tag = decodeURIComponent(latestRes.url.split('/releases/tag/')[1].split(/[?#]/)[0]);
                    }
                    if (!tag) {
                        const allRes = await fetch(`https://github.com/${s.repo}/releases`, {
                            headers: { 'User-Agent': downloader_1.USER_AGENT },
                        });
                        if (allRes.ok) {
                            const html = await allRes.text();
                            const m = html.match(/\/releases\/tag\/([^"?#]+)/);
                            if (m)
                                tag = decodeURIComponent(m[1]);
                        }
                    }
                    if (!tag)
                        continue;
                    const expRes = await fetch(`https://github.com/${s.repo}/releases/expanded_assets/${encodeURIComponent(tag)}`, { headers: { 'User-Agent': downloader_1.USER_AGENT } });
                    if (!expRes.ok)
                        continue;
                    const expHtml = await expRes.text();
                    const links = [...expHtml.matchAll(/href="([^"]*\/releases\/download\/[^"]+)"/g)].map((m) => `https://github.com${m[1]}`);
                    const winZip = links.find((u) => /windows.*x64.*\.zip$/i.test(u) && !/server|setup|arm64/i.test(u));
                    const winExe = links.find((u) => /windows.*x64.*\.exe$/i.test(u) && !/server|setup|arm64/i.test(u));
                    const chosen = winZip || winExe;
                    if (!chosen)
                        continue;
                    const fileName = decodeURIComponent(node_path_1.default.posix.basename(new URL(chosen).pathname));
                    const shaUrl = links.find((u) => /sha256sums(\.txt)?$/i.test(u));
                    resolved = {
                        id: s.id,
                        repo: s.repo,
                        name: s.name,
                        tag,
                        downloadUrl: chosen,
                        fileName,
                        sha256Url: shaUrl,
                        description: s.description,
                    };
                }
                catch {
                    await new Promise((r) => setTimeout(r, 400));
                }
            }
            results.push(resolved || s.fallback);
        }
        this.rustReleaseCache = { fetchedAt: Date.now(), releases: results };
        return results;
    }
    async installRustClient(instanceId) {
        const inst = this.getInstance(instanceId);
        if (!inst)
            throw new Error('Сборка не найдена');
        const targetRepo = inst.rustRepo || (inst.rustClientId === 'pomme' ? 'PommeMC/Client' : 'horizon-rust/horizon');
        const targetClientId = targetRepo.toLowerCase().includes('pomme') ? 'pomme' : 'horizon';
        const taskId = `rust-install-${instanceId}`;
        const ctrl = this.downloader.createTask(taskId);
        const dataDir = this.store.getSettings().dataDir;
        try {
            this.downloader.emit({
                taskId,
                title: `Загрузка ${targetClientId === 'pomme' ? 'Pomme' : 'Horizon'} (Rust)`,
                phase: 'Поиск последнего Windows x64 релиза...',
                downloadedBytes: 0,
                totalBytes: 1,
                completedFiles: 0,
                totalFiles: 1,
                speedBytesPerSec: 0,
                status: 'active',
            });
            const releases = await this.fetchRustClientReleases();
            const rel = releases.find((r) => r.repo.toLowerCase() === targetRepo.toLowerCase());
            if (!rel) {
                throw new Error(`Не удалось найти готовый Windows x64 релиз для ${targetRepo}.`);
            }
            // Fetch expected SHA-256 checksum when provided
            let expectedSha256;
            if (rel.sha256Url) {
                try {
                    const sumRes = await fetch(rel.sha256Url, { headers: { 'User-Agent': downloader_1.USER_AGENT } });
                    if (sumRes.ok) {
                        const text = await sumRes.text();
                        for (const line of text.split(/\r?\n/)) {
                            if (line.includes(rel.fileName)) {
                                const m = line.match(/([a-fA-F0-9]{64})/);
                                if (m) {
                                    expectedSha256 = m[1].toLowerCase();
                                    break;
                                }
                            }
                        }
                    }
                }
                catch {
                    // Proceed without checksum if SHA file fails
                }
            }
            const safeTag = rel.tag.replace(/[^a-zA-Z0-9._+-]/g, '_');
            const installDir = node_path_1.default.join(dataDir, 'rust-clients', targetClientId, safeTag);
            const cacheFile = node_path_1.default.join(dataDir, 'cache', rel.fileName);
            // Helper to scan extracted directory for main client executable
            const findMainExe = (root) => {
                if (!node_fs_1.default.existsSync(root))
                    return null;
                const exes = [];
                const walk = (dir) => {
                    for (const entry of node_fs_1.default.readdirSync(dir, { withFileTypes: true })) {
                        if (entry.name === '.local')
                            continue;
                        const full = node_path_1.default.join(dir, entry.name);
                        if (entry.isDirectory())
                            walk(full);
                        else if (entry.isFile() && entry.name.toLowerCase().endsWith('.exe')) {
                            exes.push({ full, name: entry.name.toLowerCase(), size: node_fs_1.default.statSync(full).size });
                        }
                    }
                };
                walk(root);
                if (exes.length === 0)
                    return null;
                return (exes.find((e) => !/setup|unins|server|crash|update/i.test(e.name) && e.name.includes(targetClientId)) ||
                    exes.find((e) => !/setup|unins|server|crash|update/i.test(e.name)) ||
                    exes.sort((a, b) => b.size - a.size)[0]);
            };
            // Reuse already-installed client for the exact same tag without wiping .local resources
            const existingExe = findMainExe(installDir);
            if (existingExe && existingExe.size > 1_000_000) {
                const updated = this.updateInstance(instanceId, {
                    nativeExecutablePath: existingExe.full,
                    rustClientId: targetClientId,
                    rustRepo: targetRepo,
                    loaderVersion: rel.tag,
                    mcVersion: `Rust ${rel.tag}`,
                });
                this.downloader.emit({
                    taskId,
                    title: `${rel.name} ${rel.tag}`,
                    phase: 'Клиент уже установлен (используется кэш)',
                    downloadedBytes: 1,
                    totalBytes: 1,
                    completedFiles: 1,
                    totalFiles: 1,
                    speedBytesPerSec: 0,
                    status: 'done',
                });
                return updated;
            }
            let downloaded = 0;
            let total = 32 * 1024 * 1024;
            let windowBytes = 0;
            let windowStart = Date.now();
            let speed = 0;
            let lastEmit = 0;
            await this.downloader.downloadSingle(rel.downloadUrl, cacheFile, {
                sha256: expectedSha256,
                signal: ctrl.signal,
                onChunk: (bytes, remoteTotal) => {
                    downloaded += bytes;
                    windowBytes += bytes;
                    if (remoteTotal)
                        total = remoteTotal;
                    const now = Date.now();
                    if (now - lastEmit >= 120) {
                        const elapsed = (now - windowStart) / 1000;
                        if (elapsed >= 0.4) {
                            speed = windowBytes / elapsed;
                            windowBytes = 0;
                            windowStart = now;
                        }
                        lastEmit = now;
                        this.downloader.emit({
                            taskId,
                            title: `${rel.name} ${rel.tag}`,
                            phase: 'Скачивание клиента...',
                            downloadedBytes: downloaded,
                            totalBytes: Math.max(total, downloaded),
                            completedFiles: 0,
                            totalFiles: 1,
                            speedBytesPerSec: speed,
                            status: 'active',
                        });
                    }
                },
            });
            this.downloader.emit({
                taskId,
                title: `${rel.name} ${rel.tag}`,
                phase: 'Распаковка клиента...',
                downloadedBytes: total,
                totalBytes: total,
                completedFiles: 0,
                totalFiles: 1,
                speedBytesPerSec: 0,
                status: 'active',
            });
            // Preserve any previously prepared .local directory (e.g. Horizon 26.3 resources)
            const findLocalDir = (root) => {
                if (!node_fs_1.default.existsSync(root))
                    return null;
                const direct = node_path_1.default.join(root, '.local');
                if (node_fs_1.default.existsSync(direct))
                    return direct;
                for (const ent of node_fs_1.default.readdirSync(root, { withFileTypes: true })) {
                    if (ent.isDirectory()) {
                        const nested = node_path_1.default.join(root, ent.name, '.local');
                        if (node_fs_1.default.existsSync(nested))
                            return nested;
                    }
                }
                return null;
            };
            let preservedLocal = null;
            const oldLocal = findLocalDir(installDir);
            if (oldLocal) {
                const tmpPreserve = node_path_1.default.join(dataDir, 'rust-clients', `.preserve-local-${Date.now()}`);
                try {
                    node_fs_1.default.renameSync(oldLocal, tmpPreserve);
                    preservedLocal = tmpPreserve;
                }
                catch {
                    preservedLocal = null;
                }
            }
            node_fs_1.default.rmSync(installDir, { recursive: true, force: true });
            node_fs_1.default.mkdirSync(installDir, { recursive: true });
            if (rel.fileName.toLowerCase().endsWith('.zip')) {
                await (0, javaManager_1.extractZipNative)(cacheFile, installDir);
                node_fs_1.default.rmSync(cacheFile, { force: true });
            }
            else {
                node_fs_1.default.renameSync(cacheFile, node_path_1.default.join(installDir, rel.fileName));
            }
            const preferred = findMainExe(installDir);
            if (!preferred) {
                if (preservedLocal)
                    node_fs_1.default.rmSync(preservedLocal, { recursive: true, force: true });
                throw new Error(`В распакованном архиве ${rel.fileName} не найден .exe файл.`);
            }
            // Restore preserved .local next to the extracted executable
            if (preservedLocal && node_fs_1.default.existsSync(preservedLocal)) {
                const restoreTarget = node_path_1.default.join(node_path_1.default.dirname(preferred.full), '.local');
                try {
                    node_fs_1.default.rmSync(restoreTarget, { recursive: true, force: true });
                    node_fs_1.default.renameSync(preservedLocal, restoreTarget);
                }
                catch {
                    // Leave untouched if cross-device move fails
                }
            }
            const updated = this.updateInstance(instanceId, {
                nativeExecutablePath: preferred.full,
                rustClientId: targetClientId,
                rustRepo: targetRepo,
                loaderVersion: rel.tag,
                mcVersion: `Rust ${rel.tag}`,
            });
            this.downloader.emit({
                taskId,
                title: `${rel.name} ${rel.tag}`,
                phase: 'Готово к запуску',
                downloadedBytes: total,
                totalBytes: total,
                completedFiles: 1,
                totalFiles: 1,
                speedBytesPerSec: 0,
                status: 'done',
            });
            return updated;
        }
        catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            this.downloader.emit({
                taskId,
                title: 'Ошибка установки Rust-клиента',
                phase: msg,
                downloadedBytes: 0,
                totalBytes: 1,
                completedFiles: 0,
                totalFiles: 1,
                speedBytesPerSec: 0,
                status: ctrl.signal.aborted ? 'cancelled' : 'error',
                error: msg,
            });
            throw err;
        }
        finally {
            this.downloader.finishTask(taskId);
        }
    }
    detectWindowsVulkanIcd() {
        if (process.platform !== 'win32')
            return null;
        const repoDir = node_path_1.default.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'DriverStore', 'FileRepository');
        if (!node_fs_1.default.existsSync(repoDir))
            return null;
        const priorityNames = ['nv-vk64.json', 'amd-vulkan64.json', 'igvk64.json'];
        const found = [];
        try {
            for (const entry of node_fs_1.default.readdirSync(repoDir, { withFileTypes: true })) {
                if (!entry.isDirectory())
                    continue;
                const lower = entry.name.toLowerCase();
                if (!/^(nv|amd|u0|iigd|igdlh)/.test(lower))
                    continue;
                const subDir = node_path_1.default.join(repoDir, entry.name);
                for (let p = 0; p < priorityNames.length; p++) {
                    const candidate = node_path_1.default.join(subDir, priorityNames[p]);
                    if (node_fs_1.default.existsSync(candidate)) {
                        const st = node_fs_1.default.statSync(candidate);
                        found.push({ priority: p, mtimeMs: st.mtimeMs, fullPath: candidate });
                    }
                }
            }
        }
        catch {
            return null;
        }
        if (found.length === 0)
            return null;
        found.sort((a, b) => (a.priority !== b.priority ? a.priority - b.priority : b.mtimeMs - a.mtimeMs));
        return found[0].fullPath;
    }
    async ensureRustMinecraftAssets(mcVersion, pinnedManifestSha1, includeServerJar, includeSounds, taskId, pushLog) {
        const dataDir = this.store.getSettings().dataDir;
        const versionDir = node_path_1.default.join(dataDir, 'versions', mcVersion);
        node_fs_1.default.mkdirSync(versionDir, { recursive: true });
        const versionJsonPath = node_path_1.default.join(versionDir, `${mcVersion}.json`);
        let versionJson = null;
        if (pinnedManifestSha1) {
            const validExisting = await (0, downloader_1.verifyFileHash)(versionJsonPath, pinnedManifestSha1);
            if (!validExisting) {
                const pinnedUrl = `https://piston-meta.mojang.com/v1/packages/${pinnedManifestSha1}/${mcVersion}.json`;
                pushLog(`[ShirokiyLauncher] Загрузка точного манифеста Minecraft ${mcVersion} (${pinnedManifestSha1.slice(0, 8)})...`);
                try {
                    await this.downloader.downloadSingle(pinnedUrl, versionJsonPath, { sha1: pinnedManifestSha1 });
                }
                catch {
                    // Fall back to latest Mojang manifest for this version
                    versionJson = await this.ensureVanillaVersionJson(mcVersion);
                }
            }
            if (!versionJson && node_fs_1.default.existsSync(versionJsonPath)) {
                versionJson = JSON.parse(node_fs_1.default.readFileSync(versionJsonPath, 'utf-8'));
            }
        }
        if (!versionJson) {
            versionJson = await this.ensureVanillaVersionJson(mcVersion);
        }
        const clientJar = node_path_1.default.join(versionDir, `${mcVersion}.jar`);
        const serverJar = node_path_1.default.join(versionDir, 'server.jar');
        const downloads = [];
        if (versionJson.downloads?.client?.url) {
            downloads.push({
                url: versionJson.downloads.client.url,
                dest: clientJar,
                sha1: versionJson.downloads.client.sha1,
                size: versionJson.downloads.client.size,
            });
        }
        if (includeServerJar && versionJson.downloads?.server?.url) {
            downloads.push({
                url: versionJson.downloads.server.url,
                dest: serverJar,
                sha1: versionJson.downloads.server.sha1,
                size: versionJson.downloads.server.size,
            });
        }
        if (includeServerJar && Array.isArray(versionJson.libraries)) {
            const libPlan = this.collectLibraryPlan(versionJson, node_path_1.default.join(dataDir, 'libraries'));
            downloads.push(...libPlan.downloads);
        }
        if (versionJson.assetIndex) {
            const indexDir = node_path_1.default.join(dataDir, 'assets', 'indexes');
            node_fs_1.default.mkdirSync(indexDir, { recursive: true });
            const indexPath = node_path_1.default.join(indexDir, `${versionJson.assetIndex.id}.json`);
            const indexValid = await (0, downloader_1.verifyFileHash)(indexPath, versionJson.assetIndex.sha1);
            if (!indexValid) {
                await this.downloader.downloadSingle(versionJson.assetIndex.url, indexPath, {
                    sha1: versionJson.assetIndex.sha1,
                });
            }
            const indexJson = JSON.parse(node_fs_1.default.readFileSync(indexPath, 'utf-8'));
            const objectsDir = node_path_1.default.join(dataDir, 'assets', 'objects');
            for (const [assetKey, obj] of Object.entries(indexJson.objects || {})) {
                if (!includeSounds && assetKey.includes('sounds/'))
                    continue;
                const prefix = obj.hash.slice(0, 2);
                downloads.push({
                    url: `https://resources.download.minecraft.net/${prefix}/${obj.hash}`,
                    dest: node_path_1.default.join(objectsDir, prefix, obj.hash),
                    sha1: obj.hash,
                    size: obj.size,
                });
            }
        }
        if (downloads.length > 0) {
            pushLog(`[ShirokiyLauncher] Проверка/загрузка базовых ресурсов Minecraft ${mcVersion} (${downloads.length} файлов)...`);
            await this.downloader.downloadBatch(taskId, `Ресурсы Minecraft ${mcVersion} для Rust`, 'Загрузка базовых файлов и ассетов...', downloads);
        }
        return { versionJson, clientJar, serverJar };
    }
    async prepareHorizonResources(exePath, taskId, pushLog) {
        const horizonDir = node_path_1.default.dirname(exePath);
        const lockPath = node_path_1.default.join(horizonDir, 'research-lock.json');
        const prepareExe = node_path_1.default.join(horizonDir, process.platform === 'win32' ? 'horizon-prepare.exe' : 'horizon-prepare');
        if (!node_fs_1.default.existsSync(lockPath) || !node_fs_1.default.existsSync(prepareExe)) {
            return null;
        }
        const lock = JSON.parse(node_fs_1.default.readFileSync(lockPath, 'utf-8'));
        const mcVersion = lock.minecraft?.version || '26.3';
        const manifestSha1 = lock.minecraft?.manifest_sha1;
        const javaMajor = lock.minecraft?.java_major || 25;
        const preparedDir = node_path_1.default.join(horizonDir, '.local', 'horizon-client', mcVersion);
        const markerPath = node_path_1.default.join(preparedDir, '.shirokiy-prepared.json');
        if (node_fs_1.default.existsSync(markerPath) &&
            node_fs_1.default.existsSync(preparedDir) &&
            node_fs_1.default.readdirSync(preparedDir).length >= 3) {
            return preparedDir;
        }
        pushLog(`[ShirokiyLauncher] Первая подготовка ресурсов Horizon (Minecraft ${mcVersion}, Java ${javaMajor})...`);
        const { serverJar } = await this.ensureRustMinecraftAssets(mcVersion, manifestSha1, true, false, taskId, pushLog);
        if (!node_fs_1.default.existsSync(serverJar)) {
            throw new Error(`Не удалось скачать server.jar для Minecraft ${mcVersion} (нужен для horizon-prepare).`);
        }
        pushLog(`[ShirokiyLauncher] Проверка Java ${javaMajor} для распаковки текстур и данных Horizon...`);
        const java = await this.javaManager.ensureJavaForMc(mcVersion, undefined, javaMajor);
        pushLog(`[ShirokiyLauncher] Java ${java.major}: ${java.path}`);
        const dataDir = this.store.getSettings().dataDir;
        const javaBinDir = node_path_1.default.dirname(java.path);
        const javaHomeDir = node_path_1.default.dirname(javaBinDir);
        const prepEnv = {
            ...process.env,
            JAVA_HOME: javaHomeDir,
            PATH: `${javaBinDir}${node_path_1.default.delimiter}${process.env.PATH || ''}`,
            HORIZON_MINECRAFT_DIR: dataDir,
            HORIZON_SERVER_JAR: serverJar,
        };
        pushLog(`[ShirokiyLauncher] Запуск horizon-prepare --prepare (это выполняется один раз)...`);
        this.downloader.emit({
            taskId,
            title: `Подготовка ресурсов Horizon (${mcVersion})`,
            phase: 'Извлечение текстур, моделей, шрифтов и панорамы (horizon-prepare)...',
            downloadedBytes: 0,
            totalBytes: 1,
            completedFiles: 0,
            totalFiles: 1,
            speedBytesPerSec: 0,
            status: 'active',
        });
        await new Promise((resolve, reject) => {
            const prepProc = (0, node_child_process_1.spawn)(prepareExe, ['--prepare', '--server-jar', serverJar, '--minecraft-dir', dataDir, '--root', horizonDir], {
                cwd: horizonDir,
                env: prepEnv,
                windowsHide: true,
                stdio: ['ignore', 'pipe', 'pipe'],
            });
            let stderrTail = '';
            prepProc.stdout?.on('data', (chunk) => pushLog(chunk.toString('utf-8')));
            prepProc.stderr?.on('data', (chunk) => {
                const s = chunk.toString('utf-8');
                stderrTail = (stderrTail + s).slice(-1500);
                pushLog(s);
            });
            prepProc.on('error', (err) => reject(new Error(`Ошибка запуска horizon-prepare: ${err.message}`)));
            prepProc.on('exit', (code) => {
                if (code === 0)
                    resolve();
                else
                    reject(new Error(`horizon-prepare завершился с кодом ${code ?? 'unknown'}: ${stderrTail.trim()}`));
            });
        });
        if (!node_fs_1.default.existsSync(preparedDir) || node_fs_1.default.readdirSync(preparedDir).length < 2) {
            throw new Error(`horizon-prepare завершился без создания ресурсов в ${preparedDir}`);
        }
        node_fs_1.default.writeFileSync(markerPath, JSON.stringify({ version: mcVersion, preparedAt: new Date().toISOString() }, null, 2), 'utf-8');
        pushLog(`[ShirokiyLauncher] Ресурсы Horizon готовы: ${preparedDir}`);
        return preparedDir;
    }
    async preparePommeLaunch(instance, activeAcc, quickPlayServer, taskId, pushLog) {
        const tagRef = `${instance.loaderVersion || ''} ${instance.mcVersion || ''}`;
        const verMatch = tagRef.match(/\+([0-9]+\.[0-9]+(?:\.[0-9]+)?)/);
        const mcVersion = verMatch ? verMatch[1] : '26.3';
        await this.ensureRustMinecraftAssets(mcVersion, undefined, false, false, taskId, pushLog);
        const dataDir = this.store.getSettings().dataDir;
        const args = [
            '--version',
            mcVersion,
            '--username',
            activeAcc.username,
            '--uuid',
            activeAcc.uuid,
            '--access-token',
            activeAcc.accessToken || '0',
            '--assets-dir',
            node_path_1.default.join(dataDir, 'assets'),
            '--versions-dir',
            node_path_1.default.join(dataDir, 'versions'),
            '--game-dir',
            instance.dir,
            '--no-update',
        ];
        if (quickPlayServer) {
            args.push('--quick-access-multiplayer', quickPlayServer);
        }
        return args;
    }
    getRunningInstanceIds() {
        return Array.from(this.runningProcesses.keys());
    }
    getRunningProcessesInfo() {
        const out = [];
        for (const [instanceId, proc] of this.runningProcesses.entries()) {
            if (proc.pid) {
                out.push({
                    instanceId,
                    pid: proc.pid,
                    startedAt: this.runningStartedAt.get(instanceId) || Date.now(),
                });
            }
        }
        return out;
    }
    killInstance(instanceId) {
        const proc = this.runningProcesses.get(instanceId);
        if (proc) {
            proc.kill();
            this.runningProcesses.delete(instanceId);
        }
    }
    getRunningInstances() {
        return Array.from(this.runningProcesses.keys());
    }
    getInstanceLogs(instanceId) {
        return this.logsByInstance.get(instanceId) || [];
    }
    analyzeCrash(instanceId) {
        const logs = this.getInstanceLogs(instanceId);
        const fullText = logs.map((l) => l.line).join('\n');
        const rules = [
            {
                pattern: /OutOfMemoryError|Java heap space/i,
                summary: 'Нехватка оперативной памяти (RAM)',
                cause: 'Minecraft или установленные моды превысили выделенный лимит памяти JVM (-Xmx).',
                severity: 'high',
                suggestions: [
                    'Увеличьте объём выделенной ОЗУ в настройках сборки (например, до 4–6 ГБ).',
                    'Установите моды оптимизации памяти: FerriteCore и ModernFix.',
                    'Закройте тяжёлые фоновые приложения.',
                ],
            },
            {
                pattern: /UnsupportedClassVersionError|compiled by a more recent version of the Java Runtime/i,
                summary: 'Несовместимая версия Java',
                cause: 'Выбранная версия Java старше, чем требуется для этой версии Minecraft или одного из модов.',
                severity: 'high',
                suggestions: [
                    'MC 1.16.5 и ниже — Java 8.',
                    'MC 1.17 – 1.20.4 — Java 17.',
                    'MC 1.20.5 – 1.21.x — Java 21.',
                    'MC 26.x и новее — Java 25.',
                ],
            },
            {
                pattern: /ModResolutionException|Incompatible mods found|requires .* but/i,
                summary: 'Конфликт или нехватка зависимостей модов',
                cause: 'Один из модов требует библиотеку/зависимость, либо несовместим с версией Minecraft или другим модом.',
                severity: 'high',
                suggestions: [
                    'Откройте сборку и нажмите «Проверить зависимости», чтобы автоматически докачать нужные библиотеки.',
                    'Убедитесь, что все моды соответствуют загрузчику и версии Minecraft.',
                ],
            },
            {
                pattern: /MixinApplyError|MixinTransformerError|InjectionError/i,
                summary: 'Ошибка патча Mixin',
                cause: 'Два мода пытаются изменить один и тот же метод Minecraft или мод устарел.',
                severity: 'high',
                suggestions: [
                    'Временно отключите недавно добавленные моды по очереди, чтобы найти конфликт.',
                    'Обновите загрузчик (Fabric/Forge/NeoForge) и проблемный мод.',
                ],
            },
            {
                pattern: /GLFW error|Pixel format not accelerated|OpenGL|EXCEPTION_ACCESS_VIOLATION/i,
                summary: 'Сбой графического драйвера / OpenGL',
                cause: 'Драйвер видеокарты не поддерживает нужный профиль OpenGL или произошёл сбой нативной библиотеки.',
                severity: 'high',
                suggestions: [
                    'Обновите драйверы видеокарты (NVIDIA / AMD / Intel).',
                    'Отключите шейдеры или временно уберите Sodium/Iris/OptiFine для проверки.',
                ],
            },
            {
                pattern: /ClassNotFoundException|NoClassDefFoundError|NoSuchMethodError/i,
                summary: 'Отсутствует класс или метод (несовместимая версия мода)',
                cause: 'Версия мода не соответствует версии API другого мода или ядра игры.',
                severity: 'medium',
                suggestions: [
                    'Нажмите «Проверить зависимости» в сборке для проверки библиотек.',
                    'Переустановите мод через каталог лаунчера.',
                ],
            },
        ];
        for (const rule of rules) {
            if (rule.pattern.test(fullText)) {
                const matchedLines = logs
                    .filter((l) => rule.pattern.test(l.line) || l.level === 'FATAL' || l.level === 'ERROR')
                    .slice(-8)
                    .map((l) => l.line);
                return {
                    summary: rule.summary,
                    cause: rule.cause,
                    severity: rule.severity,
                    suggestions: rule.suggestions,
                    matchedLines,
                    culpritFiles: [],
                    actions: [],
                };
            }
        }
        const errorLines = logs
            .filter((l) => l.level === 'FATAL' || l.level === 'ERROR')
            .slice(-8)
            .map((l) => l.line);
        if (errorLines.length > 0) {
            return {
                summary: 'Обнаружены ошибки в логе запуска',
                cause: 'Игра завершилась с ошибками, которые не попали в известные шаблоны крашей.',
                severity: 'medium',
                suggestions: [
                    'Изучите последние строки с тегом ERROR ниже.',
                    'Попробуйте нажать «Проверить зависимости» или отключить последние установленные моды.',
                ],
                matchedLines: errorLines,
                culpritFiles: [],
                actions: [],
            };
        }
        return {
            summary: 'Критических ошибок не найдено',
            cause: 'В текущем буфере логов отсутствуют ошибки или следы аварийного завершения.',
            severity: 'low',
            suggestions: ['Запустите сборку и дождитесь вывода логов, чтобы провести анализ.'],
            matchedLines: [],
            culpritFiles: [],
            actions: [],
        };
    }
}
exports.MinecraftCore = MinecraftCore;
