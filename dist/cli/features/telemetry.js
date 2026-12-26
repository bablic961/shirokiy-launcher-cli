"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.sparkline = sparkline;
exports.readProcessStats = readProcessStats;
exports.printTelemetrySnapshot = printTelemetrySnapshot;
exports.runTelemetryHud = runTelemetryHud;
const node_child_process_1 = require("node:child_process");
const ui_1 = require("../ui");
const SPARKS = ['▁', '▂', '▃', '▄', '▅', '▆', '▇', '█'];
function sparkline(samples) {
    if (samples.length === 0)
        return '—';
    const max = Math.max(...samples, 1);
    const min = Math.min(...samples);
    const span = Math.max(max - min, 1);
    return samples
        .map((v) => {
        const idx = Math.min(SPARKS.length - 1, Math.floor(((v - min) / span) * (SPARKS.length - 1)));
        return SPARKS[idx];
    })
        .join('');
}
function readProcessStats(pid) {
    if (!pid || pid <= 0)
        return null;
    try {
        if (process.platform === 'win32') {
            const out = (0, node_child_process_1.execFileSync)('tasklist', ['/FI', `PID eq ${pid}`, '/FO', 'CSV', '/NH'], {
                encoding: 'utf-8',
                timeout: 3000,
                windowsHide: true,
            }).trim();
            if (!out || /no tasks/i.test(out))
                return null;
            // Format: "node.exe","1234","Console","1","45,120 K"
            const cols = out.split('","').map((s) => s.replace(/^"|"$/g, ''));
            const memStr = cols[4] || '';
            const kb = parseInt(memStr.replace(/[^0-9]/g, ''), 10) || 0;
            return { pid, ramMb: Math.round(kb / 1024) };
        }
        const out = (0, node_child_process_1.execFileSync)('ps', ['-o', 'rss=,pcpu=', '-p', String(pid)], {
            encoding: 'utf-8',
            timeout: 3000,
        }).trim();
        if (!out)
            return null;
        const parts = out.split(/\s+/);
        const rssKb = parseInt(parts[0] || '0', 10) || 0;
        const cpu = parseFloat(parts[1] || '0');
        return { pid, ramMb: Math.round(rssKb / 1024), cpuPct: Number.isFinite(cpu) ? cpu : undefined };
    }
    catch {
        return null;
    }
}
function printTelemetrySnapshot(mcCore, targetInstanceId) {
    const procs = mcCore.getRunningProcessesInfo();
    const list = targetInstanceId ? procs.filter((p) => p.instanceId === targetInstanceId) : procs;
    if (list.length === 0) {
        const selfStats = readProcessStats(process.pid);
        return `${ui_1.c.dim}Активных процессов Minecraft сейчас нет. (Телеметрия CLI PID ${process.pid}: ${selfStats?.ramMb ?? '?'} МБ RAM)${ui_1.c.reset}`;
    }
    const lines = [];
    for (const p of list) {
        const inst = mcCore.getInstance(p.instanceId);
        const stats = readProcessStats(p.pid);
        const logs = mcCore.getInstanceLogs(p.instanceId);
        const warns = logs.filter((l) => l.level === 'WARN').length;
        const errs = logs.filter((l) => l.level === 'ERROR' || l.level === 'FATAL').length;
        const upSec = Math.round((Date.now() - p.startedAt) / 1000);
        const fpsMatch = [...logs].reverse().find((l) => /(\d+)\s*fps/i.test(l.line));
        lines.push(`  ${ui_1.c.green}●${ui_1.c.reset} ${ui_1.c.bold}${inst?.name || p.instanceId}${ui_1.c.reset} ${ui_1.c.dim}(PID ${p.pid} · ${upSec}с)${ui_1.c.reset} — ` +
            `RAM: ${ui_1.c.blue}${stats?.ramMb ?? '?'} МБ${ui_1.c.reset}` +
            (stats?.cpuPct !== undefined ? ` · CPU: ${stats.cpuPct.toFixed(1)}%` : '') +
            ` · WARN: ${ui_1.c.yellow}${warns}${ui_1.c.reset} · ERR: ${errs > 0 ? ui_1.c.red : ui_1.c.green}${errs}${ui_1.c.reset}` +
            (fpsMatch ? ` · ${ui_1.c.gray}${fpsMatch.line.slice(0, 32)}${ui_1.c.reset}` : ''));
    }
    return lines.join('\n');
}
async function runTelemetryHud(mcCore, doctor, targetInstanceId) {
    if (!process.stdin.isTTY) {
        console.log(printTelemetrySnapshot(mcCore, targetInstanceId));
        return;
    }
    const samplesByPid = new Map();
    const draw = () => {
        (0, ui_1.clearScreen)();
        (0, ui_1.renderHeader)('Live Telemetry HUD', ['Мониторинг RAM, логов, WARN/ERR · [K] Остановить · [D] Crash Doctor · [Q] Назад']);
        const procs = mcCore.getRunningProcessesInfo();
        const list = targetInstanceId ? procs.filter((p) => p.instanceId === targetInstanceId) : procs;
        if (list.length === 0) {
            const self = readProcessStats(process.pid);
            console.log(`\n  ${ui_1.c.dim}Нет запущенных экземпляров Minecraft.${ui_1.c.reset}`);
            console.log(`  ${ui_1.c.gray}Хост CLI (PID ${process.pid}): ${self?.ramMb ?? '?'} МБ RAM${ui_1.c.reset}\n`);
            return;
        }
        console.log('');
        for (const p of list) {
            const inst = mcCore.getInstance(p.instanceId);
            const stats = readProcessStats(p.pid);
            const hist = samplesByPid.get(p.pid) || [];
            if (stats) {
                hist.push(stats.ramMb);
                if (hist.length > 24)
                    hist.shift();
                samplesByPid.set(p.pid, hist);
            }
            const logs = mcCore.getInstanceLogs(p.instanceId);
            const warns = logs.filter((l) => l.level === 'WARN').length;
            const errs = logs.filter((l) => l.level === 'ERROR' || l.level === 'FATAL').length;
            const upSec = Math.round((Date.now() - p.startedAt) / 1000);
            console.log(`  ${ui_1.c.bold}${ui_1.c.white}${inst?.name || p.instanceId}${ui_1.c.reset} ${ui_1.c.dim}(PID ${p.pid} · аптайм ${upSec} сек.)${ui_1.c.reset}`);
            console.log(`    RAM: ${ui_1.c.blue}${stats?.ramMb ?? '?'} МБ${ui_1.c.reset}  ${ui_1.c.green}${sparkline(hist)}${ui_1.c.reset}`);
            console.log(`    Логи: ${logs.length} строк · WARN: ${ui_1.c.yellow}${warns}${ui_1.c.reset} · ERR/FATAL: ${errs > 0 ? ui_1.c.red : ui_1.c.green}${errs}${ui_1.c.reset}`);
            const lastErr = [...logs].reverse().find((l) => l.level === 'ERROR' || l.level === 'FATAL');
            if (lastErr)
                console.log(`    ${ui_1.c.red}↳ ${lastErr.line.slice(0, 76)}${ui_1.c.reset}`);
            console.log('');
        }
    };
    let running = true;
    let wantDoctor = null;
    await new Promise((resolve) => {
        const stdin = process.stdin;
        const wasRaw = stdin.isRaw;
        stdin.setRawMode(true);
        stdin.resume();
        const timer = setInterval(() => {
            if (running)
                draw();
        }, 1500);
        const onData = (buf) => {
            const ch = buf.toString('utf-8').toLowerCase();
            if (ch === 'q' || ch === '\x1b' || ch === '\x03') {
                running = false;
                clearInterval(timer);
                stdin.removeListener('data', onData);
                stdin.setRawMode(Boolean(wasRaw));
                resolve();
            }
            else if (ch === 'k') {
                const procs = mcCore.getRunningProcessesInfo();
                const first = targetInstanceId || procs[0]?.instanceId;
                if (first)
                    mcCore.killInstance(first);
            }
            else if (ch === 'd') {
                const procs = mcCore.getRunningProcessesInfo();
                wantDoctor = targetInstanceId || procs[0]?.instanceId || null;
                running = false;
                clearInterval(timer);
                stdin.removeListener('data', onData);
                stdin.setRawMode(Boolean(wasRaw));
                resolve();
            }
        };
        stdin.on('data', onData);
        draw();
    });
    if (wantDoctor) {
        (0, ui_1.clearScreen)();
        (0, ui_1.renderHeader)('Crash Doctor (Auto-Heal)', [wantDoctor]);
        const analysis = await doctor.diagnoseCrash(wantDoctor);
        console.log(`\n  ${ui_1.c.bold}${analysis.summary}${ui_1.c.reset}\n  ${ui_1.c.dim}${analysis.cause}${ui_1.c.reset}`);
        for (const s of analysis.suggestions)
            console.log(`  ${ui_1.c.green}•${ui_1.c.reset} ${s}`);
        await (0, ui_1.pauseScreen)();
    }
}
