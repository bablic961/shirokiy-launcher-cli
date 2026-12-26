import fs from 'node:fs';
import path from 'node:path';

export type GraphicsPresetId = 'fps' | 'balanced' | 'cinematic' | 'pvp';

export interface GraphicsPreset {
  id: GraphicsPresetId;
  name: string;
  description: string;
  values: Record<string, string>;
}

export const GRAPHICS_PRESETS: GraphicsPreset[] = [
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

export function readOptionsTxt(instanceDir: string): Map<string, string> {
  const file = path.join(instanceDir, 'options.txt');
  const map = new Map<string, string>();
  if (!fs.existsSync(file)) return map;
  for (const line of fs.readFileSync(file, 'utf-8').split(/\r?\n/)) {
    const idx = line.indexOf(':');
    if (idx <= 0) continue;
    map.set(line.slice(0, idx), line.slice(idx + 1));
  }
  return map;
}

export function applyGraphicsPreset(instanceDir: string, presetId: GraphicsPresetId): GraphicsPreset {
  const preset = GRAPHICS_PRESETS.find((p) => p.id === presetId);
  if (!preset) throw new Error(`Неизвестный пресет: ${presetId}`);

  fs.mkdirSync(instanceDir, { recursive: true });
  const file = path.join(instanceDir, 'options.txt');
  const map = readOptionsTxt(instanceDir);
  for (const [k, v] of Object.entries(preset.values)) {
    map.set(k, v);
  }
  const lines = Array.from(map.entries()).map(([k, v]) => `${k}:${v}`);
  fs.writeFileSync(file, lines.join('\n') + '\n', 'utf-8');
  return preset;
}

export function listShaderPacks(instanceDir: string): { packs: string[]; active: string } {
  const spDir = path.join(instanceDir, 'shaderpacks');
  const packs = fs.existsSync(spDir)
    ? fs.readdirSync(spDir).filter((f) => f.toLowerCase().endsWith('.zip') || fs.statSync(path.join(spDir, f)).isDirectory())
    : [];
  const irisProps = path.join(instanceDir, 'config', 'iris.properties');
  let active = '';
  if (fs.existsSync(irisProps)) {
    const line = fs.readFileSync(irisProps, 'utf-8').split(/\r?\n/).find((l) => l.startsWith('shaderPack='));
    if (line) active = line.slice('shaderPack='.length).trim();
  }
  return { packs, active };
}

export function setActiveIrisShader(instanceDir: string, shaderName: string): void {
  const cfgDir = path.join(instanceDir, 'config');
  fs.mkdirSync(cfgDir, { recursive: true });
  const irisProps = path.join(cfgDir, 'iris.properties');
  const map = new Map<string, string>();
  if (fs.existsSync(irisProps)) {
    for (const line of fs.readFileSync(irisProps, 'utf-8').split(/\r?\n/)) {
      const idx = line.indexOf('=');
      if (idx > 0) map.set(line.slice(0, idx).trim(), line.slice(idx + 1).trim());
    }
  }
  map.set('shaderPack', shaderName);
  map.set('enableShaders', shaderName ? 'true' : 'false');
  fs.writeFileSync(
    irisProps,
    Array.from(map.entries()).map(([k, v]) => `${k}=${v}`).join('\n') + '\n',
    'utf-8'
  );
}
