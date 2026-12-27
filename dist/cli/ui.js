"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.c = void 0;
exports.clearScreen = clearScreen;
exports.enterAltScreen = enterAltScreen;
exports.leaveAltScreen = leaveAltScreen;
exports.hideCursor = hideCursor;
exports.showCursor = showCursor;
exports.truncateVisible = truncateVisible;
exports.renderHeader = renderHeader;
exports.formatBytes = formatBytes;
exports.renderDownloadProgress = renderDownloadProgress;
exports.selectMenu = selectMenu;
exports.promptText = promptText;
exports.confirmMenu = confirmMenu;
exports.pauseScreen = pauseScreen;
const node_readline_1 = __importDefault(require("node:readline"));
exports.c = {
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
function clearScreen() {
    if (process.stdout.isTTY) {
        process.stdout.write('\x1b[2J\x1b[H');
    }
}
function enterAltScreen() {
    if (process.stdout.isTTY) {
        process.stdout.write('\x1b[?1049h\x1b[2J\x1b[H\x1b[?25l');
    }
}
function leaveAltScreen() {
    if (process.stdout.isTTY) {
        process.stdout.write('\x1b[?1006l\x1b[?1002l\x1b[?1000l\x1b[?25h\x1b[?1049l');
    }
}
function hideCursor() {
    if (process.stdout.isTTY)
        process.stdout.write('\x1b[?25l');
}
function showCursor() {
    if (process.stdout.isTTY)
        process.stdout.write('\x1b[?25h');
}
function stripAnsi(s) {
    return s.replace(/\x1b\[[0-9;]*[a-zA-Z]/g, '');
}
function truncateVisible(s, maxCols) {
    if (maxCols <= 0)
        return '';
    if (stripAnsi(s).length <= maxCols)
        return s;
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
    return hadAnsi ? `${out}${exports.c.reset}…` : `${out}…`;
}
function renderHeader(title, subtitle, statusRight) {
    const width = Math.max(58, (process.stdout.columns || 120) - 2);
    const inner = width - 2;
    const bar = '─'.repeat(inner);
    console.log(`${exports.c.green}╭${bar}╮${exports.c.reset}`);
    const rightSafe = statusRight ? truncateVisible(statusRight, Math.max(10, Math.floor(inner * 0.35))) : '';
    const rightVis = rightSafe ? stripAnsi(rightSafe).length : 0;
    const titleMax = rightSafe ? Math.max(10, inner - 6 - rightVis) : Math.max(10, inner - 4);
    const titleSafe = truncateVisible(title, titleMax);
    const titleVis = stripAnsi(titleSafe).length;
    const gap = rightSafe ? Math.max(2, inner - 4 - titleVis - rightVis) : Math.max(0, inner - 2 - titleVis);
    const rightStr = rightSafe ? `${' '.repeat(gap)}${exports.c.dim}${rightSafe}${exports.c.reset}  ` : `${' '.repeat(gap)}`;
    console.log(`${exports.c.green}│${exports.c.reset}  ${exports.c.bold}${exports.c.white}${titleSafe}${exports.c.reset}${rightStr}${exports.c.green}│${exports.c.reset}`);
    if (subtitle && subtitle.length > 0) {
        for (const line of subtitle) {
            const safeLine = truncateVisible(line, Math.max(10, inner - 4));
            const lVis = stripAnsi(safeLine).length;
            const pad = Math.max(0, inner - 2 - lVis);
            console.log(`${exports.c.green}│${exports.c.reset}  ${exports.c.dim}${safeLine}${exports.c.reset}${' '.repeat(pad)}${exports.c.green}│${exports.c.reset}`);
        }
    }
    console.log(`${exports.c.green}╰${bar}╯${exports.c.reset}`);
}
function formatBytes(bytes) {
    if (!Number.isFinite(bytes) || bytes <= 0)
        return '0 МБ';
    const mb = bytes / 1048576;
    if (mb >= 1024)
        return `${(mb / 1024).toFixed(2)} ГБ`;
    if (mb >= 1)
        return `${mb.toFixed(1)} МБ`;
    return `${Math.max(1, Math.round(bytes / 1024))} КБ`;
}
let lastProgressLen = 0;
function renderDownloadProgress(p) {
    const pct = p.totalBytes > 1
        ? Math.min(100, Math.round((p.downloadedBytes / p.totalBytes) * 100))
        : p.totalFiles > 0
            ? Math.min(100, Math.round((p.completedFiles / p.totalFiles) * 100))
            : 0;
    if (p.status === 'done') {
        const clear = ' '.repeat(Math.max(lastProgressLen, 72));
        process.stdout.write(`\r${clear}\r${exports.c.green}✓${exports.c.reset} ${exports.c.white}${p.title}${exports.c.reset} ${exports.c.dim}— готово${exports.c.reset}\n`);
        lastProgressLen = 0;
        return;
    }
    if (p.status === 'error' || p.status === 'cancelled') {
        const clear = ' '.repeat(Math.max(lastProgressLen, 72));
        process.stdout.write(`\r${clear}\r${exports.c.red}✗${exports.c.reset} ${p.title}: ${p.error || p.phase}\n`);
        lastProgressLen = 0;
        return;
    }
    const barWidth = 18;
    const filled = Math.round((pct / 100) * barWidth);
    const bar = `${exports.c.green}${'█'.repeat(filled)}${exports.c.gray}${'░'.repeat(Math.max(0, barWidth - filled))}${exports.c.reset}`;
    const speed = p.speedBytesPerSec > 0 ? ` · ${(p.speedBytesPerSec / 1048576).toFixed(1)} МБ/с` : '';
    const bytes = p.totalBytes > 1 ? ` ${formatBytes(p.downloadedBytes)}/${formatBytes(p.totalBytes)}` : '';
    const maxCols = Math.max(40, (process.stdout.columns || 80) - 2);
    const line = truncateVisible(`[${bar}] ${String(pct).padStart(3)}% ${p.phase}${bytes}${speed}`, maxCols);
    process.stdout.write(`\r${line}\x1b[K`);
    lastProgressLen = stripAnsi(line).length;
}
function selectMenu(config) {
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
        if (found !== -1)
            cursorPos = found;
    }
    const maxVisible = Math.max(8, (process.stdout.rows || 28) - (config.subtitle?.length || 0) - (config.footerLines?.length || 0) - 9);
    return new Promise((resolve) => {
        let settled = false;
        node_readline_1.default.emitKeypressEvents(process.stdin);
        const wasRaw = Boolean(process.stdin.isRaw);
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
                console.log(`  ${exports.c.gray}▲ ещё ${start} выше...${exports.c.reset}`);
            }
            for (let i = start; i < end; i++) {
                const item = items[i];
                if (item.separator) {
                    console.log(`\n  ${exports.c.dim}${exports.c.gray}── ${item.label} ──${exports.c.reset}`);
                    continue;
                }
                const selected = i === activeIdx;
                const hotkeyNum = selectableIndices.indexOf(i) + 1;
                const numHint = hotkeyNum >= 1 && hotkeyNum <= 9 ? `${hotkeyNum}` : ' ';
                const badgeMax = Math.max(8, Math.floor(cols * 0.34));
                const badgeSafe = item.badge ? truncateVisible(item.badge, badgeMax) : '';
                const badgeStr = badgeSafe ? `  ${exports.c.dim}[${exports.c.reset}${badgeSafe}${exports.c.dim}]${exports.c.reset}` : '';
                const labelMax = Math.max(12, cols - 10 - stripAnsi(badgeStr).length);
                const labelSafe = truncateVisible(item.label, labelMax);
                if (selected) {
                    const coreText = ` ${numHint}  ${labelSafe}`;
                    const padLen = Math.max(1, cols - 6 - stripAnsi(coreText).length - stripAnsi(badgeStr).length);
                    console.log(`  ${exports.c.green}▸${exports.c.reset} ${exports.c.panelBg}${exports.c.bold}${exports.c.white}${coreText}${exports.c.reset}${exports.c.panelBg}${badgeStr}${' '.repeat(padLen)}${exports.c.reset}`);
                    if (item.description) {
                        console.log(`       ${exports.c.green}${truncateVisible(item.description, Math.max(12, cols - 9))}${exports.c.reset}`);
                    }
                }
                else {
                    console.log(`    ${exports.c.gray}${numHint}${exports.c.reset}  ${exports.c.white}${labelSafe}${exports.c.reset}${badgeStr}`);
                }
            }
            if (end < items.length) {
                console.log(`  ${exports.c.gray}▼ ещё ${items.length - end} ниже...${exports.c.reset}`);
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
            const hintLine = `  ${exports.c.gray}${truncateVisible(config.hint || defaultHint, Math.max(20, cols - 4))}${exports.c.reset}`;
            process.stdout.write(`\x1b[${rows};1H\x1b[2K${hintLine}`);
        };
        const cleanup = () => {
            process.stdin.removeListener('keypress', onKey);
            process.stdout.removeListener('resize', draw);
            showCursor();
            try {
                process.stdin.setRawMode(wasRaw);
            }
            catch {
                // Ignore teardown error
            }
        };
        const finish = (val) => {
            if (settled)
                return;
            settled = true;
            cleanup();
            resolve(val);
        };
        const onKey = (str, key) => {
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
function promptText(label, defaultValue = '', mask = false) {
    if (!process.stdin.isTTY)
        return Promise.resolve(defaultValue || null);
    showCursor();
    return new Promise((resolve) => {
        let buffer = defaultValue;
        const render = () => {
            const shown = mask ? '*'.repeat(buffer.length) : buffer;
            process.stdout.write(`\r\x1b[2K  ${exports.c.green}?${exports.c.reset} ${exports.c.white}${label}:${exports.c.reset} ${shown}`);
        };
        node_readline_1.default.emitKeypressEvents(process.stdin);
        const wasRaw = Boolean(process.stdin.isRaw);
        process.stdin.setRawMode(true);
        process.stdin.resume();
        const cleanup = () => {
            process.stdin.removeListener('keypress', onKey);
            try {
                process.stdin.setRawMode(wasRaw);
            }
            catch {
                // ignore
            }
            process.stdout.write('\n');
        };
        const onKey = (str, key) => {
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
async function confirmMenu(title, detail, yesLabel = 'Да', noLabel = 'Нет') {
    const res = await selectMenu({
        title,
        subtitle: detail ? [detail] : undefined,
        items: [
            { label: yesLabel, value: true },
            { label: noLabel, value: false },
        ],
    });
    return res === true;
}
function pauseScreen(message = 'Нажмите Enter или Esc, чтобы продолжить...') {
    if (!process.stdin.isTTY)
        return Promise.resolve();
    console.log('');
    console.log(`  ${exports.c.gray}${message}${exports.c.reset}`);
    return new Promise((resolve) => {
        node_readline_1.default.emitKeypressEvents(process.stdin);
        const wasRaw = Boolean(process.stdin.isRaw);
        process.stdin.setRawMode(true);
        process.stdin.resume();
        const onKey = (_str, key) => {
            if (key?.ctrl && key?.name === 'c') {
                try {
                    process.stdin.setRawMode(wasRaw);
                }
                catch {
                    // ignore
                }
                leaveAltScreen();
                process.exit(0);
            }
            process.stdin.removeListener('keypress', onKey);
            try {
                process.stdin.setRawMode(wasRaw);
            }
            catch {
                // ignore
            }
            resolve();
        };
        process.stdin.on('keypress', onKey);
    });
}
