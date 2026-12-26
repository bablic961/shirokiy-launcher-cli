"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.RustMigrator = void 0;
const node_fs_1 = __importDefault(require("node:fs"));
const node_path_1 = __importDefault(require("node:path"));
const BUILTIN_EQUIVALENTS = [
    { match: /sodium|embeddium|rubidium|optifine/i, note: 'Оптимизация рендера уже встроена в нативный движок Rust.' },
    { match: /lithium|radium|canary|starlight|phosphor/i, note: 'Оптимизация тиков/света не нужна в нативном Rust-клиенте.' },
    { match: /ferritecore|ferrite-core|modernfix|memoryleakfix/i, note: 'Экономия ОЗУ обеспечивается нативным управлением памятью Rust (без JVM).' },
    { match: /immediatelyfast|entityculling|moreculling|c2me/i, note: 'Нативный рендер Rust уже оптимизирован без JVM-накладных расходов.' },
    { match: /fabric-api|fabric-language-kotlin|architectury|cloth-config|yacl|yet_another_config_lib|placeholder-api|modmenu|connector|forgified/i, note: 'Служебная библиотека JVM — в Rust-клиенте не требуется.' },
];
function copyDirRecursive(src, dest) {
    if (!node_fs_1.default.existsSync(src))
        return 0;
    let count = 0;
    node_fs_1.default.mkdirSync(dest, { recursive: true });
    for (const entry of node_fs_1.default.readdirSync(src, { withFileTypes: true })) {
        const s = node_path_1.default.join(src, entry.name);
        const d = node_path_1.default.join(dest, entry.name);
        if (entry.isDirectory()) {
            copyDirRecursive(s, d);
            count++;
        }
        else if (entry.isFile()) {
            node_fs_1.default.copyFileSync(s, d);
            count++;
        }
    }
    return count;
}
class RustMigrator {
    mcCore;
    constructor(mcCore) {
        this.mcCore = mcCore;
    }
    async migrateInstanceToRust(sourceInstanceId, target = 'horizon') {
        const src = this.mcCore.getInstance(sourceInstanceId);
        if (!src)
            throw new Error('Исходная Java-сборка не найдена.');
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
        const savesSrc = node_path_1.default.join(src.dir, 'saves');
        if (node_fs_1.default.existsSync(savesSrc)) {
            const worlds = node_fs_1.default.readdirSync(savesSrc, { withFileTypes: true }).filter((d) => d.isDirectory());
            for (const w of worlds) {
                copyDirRecursive(node_path_1.default.join(savesSrc, w.name), node_path_1.default.join(newInst.dir, 'saves', w.name));
                copiedWorlds++;
            }
        }
        let copiedResourcePacks = 0;
        const rpSrc = node_path_1.default.join(src.dir, 'resourcepacks');
        if (node_fs_1.default.existsSync(rpSrc)) {
            const rps = node_fs_1.default.readdirSync(rpSrc);
            node_fs_1.default.mkdirSync(node_path_1.default.join(newInst.dir, 'resourcepacks'), { recursive: true });
            for (const f of rps) {
                const sf = node_path_1.default.join(rpSrc, f);
                const df = node_path_1.default.join(newInst.dir, 'resourcepacks', f);
                if (node_fs_1.default.statSync(sf).isDirectory())
                    copyDirRecursive(sf, df);
                else
                    node_fs_1.default.copyFileSync(sf, df);
                copiedResourcePacks++;
            }
        }
        let copiedShaderPacks = 0;
        const spSrc = node_path_1.default.join(src.dir, 'shaderpacks');
        if (node_fs_1.default.existsSync(spSrc)) {
            const sps = node_fs_1.default.readdirSync(spSrc);
            node_fs_1.default.mkdirSync(node_path_1.default.join(newInst.dir, 'shaderpacks'), { recursive: true });
            for (const f of sps) {
                const sf = node_path_1.default.join(spSrc, f);
                const df = node_path_1.default.join(newInst.dir, 'shaderpacks', f);
                if (node_fs_1.default.statSync(sf).isDirectory())
                    copyDirRecursive(sf, df);
                else
                    node_fs_1.default.copyFileSync(sf, df);
                copiedShaderPacks++;
            }
        }
        let copiedServersDat = false;
        const serversDatSrc = node_path_1.default.join(src.dir, 'servers.dat');
        if (node_fs_1.default.existsSync(serversDatSrc)) {
            node_fs_1.default.copyFileSync(serversDatSrc, node_path_1.default.join(newInst.dir, 'servers.dat'));
            copiedServersDat = true;
        }
        // Honest audit of every Java mod JAR in the source instance
        const installed = this.mcCore.getInstalledContent(src.id);
        const nameByFile = new Map(installed.map((i) => [i.fileName.replace(/\.disabled$/i, ''), i.name]));
        const modsDir = node_path_1.default.join(src.dir, 'mods');
        const items = [];
        let builtinCount = 0;
        let incompatibleCount = 0;
        if (node_fs_1.default.existsSync(modsDir)) {
            for (const fname of node_fs_1.default.readdirSync(modsDir).sort()) {
                if (!/\.jar(\.disabled)?$/i.test(fname))
                    continue;
                const base = fname.replace(/\.disabled$/i, '');
                const displayName = nameByFile.get(base) || base.replace(/\.jar$/i, '');
                const eq = BUILTIN_EQUIVALENTS.find((r) => r.match.test(base) || r.match.test(displayName));
                if (eq) {
                    builtinCount++;
                    items.push({ fileName: fname, name: displayName, status: 'builtin', note: eq.note });
                }
                else {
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
        const reportPath = node_path_1.default.join(newInst.dir, 'rust-migration-report.json');
        const result = {
            instance: newInst,
            copiedWorlds,
            copiedResourcePacks,
            copiedShaderPacks,
            copiedServersDat,
            items,
            summary: { builtinCount, incompatibleCount },
        };
        node_fs_1.default.writeFileSync(reportPath, JSON.stringify(result, null, 2), 'utf-8');
        // Auto-download the selected Rust client binary right away
        try {
            const updated = await this.mcCore.installRustClient(newInst.id);
            result.instance = updated;
        }
        catch {
            // Keep the migrated instance created; clicking Play will retry download
        }
        return result;
    }
}
exports.RustMigrator = RustMigrator;
