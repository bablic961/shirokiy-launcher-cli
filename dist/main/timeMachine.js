"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.TimeMachine = void 0;
const node_fs_1 = __importDefault(require("node:fs"));
const node_path_1 = __importDefault(require("node:path"));
const node_crypto_1 = __importDefault(require("node:crypto"));
const adm_zip_1 = __importDefault(require("adm-zip"));
class TimeMachine {
    mcCore;
    constructor(mcCore) {
        this.mcCore = mcCore;
    }
    snapDir(instanceDir) {
        const dir = node_path_1.default.join(instanceDir, '.shirokiy-snapshots');
        node_fs_1.default.mkdirSync(dir, { recursive: true });
        return dir;
    }
    indexPath(instanceDir) {
        return node_path_1.default.join(this.snapDir(instanceDir), 'index.json');
    }
    readIndex(instanceDir) {
        const p = this.indexPath(instanceDir);
        if (!node_fs_1.default.existsSync(p))
            return [];
        try {
            return JSON.parse(node_fs_1.default.readFileSync(p, 'utf-8'));
        }
        catch {
            return [];
        }
    }
    writeIndex(instanceDir, list) {
        node_fs_1.default.writeFileSync(this.indexPath(instanceDir), JSON.stringify(list, null, 2), 'utf-8');
    }
    currentModsState(instanceDir) {
        const modsDir = node_path_1.default.join(instanceDir, 'mods');
        if (!node_fs_1.default.existsSync(modsDir))
            return [];
        const entries = [];
        for (const fname of node_fs_1.default.readdirSync(modsDir).sort()) {
            if (!/\.jar(\.disabled)?$/i.test(fname))
                continue;
            const enabled = !fname.toLowerCase().endsWith('.disabled');
            const baseName = enabled ? fname : fname.slice(0, -'.disabled'.length);
            entries.push({ baseName, enabled });
        }
        return entries;
    }
    addFolderToZip(zip, folderPath, zipPrefix) {
        if (!node_fs_1.default.existsSync(folderPath))
            return;
        const walk = (dir) => {
            for (const entry of node_fs_1.default.readdirSync(dir, { withFileTypes: true })) {
                const full = node_path_1.default.join(dir, entry.name);
                if (entry.isDirectory()) {
                    walk(full);
                }
                else if (entry.isFile()) {
                    const rel = node_path_1.default.relative(folderPath, full).replace(/\\/g, '/');
                    zip.addLocalFile(full, node_path_1.default.posix.dirname(`${zipPrefix}/${rel}`), node_path_1.default.basename(full));
                }
            }
        };
        walk(folderPath);
    }
    listSnapshots(instanceId) {
        const inst = this.mcCore.getInstance(instanceId);
        if (!inst)
            return [];
        return this.readIndex(inst.dir).map(({ mods: _m, ...summary }) => summary);
    }
    createSnapshot(instanceId, label, includeWorlds = false) {
        const inst = this.mcCore.getInstance(instanceId);
        if (!inst)
            throw new Error('Сборка не найдена');
        const id = `snap-${Date.now()}-${node_crypto_1.default.randomBytes(2).toString('hex')}`;
        const dir = this.snapDir(inst.dir);
        const zipPath = node_path_1.default.join(dir, `${id}.zip`);
        const mods = this.currentModsState(inst.dir);
        const zip = new adm_zip_1.default();
        this.addFolderToZip(zip, node_path_1.default.join(inst.dir, 'config'), 'config');
        for (const single of ['options.txt', 'servers.dat', 'shirokiy-mods.json']) {
            const full = node_path_1.default.join(inst.dir, single);
            if (node_fs_1.default.existsSync(full)) {
                zip.addLocalFile(full, '');
            }
        }
        if (includeWorlds) {
            this.addFolderToZip(zip, node_path_1.default.join(inst.dir, 'saves'), 'saves');
        }
        zip.addFile('__snapshot_mods.json', Buffer.from(JSON.stringify(mods, null, 2), 'utf-8'));
        zip.writeZip(zipPath);
        const sizeBytes = node_fs_1.default.statSync(zipPath).size;
        const record = {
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
    diffSnapshot(instanceId, snapshotId) {
        const inst = this.mcCore.getInstance(instanceId);
        if (!inst)
            throw new Error('Сборка не найдена');
        const record = this.readIndex(inst.dir).find((s) => s.id === snapshotId);
        if (!record)
            throw new Error('Снимок не найден');
        const current = this.currentModsState(inst.dir);
        const snapMap = new Map(record.mods.map((m) => [m.baseName, m.enabled]));
        const curMap = new Map(current.map((m) => [m.baseName, m.enabled]));
        const addedMods = [];
        const removedMods = [];
        const toggledMods = [];
        for (const [name, curEnabled] of curMap.entries()) {
            if (!snapMap.has(name)) {
                addedMods.push(name);
            }
            else if (snapMap.get(name) !== curEnabled) {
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
    restoreSnapshot(instanceId, snapshotId, restoreWorlds = false) {
        const inst = this.mcCore.getInstance(instanceId);
        if (!inst)
            throw new Error('Сборка не найдена');
        const record = this.readIndex(inst.dir).find((s) => s.id === snapshotId);
        if (!record)
            throw new Error('Снимок не найден');
        const zipPath = node_path_1.default.join(this.snapDir(inst.dir), `${snapshotId}.zip`);
        if (!node_fs_1.default.existsSync(zipPath)) {
            throw new Error('Архив снимка повреждён или удалён.');
        }
        const zip = new adm_zip_1.default(zipPath);
        // Restore configs & launcher files
        const configDir = node_path_1.default.join(inst.dir, 'config');
        const hasConfigs = zip.getEntries().some((e) => e.entryName.replace(/\\/g, '/').startsWith('config/'));
        if (hasConfigs) {
            node_fs_1.default.rmSync(configDir, { recursive: true, force: true });
            node_fs_1.default.mkdirSync(configDir, { recursive: true });
        }
        const restoreSaves = restoreWorlds && record.includesWorlds;
        if (restoreSaves) {
            const savesDir = node_path_1.default.join(inst.dir, 'saves');
            node_fs_1.default.rmSync(savesDir, { recursive: true, force: true });
            node_fs_1.default.mkdirSync(savesDir, { recursive: true });
        }
        for (const entry of zip.getEntries()) {
            if (entry.isDirectory)
                continue;
            const norm = entry.entryName.replace(/\\/g, '/');
            if (norm === '__snapshot_mods.json')
                continue;
            if (norm.includes('..'))
                continue;
            if (norm.startsWith('saves/') && !restoreSaves)
                continue;
            const dest = node_path_1.default.join(inst.dir, norm);
            node_fs_1.default.mkdirSync(node_path_1.default.dirname(dest), { recursive: true });
            node_fs_1.default.writeFileSync(dest, entry.getData());
        }
        // Restore exact enabled/disabled state for every mod present in snapshot
        const modsDir = node_path_1.default.join(inst.dir, 'mods');
        const snapMap = new Map(record.mods.map((m) => [m.baseName, m.enabled]));
        if (node_fs_1.default.existsSync(modsDir)) {
            for (const fname of node_fs_1.default.readdirSync(modsDir)) {
                if (!/\.jar(\.disabled)?$/i.test(fname))
                    continue;
                const isDisabled = fname.toLowerCase().endsWith('.disabled');
                const baseName = isDisabled ? fname.slice(0, -'.disabled'.length) : fname;
                if (!snapMap.has(baseName))
                    continue;
                const wantEnabled = snapMap.get(baseName);
                if (wantEnabled && isDisabled) {
                    node_fs_1.default.renameSync(node_path_1.default.join(modsDir, fname), node_path_1.default.join(modsDir, baseName));
                }
                else if (!wantEnabled && !isDisabled) {
                    node_fs_1.default.renameSync(node_path_1.default.join(modsDir, fname), node_path_1.default.join(modsDir, `${baseName}.disabled`));
                }
            }
            // Sync shirokiy-mods.json flags with restored state
            const manifestPath = node_path_1.default.join(inst.dir, 'shirokiy-mods.json');
            if (node_fs_1.default.existsSync(manifestPath)) {
                try {
                    const items = JSON.parse(node_fs_1.default.readFileSync(manifestPath, 'utf-8'));
                    for (const it of items) {
                        if (it.type !== 'mod')
                            continue;
                        const base = it.fileName.replace(/\.disabled$/i, '');
                        if (snapMap.has(base)) {
                            const want = snapMap.get(base);
                            it.enabled = want;
                            it.fileName = want ? base : `${base}.disabled`;
                        }
                    }
                    node_fs_1.default.writeFileSync(manifestPath, JSON.stringify(items, null, 2), 'utf-8');
                }
                catch {
                    // Ignore malformed manifest
                }
            }
        }
        return {
            message: `Сборка откачена к снимку «${record.label}»${restoreSaves ? ' (включая миры)' : ' (конфиги и состояния модов)'}.`,
        };
    }
    deleteSnapshot(instanceId, snapshotId) {
        const inst = this.mcCore.getInstance(instanceId);
        if (!inst)
            return [];
        const list = this.readIndex(inst.dir);
        const next = list.filter((s) => s.id !== snapshotId);
        node_fs_1.default.rmSync(node_path_1.default.join(this.snapDir(inst.dir), `${snapshotId}.zip`), { force: true });
        this.writeIndex(inst.dir, next);
        return next.map(({ mods: _m, ...summary }) => summary);
    }
}
exports.TimeMachine = TimeMachine;
