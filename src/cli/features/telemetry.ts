import { execFileSync } from 'node:child_process';
import { MinecraftCore } from '../../main/minecraftCore';
import { CrashDoctor } from '../../main/crashDoctor';
import { c, clearScreen, pauseScreen, renderHeader } from '../ui';

export interface ProcessStats {
  pid: number;
  ramMb: number;
  cpuPct?: number;
}

const SPARKS = ['▁', '▂', '▃', '▄', '▅', '▆', '▇', '█'];

export function sparkline(samples: number[]): string {
  if (samples.length === 0) return '—';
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

export function readProcessStats(pid: number): ProcessStats | null {
  if (!pid || pid <= 0) return null;
  try {
    if (process.platform === 'win32') {
      const out = execFileSync('tasklist', ['/FI', `PID eq ${pid}`, '/FO', 'CSV', '/NH'], {
        encoding: 'utf-8',
        timeout: 3000,
        windowsHide: true,
      }).trim();
      if (!out || /no tasks/i.test(out)) return null;
      // Format: "node.exe","1234","Console","1","45,120 K"
      const cols = out.split('","').map((s) => s.replace(/^"|"$/g, ''));
      const memStr = cols[4] || '';
      const kb = parseInt(memStr.replace(/[^0-9]/g, ''), 10) || 0;
      return { pid, ramMb: Math.round(kb / 1024) };
    }
    const out = execFileSync('ps', ['-o', 'rss=,pcpu=', '-p', String(pid)], {
      encoding: 'utf-8',
      timeout: 3000,
    }).trim();
    if (!out) return null;
    const parts = out.split(/\s+/);
    const rssKb = parseInt(parts[0] || '0', 10) || 0;
    const cpu = parseFloat(parts[1] || '0');
    return { pid, ramMb: Math.round(rssKb / 1024), cpuPct: Number.isFinite(cpu) ? cpu : undefined };
  } catch {
    return null;
  }
}

export function printTelemetrySnapshot(mcCore: MinecraftCore, targetInstanceId?: string): string {
  const procs = mcCore.getRunningProcessesInfo();
  const list = targetInstanceId ? procs.filter((p) => p.instanceId === targetInstanceId) : procs;
  if (list.length === 0) {
    const selfStats = readProcessStats(process.pid);
    return `${c.dim}Активных процессов Minecraft сейчас нет. (Телеметрия CLI PID ${process.pid}: ${selfStats?.ramMb ?? '?'} МБ RAM)${c.reset}`;
  }

  const lines: string[] = [];
  for (const p of list) {
    const inst = mcCore.getInstance(p.instanceId);
    const stats = readProcessStats(p.pid);
    const logs = mcCore.getInstanceLogs(p.instanceId);
    const warns = logs.filter((l) => l.level === 'WARN').length;
    const errs = logs.filter((l) => l.level === 'ERROR' || l.level === 'FATAL').length;
    const upSec = Math.round((Date.now() - p.startedAt) / 1000);
    const fpsMatch = [...logs].reverse().find((l) => /(\d+)\s*fps/i.test(l.line));
    lines.push(
      `  ${c.green}●${c.reset} ${c.bold}${inst?.name || p.instanceId}${c.reset} ${c.dim}(PID ${p.pid} · ${upSec}с)${c.reset} — ` +
      `RAM: ${c.blue}${stats?.ramMb ?? '?'} МБ${c.reset}` +
      (stats?.cpuPct !== undefined ? ` · CPU: ${stats.cpuPct.toFixed(1)}%` : '') +
      ` · WARN: ${c.yellow}${warns}${c.reset} · ERR: ${errs > 0 ? c.red : c.green}${errs}${c.reset}` +
      (fpsMatch ? ` · ${c.gray}${fpsMatch.line.slice(0, 32)}${c.reset}` : '')
    );
  }
  return lines.join('\n');
}

export async function runTelemetryHud(
  mcCore: MinecraftCore,
  doctor: CrashDoctor,
  targetInstanceId?: string
): Promise<void> {
  if (!process.stdin.isTTY) {
    console.log(printTelemetrySnapshot(mcCore, targetInstanceId));
    return;
  }

  const samplesByPid = new Map<number, number[]>();
  const draw = () => {
    clearScreen();
    renderHeader('Live Telemetry HUD', ['Мониторинг RAM, логов, WARN/ERR · [K] Остановить · [D] Crash Doctor · [Q] Назад']);
    const procs = mcCore.getRunningProcessesInfo();
    const list = targetInstanceId ? procs.filter((p) => p.instanceId === targetInstanceId) : procs;
    if (list.length === 0) {
      const self = readProcessStats(process.pid);
      console.log(`\n  ${c.dim}Нет запущенных экземпляров Minecraft.${c.reset}`);
      console.log(`  ${c.gray}Хост CLI (PID ${process.pid}): ${self?.ramMb ?? '?'} МБ RAM${c.reset}\n`);
      return;
    }
    console.log('');
    for (const p of list) {
      const inst = mcCore.getInstance(p.instanceId);
      const stats = readProcessStats(p.pid);
      const hist = samplesByPid.get(p.pid) || [];
      if (stats) {
        hist.push(stats.ramMb);
        if (hist.length > 24) hist.shift();
        samplesByPid.set(p.pid, hist);
      }
      const logs = mcCore.getInstanceLogs(p.instanceId);
      const warns = logs.filter((l) => l.level === 'WARN').length;
      const errs = logs.filter((l) => l.level === 'ERROR' || l.level === 'FATAL').length;
      const upSec = Math.round((Date.now() - p.startedAt) / 1000);
      console.log(`  ${c.bold}${c.white}${inst?.name || p.instanceId}${c.reset} ${c.dim}(PID ${p.pid} · аптайм ${upSec} сек.)${c.reset}`);
      console.log(`    RAM: ${c.blue}${stats?.ramMb ?? '?'} МБ${c.reset}  ${c.green}${sparkline(hist)}${c.reset}`);
      console.log(`    Логи: ${logs.length} строк · WARN: ${c.yellow}${warns}${c.reset} · ERR/FATAL: ${errs > 0 ? c.red : c.green}${errs}${c.reset}`);
      const lastErr = [...logs].reverse().find((l) => l.level === 'ERROR' || l.level === 'FATAL');
      if (lastErr) console.log(`    ${c.red}↳ ${lastErr.line.slice(0, 76)}${c.reset}`);
      console.log('');
    }
  };

  let running = true;
  let wantDoctor: string | null = null;
  await new Promise<void>((resolve) => {
    const stdin = process.stdin;
    const wasRaw = stdin.isRaw;
    stdin.setRawMode(true);
    stdin.resume();

    const timer = setInterval(() => {
      if (running) draw();
    }, 1500);

    const onData = (buf: Buffer) => {
      const ch = buf.toString('utf-8').toLowerCase();
      if (ch === 'q' || ch === '\x1b' || ch === '\x03') {
        running = false;
        clearInterval(timer);
        stdin.removeListener('data', onData);
        stdin.setRawMode(Boolean(wasRaw));
        resolve();
      } else if (ch === 'k') {
        const procs = mcCore.getRunningProcessesInfo();
        const first = targetInstanceId || procs[0]?.instanceId;
        if (first) mcCore.killInstance(first);
      } else if (ch === 'd') {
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
    clearScreen();
    renderHeader('Crash Doctor (Auto-Heal)', [wantDoctor]);
    const analysis = await doctor.diagnoseCrash(wantDoctor);
    console.log(`\n  ${c.bold}${analysis.summary}${c.reset}\n  ${c.dim}${analysis.cause}${c.reset}`);
    for (const s of analysis.suggestions) console.log(`  ${c.green}•${c.reset} ${s}`);
    await pauseScreen();
  }
}
