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
    '/help', '/ls', '/instances', '/play', '/create', '/import',
    '/search', '/install', '/deps', '/health', '/doctor', '/bisect',
    '/snapshot', '/snapshots', '/rollback', '/java', '/account',
    '/account', '/rust', '/migrate', '/coop', '/exit', '/quit',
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
const store = new store_1.LauncherStore();
const downloader = new downloader_1.DownloadManager((p) => {
    (0, ui_1.renderDownloadProgress)(p);
});
const javaManager = new javaManager_1.JavaManager(store, downloader);
const authManager = new authManager_1.AuthManager(store, downloader);
const skinServer = new skinServer_1.SkinServer(store);
const mcCore = new minecraftCore_1.MinecraftCore(store, downloader, javaManager, authManager, (entry) => {
    const col = entry.level === 'FATAL' || entry.level === 'ERROR'
        ? c.red
        : entry.level === 'WARN'
            ? c.yellow
            : entry.level === 'DEBUG'
                ? c.gray
                : c.dim;
    console.log(`${c.gray}[${entry.timestamp}]${c.reset} ${col}${entry.line}${c.reset}`);
}, (instanceId, code) => {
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
            rustMigrator,
            onEnterRepl: runRepl,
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
