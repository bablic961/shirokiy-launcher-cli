"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.auditLauncherDisk = auditLauncherDisk;
exports.cleanSafeGarbage = cleanSafeGarbage;
const node_fs_1 = __importDefault(require("node:fs"));
const node_path_1 = __importDefault(require("node:path"));
const downloader_1 = require("../../main/downloader");
function dirBytes(dir) {
    if (!node_fs_1.default.existsSync(dir))
        return 0;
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
async function auditLauncherDisk(store, mcCore) {
    const dataDir = store.getSettings().dataDir;
    const instances = mcCore.getInstances();
    const cacheBytes = dirBytes(node_path_1.default.join(dataDir, 'cache'));
    let logsBytes = 0;
    let crashReportsBytes = 0;
    const bySha = new Map();
    for (const inst of instances) {
        logsBytes += dirBytes(node_path_1.default.join(inst.dir, 'logs'));
        crashReportsBytes += dirBytes(node_path_1.default.join(inst.dir, 'crash-reports'));
        const modsDir = node_path_1.default.join(inst.dir, 'mods');
        if (node_fs_1.default.existsSync(modsDir)) {
            for (const f of node_fs_1.default.readdirSync(modsDir)) {
                if (!f.toLowerCase().endsWith('.jar'))
                    continue;
                const full = node_path_1.default.join(modsDir, f);
                try {
                    const st = node_fs_1.default.statSync(full);
                    const h = await (0, downloader_1.computeFileHash)(full, 'sha1');
                    const grp = bySha.get(h) || { size: st.size, files: [] };
                    grp.files.push(full);
                    bySha.set(h, grp);
                }
                catch {
                    // ignore
                }
            }
        }
    }
    const duplicateModGroups = [];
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
    const usedVers = new Set(['26.3']);
    for (const inst of instances) {
        usedVers.add(inst.mcVersion);
        if (inst.loader === 'fabric')
            usedVers.add(`fabric-loader-${inst.loaderVersion}-${inst.mcVersion}`);
        if (inst.loader === 'quilt')
            usedVers.add(`quilt-loader-${inst.loaderVersion}-${inst.mcVersion}`);
        if (inst.loader === 'neoforge')
            usedVers.add(`neoforge-${inst.loaderVersion}`);
        if (inst.loader === 'forge')
            usedVers.add(`${inst.mcVersion}-forge-${inst.loaderVersion}`);
    }
    const versionsDir = node_path_1.default.join(dataDir, 'versions');
    const orphanedVersions = [];
    if (node_fs_1.default.existsSync(versionsDir)) {
        for (const ent of node_fs_1.default.readdirSync(versionsDir, { withFileTypes: true })) {
            if (!ent.isDirectory())
                continue;
            if (!usedVers.has(ent.name)) {
                orphanedVersions.push({ id: ent.name, bytes: dirBytes(node_path_1.default.join(versionsDir, ent.name)) });
            }
        }
    }
    const totalReclaimableBytes = cacheBytes + logsBytes + crashReportsBytes + orphanedVersions.reduce((a, v) => a + v.bytes, 0);
    return {
        cacheBytes,
        logsBytes,
        crashReportsBytes,
        orphanedVersions,
        duplicateModGroups,
        totalReclaimableBytes,
    };
}
function cleanSafeGarbage(store, mcCore) {
    const dataDir = store.getSettings().dataDir;
    let freedBytes = 0;
    const cacheDir = node_path_1.default.join(dataDir, 'cache');
    if (node_fs_1.default.existsSync(cacheDir)) {
        freedBytes += dirBytes(cacheDir);
        node_fs_1.default.rmSync(cacheDir, { recursive: true, force: true });
        node_fs_1.default.mkdirSync(cacheDir, { recursive: true });
    }
    for (const inst of mcCore.getInstances()) {
        for (const sub of ['logs', 'crash-reports']) {
            const target = node_path_1.default.join(inst.dir, sub);
            if (node_fs_1.default.existsSync(target)) {
                freedBytes += dirBytes(target);
                node_fs_1.default.rmSync(target, { recursive: true, force: true });
                node_fs_1.default.mkdirSync(target, { recursive: true });
            }
        }
    }
    return { freedBytes };
}
