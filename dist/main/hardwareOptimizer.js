"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.detectHardwareProfile = detectHardwareProfile;
exports.recommendShadersForHardware = recommendShadersForHardware;
exports.ensureShaderEngine = ensureShaderEngine;
exports.autoOptimizeInstanceForHardware = autoOptimizeInstanceForHardware;
const node_fs_1 = __importDefault(require("node:fs"));
const node_os_1 = __importDefault(require("node:os"));
const node_path_1 = __importDefault(require("node:path"));
const node_child_process_1 = require("node:child_process");
const node_util_1 = require("node:util");
const downloader_1 = require("./downloader");
const presetEngine_1 = require("../cli/features/presetEngine");
const jvmTuner_1 = require("../cli/features/jvmTuner");
const execFileAsync = (0, node_util_1.promisify)(node_child_process_1.execFile);
const MODRINTH_API = 'https://api.modrinth.com/v2';
const VIRTUAL_GPU_RE = /virtual desktop|microsoft basic|parsec|indirect|meta virtual|spacedesk|citrix|vmware|remote display|hyper-v/i;
const TIER_LABELS = {
    ultra: 'Ультра (энтузиаст)',
    high: 'Высокий (гейминг)',
    medium: 'Средний (оптимум)',
    low: 'Базовый (лёгкий)',
    potato: 'Эконом (FPS-режим)',
};
const TIER_SHADERS = {
    ultra: ['rethinking-voxels', 'photon-shader', 'bliss-shader', 'complementary-unbound', 'complementary-reimagined'],
    high: ['complementary-unbound', 'photon-shader', 'bliss-shader', 'complementary-reimagined', 'bsl-shaders'],
    medium: ['complementary-reimagined', 'bsl-shaders', 'solas-shader', 'complementary-unbound', 'makeup-ultra-fast-shaders'],
    low: ['makeup-ultra-fast-shaders', 'mellow', 'super-duper-vanilla', 'bsl-shaders'],
    potato: ['mellow', 'makeup-ultra-fast-shaders'],
};
const SHADER_NOTES = {
    'rethinking-voxels': {
        desc: 'Трассировка цветного света и мягкие тени — максимум реализма для мощных карт.',
        weight: 'heavy',
    },
    'photon-shader': {
        desc: 'Фотореалистичное освещение, объёмные облака и плавная производительность.',
        weight: 'heavy',
    },
    'bliss-shader': {
        desc: 'Кинематографичные облака, туман и реалистичное небо с мягкой цветовой гаммой.',
        weight: 'heavy',
    },
    'complementary-unbound': {
        desc: 'Эталонный баланс реалистичной воды, света и стабильного FPS.',
        weight: 'balanced',
    },
    'complementary-reimagined': {
        desc: 'Лучший ванильный стиль с современным освещением и отличным FPS на RTX 2060/3050+.',
        weight: 'balanced',
    },
    'bsl-shaders': {
        desc: 'Тёплая палитра, мягкие тени и гибкая настройка под любую среднюю карту.',
        weight: 'balanced',
    },
    'solas-shader': {
        desc: 'Фэнтезийное освещение, северное сияние и отражения при умеренной нагрузке.',
        weight: 'balanced',
    },
    'makeup-ultra-fast-shaders': {
        desc: 'Максимально оптимизированные шейдеры с тенями и водой для слабых и средних ПК.',
        weight: 'light',
    },
    mellow: {
        desc: 'Ультра-лёгкий пастельный шейдер: минимум нагрузки даже на встроенной графике.',
        weight: 'light',
    },
    'super-duper-vanilla': {
        desc: 'Фирменный стиль Mojang Super Duper с бережной нагрузкой на GPU.',
        weight: 'light',
    },
};
let cachedProfile = null;
const CACHE_TTL_MS = 5 * 60 * 1000;
function detectVendor(name) {
    const low = name.toLowerCase();
    if (low.includes('nvidia') || low.includes('geforce') || low.includes('rtx') || low.includes('gtx') || low.includes('quadro')) {
        return 'nvidia';
    }
    if (low.includes('amd') || low.includes('radeon') || /\brx\s?\d/i.test(low) || low.includes('vega')) {
        return 'amd';
    }
    if (low.includes('intel') || low.includes('uhd') || low.includes('iris') || low.includes('arc')) {
        return 'intel';
    }
    if (low.includes('apple') || /\bm[1-5]\b/i.test(low)) {
        return 'apple';
    }
    return 'other';
}
function isIntegratedGpu(gpu) {
    const low = gpu.name.toLowerCase();
    if (gpu.vendor === 'nvidia')
        return false;
    if (gpu.vendor === 'intel' && !low.includes('arc'))
        return true;
    if (gpu.vendor === 'amd' && (low.includes('vega') || low.includes('radeon(tm) graphics') || low.includes('680m') || low.includes('780m') || low.includes('610m'))) {
        return true;
    }
    return false;
}
function normalizeGpuKey(name) {
    return name.toLowerCase().replace(/\(tm\)|\(r\)|corporation|inc\.|graphics|laptop gpu/g, '').replace(/\s+/g, ' ').trim();
}
async function queryNvidiaSmi() {
    try {
        const { stdout } = await execFileAsync('nvidia-smi', ['--query-gpu=name,memory.total,driver_version', '--format=csv,noheader,nounits'], { timeout: 2500, windowsHide: true });
        const out = [];
        for (const rawLine of stdout.split(/\r?\n/)) {
            const line = rawLine.trim();
            if (!line)
                continue;
            const parts = line.split(',').map((p) => p.trim());
            if (parts.length >= 2) {
                const name = parts[0];
                const vramMb = Math.round(Number(parts[1]) || 0);
                const driverVersion = parts[2] || undefined;
                if (name && vramMb > 0) {
                    out.push({ name, vramMb, vendor: 'nvidia', driverVersion, source: 'nvidia-smi' });
                }
            }
        }
        return out;
    }
    catch {
        return [];
    }
}
async function probeWindows() {
    const nvidiaGpus = await queryNvidiaSmi();
    let payload = {};
    try {
        const psScript = [
            '$ErrorActionPreference = "SilentlyContinue"',
            '$adapters = @(Get-CimInstance Win32_VideoController | Select-Object Name,Status,AdapterRAM,CurrentHorizontalResolution,CurrentVerticalResolution,CurrentRefreshRate,DriverVersion)',
            '$regGpus = @(Get-ItemProperty "HKLM:\\SYSTEM\\ControlSet001\\Control\\Class\\{4d36e968-e325-11ce-bfc1-08002be10318}\\0*" | Where-Object { $_.DriverDesc } | ForEach-Object { [PSCustomObject]@{ DriverDesc = $_.DriverDesc; QwMem = $_."HardwareInformation.qwMemorySize" } })',
            '$cores = (Get-CimInstance Win32_Processor | Measure-Object -Property NumberOfCores -Sum).Sum',
            '[PSCustomObject]@{ adapters = $adapters; regGpus = $regGpus; cpuCores = $cores } | ConvertTo-Json -Depth 4 -Compress',
        ].join('; ');
        const { stdout } = await execFileAsync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', psScript], { timeout: 5500, windowsHide: true, maxBuffer: 2 * 1024 * 1024 });
        const trimmed = stdout.trim();
        if (trimmed.startsWith('{')) {
            payload = JSON.parse(trimmed);
        }
    }
    catch {
        // Fall back to nvidia-smi / defaults below
    }
    let displayWidth = 1920;
    let displayHeight = 1080;
    let displayRefreshHz = 60;
    const regMap = new Map();
    for (const r of payload.regGpus || []) {
        if (!r.DriverDesc)
            continue;
        const rawMem = Number(r.QwMem);
        if (Number.isFinite(rawMem) && rawMem > 0) {
            regMap.set(normalizeGpuKey(r.DriverDesc), Math.round(rawMem / (1024 * 1024)));
        }
    }
    const merged = new Map();
    for (const g of nvidiaGpus) {
        merged.set(normalizeGpuKey(g.name), g);
    }
    const rawAdapters = payload.adapters || [];
    for (const a of rawAdapters) {
        const name = String(a.Name || '').trim();
        if (!name)
            continue;
        const isVirtual = VIRTUAL_GPU_RE.test(name);
        const statusOk = !a.Status || String(a.Status).toUpperCase() === 'OK';
        if (Number(a.CurrentHorizontalResolution) > 0 &&
            Number(a.CurrentVerticalResolution) > 0 &&
            !isVirtual) {
            displayWidth = Number(a.CurrentHorizontalResolution);
            displayHeight = Number(a.CurrentVerticalResolution);
            if (Number(a.CurrentRefreshRate) > 0) {
                displayRefreshHz = Number(a.CurrentRefreshRate);
            }
        }
        if ((isVirtual || !statusOk) && (rawAdapters.length > 1 || nvidiaGpus.length > 0)) {
            continue;
        }
        const key = normalizeGpuKey(name);
        const existing = merged.get(key);
        const regVramMb = regMap.get(key) || 0;
        const wmiVramMb = a.AdapterRAM ? Math.round(Number(a.AdapterRAM) / (1024 * 1024)) : 0;
        if (existing) {
            if (!existing.driverVersion && a.DriverVersion)
                existing.driverVersion = String(a.DriverVersion);
            if (regVramMb > existing.vramMb) {
                existing.vramMb = regVramMb;
                existing.source = 'registry';
            }
            continue;
        }
        let vramMb = wmiVramMb;
        let source = 'wmi';
        if (regVramMb > 0) {
            vramMb = regVramMb;
            source = 'registry';
        }
        merged.set(key, {
            name,
            vramMb,
            vendor: detectVendor(name),
            driverVersion: a.DriverVersion ? String(a.DriverVersion) : undefined,
            source,
        });
    }
    // Fallback display check if all adapters were filtered
    if (displayWidth === 1920 && displayHeight === 1080) {
        for (const a of rawAdapters) {
            if (Number(a.CurrentHorizontalResolution) > 0 && Number(a.CurrentVerticalResolution) > 0) {
                displayWidth = Number(a.CurrentHorizontalResolution);
                displayHeight = Number(a.CurrentVerticalResolution);
                if (Number(a.CurrentRefreshRate) > 0)
                    displayRefreshHz = Number(a.CurrentRefreshRate);
                break;
            }
        }
    }
    return {
        gpus: Array.from(merged.values()),
        displayWidth,
        displayHeight,
        displayRefreshHz,
        cpuCores: payload.cpuCores && payload.cpuCores > 0 ? Math.round(payload.cpuCores) : undefined,
    };
}
async function probeLinux() {
    const gpus = await queryNvidiaSmi();
    if (gpus.length === 0) {
        try {
            const { stdout } = await execFileAsync('lspci', ['-mm'], { timeout: 2500 });
            for (const line of stdout.split(/\r?\n/)) {
                if (/VGA|3D|Display/i.test(line)) {
                    const matches = line.match(/"([^"]+)"/g)?.map((s) => s.slice(1, -1)) || [];
                    const name = [matches[1], matches[2]].filter(Boolean).join(' ').trim();
                    if (name && !VIRTUAL_GPU_RE.test(name)) {
                        gpus.push({ name, vramMb: 0, vendor: detectVendor(name), source: 'lspci' });
                    }
                }
            }
        }
        catch {
            // Ignore missing lspci
        }
    }
    let displayWidth = 1920;
    let displayHeight = 1080;
    let displayRefreshHz = 60;
    try {
        const { stdout } = await execFileAsync('xrandr', ['--current'], { timeout: 2000 });
        const m = stdout.match(/(\d{3,4})x(\d{3,4})\s+[^\n]*?(\d{2,3}(?:\.\d+)?)\*/);
        if (m) {
            displayWidth = Number(m[1]);
            displayHeight = Number(m[2]);
            displayRefreshHz = Math.round(Number(m[3]));
        }
    }
    catch {
        // Headless or Wayland without xrandr
    }
    return { gpus, displayWidth, displayHeight, displayRefreshHz };
}
async function probeMac() {
    const gpus = [];
    let displayWidth = 1920;
    let displayHeight = 1080;
    let displayRefreshHz = 60;
    try {
        const { stdout } = await execFileAsync('system_profiler', ['SPDisplaysDataType', '-json'], { timeout: 4000 });
        const data = JSON.parse(stdout);
        for (const item of data.SPDisplaysDataType || []) {
            const name = String(item.sppci_model || 'Apple GPU');
            const vramRaw = String(item.spdisplays_vram || item.spdisplays_vram_shared || '');
            const gbMatch = vramRaw.match(/(\d+)\s*GB/i);
            const mbMatch = vramRaw.match(/(\d+)\s*MB/i);
            const vramMb = gbMatch ? Number(gbMatch[1]) * 1024 : mbMatch ? Number(mbMatch[1]) : 0;
            gpus.push({ name, vramMb, vendor: detectVendor(name), source: 'system_profiler' });
            const ndrvs = item.spdisplays_ndrvs;
            if (ndrvs?.[0]?._spdisplays_pixels) {
                const res = String(ndrvs[0]._spdisplays_pixels).match(/(\d+)\s*x\s*(\d+)/i);
                if (res) {
                    displayWidth = Number(res[1]);
                    displayHeight = Number(res[2]);
                }
            }
        }
    }
    catch {
        // Ignore
    }
    return { gpus, displayWidth, displayHeight, displayRefreshHz };
}
function scoreHardware(gpu, displayWidth, displayHeight, cpuThreads, ramTotalMb) {
    const n = gpu.name.toLowerCase();
    const ramGb = ramTotalMb / 1024;
    let score = 20;
    if (/rtx\s*50[89]0|rtx\s*4090|rtx\s*4080|rx\s*7900\s*xtx|rx\s*9070\s*xt/.test(n))
        score = 96;
    else if (/rtx\s*5070|rtx\s*4070\s*ti|rtx\s*3090|rtx\s*3080\s*ti|rx\s*7900\s*xt|rx\s*7800\s*xt|m[34]\s*max/.test(n))
        score = 84;
    else if (/rtx\s*4070|rtx\s*4060\s*ti|rtx\s*3080|rtx\s*3070|rx\s*6900|rx\s*6800|rx\s*7700|arc\s*b580|m[234]\s*pro/.test(n))
        score = 72;
    else if (/rtx\s*4060|rtx\s*3060\s*ti|rtx\s*3060|rtx\s*2080|rtx\s*2070|rx\s*6700|rx\s*6650|rx\s*7600|arc\s*a770/.test(n))
        score = 62;
    else if (/rtx\s*3050|rtx\s*2060|gtx\s*1080|gtx\s*1070|gtx\s*1660|rx\s*6600|rx\s*5700|rx\s*5600|arc\s*a750/.test(n))
        score = 55;
    else if (/gtx\s*1650|gtx\s*1060|gtx\s*1050|gtx\s*980|gtx\s*970|rx\s*580|rx\s*570|rx\s*6500|rx\s*6400|780m|680m|m[12]\b/.test(n))
        score = 38;
    else if (/iris\s*xe|vega\s*[678]|gt\s*1030|mx[345]\d\d/.test(n))
        score = 26;
    else if (/uhd|hd\s*graphics|gt\s*7\d\d|basic|software/.test(n))
        score = 14;
    else if (gpu.vramMb >= 16000)
        score = 86;
    else if (gpu.vramMb >= 10000)
        score = 70;
    else if (gpu.vramMb >= 6000)
        score = 52;
    else if (gpu.vramMb >= 4000)
        score = 38;
    else if (gpu.vramMb >= 2000)
        score = 26;
    // VRAM adjustment
    if (gpu.vramMb >= 12000 && !isIntegratedGpu(gpu))
        score += 4;
    else if (gpu.vramMb > 0 && gpu.vramMb <= 2048)
        score -= 12;
    else if (gpu.vramMb > 0 && gpu.vramMb <= 4096 && score >= 50)
        score -= 6;
    // Display resolution load adjustment
    const pixels = displayWidth * displayHeight;
    if (pixels >= 3840 * 2160)
        score -= 16;
    else if (pixels >= 2560 * 1440)
        score -= 7;
    // CPU & RAM balance
    if (cpuThreads >= 12)
        score += 3;
    else if (cpuThreads <= 4)
        score -= 8;
    if (ramGb >= 30)
        score += 2;
    else if (ramGb <= 6)
        score -= 16;
    else if (ramGb <= 8.5)
        score -= 6;
    score = Math.max(5, Math.min(100, Math.round(score)));
    let tier;
    if (score >= 82)
        tier = 'ultra';
    else if (score >= 65)
        tier = 'high';
    else if (score >= 45)
        tier = 'medium';
    else if (score >= 25)
        tier = 'low';
    else
        tier = 'potato';
    return { score, tier };
}
function buildRecommendedGraphics(tier, refreshHz) {
    const maxFps = tier === 'potato' || tier === 'low'
        ? 260
        : refreshHz >= 120
            ? Math.min(260, Math.round((refreshHz * 1.25) / 10) * 10)
            : 120;
    const vsync = tier === 'high' || tier === 'ultra' ? refreshHz >= 60 : false;
    if (tier === 'ultra') {
        return {
            map: {
                renderDistance: '24',
                simulationDistance: '16',
                graphicsMode: '2',
                clouds: '"true"',
                entityShadows: 'true',
                particles: '0',
                biomeBlendRadius: '4',
                mipmapLevels: '4',
                ao: 'true',
                entityDistanceScaling: '1.25',
                enableVsync: String(vsync),
                maxFps: String(maxFps),
            },
            summary: {
                renderDistance: 24,
                simulationDistance: 16,
                graphicsMode: 'Потрясающая',
                clouds: 'Детальные',
                entityShadows: true,
                particles: 'Все',
                maxFps,
                vsync,
            },
        };
    }
    if (tier === 'high') {
        return {
            map: {
                renderDistance: '18',
                simulationDistance: '12',
                graphicsMode: '2',
                clouds: '"true"',
                entityShadows: 'true',
                particles: '0',
                biomeBlendRadius: '3',
                mipmapLevels: '4',
                ao: 'true',
                entityDistanceScaling: '1.0',
                enableVsync: String(vsync),
                maxFps: String(maxFps),
            },
            summary: {
                renderDistance: 18,
                simulationDistance: 12,
                graphicsMode: 'Потрясающая',
                clouds: 'Детальные',
                entityShadows: true,
                particles: 'Все',
                maxFps,
                vsync,
            },
        };
    }
    if (tier === 'medium') {
        return {
            map: {
                renderDistance: '14',
                simulationDistance: '10',
                graphicsMode: '2',
                clouds: '"true"',
                entityShadows: 'true',
                particles: '1',
                biomeBlendRadius: '2',
                mipmapLevels: '4',
                ao: 'true',
                entityDistanceScaling: '1.0',
                enableVsync: 'false',
                maxFps: String(maxFps),
            },
            summary: {
                renderDistance: 14,
                simulationDistance: 10,
                graphicsMode: 'Потрясающая',
                clouds: 'Детальные',
                entityShadows: true,
                particles: 'Уменьшенные',
                maxFps,
                vsync: false,
            },
        };
    }
    if (tier === 'low') {
        return {
            map: {
                renderDistance: '10',
                simulationDistance: '8',
                graphicsMode: '1',
                clouds: '"fast"',
                entityShadows: 'false',
                particles: '1',
                biomeBlendRadius: '1',
                mipmapLevels: '2',
                ao: 'true',
                entityDistanceScaling: '0.75',
                enableVsync: 'false',
                maxFps: String(maxFps),
            },
            summary: {
                renderDistance: 10,
                simulationDistance: 8,
                graphicsMode: 'Красивая',
                clouds: 'Быстрые',
                entityShadows: false,
                particles: 'Уменьшенные',
                maxFps,
                vsync: false,
            },
        };
    }
    return {
        map: {
            renderDistance: '7',
            simulationDistance: '6',
            graphicsMode: '0',
            clouds: '"false"',
            entityShadows: 'false',
            particles: '2',
            biomeBlendRadius: '0',
            mipmapLevels: '0',
            ao: 'false',
            entityDistanceScaling: '0.5',
            enableVsync: 'false',
            maxFps: '260',
        },
        summary: {
            renderDistance: 7,
            simulationDistance: 6,
            graphicsMode: 'Быстрая',
            clouds: 'Выкл',
            entityShadows: false,
            particles: 'Минимум',
            maxFps: 260,
            vsync: false,
        },
    };
}
async function detectHardwareProfile(forceRefresh = false) {
    if (!forceRefresh && cachedProfile && Date.now() - cachedProfile.ts < CACHE_TTL_MS) {
        return { ...cachedProfile.data, ramFreeMb: Math.round(node_os_1.default.freemem() / (1024 * 1024)) };
    }
    const cpus = node_os_1.default.cpus();
    const cpuModel = (cpus[0]?.model || 'Unknown CPU').replace(/\s+/g, ' ').trim();
    const cpuThreads = cpus.length || 4;
    let cpuCores = Math.max(1, Math.floor(cpuThreads / 2));
    const ramTotalMb = Math.round(node_os_1.default.totalmem() / (1024 * 1024));
    const ramFreeMb = Math.round(node_os_1.default.freemem() / (1024 * 1024));
    let gpus = [];
    let displayWidth = 1920;
    let displayHeight = 1080;
    let displayRefreshHz = 60;
    if (process.platform === 'win32') {
        const win = await probeWindows();
        gpus = win.gpus;
        displayWidth = win.displayWidth;
        displayHeight = win.displayHeight;
        displayRefreshHz = win.displayRefreshHz;
        if (win.cpuCores)
            cpuCores = win.cpuCores;
    }
    else if (process.platform === 'darwin') {
        const mac = await probeMac();
        gpus = mac.gpus;
        displayWidth = mac.displayWidth;
        displayHeight = mac.displayHeight;
        displayRefreshHz = mac.displayRefreshHz;
    }
    else {
        const lin = await probeLinux();
        gpus = lin.gpus;
        displayWidth = lin.displayWidth;
        displayHeight = lin.displayHeight;
        displayRefreshHz = lin.displayRefreshHz;
    }
    if (gpus.length === 0) {
        gpus.push({ name: 'Стандартный видеоадаптер', vramMb: 0, vendor: 'other', source: 'fallback' });
    }
    // Prefer discrete GPU over integrated, then higher VRAM
    gpus.sort((a, b) => {
        const aInt = isIntegratedGpu(a) ? 1 : 0;
        const bInt = isIntegratedGpu(b) ? 1 : 0;
        if (aInt !== bInt)
            return aInt - bInt;
        return b.vramMb - a.vramMb;
    });
    const primaryGpu = gpus[0];
    const { score, tier } = scoreHardware(primaryGpu, displayWidth, displayHeight, cpuThreads, ramTotalMb);
    const { map: recommendedGraphics, summary: recommendedGraphicsSummary } = buildRecommendedGraphics(tier, displayRefreshHz);
    const recommendedRamMb = Math.min(8192, Math.max(2048, Math.floor((ramTotalMb * 0.45) / 512) * 512));
    const recommendedJvmProfile = ramTotalMb <= 8500 ? 'lowram' : tier === 'ultra' || tier === 'high' || tier === 'medium' ? 'zgc' : 'aikar';
    const vramLabel = primaryGpu.vramMb > 0 ? `${(primaryGpu.vramMb / 1024).toFixed(primaryGpu.vramMb >= 1024 ? 1 : 2)} ГБ VRAM` : 'VRAM н/д';
    const summary = `${primaryGpu.name} (${vramLabel}) · ${cpuModel} (${cpuCores}/${cpuThreads}) · ${(ramTotalMb / 1024).toFixed(0)} ГБ ОЗУ · ${displayWidth}×${displayHeight}@${displayRefreshHz}Гц`;
    const profile = {
        detectedAt: new Date().toISOString(),
        platform: `${process.platform}/${process.arch}`,
        cpuModel,
        cpuCores,
        cpuThreads,
        ramTotalMb,
        ramFreeMb,
        gpu: primaryGpu,
        allGpus: gpus,
        displayWidth,
        displayHeight,
        displayRefreshHz,
        tier,
        tierLabel: TIER_LABELS[tier],
        score,
        summary,
        recommendedRamMb,
        recommendedJvmProfile,
        recommendedGraphics,
        recommendedGraphicsSummary,
        recommendedShaderSlugs: TIER_SHADERS[tier],
    };
    cachedProfile = { data: profile, ts: Date.now() };
    return profile;
}
function estimateShaderFps(tier, weight, displayWidth, displayHeight) {
    const highRes = displayWidth * displayHeight >= 2560 * 1440;
    if (weight === 'heavy') {
        if (tier === 'ultra')
            return { fit: 'ideal', fps: highRes ? '90–140 FPS' : '140–220 FPS' };
        if (tier === 'high')
            return { fit: 'push', fps: highRes ? '55–85 FPS' : '85–125 FPS' };
        return { fit: 'push', fps: '30–55 FPS' };
    }
    if (weight === 'balanced') {
        if (tier === 'ultra')
            return { fit: 'light', fps: highRes ? '140–200 FPS' : '200+ FPS' };
        if (tier === 'high')
            return { fit: 'ideal', fps: highRes ? '85–125 FPS' : '120–180 FPS' };
        if (tier === 'medium')
            return { fit: 'ideal', fps: highRes ? '50–75 FPS' : '70–115 FPS' };
        return { fit: 'push', fps: '35–55 FPS' };
    }
    if (tier === 'potato')
        return { fit: 'ideal', fps: '35–60 FPS' };
    if (tier === 'low')
        return { fit: 'ideal', fps: '60–100 FPS' };
    return { fit: 'light', fps: highRes ? '110–160 FPS' : '140–220 FPS' };
}
async function fetchModrinthProjectsBySlugs(slugs) {
    if (slugs.length === 0)
        return [];
    const results = [];
    try {
        const url = `${MODRINTH_API}/projects?ids=${encodeURIComponent(JSON.stringify(slugs))}`;
        const res = await fetch(url, { headers: { 'User-Agent': downloader_1.USER_AGENT } });
        if (res.ok) {
            const data = (await res.json());
            if (Array.isArray(data) && data.length > 0)
                return data;
        }
    }
    catch {
        // Fall back to per-slug fetch
    }
    for (const slug of slugs) {
        try {
            const res = await fetch(`${MODRINTH_API}/project/${encodeURIComponent(slug)}`, {
                headers: { 'User-Agent': downloader_1.USER_AGENT },
            });
            if (res.ok)
                results.push((await res.json()));
        }
        catch {
            // Ignore single slug error
        }
    }
    return results;
}
async function recommendShadersForHardware(mcCore, hw, instanceId, extraSlugs = []) {
    const inst = instanceId ? mcCore.getInstance(instanceId) : null;
    const loaderSupportsShaders = inst
        ? ['fabric', 'neoforge', 'quilt', 'forge'].includes(inst.loader)
        : true;
    let hasShaderEngine = false;
    const installedSlugs = new Set();
    if (inst) {
        const content = mcCore.getInstalledContent(inst.id);
        for (const item of content) {
            const s = item.slug.toLowerCase();
            const n = item.name.toLowerCase();
            if (item.type === 'shader') {
                installedSlugs.add(s);
                installedSlugs.add(item.fileName.toLowerCase());
            }
            if (item.type === 'mod' && item.enabled && (s.includes('iris') || s.includes('oculus') || n.includes('optifine'))) {
                hasShaderEngine = true;
            }
        }
        const spDir = node_path_1.default.join(inst.dir, 'shaderpacks');
        if (node_fs_1.default.existsSync(spDir)) {
            for (const f of node_fs_1.default.readdirSync(spDir))
                installedSlugs.add(f.toLowerCase());
        }
    }
    const orderedSlugs = Array.from(new Set([...extraSlugs, ...hw.recommendedShaderSlugs])).slice(0, 6);
    const projects = await fetchModrinthProjectsBySlugs(orderedSlugs);
    const bySlug = new Map(projects.map((p) => [p.slug.toLowerCase(), p]));
    const shaders = [];
    for (const slug of orderedSlugs) {
        const p = bySlug.get(slug.toLowerCase());
        if (!p)
            continue;
        const note = SHADER_NOTES[p.slug.toLowerCase()] || {
            desc: p.description.slice(0, 120),
            weight: 'balanced',
        };
        const est = estimateShaderFps(hw.tier, note.weight, hw.displayWidth, hw.displayHeight);
        const alreadyInstalled = Array.from(installedSlugs).some((k) => k === p.slug.toLowerCase() || k.includes(p.slug.toLowerCase().replace(/-/g, '')));
        shaders.push({
            slug: p.slug,
            projectId: p.id,
            title: p.title,
            description: p.description,
            iconUrl: p.icon_url,
            downloads: p.downloads || 0,
            tierFit: est.fit,
            estimatedFps: est.fps,
            reason: note.desc,
            alreadyInstalled,
        });
    }
    return { hardware: hw, shaders, hasShaderEngine, loaderSupportsShaders };
}
async function ensureShaderEngine(mcCore, catalog, instanceId) {
    const inst = mcCore.getInstance(instanceId);
    if (!inst)
        return { installed: [], warnings: ['Сборка не найдена.'] };
    if (!['fabric', 'neoforge', 'quilt', 'forge'].includes(inst.loader)) {
        return {
            installed: [],
            warnings: [
                `Загрузчик ${inst.loader.toUpperCase()} не поддерживает Iris/Oculus — шейдер скачан, но для активации нужен Fabric, NeoForge, Quilt или Forge.`,
            ],
        };
    }
    const content = mcCore.getInstalledContent(instanceId);
    const hasSlugOrName = (needle) => content.some((m) => m.type === 'mod' &&
        (m.slug.toLowerCase().includes(needle) || m.name.toLowerCase().includes(needle)));
    const required = inst.loader === 'forge'
        ? ['embeddium', 'oculus']
        : ['sodium', 'iris'];
    const installed = [];
    const warnings = [];
    for (const modSlug of required) {
        if (hasSlugOrName(modSlug))
            continue;
        try {
            const res = await catalog.installModrinthItem(instanceId, modSlug, 'mod');
            for (const item of res.installed)
                installed.push(item.name);
            warnings.push(...res.warnings);
        }
        catch (err) {
            warnings.push(`Не удалось автоматически поставить ${modSlug}: ${err.message}`);
        }
    }
    return { installed, warnings };
}
async function autoOptimizeInstanceForHardware(mcCore, catalog, javaManager, instanceId, options) {
    const inst = mcCore.getInstance(instanceId);
    if (!inst)
        throw new Error('Сборка не найдена.');
    const hw = await detectHardwareProfile();
    const isJava = inst.loader !== 'rust' && inst.loader !== 'bedrock';
    const warnings = [];
    const installedEngineMods = [];
    let appliedGraphicsKeys = 0;
    let appliedJvmProfile;
    let appliedRamMb;
    let installedShaderFile;
    let installedShaderTitle;
    if (!isJava) {
        warnings.push(`Сборка ${inst.loader.toUpperCase()} не использует options.txt и JVM — применены только рекомендации по железу.`);
    }
    // 1. Optimal options.txt graphics settings (preserving user keybinds/language/audio)
    if (options.applyGraphics && isJava) {
        node_fs_1.default.mkdirSync(inst.dir, { recursive: true });
        const map = (0, presetEngine_1.readOptionsTxt)(inst.dir);
        for (const [k, v] of Object.entries(hw.recommendedGraphics)) {
            map.set(k, v);
            appliedGraphicsKeys++;
        }
        const lines = Array.from(map.entries()).map(([k, v]) => `${k}:${v}`);
        node_fs_1.default.writeFileSync(node_path_1.default.join(inst.dir, 'options.txt'), lines.join('\n') + '\n', 'utf-8');
    }
    // 2. Optimal JVM & RAM profile
    if (options.applyJvm && isJava) {
        try {
            const hostHw = await (0, jvmTuner_1.inspectHostHardware)(javaManager);
            const modCount = mcCore.getInstalledContent(instanceId).filter((m) => m.type === 'mod').length;
            const profiles = (0, jvmTuner_1.buildJvmProfiles)(inst, modCount, hostHw);
            const chosen = profiles.find((p) => p.id === hw.recommendedJvmProfile) || profiles[0];
            if (chosen) {
                mcCore.updateInstance(instanceId, { ramMb: chosen.ramMb, jvmArgs: chosen.jvmArgs });
                appliedJvmProfile = chosen.name;
                appliedRamMb = chosen.ramMb;
            }
        }
        catch (err) {
            warnings.push(`Не удалось применить JVM-профиль: ${err.message}`);
        }
    }
    // 3. Install ideal shader + shader loader (Iris/Sodium or Oculus/Embeddium)
    if (options.installShaderSlug && isJava) {
        const slug = options.installShaderSlug === 'auto'
            ? hw.recommendedShaderSlugs[0]
            : options.installShaderSlug;
        if (options.autoInstallShaderEngine !== false) {
            const engine = await ensureShaderEngine(mcCore, catalog, instanceId);
            installedEngineMods.push(...engine.installed);
            warnings.push(...engine.warnings);
        }
        try {
            const res = await catalog.installModrinthItem(instanceId, slug, 'shader');
            const shaderItem = res.installed.find((i) => i.type === 'shader');
            if (shaderItem) {
                installedShaderFile = shaderItem.fileName;
                installedShaderTitle = shaderItem.name;
                (0, presetEngine_1.setActiveIrisShader)(inst.dir, shaderItem.fileName);
            }
            warnings.push(...res.warnings);
        }
        catch (err) {
            warnings.push(`Не удалось установить шейдер «${slug}»: ${err.message}`);
        }
    }
    const parts = [];
    if (appliedGraphicsKeys > 0) {
        parts.push(`options.txt: ${hw.recommendedGraphicsSummary.renderDistance} чанков, ${hw.recommendedGraphicsSummary.graphicsMode}, ${hw.recommendedGraphicsSummary.maxFps} FPS`);
    }
    if (appliedRamMb) {
        parts.push(`JVM: ${(appliedRamMb / 1024).toFixed(1)} ГБ (${hw.recommendedJvmProfile.toUpperCase()})`);
    }
    if (installedShaderTitle) {
        parts.push(`шейдер: ${installedShaderTitle}`);
    }
    if (installedEngineMods.length > 0) {
        parts.push(`движок: ${installedEngineMods.join(', ')}`);
    }
    const summary = parts.length > 0
        ? `Оптимизировано под ${hw.gpu.name} (${hw.tierLabel}): ${parts.join(' · ')}.`
        : `Проанализировано железо: ${hw.gpu.name} (${hw.tierLabel}).`;
    return {
        instanceId,
        instanceName: inst.name,
        tier: hw.tier,
        appliedGraphicsKeys,
        appliedJvmProfile,
        appliedRamMb,
        installedShaderFile,
        installedShaderTitle,
        installedEngineMods,
        warnings,
        summary,
    };
}
