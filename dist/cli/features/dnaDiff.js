"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.diffInstances = diffInstances;
exports.syncMissingModsAToB = syncMissingModsAToB;
const node_fs_1 = __importDefault(require("node:fs"));
const node_path_1 = __importDefault(require("node:path"));
function listConfigFiles(instDir) {
    const cfgDir = node_path_1.default.join(instDir, 'config');
    const out = new Set();
    if (!node_fs_1.default.existsSync(cfgDir))
        return out;
    const walk = (d, prefix) => {
        for (const ent of node_fs_1.default.readdirSync(d, { withFileTypes: true })) {
            const full = node_path_1.default.join(d, ent.name);
            const rel = prefix ? `${prefix}/${ent.name}` : ent.name;
            if (ent.isDirectory())
                walk(full, rel);
            else if (ent.isFile())
                out.add(rel);
        }
    };
    walk(cfgDir, '');
    return out;
}
function normalizeModKey(name) {
    return name
        .toLowerCase()
        .replace(/\.disabled$/i, '')
        .replace(/\.jar$/i, '')
        .replace(/[-_+]v?\d[\d.\-+a-z]*$/i, '')
        .replace(/[^a-z0-9]+/g, '');
}
function diffInstances(mcCore, idA, idB) {
    const a = mcCore.getInstance(idA);
    const b = mcCore.getInstance(idB);
    if (!a || !b)
        throw new Error('Одна из выбранных сборок не найдена.');
    const modsA = mcCore.getInstalledContent(a.id).filter((m) => m.type === 'mod');
    const modsB = mcCore.getInstalledContent(b.id).filter((m) => m.type === 'mod');
    const mapA = new Map();
    const mapB = new Map();
    for (const m of modsA) {
        const key = m.slug || normalizeModKey(m.fileName || m.name);
        mapA.set(key, { key, name: m.name, verA: m.versionNumber || m.fileName, fileA: m.fileName });
    }
    for (const m of modsB) {
        const key = m.slug || normalizeModKey(m.fileName || m.name);
        mapB.set(key, { key, name: m.name, verB: m.versionNumber || m.fileName, fileB: m.fileName });
    }
    const onlyInA = [];
    const onlyInB = [];
    const versionDiff = [];
    let identicalCount = 0;
    for (const [k, ea] of mapA.entries()) {
        const eb = mapB.get(k);
        if (!eb) {
            onlyInA.push(ea);
        }
        else if ((ea.verA || '').toLowerCase() === (eb.verB || '').toLowerCase()) {
            identicalCount++;
        }
        else {
            versionDiff.push({ key: k, name: ea.name, verA: ea.verA, verB: eb.verB, fileA: ea.fileA, fileB: eb.fileB });
        }
    }
    for (const [k, eb] of mapB.entries()) {
        if (!mapA.has(k))
            onlyInB.push(eb);
    }
    const cfgA = listConfigFiles(a.dir);
    const cfgB = listConfigFiles(b.dir);
    const configOnlyInA = [...cfgA].filter((x) => !cfgB.has(x)).sort();
    const configOnlyInB = [...cfgB].filter((x) => !cfgA.has(x)).sort();
    return {
        a,
        b,
        sameMcVersion: a.mcVersion === b.mcVersion,
        sameLoader: a.loader === b.loader,
        ramDiffMb: a.ramMb - b.ramMb,
        onlyInA,
        onlyInB,
        versionDiff,
        identicalCount,
        configOnlyInA,
        configOnlyInB,
    };
}
function syncMissingModsAToB(mcCore, idA, idB) {
    const report = diffInstances(mcCore, idA, idB);
    const modsADir = node_path_1.default.join(report.a.dir, 'mods');
    const modsBDir = node_path_1.default.join(report.b.dir, 'mods');
    node_fs_1.default.mkdirSync(modsBDir, { recursive: true });
    let copied = 0;
    for (const entry of report.onlyInA) {
        if (!entry.fileA)
            continue;
        const src = node_path_1.default.join(modsADir, entry.fileA);
        const dst = node_path_1.default.join(modsBDir, entry.fileA);
        if (node_fs_1.default.existsSync(src) && !node_fs_1.default.existsSync(dst)) {
            node_fs_1.default.copyFileSync(src, dst);
            copied++;
        }
    }
    return copied;
}
