"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const node_readline_1 = __importDefault(require("node:readline"));
const node_path_1 = __importDefault(require("node:path"));
const node_fs_1 = __importDefault(require("node:fs"));
const store_1 = require("../main/store");
const downloader_1 = require("../main/downloader");
const javaManager_1 = require("../main/javaManager");
const authManager_1 = require("../main/authManager");
const minecraftCore_1 = require("../main/minecraftCore");
const catalogService_1 = require("../main/catalogService");
const crashDoctor_1 = require("../main/crashDoctor");
const timeMachine_1 = require("../main/timeMachine");
const skinServer_1 = require("../main/skinServer");
const coopManager_1 = require("../main/coopManager");
const rustMigrator_1 = require("../main/rustMigrator");
const recommendationEngine_1 = require("../main/recommendationEngine");
const cloudSync_1 = require("../main/cloudSync");
const hardwareOptimizer_1 = require("../main/hardwareOptimizer");
const aiAdvisor_1 = require("../main/aiAdvisor");
const floppy3d_1 = require("./floppy3d");
const telemetry_1 = require("./features/telemetry");
const jvmTuner_1 = require("./features/jvmTuner");
const dnaDiff_1 = require("./features/dnaDiff");
const serverRadar_1 = require("./features/serverRadar");
const modUpdater_1 = require("./features/modUpdater");
const worldInspector_1 = require("./features/worldInspector");
const presetEngine_1 = require("./features/presetEngine");
const packRecipe_1 = require("./features/packRecipe");
const diskDoctor_1 = require("./features/diskDoctor");
const tui_1 = require("./tui");
const ui_1 = require("./ui");
// Clean ANSI palette (graphite + emerald, zero clutter)
const c = {
    reset: '\x1b[0m',
    bold: '\x1b[1m',
    dim: '\x1b[2m',
    green: '\x1b[38;2;27;217;106m',
    cyan: '\x1b[38;2;91;156;246m',
    yellow: '\x1b[38;2;229;169;59m',
    red: '\x1b[38;2;239;83;80m',
    gray: '\x1b[90m',
    white: '\x1b[97m',
};
const SLASH_COMMANDS = [
    '/help', '/ls', '/instances', '/play', '/3d', '/create', '/import',
    '/search', '/install', '/deps', '/health', '/doctor', '/bisect',
    '/snapshot', '/snapshots', '/rollback', '/java', '/account',
    '/rust', '/migrate', '/coop', '/sync',
    '/monitor', '/tune', '/diff', '/ping', '/radar', '/updates',
    '/worlds', '/presets', '/sharepack', '/fromrecipe', '/cleanup',
    '/hw', '/optimize', '/shaders', '/ai', '/aipack', '/stats',
    '/exit', '/quit',
];
const earlyArg = (process.argv[2] || '').toLowerCase();
if (earlyArg === '-v' || earlyArg === '--version' || earlyArg === 'version') {
    console.log(`Shirokiy Launcher CLI v${getCliVersion()}`);
    process.exit(0);
}
if (earlyArg === '-h' || earlyArg === '--help' || earlyArg === 'help') {
    printHelp();
    process.exit(0);
}
let suppressGameLogs = false;
const store = new store_1.LauncherStore();
const downloader = new downloader_1.DownloadManager((p) => {
    (0, ui_1.renderDownloadProgress)(p);
});
const javaManager = new javaManager_1.JavaManager(store, downloader);
const authManager = new authManager_1.AuthManager(store, downloader);
const skinServer = new skinServer_1.SkinServer(store);
const mcCore = new minecraftCore_1.MinecraftCore(store, downloader, javaManager, authManager, (entry) => {
    if (suppressGameLogs)
        return;
    const col = entry.level === 'FATAL' || entry.level === 'ERROR'
        ? c.red
        : entry.level === 'WARN'
            ? c.yellow
            : entry.level === 'DEBUG'
                ? c.gray
                : c.dim;
    console.log(`${c.gray}[${entry.timestamp}]${c.reset} ${col}${entry.line}${c.reset}`);
}, (instanceId, code) => {
    if (suppressGameLogs)
        return;
    console.log(`\n${code === 0 ? c.green : c.red}Игра (${instanceId}) завершилась с кодом ${code ?? 'unknown'}.${c.reset}`);
}, skinServer);
const catalog = new catalogService_1.CatalogService(store, downloader, mcCore);
const doctor = new crashDoctor_1.CrashDoctor(mcCore, catalog, javaManager);
const timeMachine = new timeMachine_1.TimeMachine(mcCore);
const coop = new coopManager_1.CoopManager(store, mcCore, authManager, (st) => {
    if (st.message)
        console.log(`${c.cyan}[Co-op]${c.reset} ${st.message}`);
});
const rustMigrator = new rustMigrator_1.RustMigrator(mcCore);
const recs = new recommendationEngine_1.RecommendationEngine(store, mcCore, catalog);
const cloudSync = new cloudSync_1.CloudSyncManager(store, mcCore);
function resolveInstance(ref) {
    const list = mcCore.getInstances();
    if (!ref) {
        if (list[0])
            return list[0];
        throw new Error('Сборок пока нет. Используйте /create или /import.');
    }
    const idx = parseInt(ref, 10);
    if (Number.isFinite(idx) && String(idx) === ref.trim() && idx >= 1 && idx <= list.length) {
        return list[idx - 1];
    }
    const low = ref.toLowerCase();
    const found = list.find((i) => i.id.toLowerCase() === low) ||
        list.find((i) => i.name.toLowerCase() === low) ||
        list.find((i) => i.name.toLowerCase().includes(low));
    if (!found)
        throw new Error(`Сборка «${ref}» не найдена. Введите /ls для списка.`);
    return found;
}
function getCliVersion() {
    try {
        const pkgPath = node_path_1.default.resolve(__dirname, '..', '..', 'package.json');
        if (node_fs_1.default.existsSync(pkgPath)) {
            const pkg = JSON.parse(node_fs_1.default.readFileSync(pkgPath, 'utf-8'));
            if (pkg.version)
                return pkg.version;
        }
    }
    catch {
        // Fallback below
    }
    return '1.0.0';
}
function printBanner() {
    const acc = authManager.getActiveAccount();
    const count = mcCore.getInstances().length;
    console.log('');
    console.log(`${c.green}╭────────────────────────────────────────────────────────╮${c.reset}`);
    console.log(`${c.green}│${c.reset}  ${c.bold}${c.white}SHIROKIY LAUNCHER CLI${c.reset} ${c.dim}v${getCliVersion()}${c.reset}                        ${c.green}│${c.reset}`);
    console.log(`${c.green}│${c.reset}  ${c.dim}Аккаунт:${c.reset} ${c.white}${acc.username}${c.reset} ${c.dim}(${acc.type}) · Сборок: ${count}${c.reset}`);
    console.log(`${c.green}│${c.reset}  ${c.dim}Папка:${c.reset}   ${c.gray}${store.getSettings().dataDir}${c.reset}`);
    console.log(`${c.green}│${c.reset}  ${c.dim}Введите ${c.white}/help${c.dim} для списка команд или ${c.white}/ls${c.dim} для сборок${c.reset}`);
    console.log(`${c.green}╰────────────────────────────────────────────────────────╯${c.reset}`);
    console.log('');
}
function printHelp() {
    const rows = [
        ['shirokiy-mc', 'Интерактивное меню со стрелками (TUI)'],
        ['shirokiy-mc --repl', 'Текстовый режим слэш-команд'],
        ['shirokiy-mc --version', 'Показать версию CLI'],
        ['/ls, /instances', 'Список всех сборок (Java, Rust, Bedrock)'],
        ['/play <#|имя>', 'Запустить сборку (Rust/Java/ассеты скачаются сами)'],
        ['/create <имя> <версия> <loader>', 'Создать сборку (fabric|neoforge|forge|quilt|vanilla|rust|bedrock)'],
        ['/import <путь.zip|.mrpack>', 'Импорт Prism/MultiMC, Modrinth или CurseForge'],
        ['/search <запрос> [тип]', 'Поиск на Modrinth (mod|modpack|shader|resourcepack)'],
        ['/install <#|имя> <slug|запрос>', 'Установить мод + все обязательные зависимости'],
        ['/deps <#|имя>', 'Проверить и докачать недостающие зависимости'],
        ['/health <#|имя>', 'Auto-Heal сканирование JAR/Mixin/загрузчика'],
        ['/doctor <#|имя>', 'Разбор последнего краш-репорта и виновного JAR'],
        ['/snapshot <#|имя> [название]', 'Time Machine: создать снимок сборки'],
        ['/snapshots <#|имя>', 'Список снимков сборки'],
        ['/rollback <#|имя> <snapId>', 'Откатить сборку к снимку'],
        ['/java [install 8|17|21|25]', 'Список или установка Portable Temurin JRE'],
        ['/account [offline <ник>]', 'Аккаунты и быстрый оффлайн-вход'],
        ['/rust', 'Последние релизы Horizon и Pomme (Rust)'],
        ['/migrate <#|имя> [horizon|pomme]', 'Перенос миров/ресурсов и аудит модов Java → Rust'],
        ['/coop join <код> <#|имя>', 'Подключиться к комнате SHIROKIY-XXXX'],
        ['shirokiy-mc 3d', 'Интерактивный 3D-режим с дискетами и ретро-ПК'],
        ['/monitor [#|имя]', 'Live Telemetry HUD (RAM, sparkline, логи, WARN/ERR)'],
        ['/tune <#|имя> [zgc|aikar|lowram]', 'Умный авто-тюнер JVM и ОЗУ под ваше железо'],
        ['/diff <A> <B>', 'DNA Diff: сравнить две сборки и конфиги'],
        ['/ping <host[:port]>', 'Server Status Radar (MOTD, пинг, онлайн)'],
        ['/radar [#|имя]', 'Пинг всех серверов из servers.dat и LAN'],
        ['/updates <#|имя> [--apply]', 'Пакетное обновление модов через Modrinth API'],
        ['/worlds <#|имя>', 'NBT-инспектор миров (сид, режим, спавн, версия)'],
        ['/presets <#|имя> [fps|balanced|cinematic|pvp]', 'Пресеты графики options.txt'],
        ['/sharepack <#|имя>', 'Экспорт сборки в короткий код SHIROKIY-PACK-...'],
        ['/fromrecipe <SHIROKIY-PACK-...>', 'Импорт сборки из кода рецепта'],
        ['/cleanup [--apply]', 'Disk Doctor: аудит и очистка кэша/логов/дублей'],
        ['/sync <list|push|pull|share|recv>', 'Бесплатная облачная синхронизация миров (GitHub / P2P)'],
        ['/hw [--refresh]', 'Анализ видеокарты, VRAM, CPU, ОЗУ, монитора и уровня ПК'],
        ['/optimize [inst] [--shader] [--no-jvm]', 'Авто-настройка options.txt, JVM и шейдера под ПК'],
        ['/shaders [inst] [install <slug|auto>]', 'Идеальные шейдеры под вашу видеокарту (+ Iris/Oculus)'],
        ['/ai <вопрос...>', 'Бесплатный AI-советник модов и шейдеров (Modrinth)'],
        ['/aipack <имя> <версия> <loader> <описание>', 'AI-генератор готового модпака с авто-тюнингом'],
        ['/stats', 'Статистика запусков, времени в игре и крашей'],
        ['/exit', 'Выход'],
    ];
    console.log(`${c.bold}Команды Shirokiy Launcher CLI (${c.green}shirokiy-mc${c.reset}${c.bold}):${c.reset}`);
    for (const [cmd, desc] of rows) {
        console.log(`  ${c.green}${cmd.padEnd(34)}${c.reset} ${c.dim}${desc}${c.reset}`);
    }
}
function splitArgs(line) {
    const result = [];
    let cur = '';
    let quote = null;
    for (const ch of line.trim()) {
        if (quote) {
            if (ch === quote)
                quote = null;
            else
                cur += ch;
        }
        else if (ch === '"' || ch === "'") {
            quote = ch;
        }
        else if (/\s/.test(ch)) {
            if (cur) {
                result.push(cur);
                cur = '';
            }
        }
        else {
            cur += ch;
        }
    }
    if (cur)
        result.push(cur);
    return result;
}
async function handleCommand(raw) {
    const trimmed = raw.trim();
    if (!trimmed)
        return true;
    const parts = splitArgs(trimmed);
    const cmd = parts[0].toLowerCase().replace(/^\//, '');
    const args = parts.slice(1);
    try {
        if (cmd === 'exit' || cmd === 'quit') {
            return false;
        }
        if (cmd === 'help' || cmd === '?' || cmd === '-h' || cmd === '--help') {
            printHelp();
            return true;
        }
        if (cmd === 'version' || cmd === '-v' || cmd === '--version') {
            console.log(`Shirokiy Launcher CLI v${getCliVersion()}`);
            return true;
        }
        if (cmd === 'ls' || cmd === 'instances') {
            const list = mcCore.getInstances();
            if (list.length === 0) {
                console.log(`${c.dim}Сборок пока нет. Создайте через /create или импортируйте через /import.${c.reset}`);
                return true;
            }
            console.log(`${c.bold}Сборки (${list.length}):${c.reset}`);
            list.forEach((inst, i) => {
                const badge = inst.loader === 'rust'
                    ? `${c.yellow}RUST${c.reset}`
                    : inst.loader === 'bedrock'
                        ? `${c.cyan}BEDROCK${c.reset}`
                        : `${c.green}${inst.loader.toUpperCase()}${c.reset}`;
                const extra = inst.loader === 'rust'
                    ? inst.nativeExecutablePath
                        ? `${c.green}готов${c.reset}`
                        : `${c.yellow}скачается при запуске${c.reset}`
                    : `${inst.ramMb} МБ`;
                console.log(`  ${c.bold}[${i + 1}]${c.reset} ${c.white}${inst.name}${c.reset}  ${c.dim}${inst.mcVersion}${c.reset}  ${badge}  ${c.gray}(${extra})${c.reset}`);
            });
            return true;
        }
        if (cmd === 'rust') {
            const list = await mcCore.fetchRustClientReleases();
            for (const r of list) {
                console.log(`  ${c.green}•${c.reset} ${c.bold}${r.name}${c.reset} ${c.cyan}${r.tag}${c.reset} — ${c.dim}${r.description}${c.reset}`);
            }
            return true;
        }
        if (cmd === 'migrate') {
            const inst = resolveInstance(args[0] || '');
            const target = (args[1] || 'horizon').toLowerCase() === 'pomme' ? 'pomme' : 'horizon';
            console.log(`${c.cyan}→${c.reset} Перенос совместимых файлов и аудит модов из «${inst.name}» в ${target} (Rust)...`);
            const rep = await rustMigrator.migrateInstanceToRust(inst.id, target);
            console.log(`${c.green}✓${c.reset} Создана «${rep.instance.name}» (миров: ${rep.copiedWorlds}, ресурспаков: ${rep.copiedResourcePacks}, шейдеров: ${rep.copiedShaderPacks})`);
            console.log(`  Встроено в Rust / не нужно: ${c.green}${rep.summary.builtinCount}${c.reset} · Требуют JVM (остаются в Java): ${c.yellow}${rep.summary.incompatibleCount}${c.reset}`);
            return true;
        }
        if (cmd === 'create') {
            const name = args[0] || '';
            const mcVer = args[1] || '1.21.1';
            const loaderRaw = (args[2] || 'fabric').toLowerCase();
            if (loaderRaw === 'rust' || mcVer.toLowerCase() === 'horizon' || mcVer.toLowerCase() === 'pomme') {
                const isPomme = mcVer.toLowerCase() === 'pomme' || (args[2] || '').toLowerCase() === 'pomme';
                const rustId = isPomme ? 'pomme' : 'horizon';
                const inst = mcCore.createInstance({
                    name: name || (isPomme ? 'Pomme (Rust)' : 'Horizon (Rust)'),
                    mcVersion: 'Rust',
                    loader: 'rust',
                    rustClientId: rustId,
                    rustRepo: isPomme ? 'PommeMC/Client' : 'horizon-rust/horizon',
                });
                console.log(`${c.green}✓${c.reset} Создана Rust-сборка «${inst.name}». Скачиваю клиент...`);
                await mcCore.installRustClient(inst.id);
                return true;
            }
            const inst = mcCore.createInstance({
                name: name || `${loaderRaw.toUpperCase()} ${mcVer}`,
                mcVersion: mcVer,
                loader: loaderRaw,
            });
            console.log(`${c.green}✓${c.reset} Создана сборка «${inst.name}» (${inst.mcVersion} / ${inst.loader}).`);
            return true;
        }
        if (cmd === 'import') {
            const filePath = args.join(' ');
            if (!filePath || !node_fs_1.default.existsSync(filePath)) {
                throw new Error('Укажите существующий путь к .zip / .mrpack.');
            }
            const inst = await catalog.importModpackFile(node_path_1.default.resolve(filePath));
            const mods = mcCore.getInstalledContent(inst.id);
            console.log(`${c.green}✓${c.reset} Импортирована сборка «${inst.name}» (${inst.mcVersion} / ${inst.loader}, модов: ${mods.length}).`);
            return true;
        }
        if (cmd === 'play' || cmd === 'launch') {
            const inst = resolveInstance(args[0] || '');
            console.log(`${c.green}▶${c.reset} Запуск «${inst.name}» (${inst.mcVersion} / ${inst.loader})...`);
            const res = await mcCore.launchInstance(inst.id);
            console.log(`${c.green}✓${c.reset} Запущено (PID: ${res.pid}).`);
            return true;
        }
        if (cmd === 'search') {
            const q = args[0] || '';
            const type = (args[1] || 'mod');
            const res = await catalog.searchModrinth({ query: q, source: 'modrinth', type, limit: 8, sort: 'downloads' });
            for (const item of res.items) {
                console.log(`  ${c.green}${item.slug.padEnd(24)}${c.reset} ${c.white}${item.title}${c.reset} ${c.dim}(${item.downloads.toLocaleString('ru-RU')} dl)${c.reset}`);
            }
            return true;
        }
        if (cmd === 'install') {
            const inst = resolveInstance(args[0] || '');
            const query = args.slice(1).join(' ');
            if (!query)
                throw new Error('Укажите slug или название мода: /install 1 sodium');
            const search = await catalog.searchModrinth({
                query,
                source: 'modrinth',
                type: 'mod',
                mcVersion: inst.mcVersion,
                loader: inst.loader !== 'vanilla' && inst.loader !== 'rust' && inst.loader !== 'bedrock' ? inst.loader : undefined,
                limit: 1,
            });
            if (search.items.length === 0)
                throw new Error(`Мод «${query}» не найден под ${inst.mcVersion}.`);
            const res = await catalog.installCatalogItem(inst.id, search.items[0]);
            const depNote = res.dependencyNames.length > 0 ? ` (+ зависимости: ${res.dependencyNames.join(', ')})` : '';
            console.log(`${c.green}✓${c.reset} Установлен «${search.items[0].title}» в «${inst.name}»${depNote}`);
            return true;
        }
        if (cmd === 'deps') {
            const inst = resolveInstance(args[0] || '');
            const res = await catalog.resolveMissingDependencies(inst.id);
            console.log(res.dependenciesInstalled > 0
                ? `${c.green}✓${c.reset} Докачаны зависимости: ${res.dependencyNames.join(', ')}`
                : `${c.green}✓${c.reset} Все зависимости уже на месте.`);
            return true;
        }
        if (cmd === 'health') {
            const inst = resolveInstance(args[0] || '');
            const rep = await doctor.runHealthCheck(inst.id);
            console.log(`${c.bold}Auto-Heal (${inst.name}):${c.reset} проверено ${rep.scannedMods} модов.`);
            if (rep.issues.length === 0) {
                console.log(`  ${c.green}✓ Проблем не обнаружено.${c.reset}`);
            }
            else {
                for (const it of rep.issues) {
                    const badge = it.severity === 'error' ? `${c.red}ERR${c.reset}` : `${c.yellow}WARN${c.reset}`;
                    console.log(`  [${badge}] ${it.title} — ${c.dim}${it.detail}${c.reset}`);
                }
            }
            return true;
        }
        if (cmd === 'doctor') {
            const inst = resolveInstance(args[0] || '');
            const diag = await doctor.diagnoseCrash(inst.id);
            console.log(`${c.bold}${diag.summary}${c.reset}`);
            console.log(`  ${c.dim}${diag.cause}${c.reset}`);
            if (diag.culpritFiles.length > 0)
                console.log(`  ${c.red}Подозреваемые JAR:${c.reset} ${diag.culpritFiles.join(', ')}`);
            for (const s of diag.suggestions)
                console.log(`  ${c.green}→${c.reset} ${s}`);
            return true;
        }
        if (cmd === 'snapshot') {
            const inst = resolveInstance(args[0] || '');
            const label = args.slice(1).join(' ');
            const snap = timeMachine.createSnapshot(inst.id, label, false);
            console.log(`${c.green}✓${c.reset} Снимок «${snap.label}» (${snap.id}, ${(snap.sizeBytes / 1024).toFixed(0)} КБ)`);
            return true;
        }
        if (cmd === 'snapshots') {
            const inst = resolveInstance(args[0] || '');
            const list = timeMachine.listSnapshots(inst.id);
            if (list.length === 0)
                console.log(`${c.dim}Снимков пока нет.${c.reset}`);
            for (const s of list) {
                console.log(`  ${c.cyan}${s.id}${c.reset}  ${c.white}${s.label}${c.reset} ${c.dim}(${s.enabledModCount}/${s.modCount} мод., ${(s.sizeBytes / 1024).toFixed(0)} КБ)${c.reset}`);
            }
            return true;
        }
        if (cmd === 'rollback') {
            const inst = resolveInstance(args[0] || '');
            const snapId = args[1];
            if (!snapId)
                throw new Error('Укажите ID снимка: /rollback 1 snap-...');
            const res = timeMachine.restoreSnapshot(inst.id, snapId, false);
            console.log(`${c.green}✓${c.reset} ${res.message}`);
            return true;
        }
        if (cmd === 'java') {
            if (args[0] === 'install' && args[1]) {
                const major = parseInt(args[1], 10);
                const info = await javaManager.installPortableJava(major);
                console.log(`${c.green}✓${c.reset} Установлена Java ${info.version} (${info.path})`);
                return true;
            }
            const list = await javaManager.detectAll();
            if (list.length === 0)
                console.log(`${c.yellow}Java не найдена. Введите /java install 21${c.reset}`);
            for (const j of list) {
                console.log(`  ${c.green}Java ${j.major}${c.reset} (${j.version}) ${c.dim}${j.vendor} · ${j.path}${c.reset}`);
            }
            return true;
        }
        if (cmd === 'account') {
            if (args[0] === 'offline' && args[1]) {
                const acc = authManager.addOfflineAccount(args[1]);
                console.log(`${c.green}✓${c.reset} Активен оффлайн-аккаунт: ${acc.username} (${acc.uuid})`);
                return true;
            }
            for (const a of authManager.getAccounts()) {
                console.log(`  ${a.active ? c.green + '●' : c.gray + '○'}${c.reset} ${a.username} ${c.dim}(${a.type})${c.reset}`);
            }
            return true;
        }
        if (cmd === 'coop' && args[0] === 'join') {
            const code = args[1];
            const inst = resolveInstance(args[2] || '');
            const res = await coop.joinRoom({ inviteCode: code, instanceId: inst.id });
            console.log(`${c.green}✓${c.reset} ${res.status.message}`);
            return true;
        }
        if (cmd === 'sync') {
            const sub = (args[0] || 'list').toLowerCase();
            if (sub === 'list') {
                const list = await cloudSync.listGitHubWorlds();
                if (list.length === 0) {
                    console.log(`${c.dim}В облаке GitHub пока нет сохранённых миров.${c.reset}`);
                }
                for (const w of list) {
                    console.log(`  ${c.cyan}${w.tagName}${c.reset}  ${c.white}${w.worldName}${c.reset} ${c.dim}(${w.instanceName} · ${w.mcVersion} · ${(w.sizeBytes / 1024 / 1024).toFixed(2)} МБ)${c.reset}`);
                }
                return true;
            }
            if (sub === 'push') {
                const inst = resolveInstance(args[1] || '');
                const worldName = args.slice(2).join(' ');
                if (!worldName)
                    throw new Error('Укажите мир: /sync push <#|имя> <папка_мира>');
                const rec = await cloudSync.pushWorldToGitHub(inst.id, worldName);
                console.log(`${c.green}✓${c.reset} Мир «${rec.worldName}» загружен в приватный GitHub (${rec.tagName}, ${(rec.sizeBytes / 1024 / 1024).toFixed(2)} МБ).`);
                return true;
            }
            if (sub === 'pull') {
                const tag = args[1];
                const inst = resolveInstance(args[2] || '');
                if (!tag)
                    throw new Error('Укажите тег: /sync pull <world-тег> <#|имя>');
                const res = await cloudSync.pullWorldFromGitHub(tag, inst.id);
                console.log(`${c.green}✓${c.reset} Мир «${res.record.worldName}» восстановлен в ${res.worldDir}`);
                return true;
            }
            if (sub === 'share') {
                const inst = resolveInstance(args[1] || '');
                const worldName = args.slice(2).join(' ');
                if (!worldName)
                    throw new Error('Укажите мир: /sync share <#|имя> <папка_мира>');
                const share = await cloudSync.shareWorldP2P(inst.id, worldName);
                console.log(`${c.green}✓${c.reset} Код P2P-передачи мира «${share.worldName}»: ${c.bold}${share.syncCode}${c.reset} (${share.tunnelType}, ${(share.sizeBytes / 1024 / 1024).toFixed(2)} МБ)`);
                console.log(`${c.dim}Нажмите Enter, чтобы закрыть раздачу...${c.reset}`);
                await new Promise((resolve) => {
                    process.stdin.resume();
                    process.stdin.once('data', () => resolve());
                });
                share.stop();
                console.log(`${c.dim}Раздача остановлена.${c.reset}`);
                return true;
            }
            if (sub === 'recv') {
                const code = args[1];
                const inst = resolveInstance(args[2] || '');
                if (!code)
                    throw new Error('Укажите код: /sync recv <SHIROKIY-SYNC-...> <#|имя>');
                const res = await cloudSync.receiveWorldP2P(code, inst.id);
                console.log(`${c.green}✓${c.reset} Мир «${res.worldName}» получен по P2P и сохранён в ${res.worldDir}`);
                return true;
            }
            throw new Error('Использование: /sync <list|push|pull|share|recv>');
        }
        if (cmd === '3d' || cmd === 'floppy') {
            await (0, floppy3d_1.runFloppy3DDeck)({
                mcCore,
                catalog,
                recs,
                doctor,
                onLaunch: async (id) => {
                    await mcCore.launchInstance(id);
                },
            });
            return true;
        }
        if (cmd === 'monitor') {
            const target = args[0] ? resolveInstance(args[0]).id : undefined;
            if (process.stdin.isTTY && args[0] !== '--once') {
                await (0, telemetry_1.runTelemetryHud)(mcCore, doctor, target);
            }
            else {
                console.log((0, telemetry_1.printTelemetrySnapshot)(mcCore, target));
            }
            return true;
        }
        if (cmd === 'tune') {
            const inst = resolveInstance(args[0] || '');
            const hw = await (0, jvmTuner_1.inspectHostHardware)(javaManager);
            const mods = mcCore.getInstalledContent(inst.id).filter((m) => m.type === 'mod').length;
            const profiles = (0, jvmTuner_1.buildJvmProfiles)(inst, mods, hw);
            const chosenId = (args[1] || '').toLowerCase();
            if (chosenId === 'zgc' || chosenId === 'aikar' || chosenId === 'lowram') {
                const p = profiles.find((x) => x.id === chosenId);
                mcCore.updateInstance(inst.id, { ramMb: p.ramMb, jvmArgs: p.jvmArgs });
                console.log(`${c.green}✓${c.reset} Применён профиль ${p.name} для «${inst.name}» (${p.ramMb} МБ).`);
                return true;
            }
            console.log(`${c.bold}Железо:${c.reset} ${(hw.totalRamMb / 1024).toFixed(1)} ГБ ОЗУ · ${hw.cpuCores} ядер · max Java ${hw.maxJavaMajor}`);
            for (const p of profiles) {
                console.log(`  ${c.green}[${p.id}]${c.reset} ${c.white}${p.name}${c.reset} (${p.ramMb} МБ) — ${c.dim}${p.reason}${c.reset}`);
            }
            console.log(`${c.dim}Применить: /tune ${args[0] || 1} <zgc|aikar|lowram>${c.reset}`);
            return true;
        }
        if (cmd === 'diff') {
            const a = resolveInstance(args[0] || '');
            const b = resolveInstance(args[1] || '');
            const rep = (0, dnaDiff_1.diffInstances)(mcCore, a.id, b.id);
            console.log(`${c.bold}DNA Diff: «${rep.a.name}» ↔ «${rep.b.name}»${c.reset}`);
            console.log(`  MC: ${rep.sameMcVersion ? c.green : c.yellow}${rep.a.mcVersion} vs ${rep.b.mcVersion}${c.reset} · Loader: ${rep.sameLoader ? c.green : c.yellow}${rep.a.loader} vs ${rep.b.loader}${c.reset}`);
            console.log(`  Совпадает модов: ${c.green}${rep.identicalCount}${c.reset} · Только в A: ${c.cyan}${rep.onlyInA.length}${c.reset} · Только в B: ${c.yellow}${rep.onlyInB.length}${c.reset} · Разные версии: ${c.red}${rep.versionDiff.length}${c.reset}`);
            for (const m of rep.onlyInA.slice(0, 10))
                console.log(`    ${c.cyan}+A${c.reset} ${m.name} (${m.verA || ''})`);
            for (const m of rep.onlyInB.slice(0, 10))
                console.log(`    ${c.yellow}+B${c.reset} ${m.name} (${m.verB || ''})`);
            for (const m of rep.versionDiff.slice(0, 10))
                console.log(`    ${c.red}≠${c.reset}  ${m.name}: ${m.verA} vs ${m.verB}`);
            return true;
        }
        if (cmd === 'ping') {
            const addr = args[0];
            if (!addr)
                throw new Error('Укажите адрес: /ping mc.example.com[:25565]');
            const res = await (0, serverRadar_1.pingMinecraftServer)(addr);
            if (!res.online) {
                console.log(`${c.red}● OFFLINE${c.reset} ${addr} — ${res.error}`);
            }
            else {
                console.log(`${c.green}● ONLINE${c.reset} ${addr} · ${c.cyan}${res.latencyMs} мс${c.reset} · ${res.playersOnline ?? 0}/${res.playersMax ?? 0} · ${res.version || ''}`);
                if (res.motd)
                    console.log(`  ${c.dim}${res.motd}${c.reset}`);
            }
            return true;
        }
        if (cmd === 'radar') {
            const inst = resolveInstance(args[0] || '');
            const saved = (0, serverRadar_1.readServersDat)(inst.dir);
            const lan = coop.getLanWorlds();
            if (saved.length === 0 && lan.length === 0) {
                console.log(`${c.dim}В servers.dat нет сохранённых серверов и LAN-миров.${c.reset}`);
                return true;
            }
            for (const srv of saved) {
                const res = await (0, serverRadar_1.pingMinecraftServer)(srv.ip);
                console.log(res.online
                    ? `  ${c.green}●${c.reset} ${srv.name} (${srv.ip}) · ${c.cyan}${res.latencyMs} мс${c.reset} · ${res.playersOnline}/${res.playersMax}`
                    : `  ${c.red}○${c.reset} ${srv.name} (${srv.ip}) · ${c.dim}${res.error}${c.reset}`);
            }
            for (const w of lan) {
                console.log(`  ${c.cyan}LAN${c.reset} ${w.motd} (127.0.0.1:${w.port})`);
            }
            return true;
        }
        if (cmd === 'updates') {
            const inst = resolveInstance(args[0] || '');
            const apply = args.includes('--apply');
            const list = await (0, modUpdater_1.checkModUpdates)(mcCore, inst.id);
            if (list.length === 0) {
                console.log(`${c.green}✓${c.reset} Все моды в «${inst.name}» актуальны.`);
                return true;
            }
            console.log(`${c.bold}Доступно обновлений для «${inst.name}»: ${list.length}${c.reset}`);
            for (const u of list) {
                console.log(`  ${c.yellow}↑${c.reset} ${u.oldFileName} → ${c.green}${u.newFileName}${c.reset} (${u.newVersionNumber})`);
            }
            if (apply) {
                const res = await (0, modUpdater_1.applyModUpdates)(mcCore, timeMachine, downloader, inst.id, list);
                console.log(`${c.green}✓${c.reset} Обновлено ${res.updated} мод. (бэкап Time Machine: ${res.snapshotId}).`);
            }
            else {
                console.log(`${c.dim}Чтобы применить с авто-бэкапом: /updates ${args[0] || 1} --apply${c.reset}`);
            }
            return true;
        }
        if (cmd === 'worlds') {
            const inst = resolveInstance(args[0] || '');
            const worlds = (0, worldInspector_1.inspectInstanceWorlds)(mcCore, inst.id);
            if (worlds.length === 0) {
                console.log(`${c.dim}В сборке «${inst.name}» нет миров.${c.reset}`);
                return true;
            }
            for (const w of worlds) {
                console.log(`  ${c.green}◆${c.reset} ${c.white}${w.levelName}${c.reset} ${c.dim}(${w.gameMode}${w.hardcore ? ', Хардкор' : ''} · ${w.mcVersion} · ${(w.sizeBytes / 1024 / 1024).toFixed(1)} МБ)${c.reset}`);
                console.log(`    Сид: ${c.cyan}${w.seed}${c.reset} · Спавн: ${w.spawn}`);
            }
            return true;
        }
        if (cmd === 'presets') {
            const inst = resolveInstance(args[0] || '');
            const p = (args[1] || '').toLowerCase();
            if (!['fps', 'balanced', 'cinematic', 'pvp'].includes(p)) {
                console.log(`${c.dim}Использование: /presets <#|имя> <fps|balanced|cinematic|pvp>${c.reset}`);
                return true;
            }
            const applied = (0, presetEngine_1.applyGraphicsPreset)(inst.dir, p);
            console.log(`${c.green}✓${c.reset} Применён пресет «${applied.name}» к «${inst.name}».`);
            return true;
        }
        if (cmd === 'sharepack') {
            const inst = resolveInstance(args[0] || '');
            const { code, recipe } = (0, packRecipe_1.exportPackRecipe)(mcCore, inst.id);
            console.log(`${c.green}✓${c.reset} Рецепт «${recipe.name}» (${recipe.mods.length} элементов):`);
            console.log(code);
            return true;
        }
        if (cmd === 'fromrecipe') {
            const code = args[0];
            if (!code)
                throw new Error('Укажите код SHIROKIY-PACK-...');
            const res = await (0, packRecipe_1.importPackRecipe)(mcCore, catalog, code, args.slice(1).join(' ') || undefined);
            console.log(`${c.green}✓${c.reset} Создана «${res.instance.name}»: установлено ${res.installed}, пропущено ${res.skipped}.`);
            return true;
        }
        if (cmd === 'cleanup') {
            const apply = args.includes('--apply');
            const rep = await (0, diskDoctor_1.auditLauncherDisk)(store, mcCore);
            console.log(`${c.bold}Disk Doctor:${c.reset} можно безопасно освободить ${c.cyan}${(rep.totalReclaimableBytes / 1024 / 1024).toFixed(1)} МБ${c.reset}`);
            console.log(`  Кэш: ${(rep.cacheBytes / 1024 / 1024).toFixed(1)} МБ · Логи: ${(rep.logsBytes / 1024 / 1024).toFixed(1)} МБ · Краши: ${(rep.crashReportsBytes / 1024 / 1024).toFixed(1)} МБ · Дублей мод-групп: ${rep.duplicateModGroups.length}`);
            if (apply) {
                const res = (0, diskDoctor_1.cleanSafeGarbage)(store, mcCore);
                console.log(`${c.green}✓${c.reset} Освобождено ${(res.freedBytes / 1024 / 1024).toFixed(1)} МБ (миры и конфиги не затронуты).`);
            }
            else {
                console.log(`${c.dim}Для очистки кэша и логов: /cleanup --apply${c.reset}`);
            }
            return true;
        }
        if (cmd === 'hw') {
            const refresh = args.includes('--refresh');
            const hw = await (0, hardwareOptimizer_1.detectHardwareProfile)(refresh);
            const prov = await (0, aiAdvisor_1.detectLlmProvider)(store);
            console.log(`${c.bold}Профиль ПК (Shirokiy Hardware Profiler):${c.reset}`);
            console.log(`  GPU:      ${c.green}${hw.gpu.name}${c.reset} ${hw.gpu.vramMb > 0 ? `(${(hw.gpu.vramMb / 1024).toFixed(1)} ГБ VRAM · источник: ${hw.gpu.source})` : ''}`);
            console.log(`  CPU:      ${hw.cpuModel} (${hw.cpuCores} ядер / ${hw.cpuThreads} потоков)`);
            console.log(`  RAM:      ${(hw.ramTotalMb / 1024).toFixed(1)} ГБ (свободно ${(hw.ramFreeMb / 1024).toFixed(1)} ГБ)`);
            console.log(`  Монитор:  ${hw.displayWidth}×${hw.displayHeight} @ ${hw.displayRefreshHz} Гц`);
            console.log(`  Уровень:  ${c.cyan}${hw.tierLabel}${c.reset} · индекс ${c.bold}${hw.score}/100${c.reset}`);
            console.log(`  Графика:  ${hw.recommendedGraphicsSummary.renderDistance} чанков · симуляция ${hw.recommendedGraphicsSummary.simulationDistance} · ${hw.recommendedGraphicsSummary.graphicsMode} · ${hw.recommendedGraphicsSummary.maxFps} FPS`);
            console.log(`  JVM/RAM:  ${(hw.recommendedRamMb / 1024).toFixed(1)} ГБ · профиль ${hw.recommendedJvmProfile.toUpperCase()}`);
            console.log(`  Шейдеры:  ${hw.recommendedShaderSlugs.join(', ')}`);
            console.log(`  AI LLM:   ${prov.label}`);
            return true;
        }
        if (cmd === 'optimize') {
            const withShader = args.includes('--shader');
            const noJvm = args.includes('--no-jvm');
            const instRef = args.find((a) => !a.startsWith('--')) || '';
            const inst = resolveInstance(instRef);
            const res = await (0, hardwareOptimizer_1.autoOptimizeInstanceForHardware)(mcCore, catalog, javaManager, inst.id, {
                applyGraphics: true,
                applyJvm: !noJvm,
                installShaderSlug: withShader ? 'auto' : null,
                autoInstallShaderEngine: withShader,
            });
            console.log(`${c.green}✓${c.reset} ${res.summary}`);
            for (const w of res.warnings)
                console.log(`${c.yellow}!${c.reset} ${w}`);
            return true;
        }
        if (cmd === 'shaders') {
            const hw = await (0, hardwareOptimizer_1.detectHardwareProfile)();
            const installIdx = args.indexOf('install');
            if (installIdx !== -1) {
                const slug = args[installIdx + 1] || 'auto';
                const instRef = args[0] && args[0] !== 'install' ? args[0] : '';
                const inst = resolveInstance(instRef);
                const res = await (0, hardwareOptimizer_1.autoOptimizeInstanceForHardware)(mcCore, catalog, javaManager, inst.id, {
                    applyGraphics: false,
                    applyJvm: false,
                    installShaderSlug: slug,
                    autoInstallShaderEngine: true,
                });
                console.log(`${c.green}✓${c.reset} ${res.summary}`);
                for (const w of res.warnings)
                    console.log(`${c.yellow}!${c.reset} ${w}`);
                return true;
            }
            const instRef = args[0] || '';
            const inst = mcCore.getInstances().length > 0 ? resolveInstance(instRef) : undefined;
            const payload = await (0, hardwareOptimizer_1.recommendShadersForHardware)(mcCore, hw, inst?.id);
            console.log(`${c.bold}Идеальные шейдеры под ${hw.gpu.name} (${hw.tierLabel}):${c.reset}`);
            for (const sh of payload.shaders) {
                console.log(`  ${c.green}◆${c.reset} ${c.white}${sh.title}${c.reset} ${c.gray}(${sh.slug})${c.reset} · ${c.cyan}${sh.estimatedFps}${c.reset}${sh.alreadyInstalled ? ` ${c.green}[установлен]${c.reset}` : ''}`);
                console.log(`    ${c.dim}${sh.reason}${c.reset}`);
            }
            console.log(`${c.dim}Установка (+ авто Iris/Oculus): /shaders 1 install auto${c.reset}`);
            return true;
        }
        if (cmd === 'ai') {
            const q = args.join(' ').trim();
            if (!q) {
                console.log(`${c.dim}Использование: /ai <вопрос о модах, шейдерах или оптимизации>${c.reset}`);
                return true;
            }
            const res = await (0, aiAdvisor_1.askAdvisor)(store, mcCore, catalog, {
                prompt: q,
                mode: /шейдер|shader/i.test(q) ? 'shaders' : 'mods',
            });
            console.log(`${c.cyan}[${res.provider.label}]${c.reset}`);
            console.log(`${c.white}${res.answer}${c.reset}`);
            if (res.graphicsTips.length > 0) {
                console.log(`${c.bold}Советы по графике:${c.reset}`);
                for (const t of res.graphicsTips)
                    console.log(`  • ${t}`);
            }
            if (res.mods.length > 0) {
                console.log(`${c.bold}Проверенные моды на Modrinth:${c.reset}`);
                for (const m of res.mods) {
                    console.log(`  ${c.green}+${c.reset} ${c.white}${m.item.title}${c.reset} ${c.gray}(${m.item.slug})${c.reset} — ${m.reason}`);
                }
            }
            if (res.shaders.length > 0) {
                console.log(`${c.bold}Рекомендованные шейдеры:${c.reset}`);
                for (const sh of res.shaders.slice(0, 3)) {
                    console.log(`  ${c.yellow}✦${c.reset} ${sh.title} (${sh.slug}) · ${sh.estimatedFps}`);
                }
            }
            return true;
        }
        if (cmd === 'aipack') {
            if (args.length < 4) {
                console.log(`${c.dim}Использование: /aipack <имя> <версия> <fabric|neoforge|forge|quilt> <описание...>${c.reset}`);
                return true;
            }
            const [name, mcVersion, loaderRaw, ...rest] = args;
            const built = await (0, aiAdvisor_1.buildAiModpack)(store, mcCore, catalog, javaManager, {
                name,
                mcVersion,
                loader: loaderRaw.toLowerCase(),
                prompt: rest.join(' '),
                autoTuneHardware: true,
                includeShader: true,
            });
            console.log(`${c.green}✓${c.reset} Создана AI-сборка «${built.instance.name}»: ${built.installedMods.length} мод.${built.installedShader ? ` · шейдер ${built.installedShader}` : ''}.`);
            for (const w of built.warnings)
                console.log(`${c.yellow}!${c.reset} ${w}`);
            return true;
        }
        if (cmd === 'stats') {
            const st = store.getAnalyticsSummary();
            console.log(`${c.bold}Статистика Shirokiy Launcher:${c.reset}`);
            console.log(`  Сборок: ${st.totalInstances} · Модов: ${st.totalMods} · Запусков: ${st.totalLaunches}`);
            console.log(`  Время в игре: ${(st.totalPlaytimeSec / 3600).toFixed(2)} ч · Стабильность: ${c.green}${st.successRatePct}%${c.reset} (крашей: ${st.crashCount})`);
            console.log(`  Любимый загрузчик: ${st.favoriteLoader.toUpperCase()} · Топ-сборка: ${st.mostPlayedInstanceName || '—'}`);
            return true;
        }
        console.log(`${c.yellow}Неизвестная команда: ${trimmed}. Введите /help.${c.reset}`);
    }
    catch (err) {
        console.log(`${c.red}✗ ${err.message}${c.reset}`);
    }
    return true;
}
async function runRepl() {
    printBanner();
    await new Promise((resolve) => {
        const rl = node_readline_1.default.createInterface({
            input: process.stdin,
            output: process.stdout,
            prompt: `${c.green}shirokiy${c.reset}${c.dim}>${c.reset} `,
            completer: (line) => {
                const hits = SLASH_COMMANDS.filter((cmd) => cmd.startsWith(line.trim()));
                return [hits.length ? hits : SLASH_COMMANDS, line];
            },
        });
        rl.prompt();
        rl.on('line', async (line) => {
            rl.pause();
            const keepGoing = await handleCommand(line);
            if (!keepGoing) {
                rl.close();
                resolve();
                return;
            }
            rl.resume();
            rl.prompt();
        });
        rl.on('close', () => resolve());
    });
}
async function main() {
    const cliArgs = process.argv.slice(2);
    if (cliArgs.length > 0 && cliArgs[0] !== '--tui') {
        const first = cliArgs[0].toLowerCase();
        if (first === '-v' || first === '--version' || first === 'version') {
            console.log(`Shirokiy Launcher CLI v${getCliVersion()}`);
            return;
        }
        if (first === '-h' || first === '--help' || first === 'help') {
            printHelp();
            return;
        }
        if (first === '--repl') {
            await runRepl();
        }
        else {
            await handleCommand(cliArgs.join(' '));
        }
        coop.shutdown();
        skinServer.stop();
        process.exit(0);
    }
    if (process.stdin.isTTY) {
        await (0, tui_1.runTui)({
            store,
            javaManager,
            authManager,
            skinServer,
            mcCore,
            catalog,
            recs,
            doctor,
            timeMachine,
            coop,
            cloudSync,
            rustMigrator,
            onEnterRepl: runRepl,
            setSuppressGameLogs: (flag) => {
                suppressGameLogs = flag;
            },
        });
    }
    else {
        await runRepl();
    }
    coop.shutdown();
    skinServer.stop();
    process.exit(0);
}
void main();
