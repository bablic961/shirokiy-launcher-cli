"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.checkModUpdates = checkModUpdates;
exports.applyModUpdates = applyModUpdates;
const node_fs_1 = __importDefault(require("node:fs"));
const node_path_1 = __importDefault(require("node:path"));
const downloader_1 = require("../../main/downloader");
async function checkModUpdates(mcCore, instanceId) {
    const inst = mcCore.getInstance(instanceId);
    if (!inst)
        throw new Error('Сборка не найдена.');
    if (inst.loader === 'rust' || inst.loader === 'bedrock' || inst.loader === 'vanilla')
        return [];
    const modsDir = node_path_1.default.join(inst.dir, 'mods');
    if (!node_fs_1.default.existsSync(modsDir))
        return [];
    const jars = node_fs_1.default.readdirSync(modsDir).filter((f) => f.toLowerCase().endsWith('.jar'));
    if (jars.length === 0)
        return [];
    const hashToFile = new Map();
    for (const file of jars) {
        const h = await (0, downloader_1.computeFileHash)(node_path_1.default.join(modsDir, file), 'sha1');
        hashToFile.set(h, file);
    }
    const res = await fetch('https://api.modrinth.com/v2/version_files/update', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'User-Agent': downloader_1.USER_AGENT },
        body: JSON.stringify({
            hashes: Array.from(hashToFile.keys()),
            algorithm: 'sha1',
            loaders: [inst.loader],
            game_versions: [inst.mcVersion],
        }),
    });
    if (!res.ok) {
        throw new Error(`Modrinth update API вернул ${res.status}`);
    }
    const data = (await res.json());
    const updates = [];
    for (const [oldSha1, ver] of Object.entries(data)) {
        const primary = ver.files.find((f) => f.primary) || ver.files[0];
        if (!primary)
            continue;
        const newSha1 = primary.hashes?.sha1?.toLowerCase();
        if (newSha1 && newSha1 === oldSha1.toLowerCase())
            continue;
        const oldFileName = hashToFile.get(oldSha1);
        if (!oldFileName)
            continue;
        updates.push({
            oldFileName,
            oldSha1,
            newFileName: primary.filename,
            newVersionNumber: ver.version_number,
            newVersionId: ver.id,
            projectId: ver.project_id,
            downloadUrl: primary.url,
            newSha1,
        });
    }
    return updates;
}
async function applyModUpdates(mcCore, timeMachine, downloader, instanceId, candidates) {
    if (candidates.length === 0)
        return { updated: 0, snapshotId: '' };
    const inst = mcCore.getInstance(instanceId);
    if (!inst)
        throw new Error('Сборка не найдена.');
    const snap = timeMachine.createSnapshot(instanceId, `Перед обновлением ${candidates.length} мод.`, false);
    const modsDir = node_path_1.default.join(inst.dir, 'mods');
    let updated = 0;
    for (const cand of candidates) {
        const dest = node_path_1.default.join(modsDir, cand.newFileName);
        await downloader.downloadSingle(cand.downloadUrl, dest, { sha1: cand.newSha1 });
        if (cand.oldFileName !== cand.newFileName) {
            node_fs_1.default.rmSync(node_path_1.default.join(modsDir, cand.oldFileName), { force: true });
        }
        updated++;
    }
    return { updated, snapshotId: snap.id };
}
