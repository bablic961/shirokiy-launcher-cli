"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.GRAPHICS_PRESETS = void 0;
exports.readOptionsTxt = readOptionsTxt;
exports.applyGraphicsPreset = applyGraphicsPreset;
exports.listShaderPacks = listShaderPacks;
exports.setActiveIrisShader = setActiveIrisShader;
const node_fs_1 = __importDefault(require("node:fs"));
const node_path_1 = __importDefault(require("node:path"));
exports.GRAPHICS_PRESETS = [
    {
        id: 'fps',
        name: 'Ultra FPS / Potato',
        description: 'Максимум FPS: 6 чанков, минимум частиц, без VSync и теней',
        values: {
            renderDistance: '6',
            simulationDistance: '5',
            graphicsMode: '0',
            particles: '2',
            entityShadows: 'false',
            clouds: '"false"',
            enableVsync: 'false',
            maxFps: '260',
            biomeBlendRadius: '0',
            mipmapLevels: '0',
        },
    },
    {
        id: 'balanced',
        name: 'Сбалансированный',
        description: '12 чанков, аккуратные облака, VSync и 120 FPS',
        values: {
            renderDistance: '12',
            simulationDistance: '10',
            graphicsMode: '1',
            particles: '1',
            entityShadows: 'true',
            clouds: '"fast"',
            enableVsync: 'true',
            maxFps: '120',
            biomeBlendRadius: '2',
        },
    },
    {
        id: 'cinematic',
        name: 'Cinematic / Шейдеры',
        description: '16 чанков, максимум графики, полные частицы и яркость',
        values: {
            renderDistance: '16',
            simulationDistance: '12',
            graphicsMode: '2',
            particles: '0',
            entityShadows: 'true',
            clouds: '"true"',
            fov: '0.0',
            gamma: '1.0',
            biomeBlendRadius: '3',
        },
    },
    {
        id: 'pvp',
        name: 'PvP Competitive',
        description: 'FOV 90, без покачивания камеры и автопрыжка, 260 FPS',
        values: {
            renderDistance: '10',
            fov: '0.5',
            bobView: 'false',
            autoJump: 'false',
            enableVsync: 'false',
            maxFps: '260',
            particles: '1',
            entityShadows: 'false',
        },
    },
];
function readOptionsTxt(instanceDir) {
    const file = node_path_1.default.join(instanceDir, 'options.txt');
    const map = new Map();
    if (!node_fs_1.default.existsSync(file))
        return map;
    for (const line of node_fs_1.default.readFileSync(file, 'utf-8').split(/\r?\n/)) {
        const idx = line.indexOf(':');
        if (idx <= 0)
            continue;
        map.set(line.slice(0, idx), line.slice(idx + 1));
    }
    return map;
}
function applyGraphicsPreset(instanceDir, presetId) {
    const preset = exports.GRAPHICS_PRESETS.find((p) => p.id === presetId);
    if (!preset)
        throw new Error(`Неизвестный пресет: ${presetId}`);
    node_fs_1.default.mkdirSync(instanceDir, { recursive: true });
    const file = node_path_1.default.join(instanceDir, 'options.txt');
    const map = readOptionsTxt(instanceDir);
    for (const [k, v] of Object.entries(preset.values)) {
        map.set(k, v);
    }
    const lines = Array.from(map.entries()).map(([k, v]) => `${k}:${v}`);
    node_fs_1.default.writeFileSync(file, lines.join('\n') + '\n', 'utf-8');
    return preset;
}
function listShaderPacks(instanceDir) {
    const spDir = node_path_1.default.join(instanceDir, 'shaderpacks');
    const packs = node_fs_1.default.existsSync(spDir)
        ? node_fs_1.default.readdirSync(spDir).filter((f) => f.toLowerCase().endsWith('.zip') || node_fs_1.default.statSync(node_path_1.default.join(spDir, f)).isDirectory())
        : [];
    const irisProps = node_path_1.default.join(instanceDir, 'config', 'iris.properties');
    let active = '';
    if (node_fs_1.default.existsSync(irisProps)) {
        const line = node_fs_1.default.readFileSync(irisProps, 'utf-8').split(/\r?\n/).find((l) => l.startsWith('shaderPack='));
        if (line)
            active = line.slice('shaderPack='.length).trim();
    }
    return { packs, active };
}
function setActiveIrisShader(instanceDir, shaderName) {
    const cfgDir = node_path_1.default.join(instanceDir, 'config');
    node_fs_1.default.mkdirSync(cfgDir, { recursive: true });
    const irisProps = node_path_1.default.join(cfgDir, 'iris.properties');
    const map = new Map();
    if (node_fs_1.default.existsSync(irisProps)) {
        for (const line of node_fs_1.default.readFileSync(irisProps, 'utf-8').split(/\r?\n/)) {
            const idx = line.indexOf('=');
            if (idx > 0)
                map.set(line.slice(0, idx).trim(), line.slice(idx + 1).trim());
        }
    }
    map.set('shaderPack', shaderName);
    map.set('enableShaders', shaderName ? 'true' : 'false');
    node_fs_1.default.writeFileSync(irisProps, Array.from(map.entries()).map(([k, v]) => `${k}=${v}`).join('\n') + '\n', 'utf-8');
}
