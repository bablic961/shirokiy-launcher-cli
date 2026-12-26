"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.CrashDoctor = void 0;
exports.extractJarMetadata = extractJarMetadata;
const node_fs_1 = __importDefault(require("node:fs"));
const node_path_1 = __importDefault(require("node:path"));
const node_os_1 = __importDefault(require("node:os"));
const node_crypto_1 = __importDefault(require("node:crypto"));
const adm_zip_1 = __importDefault(require("adm-zip"));
const IGNORED_DEP_IDS = new Set([
    'minecraft',
    'java',
    'fabricloader',
    'fabric-loader',
    'quilt_loader',
    'forge',
    'neoforge',
    'fmlcore',
    'lowcodefml',
    'mclanguage',
    'javafml',
    'kotlinforforge',
    'fabric-api-base',
]);
const GENERIC_PACKAGE_PREFIXES = new Set([
    'com.google',
    'com.mojang',
    'org.apache',
    'org.slf4j',
    'org.objectweb',
    'io.netty',
    'it.unimi',
    'net.minecraft',
    'net.fabricmc',
    'net.neoforged',
    'net.minecraftforge',
    'org.spongepowered',
    'cpw.mods',
    'javax.',
    'java.',
    'kotlin.',
    'kotlinx.',
    'org.jetbrains',
    'org.lwjgl',
    'sun.',
    'META-INF',
]);
function makeActionId() {
    return `act-${node_crypto_1.default.randomBytes(4).toString('hex')}`;
}
function parseTomlModsMetadata(raw) {
    const modIds = [];
    const requiredDeps = [];
    let displayName = '';
    let version = '';
    const modSectionMatches = [...raw.matchAll(/\[\[mods\]\]([\s\S]*?)(?=\[\[|$)/g)];
    for (const m of modSectionMatches) {
        const block = m[1];
        const idMatch = block.match(/^\s*modId\s*=\s*"([^"]+)"/m);
        if (idMatch)
            modIds.push(idMatch[1].trim().toLowerCase());
        if (!displayName) {
            const nameMatch = block.match(/^\s*displayName\s*=\s*"([^"]+)"/m);
            if (nameMatch)
                displayName = nameMatch[1].trim();
        }
        if (!version) {
            const verMatch = block.match(/^\s*version\s*=\s*"([^"]+)"/m);
            if (verMatch && !verMatch[1].includes('${'))
                version = verMatch[1].trim();
        }
    }
    const depBlocks = [...raw.matchAll(/\[\[dependencies\.[^\]]+\]\]([\s\S]*?)(?=\[\[|$)/g)];
    for (const d of depBlocks) {
        const block = d[1];
        const depIdMatch = block.match(/^\s*modId\s*=\s*"([^"]+)"/m);
        if (!depIdMatch)
            continue;
        const mandatory = /mandatory\s*=\s*true/i.test(block) || /type\s*=\s*"required"/i.test(block);
        const sideClient = /side\s*=\s*"SERVER"/i.test(block);
        if (mandatory && !sideClient) {
            requiredDeps.push(depIdMatch[1].trim().toLowerCase());
        }
    }
    return { modIds, displayName, version, requiredDeps };
}
function extractJarMetadata(filePath) {
    const fileName = node_path_1.default.basename(filePath);
    const enabled = !fileName.toLowerCase().endsWith('.disabled') && !fileName.toLowerCase().endsWith('.bisect');
    const fallbackName = fileName.replace(/\.jar(\.(disabled|bisect))?$/i, '');
    const info = {
        fileName,
        enabled,
        corrupted: false,
        modIds: [],
        displayName: fallbackName,
        version: '',
        loaderType: 'unknown',
        mixinConfigs: [],
        requiredDeps: [],
        packageRoots: [],
    };
    let zip;
    try {
        const stat = node_fs_1.default.statSync(filePath);
        if (stat.size < 64) {
            info.corrupted = true;
            return info;
        }
        zip = new adm_zip_1.default(filePath);
    }
    catch {
        info.corrupted = true;
        return info;
    }
    try {
        const entries = zip.getEntries();
        const pkgSet = new Set();
        for (const entry of entries) {
            const name = entry.entryName.replace(/\\/g, '/');
            if (name.endsWith('mixins.json') || name.endsWith('.mixins.json')) {
                info.mixinConfigs.push(node_path_1.default.basename(name).toLowerCase());
            }
            if (name.endsWith('.class') && !name.startsWith('META-INF/')) {
                const parts = name.split('/');
                if (parts.length >= 3) {
                    const pkg2 = `${parts[0]}.${parts[1]}`;
                    const pkg3 = parts.length >= 4 ? `${parts[0]}.${parts[1]}.${parts[2]}` : pkg2;
                    if (!GENERIC_PACKAGE_PREFIXES.has(pkg2) && !pkg2.startsWith('java.') && !pkg2.startsWith('net.minecraft')) {
                        pkgSet.add(pkg3);
                    }
                }
            }
        }
        info.packageRoots = Array.from(pkgSet).slice(0, 12);
        const fabricEntry = zip.getEntry('fabric.mod.json');
        const quiltEntry = zip.getEntry('quilt.mod.json');
        const neoToml = zip.getEntry('META-INF/neoforge.mods.toml');
        const forgeToml = zip.getEntry('META-INF/mods.toml');
        if (neoToml) {
            info.loaderType = 'neoforge';
            const parsed = parseTomlModsMetadata(neoToml.getData().toString('utf-8'));
            info.modIds.push(...parsed.modIds);
            if (parsed.displayName)
                info.displayName = parsed.displayName;
            if (parsed.version)
                info.version = parsed.version;
            info.requiredDeps.push(...parsed.requiredDeps);
        }
        else if (forgeToml) {
            info.loaderType = 'forge';
            const parsed = parseTomlModsMetadata(forgeToml.getData().toString('utf-8'));
            info.modIds.push(...parsed.modIds);
            if (parsed.displayName)
                info.displayName = parsed.displayName;
            if (parsed.version)
                info.version = parsed.version;
            info.requiredDeps.push(...parsed.requiredDeps);
        }
        else if (fabricEntry) {
            info.loaderType = 'fabric';
            const data = JSON.parse(fabricEntry.getData().toString('utf-8'));
            if (data.id)
                info.modIds.push(data.id.toLowerCase());
            if (data.name)
                info.displayName = data.name;
            if (data.version)
                info.version = data.version;
            if (data.depends) {
                for (const depId of Object.keys(data.depends)) {
                    info.requiredDeps.push(depId.toLowerCase());
                }
            }
            if (Array.isArray(data.mixins)) {
                for (const mx of data.mixins) {
                    const cfg = typeof mx === 'string' ? mx : mx?.config;
                    if (cfg)
                        info.mixinConfigs.push(node_path_1.default.basename(cfg).toLowerCase());
                }
            }
        }
        else if (quiltEntry) {
            info.loaderType = 'quilt';
            const data = JSON.parse(quiltEntry.getData().toString('utf-8'));
            if (data.quilt_loader?.id)
                info.modIds.push(data.quilt_loader.id.toLowerCase());
            if (data.quilt_loader?.metadata?.name)
                info.displayName = data.quilt_loader.metadata.name;
            if (data.quilt_loader?.version)
                info.version = data.quilt_loader.version;
        }
        // Parse embedded mixin configs from manifest / jar-in-jar metadata
        const manifestEntry = zip.getEntry('META-INF/MANIFEST.MF');
        if (manifestEntry) {
            const mf = manifestEntry.getData().toString('utf-8');
            const mxMatch = mf.match(/MixinConfigs:\s*([^\r\n]+)/i);
            if (mxMatch) {
                for (const cfg of mxMatch[1].split(',')) {
                    const clean = cfg.trim().toLowerCase();
                    if (clean)
                        info.mixinConfigs.push(node_path_1.default.basename(clean));
                }
            }
        }
        // Capture embedded jar-in-jar Fabric/NeoForge modIds so bundled libs don't cause false positives
        for (const entry of entries) {
            if (/^META-INF\/jars\/.*\.jar$/i.test(entry.entryName)) {
                try {
                    const inner = new adm_zip_1.default(entry.getData());
                    const innerFab = inner.getEntry('fabric.mod.json');
                    if (innerFab) {
                        const j = JSON.parse(innerFab.getData().toString('utf-8'));
                        if (j.id)
                            info.modIds.push(j.id.toLowerCase());
                    }
                    const innerNeo = inner.getEntry('META-INF/neoforge.mods.toml') || inner.getEntry('META-INF/mods.toml');
                    if (innerNeo) {
                        const p = parseTomlModsMetadata(innerNeo.getData().toString('utf-8'));
                        info.modIds.push(...p.modIds);
                    }
                }
                catch {
                    // Ignore malformed nested library jar
                }
            }
        }
        info.modIds = Array.from(new Set(info.modIds));
        info.mixinConfigs = Array.from(new Set(info.mixinConfigs));
        info.requiredDeps = Array.from(new Set(info.requiredDeps));
    }
    catch {
        // Non-fatal metadata parsing error
    }
    return info;
}
function javaMajorFromClassVersion(classVersion) {
    if (classVersion <= 52)
        return 8;
    if (classVersion <= 61)
        return 17;
    if (classVersion <= 65)
        return 21;
    return 25;
}
class CrashDoctor {
    mcCore;
    catalog;
    javaManager;
    constructor(mcCore, catalog, javaManager) {
        this.mcCore = mcCore;
        this.catalog = catalog;
        this.javaManager = javaManager;
    }
    scanModJars(instanceDir) {
        const modsDir = node_path_1.default.join(instanceDir, 'mods');
        if (!node_fs_1.default.existsSync(modsDir))
            return [];
        const results = [];
        for (const entry of node_fs_1.default.readdirSync(modsDir)) {
            if (!/\.jar(\.(disabled|bisect))?$/i.test(entry))
                continue;
            const full = node_path_1.default.join(modsDir, entry);
            if (!node_fs_1.default.statSync(full).isFile())
                continue;
            results.push(extractJarMetadata(full));
        }
        return results;
    }
    async runHealthCheck(instanceId) {
        const inst = this.mcCore.getInstance(instanceId);
        if (!inst)
            throw new Error('Сборка не найдена');
        const jars = this.scanModJars(inst.dir);
        const activeJars = jars.filter((j) => j.enabled);
        const issues = [];
        // 1. Corrupted JAR archives
        for (const jar of activeJars) {
            if (jar.corrupted) {
                issues.push({
                    id: `corrupt:${jar.fileName}`,
                    severity: 'error',
                    title: `Повреждённый архив: ${jar.fileName}`,
                    detail: 'Файл не открывается как корректный ZIP/JAR (возможно, оборвалась загрузка).',
                    action: {
                        id: makeActionId(),
                        type: 'remove_mod',
                        label: `Удалить ${jar.fileName}`,
                        description: 'Удалить битый файл из папки mods',
                        payload: { fileName: jar.fileName },
                    },
                });
            }
        }
        // Check if Sinytra Connector or Forgified Fabric API is present (allows Fabric mods on NeoForge/Forge)
        const allPresentIds = new Set();
        const idOwners = new Map();
        for (const jar of activeJars) {
            if (jar.corrupted)
                continue;
            for (const id of jar.modIds) {
                allPresentIds.add(id);
            }
            // Track primary modId (first declared) for duplicate detection
            const primary = jar.modIds[0];
            if (primary && !IGNORED_DEP_IDS.has(primary)) {
                const list = idOwners.get(primary) || [];
                list.push(jar);
                idOwners.set(primary, list);
            }
        }
        const hasConnector = allPresentIds.has('connector') ||
            allPresentIds.has('sinytra_connector') ||
            activeJars.some((j) => j.fileName.toLowerCase().includes('connector'));
        // 2. Duplicate mod IDs
        for (const [modId, owners] of idOwners.entries()) {
            if (owners.length > 1) {
                const dupe = owners[owners.length - 1];
                issues.push({
                    id: `dupe:${modId}`,
                    severity: 'error',
                    title: `Дубликат мода «${modId}»`,
                    detail: `Найден в ${owners.length} файлах: ${owners.map((o) => o.fileName).join(', ')}. Это почти всегда вызывает краш при старте.`,
                    action: {
                        id: makeActionId(),
                        type: 'disable_mod',
                        label: `Отключить дубликат`,
                        description: `Отключить ${dupe.fileName}`,
                        payload: { fileName: dupe.fileName },
                    },
                });
            }
        }
        // 3. Loader compatibility (respecting Sinytra Connector on NeoForge/Forge)
        for (const jar of activeJars) {
            if (jar.corrupted || jar.loaderType === 'unknown')
                continue;
            let mismatch = false;
            if (inst.loader === 'fabric' && (jar.loaderType === 'forge' || jar.loaderType === 'neoforge')) {
                mismatch = true;
            }
            else if (inst.loader === 'neoforge' && jar.loaderType === 'fabric' && !hasConnector) {
                mismatch = true;
            }
            else if (inst.loader === 'forge' && jar.loaderType === 'fabric' && !hasConnector) {
                mismatch = true;
            }
            if (mismatch) {
                issues.push({
                    id: `loader:${jar.fileName}`,
                    severity: 'error',
                    title: `Несовместимый загрузчик: ${jar.displayName}`,
                    detail: `Файл «${jar.fileName}» собран под ${jar.loaderType.toUpperCase()}, а сборка использует ${inst.loader.toUpperCase()}.`,
                    action: {
                        id: makeActionId(),
                        type: 'disable_mod',
                        label: `Отключить ${jar.displayName}`,
                        description: `Переименовать ${jar.fileName} в .disabled`,
                        payload: { fileName: jar.fileName },
                    },
                });
            }
        }
        // 4. Missing required dependencies declared in jar metadata
        const reportedMissing = new Set();
        for (const jar of activeJars) {
            if (jar.corrupted)
                continue;
            for (const depId of jar.requiredDeps) {
                if (IGNORED_DEP_IDS.has(depId) || depId.startsWith('fabric-') || depId.startsWith('neoforge'))
                    continue;
                if (allPresentIds.has(depId))
                    continue;
                if (reportedMissing.has(depId))
                    continue;
                // Skip pseudo-match if filename clearly contains the depId
                if (activeJars.some((j) => j.fileName.toLowerCase().includes(depId.replace(/_/g, ''))))
                    continue;
                reportedMissing.add(depId);
                issues.push({
                    id: `dep:${depId}`,
                    severity: 'warn',
                    title: `Возможная нехватка зависимости: ${depId}`,
                    detail: `Мод «${jar.displayName}» (${jar.fileName}) указывает обязательную зависимость «${depId}».`,
                    action: {
                        id: makeActionId(),
                        type: 'install_mod_by_query',
                        label: `Найти и установить ${depId}`,
                        description: `Поиск ${depId} на Modrinth под ${inst.mcVersion}`,
                        payload: { modQuery: depId.replace(/_/g, ' ') },
                    },
                });
            }
        }
        // 5. Low RAM check
        if (activeJars.length >= 10 && inst.ramMb < 3072) {
            const targetRam = Math.min(4096, Math.floor((node_os_1.default.totalmem() / (1024 * 1024)) * 0.5 / 512) * 512);
            issues.push({
                id: 'ram:low',
                severity: 'warn',
                title: `Мало памяти для ${activeJars.length} модов`,
                detail: `Выделено ${(inst.ramMb / 1024).toFixed(1)} ГБ RAM — возможны фризы или OutOfMemoryError.`,
                action: {
                    id: makeActionId(),
                    type: 'increase_ram',
                    label: `Поднять до ${(targetRam / 1024).toFixed(1)} ГБ`,
                    description: 'Обновить объём памяти для этой сборки',
                    payload: { ramMb: Math.max(3072, targetRam) },
                },
            });
        }
        return {
            ok: issues.filter((i) => i.severity === 'error').length === 0,
            scannedMods: activeJars.length,
            issues,
            scannedAt: new Date().toISOString(),
        };
    }
    collectDiagnosticText(instanceId) {
        const inst = this.mcCore.getInstance(instanceId);
        const liveLogs = this.mcCore.getInstanceLogs(instanceId).map((l) => l.line);
        let sourceFile;
        const chunks = [];
        if (inst) {
            // Check latest crash report on disk
            const crashDir = node_path_1.default.join(inst.dir, 'crash-reports');
            if (node_fs_1.default.existsSync(crashDir)) {
                const files = node_fs_1.default
                    .readdirSync(crashDir)
                    .filter((f) => f.endsWith('.txt'))
                    .map((f) => ({
                    name: f,
                    full: node_path_1.default.join(crashDir, f),
                    mtime: node_fs_1.default.statSync(node_path_1.default.join(crashDir, f)).mtimeMs,
                }))
                    .sort((a, b) => b.mtime - a.mtime);
                if (files[0]) {
                    sourceFile = files[0].name;
                    chunks.push(node_fs_1.default.readFileSync(files[0].full, 'utf-8').slice(0, 20_000));
                }
            }
            if (liveLogs.length > 0) {
                chunks.push(liveLogs.slice(-300).join('\n'));
            }
            else {
                const latestLog = node_path_1.default.join(inst.dir, 'logs', 'latest.log');
                if (node_fs_1.default.existsSync(latestLog)) {
                    if (!sourceFile)
                        sourceFile = 'logs/latest.log';
                    const raw = node_fs_1.default.readFileSync(latestLog, 'utf-8');
                    chunks.push(raw.split(/\r?\n/).slice(-300).join('\n'));
                }
            }
        }
        else if (liveLogs.length > 0) {
            chunks.push(liveLogs.slice(-300).join('\n'));
        }
        const text = chunks.join('\n');
        return { text, lines: text.split(/\r?\n/).filter((l) => l.length > 0), sourceFile };
    }
    findCulpritJars(text, jars) {
        const scores = new Map();
        const lowerText = text.toLowerCase();
        for (const jar of jars) {
            if (!jar.enabled || jar.corrupted)
                continue;
            let score = 0;
            // Exact mixin config match (strongest signal!)
            for (const mx of jar.mixinConfigs) {
                if (mx.length >= 6 && lowerText.includes(mx)) {
                    score += 50;
                }
            }
            // Direct mod ID mentions in loader/crash sections
            for (const id of jar.modIds) {
                if (id.length < 4 || IGNORED_DEP_IDS.has(id))
                    continue;
                const re = new RegExp(`(?:from mod|mod id|mod:|mod\\s+['"]?|\\()\\s*${id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:['"\\s,):]|$)`, 'i');
                if (re.test(text)) {
                    score += 25;
                }
            }
            // Java class package roots in stack traces
            for (const pkg of jar.packageRoots) {
                if (pkg.length >= 10 && text.includes(`at ${pkg}.`)) {
                    score += 18;
                }
                else if (pkg.length >= 10 && lowerText.includes(pkg.toLowerCase())) {
                    score += 8;
                }
            }
            // Exact jar filename mentioned in crash report
            if (lowerText.includes(jar.fileName.toLowerCase())) {
                score += 40;
            }
            if (score > 0) {
                scores.set(jar.fileName, score);
            }
        }
        return jars
            .filter((j) => scores.has(j.fileName))
            .sort((a, b) => (scores.get(b.fileName) || 0) - (scores.get(a.fileName) || 0))
            .slice(0, 3);
    }
    async diagnoseCrash(instanceId) {
        const inst = this.mcCore.getInstance(instanceId);
        const { text, lines, sourceFile } = this.collectDiagnosticText(instanceId);
        const jars = inst ? this.scanModJars(inst.dir) : [];
        const activeModCount = jars.filter((j) => j.enabled).length;
        const actions = [];
        if (!text.trim()) {
            return {
                summary: 'Нет логов или краш-репортов для анализа',
                cause: 'Буфер консоли и папка crash-reports пусты.',
                severity: 'low',
                suggestions: ['Запустите сборку, чтобы собрать диагностический лог.'],
                matchedLines: [],
                culpritFiles: [],
                actions: [],
            };
        }
        const culprits = this.findCulpritJars(text, jars);
        const culpritFiles = culprits.map((c) => c.fileName);
        const addBisectOption = () => {
            if (inst && activeModCount >= 4) {
                actions.push({
                    id: makeActionId(),
                    type: 'start_bisect',
                    label: `Запустить Auto-Bisect (~${Math.ceil(Math.log2(activeModCount))} шагов)`,
                    description: 'Автоматический бинарный поиск конфликтного мода без нейросетей и затрат ОЗУ',
                });
            }
        };
        const addDisableActions = () => {
            for (const c of culprits.slice(0, 2)) {
                actions.push({
                    id: makeActionId(),
                    type: 'disable_mod',
                    label: `Отключить ${c.displayName}`,
                    description: `Переименовать ${c.fileName} в .disabled`,
                    payload: { fileName: c.fileName },
                });
            }
        };
        // 1. OutOfMemoryError
        if (/OutOfMemoryError|Java heap space/i.test(text)) {
            const totalMb = Math.floor(node_os_1.default.totalmem() / (1024 * 1024));
            const curRam = inst?.ramMb || 4096;
            const nextRam = Math.min(totalMb - 2048, Math.max(curRam + 2048, 6144));
            const roundedRam = Math.max(4096, Math.floor(nextRam / 512) * 512);
            actions.push({
                id: makeActionId(),
                type: 'increase_ram',
                label: `Увеличить RAM до ${(roundedRam / 1024).toFixed(1)} ГБ`,
                description: `Поднять лимит памяти JVM (-Xmx) с ${(curRam / 1024).toFixed(1)} ГБ`,
                payload: { ramMb: roundedRam },
            });
            return {
                summary: 'Нехватка оперативной памяти (OutOfMemoryError)',
                cause: 'Minecraft или моды превысили лимит кучи JVM (-Xmx).',
                severity: 'high',
                suggestions: [
                    `Увеличьте выделенную память до ${(roundedRam / 1024).toFixed(1)} ГБ кнопкой ниже.`,
                    'Установите FerriteCore и ModernFix для снижения потребления ОЗУ.',
                ],
                matchedLines: lines.filter((l) => /OutOfMemoryError|heap space/i.test(l)).slice(-6),
                culpritFiles,
                sourceFile,
                actions,
            };
        }
        // 2. UnsupportedClassVersionError
        const classVerMatch = text.match(/class file version\s+(\d+)/i);
        if (/UnsupportedClassVersionError|compiled by a more recent version of the Java Runtime/i.test(text)) {
            const neededMajor = classVerMatch ? javaMajorFromClassVersion(parseInt(classVerMatch[1], 10)) : 21;
            actions.push({
                id: makeActionId(),
                type: 'install_java',
                label: `Установить и выбрать Java ${neededMajor}`,
                description: `Скачать проверенную Eclipse Temurin Java ${neededMajor} и привязать к сборке`,
                payload: { javaMajor: neededMajor },
            });
            return {
                summary: `Требуется более новая версия Java (${neededMajor})`,
                cause: classVerMatch
                    ? `Обнаружен байткод class file version ${classVerMatch[1]}, который требует Java ${neededMajor}+.`
                    : 'Версия Java сборки старше требуемой для одного из модов или клиента.',
                severity: 'high',
                suggestions: [
                    `Нажмите кнопку ниже, чтобы автоматически установить Java ${neededMajor} и переключить сборку.`,
                ],
                matchedLines: lines.filter((l) => /UnsupportedClassVersionError|class file version/i.test(l)).slice(-6),
                culpritFiles,
                sourceFile,
                actions,
            };
        }
        // 3. Missing required mod / dependency
        const missingDepPatterns = [
            /requires\s+(?:mod\s+)?['"]?([a-z0-9_-]{3,40})['"]?/i,
            /Mod\s+'[^']+'\s+requires\s+'([a-z0-9_-]{3,40})'/i,
            /Missing mandatory dependencies?:\s*([a-z0-9_,\s-]+)/i,
        ];
        let missingModName = null;
        for (const pat of missingDepPatterns) {
            const m = text.match(pat);
            if (m) {
                const candidate = m[1].split(',')[0].trim();
                if (!IGNORED_DEP_IDS.has(candidate.toLowerCase())) {
                    missingModName = candidate;
                    break;
                }
            }
        }
        if (/ModResolutionException|Incompatible mods found|Missing mandatory dependencies/i.test(text) || missingModName) {
            actions.push({
                id: makeActionId(),
                type: 'resolve_deps',
                label: 'Автодокачать все зависимости',
                description: 'Сканировать все JAR в сборке через Modrinth API и докачать библиотеки',
            });
            if (missingModName) {
                actions.push({
                    id: makeActionId(),
                    type: 'install_mod_by_query',
                    label: `Установить «${missingModName}»`,
                    description: `Поиск и установка «${missingModName}» под версию сборки`,
                    payload: { modQuery: missingModName.replace(/_/g, ' ') },
                });
            }
            addDisableActions();
            return {
                summary: missingModName
                    ? `Отсутствует обязательный мод/библиотека: ${missingModName}`
                    : 'Конфликт версий или нехватка зависимостей модов',
                cause: culprits.length > 0
                    ? `Вероятный источник проблемы: ${culprits.map((c) => `${c.displayName} (${c.fileName})`).join(', ')}.`
                    : 'Загрузчик не смог удовлетворить зависимости между установленными модами.',
                severity: 'high',
                suggestions: [
                    'Нажмите «Автодокачать все зависимости» — лаунчер найдёт недостающие библиотеки по хэшам.',
                    missingModName
                        ? `Или сразу установите «${missingModName}» кнопкой ниже.`
                        : 'Проверьте выделенные строки лога ниже.',
                ],
                matchedLines: lines
                    .filter((l) => /ModResolutionException|requires|Incompatible|Missing mandatory/i.test(l))
                    .slice(-8),
                culpritFiles,
                sourceFile,
                actions,
            };
        }
        // 4. Mixin Apply / Transformer Error (bytecode forensics shines here!)
        if (/MixinApplyError|MixinTransformerError|InjectionError|InvalidInjectionException/i.test(text)) {
            addDisableActions();
            addBisectOption();
            return {
                summary: culprits.length > 0
                    ? `Конфликт Mixin в моде «${culprits[0].displayName}»`
                    : 'Ошибка патча Mixin между модами',
                cause: culprits.length > 0
                    ? `Сигнатура Mixin / стек вызовов совпала с файлом: ${culprits.map((c) => c.fileName).join(', ')}.`
                    : 'Два мода изменяют один и тот же метод Minecraft или устарела версия мода.',
                severity: 'high',
                suggestions: [
                    culprits.length > 0
                        ? `Отключите подозреваемый мод «${culprits[0].displayName}» в 1 клик ниже и проверьте запуск.`
                        : 'Запустите Auto-Bisect — лаунчер сам найдёт конфликтный мод бинарным поиском.',
                ],
                matchedLines: lines
                    .filter((l) => /MixinApplyError|MixinTransformerError|InjectionError|from mod|mixins\.json/i.test(l))
                    .slice(-8),
                culpritFiles,
                sourceFile,
                actions,
            };
        }
        // 5. Graphics / OpenGL / GLFW
        if (/GLFW error|Pixel format not accelerated|EXCEPTION_ACCESS_VIOLATION|nvoglv64|atio6axx/i.test(text)) {
            addDisableActions();
            return {
                summary: 'Сбой графического драйвера или OpenGL',
                cause: 'Аварийное завершение в нативном графическом драйвере или рендере.',
                severity: 'high',
                suggestions: [
                    'Обновите драйвер видеокарты (NVIDIA / AMD / Intel).',
                    'Отключите шейдеры или временно отключите моды рендеринга (Sodium / Iris / Embeddium / Oculus).',
                ],
                matchedLines: lines.filter((l) => /GLFW|OpenGL|EXCEPTION_ACCESS_VIOLATION|nvoglv|atio6axx/i.test(l)).slice(-8),
                culpritFiles,
                sourceFile,
                actions,
            };
        }
        // 6. Generic exception with forensic jar match
        const errorLines = lines.filter((l) => /\b(ERROR|FATAL)\b|Exception|Caused by:/i.test(l)).slice(-8);
        if (errorLines.length > 0 || culprits.length > 0) {
            addDisableActions();
            addBisectOption();
            return {
                summary: culprits.length > 0
                    ? `Вероятный виновник краша: ${culprits[0].displayName}`
                    : 'Обнаружены ошибки в логе запуска',
                cause: culprits.length > 0
                    ? `Стек вызовов указывает на пакеты/классы из: ${culprits.map((c) => c.fileName).join(', ')}.`
                    : 'Игра завершилась с ошибками, которые не попали в известные шаблоны.',
                severity: 'medium',
                suggestions: [
                    culprits.length > 0
                        ? `Попробуйте отключить ${culprits[0].fileName} кнопкой ниже.`
                        : 'Используйте Auto-Bisect для точного поиска проблемного мода за несколько перезапусков.',
                ],
                matchedLines: errorLines,
                culpritFiles,
                sourceFile,
                actions,
            };
        }
        return {
            summary: 'Критических ошибок не найдено',
            cause: 'В логах нет следов аварийного завершения.',
            severity: 'low',
            suggestions: ['При возникновении краша повторите анализ.'],
            matchedLines: [],
            culpritFiles: [],
            sourceFile,
            actions: [],
        };
    }
    async applyRepairAction(instanceId, action) {
        const inst = this.mcCore.getInstance(instanceId);
        if (!inst)
            throw new Error('Сборка не найдена');
        const modsDir = node_path_1.default.join(inst.dir, 'mods');
        if (action.type === 'disable_mod' && action.payload?.fileName) {
            const target = action.payload.fileName;
            const src = node_path_1.default.join(modsDir, target);
            if (node_fs_1.default.existsSync(src) && !target.endsWith('.disabled')) {
                const nextName = `${target}.disabled`;
                node_fs_1.default.renameSync(src, node_path_1.default.join(modsDir, nextName));
                const items = this.mcCore.getInstalledContent(instanceId);
                const rec = items.find((i) => i.fileName === target);
                if (rec) {
                    rec.fileName = nextName;
                    rec.enabled = false;
                    this.mcCore.saveInstalledContent(instanceId, items);
                }
                return { ok: true, message: `Мод «${target}» отключён.` };
            }
            return { ok: false, message: `Файл ${target} уже отключён или не найден.` };
        }
        if (action.type === 'remove_mod' && action.payload?.fileName) {
            const target = action.payload.fileName;
            node_fs_1.default.rmSync(node_path_1.default.join(modsDir, target), { force: true });
            const items = this.mcCore.getInstalledContent(instanceId).filter((i) => i.fileName !== target);
            this.mcCore.saveInstalledContent(instanceId, items);
            return { ok: true, message: `Удалён повреждённый файл «${target}».` };
        }
        if (action.type === 'resolve_deps') {
            const res = await this.catalog.resolveMissingDependencies(instanceId);
            if (res.dependenciesInstalled > 0) {
                return {
                    ok: true,
                    message: `Докачаны зависимости (${res.dependenciesInstalled}): ${res.dependencyNames.join(', ')}.`,
                };
            }
            return { ok: true, message: 'Все доступные зависимости Modrinth уже установлены.' };
        }
        if (action.type === 'install_mod_by_query' && action.payload?.modQuery) {
            const search = await this.catalog.searchModrinth({
                query: action.payload.modQuery,
                source: 'modrinth',
                type: 'mod',
                mcVersion: inst.mcVersion,
                loader: inst.loader !== 'vanilla' ? inst.loader : undefined,
                limit: 5,
            });
            if (search.items.length === 0) {
                return {
                    ok: false,
                    message: `Мод «${action.payload.modQuery}» не найден на Modrinth для ${inst.mcVersion} (${inst.loader}).`,
                };
            }
            const res = await this.catalog.installCatalogItem(instanceId, search.items[0]);
            const depNote = res.dependencyNames.length > 0 ? ` (+ ${res.dependencyNames.join(', ')})` : '';
            return {
                ok: true,
                message: `Установлен «${search.items[0].title}»${depNote}.`,
            };
        }
        if (action.type === 'increase_ram' && action.payload?.ramMb) {
            const maxSafe = Math.max(2048, Math.floor((node_os_1.default.totalmem() / (1024 * 1024)) * 0.85 / 512) * 512);
            const nextRam = Math.min(maxSafe, Math.max(2048, action.payload.ramMb));
            this.mcCore.updateInstance(instanceId, { ramMb: nextRam });
            return { ok: true, message: `Память сборки увеличена до ${(nextRam / 1024).toFixed(1)} ГБ.` };
        }
        if (action.type === 'install_java' && action.payload?.javaMajor) {
            const info = await this.javaManager.installPortableJava(action.payload.javaMajor);
            this.mcCore.updateInstance(instanceId, { javaPath: info.path });
            return {
                ok: true,
                message: `Установлена Java ${info.version} (${info.vendor}) и привязана к сборке.`,
            };
        }
        return { ok: false, message: 'Действие выполняется через интерфейс Auto-Bisect.' };
    }
    // ================= Automated Binary-Search Mod Conflict Bisector =================
    bisectFilePath(instanceDir) {
        return node_path_1.default.join(instanceDir, '.shirokiy-bisect.json');
    }
    readBisectState(instanceDir) {
        const p = this.bisectFilePath(instanceDir);
        if (!node_fs_1.default.existsSync(p))
            return null;
        try {
            return JSON.parse(node_fs_1.default.readFileSync(p, 'utf-8'));
        }
        catch {
            return null;
        }
    }
    writeBisectState(instanceDir, state) {
        node_fs_1.default.writeFileSync(this.bisectFilePath(instanceDir), JSON.stringify(state, null, 2), 'utf-8');
    }
    toPublicBisect(s) {
        return {
            instanceId: s.instanceId,
            status: s.status,
            step: s.step,
            estimatedTotalSteps: s.estimatedTotalSteps,
            totalInitialMods: s.totalInitialMods,
            suspects: s.suspects,
            activeHalf: s.activeHalf,
            shelvedHalf: s.shelvedHalf,
            culprit: s.culprit,
            message: s.message,
        };
    }
    applyActiveSetOnDisk(modsDir, allOriginal, enabledSet) {
        for (const baseName of allOriginal) {
            const activePath = node_path_1.default.join(modsDir, baseName);
            const bisectPath = node_path_1.default.join(modsDir, `${baseName}.bisect`);
            const shouldEnable = enabledSet.has(baseName);
            if (shouldEnable) {
                if (!node_fs_1.default.existsSync(activePath) && node_fs_1.default.existsSync(bisectPath)) {
                    node_fs_1.default.renameSync(bisectPath, activePath);
                }
            }
            else {
                if (node_fs_1.default.existsSync(activePath) && !node_fs_1.default.existsSync(bisectPath)) {
                    node_fs_1.default.renameSync(activePath, bisectPath);
                }
            }
        }
    }
    getBisectSession(instanceId) {
        const inst = this.mcCore.getInstance(instanceId);
        if (!inst)
            return null;
        const state = this.readBisectState(inst.dir);
        return state ? this.toPublicBisect(state) : null;
    }
    startBisect(instanceId) {
        const inst = this.mcCore.getInstance(instanceId);
        if (!inst)
            throw new Error('Сборка не найдена');
        const modsDir = node_path_1.default.join(inst.dir, 'mods');
        if (!node_fs_1.default.existsSync(modsDir))
            throw new Error('Папка mods пуста.');
        const existing = this.readBisectState(inst.dir);
        if (existing && existing.status === 'active') {
            return this.toPublicBisect(existing);
        }
        const enabledJars = node_fs_1.default
            .readdirSync(modsDir)
            .filter((f) => f.toLowerCase().endsWith('.jar'))
            .sort();
        if (enabledJars.length < 2) {
            throw new Error('Для Auto-Bisect нужно минимум 2 активных мода в сборке.');
        }
        const mid = Math.ceil(enabledJars.length / 2);
        const activeHalf = enabledJars.slice(0, mid);
        const shelvedHalf = enabledJars.slice(mid);
        const est = Math.max(1, Math.ceil(Math.log2(enabledJars.length)));
        this.applyActiveSetOnDisk(modsDir, enabledJars, new Set(activeHalf));
        const state = {
            instanceId,
            status: 'active',
            step: 1,
            estimatedTotalSteps: est,
            totalInitialMods: enabledJars.length,
            originalEnabled: enabledJars,
            suspects: enabledJars,
            activeHalf,
            shelvedHalf,
            message: `Шаг 1/${est}: включены ${activeHalf.length} из ${enabledJars.length} модов. Запустите игру и отметьте результат.`,
        };
        this.writeBisectState(inst.dir, state);
        return this.toPublicBisect(state);
    }
    stepBisect(instanceId, crashed) {
        const inst = this.mcCore.getInstance(instanceId);
        if (!inst)
            throw new Error('Сборка не найдена');
        const state = this.readBisectState(inst.dir);
        if (!state || state.status !== 'active') {
            throw new Error('Активная сессия Auto-Bisect не найдена.');
        }
        const modsDir = node_path_1.default.join(inst.dir, 'mods');
        const nextSuspects = crashed ? state.activeHalf : state.shelvedHalf;
        if (nextSuspects.length <= 1) {
            const culprit = nextSuspects[0] || state.suspects[0];
            // Restore all innocent mods back to active before user confirms disabling culprit
            this.applyActiveSetOnDisk(modsDir, state.originalEnabled, new Set(state.originalEnabled));
            const foundState = {
                ...state,
                status: 'found',
                suspects: culprit ? [culprit] : [],
                activeHalf: culprit ? [culprit] : [],
                shelvedHalf: [],
                culprit,
                message: culprit
                    ? `Найден виновный мод: ${culprit}! Все остальные ${state.originalEnabled.length - 1} модов уже возвращены на место.`
                    : 'Поиск завершён, но виновник не определён.',
            };
            this.writeBisectState(inst.dir, foundState);
            return this.toPublicBisect(foundState);
        }
        const mid = Math.ceil(nextSuspects.length / 2);
        const activeHalf = nextSuspects.slice(0, mid);
        const shelvedHalf = nextSuspects.slice(mid);
        this.applyActiveSetOnDisk(modsDir, state.originalEnabled, new Set(activeHalf));
        const nextState = {
            ...state,
            step: state.step + 1,
            suspects: nextSuspects,
            activeHalf,
            shelvedHalf,
            message: `Шаг ${state.step + 1}/${state.estimatedTotalSteps}: осталось подозреваемых — ${nextSuspects.length}. Сейчас тестируются ${activeHalf.length} модов.`,
        };
        this.writeBisectState(inst.dir, nextState);
        return this.toPublicBisect(nextState);
    }
    finishBisectDisableCulprit(instanceId) {
        const inst = this.mcCore.getInstance(instanceId);
        if (!inst)
            throw new Error('Сборка не найдена');
        const state = this.readBisectState(inst.dir);
        if (!state || !state.culprit) {
            throw new Error('Виновный мод не найден.');
        }
        const modsDir = node_path_1.default.join(inst.dir, 'mods');
        // Ensure all original mods are restored first
        this.applyActiveSetOnDisk(modsDir, state.originalEnabled, new Set(state.originalEnabled));
        const culprit = state.culprit;
        const culpritPath = node_path_1.default.join(modsDir, culprit);
        const disabledName = `${culprit}.disabled`;
        if (node_fs_1.default.existsSync(culpritPath)) {
            node_fs_1.default.renameSync(culpritPath, node_path_1.default.join(modsDir, disabledName));
        }
        const items = this.mcCore.getInstalledContent(instanceId);
        const rec = items.find((i) => i.fileName === culprit);
        if (rec) {
            rec.fileName = disabledName;
            rec.enabled = false;
            this.mcCore.saveInstalledContent(instanceId, items);
        }
        node_fs_1.default.rmSync(this.bisectFilePath(inst.dir), { force: true });
        return { message: `Готово! Мод «${culprit}» отключён, остальные ${state.originalEnabled.length - 1} модов активны.` };
    }
    cancelBisect(instanceId) {
        const inst = this.mcCore.getInstance(instanceId);
        if (!inst)
            throw new Error('Сборка не найдена');
        const state = this.readBisectState(inst.dir);
        if (state) {
            const modsDir = node_path_1.default.join(inst.dir, 'mods');
            this.applyActiveSetOnDisk(modsDir, state.originalEnabled, new Set(state.originalEnabled));
            node_fs_1.default.rmSync(this.bisectFilePath(inst.dir), { force: true });
        }
        return { message: 'Auto-Bisect отменён. Все моды возвращены в исходное состояние.' };
    }
}
exports.CrashDoctor = CrashDoctor;
