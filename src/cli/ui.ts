import readline from 'node:readline';
import { DownloadTaskProgress } from '../shared/types';

export const c = {
  reset: '\x1b[0m',
  bold: '\x1b[1m',
  dim: '\x1b[2m',
  inverse: '\x1b[7m',
  green: '\x1b[38;2;27;217;106m',
  greenBg: '\x1b[48;2;27;217;106m',
  darkText: '\x1b[38;2;6;20;12m',
  panelBg: '\x1b[48;2;28;31;39m',
  blue: '\x1b[38;2;91;156;246m',
  yellow: '\x1b[38;2;229;169;59m',
  red: '\x1b[38;2;239;83;80m',
  gray: '\x1b[38;2;124;130;145m',
  white: '\x1b[97m',
};

export interface MenuOption<T> {
  label: string;
  value: T;
  badge?: string;
  description?: string;
  separator?: boolean;
}

export function clearScreen(): void {
  if (process.stdout.isTTY) {
    process.stdout.write('\x1b[2J\x1b[H');
  }
}

export function enterAltScreen(): void {
  if (process.stdout.isTTY) {
    process.stdout.write('\x1b[?1049h\x1b[2J\x1b[H\x1b[?25l');
  }
}

export function leaveAltScreen(): void {
  if (process.stdout.isTTY) {
    process.stdout.write('\x1b[?1006l\x1b[?1002l\x1b[?1000l\x1b[?25h\x1b[?1049l');
  }
}

export function hideCursor(): void {
  if (process.stdout.isTTY) process.stdout.write('\x1b[?25l');
}

export function showCursor(): void {
  if (process.stdout.isTTY) process.stdout.write('\x1b[?25h');
}

function stripAnsi(s: string): string {
  return s.replace(/\x1b\[[0-9;]*[a-zA-Z]/g, '');
}

export function truncateVisible(s: string, maxCols: number): string {
  if (maxCols <= 0) return '';
  if (stripAnsi(s).length <= maxCols) return s;
  const limit = Math.max(1, maxCols - 1);
  let out = '';
  let vis = 0;
  let i = 0;
  let hadAnsi = false;
  while (i < s.length && vis < limit) {
    if (s[i] === '\x1b' && s[i + 1] === '[') {
      const end = s.slice(i).search(/[a-zA-Z]/);
      if (end !== -1) {
        out += s.slice(i, i + end + 1);
        i += end + 1;
        hadAnsi = true;
        continue;
      }
    }
    out += s[i];
    vis++;
    i++;
  }
  return hadAnsi ? `${out}${c.reset}…` : `${out}…`;
}

export function renderHeader(title: string, subtitle?: string[], statusRight?: string): void {
  const width = Math.max(58, (process.stdout.columns || 120) - 2);
  const inner = width - 2;
  const bar = '─'.repeat(inner);
  console.log(`${c.green}╭${bar}╮${c.reset}`);
  const rightSafe = statusRight ? truncateVisible(statusRight, Math.max(10, Math.floor(inner * 0.35))) : '';
  const rightVis = rightSafe ? stripAnsi(rightSafe).length : 0;
  const titleMax = rightSafe ? Math.max(10, inner - 6 - rightVis) : Math.max(10, inner - 4);
  const titleSafe = truncateVisible(title, titleMax);
  const titleVis = stripAnsi(titleSafe).length;
  const gap = rightSafe ? Math.max(2, inner - 4 - titleVis - rightVis) : Math.max(0, inner - 2 - titleVis);
  const rightStr = rightSafe ? `${' '.repeat(gap)}${c.dim}${rightSafe}${c.reset}  ` : `${' '.repeat(gap)}`;
  console.log(`${c.green}│${c.reset}  ${c.bold}${c.white}${titleSafe}${c.reset}${rightStr}${c.green}│${c.reset}`);
  if (subtitle && subtitle.length > 0) {
    for (const line of subtitle) {
      const safeLine = truncateVisible(line, Math.max(10, inner - 4));
      const lVis = stripAnsi(safeLine).length;
      const pad = Math.max(0, inner - 2 - lVis);
      console.log(`${c.green}│${c.reset}  ${c.dim}${safeLine}${c.reset}${' '.repeat(pad)}${c.green}│${c.reset}`);
    }
  }
  console.log(`${c.green}╰${bar}╯${c.reset}`);
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 МБ';
  const mb = bytes / 1048576;
  if (mb >= 1024) return `${(mb / 1024).toFixed(2)} ГБ`;
  if (mb >= 1) return `${mb.toFixed(1)} МБ`;
  return `${Math.max(1, Math.round(bytes / 1024))} КБ`;
}

let lastProgressLen = 0;

export function renderDownloadProgress(p: DownloadTaskProgress): void {
  const pct =
    p.totalBytes > 1
      ? Math.min(100, Math.round((p.downloadedBytes / p.totalBytes) * 100))
      : p.totalFiles > 0
      ? Math.min(100, Math.round((p.completedFiles / p.totalFiles) * 100))
      : 0;

  if (p.status === 'done') {
    const clear = ' '.repeat(Math.max(lastProgressLen, 72));
    process.stdout.write(`\r${clear}\r${c.green}✓${c.reset} ${c.white}${p.title}${c.reset} ${c.dim}— готово${c.reset}\n`);
    lastProgressLen = 0;
    return;
  }
  if (p.status === 'error' || p.status === 'cancelled') {
    const clear = ' '.repeat(Math.max(lastProgressLen, 72));
    process.stdout.write(`\r${clear}\r${c.red}✗${c.reset} ${p.title}: ${p.error || p.phase}\n`);
    lastProgressLen = 0;
    return;
  }

  const barWidth = 18;
  const filled = Math.round((pct / 100) * barWidth);
  const bar = `${c.green}${'█'.repeat(filled)}${c.gray}${'░'.repeat(Math.max(0, barWidth - filled))}${c.reset}`;
  const speed = p.speedBytesPerSec > 0 ? ` · ${(p.speedBytesPerSec / 1048576).toFixed(1)} МБ/с` : '';
  const bytes = p.totalBytes > 1 ? ` ${formatBytes(p.downloadedBytes)}/${formatBytes(p.totalBytes)}` : '';
  const maxCols = Math.max(40, (process.stdout.columns || 80) - 2);
  const line = truncateVisible(`[${bar}] ${String(pct).padStart(3)}% ${p.phase}${bytes}${speed}`, maxCols);
  process.stdout.write(`\r${line}\x1b[K`);
  lastProgressLen = stripAnsi(line).length;
}

export function selectMenu<T>(config: {
  title: string;
  subtitle?: string[];
  statusRight?: string;
  items: MenuOption<T>[];
  initialIndex?: number;
  allowBack?: boolean;
  hint?: string;
  footerLines?: string[];
}): Promise<T | null> {
  const { items, allowBack = true } = config;
  const selectableIndices = items
    .map((it, idx) => (it.separator ? -1 : idx))
    .filter((i) => i !== -1);

  if (selectableIndices.length === 0) {
    return Promise.resolve(null);
  }

  // Fallback for non-TTY execution
  if (!process.stdin.isTTY) {
    return Promise.resolve(items[selectableIndices[0]].value);
  }

  let cursorPos = 0;
  if (config.initialIndex !== undefined) {
    const found = selectableIndices.indexOf(config.initialIndex);
    if (found !== -1) cursorPos = found;
  }

  const maxVisible = Math.max(8, (process.stdout.rows || 28) - (config.subtitle?.length || 0) - (config.footerLines?.length || 0) - 9);

  return new Promise((resolve) => {
    let settled = false;
    readline.emitKeypressEvents(process.stdin);
    const wasRaw = Boolean((process.stdin as NodeJS.ReadStream).isRaw);
    process.stdin.setRawMode(true);
    process.stdin.resume();
    hideCursor();

    const draw = () => {
      const cols = Math.max(58, process.stdout.columns || 120);
      const rows = Math.max(18, process.stdout.rows || 32);
      const headerRows = 2 + (config.subtitle?.length || 0);
      const footerCount = config.footerLines?.length || 0;
      const dynamicMaxVisible = Math.max(6, rows - headerRows - footerCount - 6);

      clearScreen();
      renderHeader(config.title, config.subtitle, config.statusRight);
      console.log('');

      const activeIdx = selectableIndices[cursorPos];
      let start = Math.max(0, activeIdx - Math.floor(dynamicMaxVisible / 2));
      if (start + dynamicMaxVisible > items.length) {
        start = Math.max(0, items.length - dynamicMaxVisible);
      }
      const end = Math.min(items.length, start + dynamicMaxVisible);

      if (start > 0) {
        console.log(`  ${c.gray}▲ ещё ${start} выше...${c.reset}`);
      }

      for (let i = start; i < end; i++) {
        const item = items[i];
        if (item.separator) {
          console.log(`\n  ${c.dim}${c.gray}── ${item.label} ──${c.reset}`);
          continue;
        }
        const selected = i === activeIdx;
        const hotkeyNum = selectableIndices.indexOf(i) + 1;
        const numHint = hotkeyNum >= 1 && hotkeyNum <= 9 ? `${hotkeyNum}` : ' ';
        const badgeMax = Math.max(8, Math.floor(cols * 0.34));
        const badgeSafe = item.badge ? truncateVisible(item.badge, badgeMax) : '';
        const badgeStr = badgeSafe ? `  ${c.dim}[${c.reset}${badgeSafe}${c.dim}]${c.reset}` : '';
        const labelMax = Math.max(12, cols - 10 - stripAnsi(badgeStr).length);
        const labelSafe = truncateVisible(item.label, labelMax);

        if (selected) {
          const coreText = ` ${numHint}  ${labelSafe}`;
          const padLen = Math.max(1, cols - 6 - stripAnsi(coreText).length - stripAnsi(badgeStr).length);
          console.log(`  ${c.green}▸${c.reset} ${c.panelBg}${c.bold}${c.white}${coreText}${c.reset}${c.panelBg}${badgeStr}${' '.repeat(padLen)}${c.reset}`);
          if (item.description) {
            console.log(`       ${c.green}${truncateVisible(item.description, Math.max(12, cols - 9))}${c.reset}`);
          }
        } else {
          console.log(`    ${c.gray}${numHint}${c.reset}  ${c.white}${labelSafe}${c.reset}${badgeStr}`);
        }
      }

      if (end < items.length) {
        console.log(`  ${c.gray}▼ ещё ${items.length - end} ниже...${c.reset}`);
      }

      if (config.footerLines && config.footerLines.length > 0) {
        console.log('');
        for (const fl of config.footerLines) {
          console.log(`  ${truncateVisible(fl, Math.max(20, cols - 4))}`);
        }
      }

      const defaultHint = allowBack
        ? '↑/↓ (W/Ц S/Ы) — выбор · 1–9 — быстро · Enter — открыть · Esc/Q/Й — назад'
        : '↑/↓ (W/Ц S/Ы) — выбор · 1–9 — быстро · Enter — открыть';
      const hintLine = `  ${c.gray}${truncateVisible(config.hint || defaultHint, Math.max(20, cols - 4))}${c.reset}`;
      process.stdout.write(`\x1b[${rows};1H\x1b[2K${hintLine}`);
    };

    const cleanup = () => {
      process.stdin.removeListener('keypress', onKey);
      process.stdout.removeListener('resize', draw);
      showCursor();
      try {
        process.stdin.setRawMode(wasRaw);
      } catch {
        // Ignore teardown error
      }
    };

    const finish = (val: T | null) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(val);
    };

    const onKey = (str: string, key: readline.Key) => {
      const ch = (str || '').toLowerCase();
      if (key?.ctrl && key.name === 'c') {
        cleanup();
        leaveAltScreen();
        process.exit(0);
      }
      if (key?.name === 'up' || key?.name === 'w' || key?.name === 'k' || ch === 'ц' || ch === 'л') {
        cursorPos = (cursorPos - 1 + selectableIndices.length) % selectableIndices.length;
        draw();
        return;
      }
      if (key?.name === 'down' || key?.name === 's' || key?.name === 'j' || ch === 'ы' || ch === 'о') {
        cursorPos = (cursorPos + 1) % selectableIndices.length;
        draw();
        return;
      }
      if (key?.name === 'home') {
        cursorPos = 0;
        draw();
        return;
      }
      if (key?.name === 'end') {
        cursorPos = selectableIndices.length - 1;
        draw();
        return;
      }
      if (key?.name === 'pageup') {
        cursorPos = Math.max(0, cursorPos - 6);
        draw();
        return;
      }
      if (key?.name === 'pagedown') {
        cursorPos = Math.min(selectableIndices.length - 1, cursorPos + 6);
        draw();
        return;
      }
      if (key?.name === 'return' || key?.name === 'enter') {
        finish(items[selectableIndices[cursorPos]].value);
        return;
      }
      if (allowBack && (key?.name === 'escape' || key?.name === 'backspace' || key?.name === 'q' || ch === 'й')) {
        finish(null);
        return;
      }
      if (str && /^[1-9]$/.test(str)) {
        const idx = parseInt(str, 10) - 1;
        if (idx >= 0 && idx < selectableIndices.length) {
          finish(items[selectableIndices[idx]].value);
        }
      }
    };

    process.stdin.on('keypress', onKey);
    process.stdout.on('resize', draw);
    draw();
  });
}

export function promptText(label: string, defaultValue = '', mask = false): Promise<string | null> {
  if (!process.stdin.isTTY) return Promise.resolve(defaultValue || null);
  showCursor();
  return new Promise((resolve) => {
    let buffer = defaultValue;
    const render = () => {
      const shown = mask ? '*'.repeat(buffer.length) : buffer;
      process.stdout.write(`\r\x1b[2K  ${c.green}?${c.reset} ${c.white}${label}:${c.reset} ${shown}`);
    };

    readline.emitKeypressEvents(process.stdin);
    const wasRaw = Boolean((process.stdin as NodeJS.ReadStream).isRaw);
    process.stdin.setRawMode(true);
    process.stdin.resume();

    const cleanup = () => {
      process.stdin.removeListener('keypress', onKey);
      try {
        process.stdin.setRawMode(wasRaw);
      } catch {
        // ignore
      }
      process.stdout.write('\n');
    };

    const onKey = (str: string, key?: readline.Key) => {
      if (key?.ctrl && key?.name === 'c') {
        cleanup();
        leaveAltScreen();
        process.exit(0);
      }
      if (key?.name === 'escape') {
        cleanup();
        resolve(null);
        return;
      }
      if (key?.name === 'return' || key?.name === 'enter') {
        cleanup();
        resolve(buffer.trim());
        return;
      }
      if (key?.name === 'backspace') {
        buffer = buffer.slice(0, -1);
        render();
        return;
      }
      if (key?.ctrl && key?.name === 'u') {
        buffer = '';
        render();
        return;
      }
      if (str && !key?.ctrl && !key?.meta && str.charCodeAt(0) >= 32) {
        buffer += str;
        render();
      }
    };

    process.stdin.on('keypress', onKey);
    render();
  });
}

export async function confirmMenu(title: string, detail?: string, yesLabel = 'Да', noLabel = 'Нет'): Promise<boolean> {
  const res = await selectMenu<boolean>({
    title,
    subtitle: detail ? [detail] : undefined,
    items: [
      { label: yesLabel, value: true },
      { label: noLabel, value: false },
    ],
  });
  return res === true;
}

export function pauseScreen(message = 'Нажмите Enter или Esc, чтобы продолжить...'): Promise<void> {
  if (!process.stdin.isTTY) return Promise.resolve();
  console.log('');
  console.log(`  ${c.gray}${message}${c.reset}`);
  return new Promise((resolve) => {
    readline.emitKeypressEvents(process.stdin);
    const wasRaw = Boolean((process.stdin as NodeJS.ReadStream).isRaw);
    process.stdin.setRawMode(true);
    process.stdin.resume();

    const onKey = (_str: string, key?: readline.Key) => {
      if (key?.ctrl && key?.name === 'c') {
        try {
          process.stdin.setRawMode(wasRaw);
        } catch {
          // ignore
        }
        leaveAltScreen();
        process.exit(0);
      }
      process.stdin.removeListener('keypress', onKey);
      try {
        process.stdin.setRawMode(wasRaw);
      } catch {
        // ignore
      }
      resolve();
    };
    process.stdin.on('keypress', onKey);
  });
}
