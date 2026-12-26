import readline from 'node:readline';
import { InstanceConfig } from '../shared/types';
import { MinecraftCore } from '../main/minecraftCore';
import { CatalogService } from '../main/catalogService';
import { RecommendationEngine } from '../main/recommendationEngine';
import { CrashDoctor } from '../main/crashDoctor';
import { c, clearScreen, pauseScreen, promptText, renderHeader, selectMenu } from './ui';

type RGB = [number, number, number];
type Vec3 = [number, number, number];

interface Quad {
  verts: [Vec3, Vec3, Vec3, Vec3];
  color: RGB;
  specular?: number;
  emissive?: number;
  twoSided?: boolean;
}

export interface FloppyRenderState {
  yaw: number;
  pitch: number;
  insertProgress: number; // 0 = inspecting in hand, 1 = seated inside retro PC drive A:
  mounted: boolean;
  bootFrame: number; // 0 = idle, 1..10 = CRT booting animation
  autoSpin: boolean;
  width?: number;
  height?: number;
}

function hexToRgb(hex?: string, fallback: RGB = [27, 217, 106]): RGB {
  if (!hex) return fallback;
  const clean = hex.replace('#', '');
  if (clean.length !== 6) return fallback;
  const n = parseInt(clean, 16);
  if (!Number.isFinite(n)) return fallback;
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function loaderRgb(inst: InstanceConfig): RGB {
  if (inst.loader === 'rust') return [229, 148, 56];
  if (inst.loader === 'bedrock') return [72, 149, 239];
  if (inst.loader === 'neoforge') return [217, 122, 62];
  if (inst.loader === 'forge') return [120, 140, 195];
  if (inst.loader === 'quilt') return [154, 118, 224];
  if (inst.loader === 'fabric') return [27, 217, 106];
  return hexToRgb(inst.iconColor, [65, 198, 122]);
}

function rotXYZ(v: Vec3, yaw: number, pitch: number, roll = 0): Vec3 {
  let [x, y, z] = v;
  // Yaw (Y axis)
  const cy = Math.cos(yaw);
  const sy = Math.sin(yaw);
  const x1 = x * cy + z * sy;
  const z1 = -x * sy + z * cy;
  x = x1;
  z = z1;
  // Pitch (X axis)
  const cx = Math.cos(pitch);
  const sx = Math.sin(pitch);
  const y2 = y * cx - z * sx;
  const z2 = y * sx + z * cx;
  y = y2;
  z = z2;
  // Roll (Z axis)
  if (roll !== 0) {
    const cr = Math.cos(roll);
    const sr = Math.sin(roll);
    const x3 = x * cr - y * sr;
    const y3 = x * sr + y * cr;
    x = x3;
    y = y3;
  }
  return [x, y, z];
}

function addVec(a: Vec3, b: Vec3): Vec3 {
  return [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
}

function subVec(a: Vec3, b: Vec3): Vec3 {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

function cross(a: Vec3, b: Vec3): Vec3 {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}

function normalize(v: Vec3): Vec3 {
  const len = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / len, v[1] / len, v[2] / len];
}

function dot(a: Vec3, b: Vec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function shadeColor(base: RGB, normal: Vec3, specular = 0.25, emissive = 0): RGB {
  const light = normalize([0.45, 0.55, 0.72]);
  const n = normalize(normal);
  const ndl = Math.max(0, dot(n, light));
  const half = normalize([light[0], light[1], light[2] + 1]);
  const spec = Math.pow(Math.max(0, dot(n, half)), 12) * specular;
  const ambient = 0.34 + emissive;
  const intensity = Math.min(1.35, ambient + ndl * 0.68);
  return [
    Math.min(255, Math.round(base[0] * intensity + 255 * spec)),
    Math.min(255, Math.round(base[1] * intensity + 255 * spec)),
    Math.min(255, Math.round(base[2] * intensity + 255 * spec)),
  ];
}

function boxQuads(
  cx: number,
  cy: number,
  cz: number,
  hx: number,
  hy: number,
  hz: number,
  color: RGB,
  specular = 0.2,
  emissive = 0
): Quad[] {
  const p = (sx: number, sy: number, sz: number): Vec3 => [cx + sx * hx, cy + sy * hy, cz + sz * hz];
  return [
    { verts: [p(-1, -1, 1), p(1, -1, 1), p(1, 1, 1), p(-1, 1, 1)], color, specular, emissive }, // front +z
    { verts: [p(1, -1, -1), p(-1, -1, -1), p(-1, 1, -1), p(1, 1, -1)], color, specular, emissive }, // back -z
    { verts: [p(-1, 1, 1), p(1, 1, 1), p(1, 1, -1), p(-1, 1, -1)], color, specular, emissive }, // top +y
    { verts: [p(-1, -1, -1), p(1, -1, -1), p(1, -1, 1), p(-1, -1, 1)], color, specular, emissive }, // bottom -y
    { verts: [p(1, -1, 1), p(1, -1, -1), p(1, 1, -1), p(1, 1, 1)], color, specular, emissive }, // right +x
    { verts: [p(-1, -1, -1), p(-1, -1, 1), p(-1, 1, 1), p(-1, 1, -1)], color, specular, emissive }, // left -x
  ];
}

function buildFloppyMesh(shell: RGB, accent: RGB): Quad[] {
  const quads: Quad[] = [];
  const darkShell: RGB = [Math.round(shell[0] * 0.72), Math.round(shell[1] * 0.72), Math.round(shell[2] * 0.72)];
  const metal: RGB = [196, 204, 214];
  const slotDark: RGB = [26, 28, 34];
  const labelPaper: RGB = [242, 238, 228];
  const inkLine: RGB = [65, 76, 86];

  // Main 3.5" plastic casing (thick enough to read clearly in 3D!)
  quads.push(...boxQuads(0, 0, 0, 1.05, 1.08, 0.085, shell, 0.28));
  // Subtle recessed inner lip accent
  quads.push({
    verts: [[-0.95, 0.98, 0.09], [0.95, 0.98, 0.09], [0.95, 1.04, 0.09], [-0.95, 1.04, 0.09]],
    color: darkShell,
  });

  // FRONT: Silver sliding metal shutter at top
  quads.push({
    verts: [[-0.56, 0.42, 0.105], [0.46, 0.42, 0.105], [0.46, 1.08, 0.105], [-0.56, 1.08, 0.105]],
    color: metal,
    specular: 0.75,
  });
  // Dark shutter cutout window
  quads.push({
    verts: [[0.06, 0.50, 0.112], [0.34, 0.50, 0.112], [0.34, 0.98, 0.112], [0.06, 0.98, 0.112]],
    color: slotDark,
  });

  // FRONT: Paper label sticker
  quads.push({
    verts: [[-0.82, -0.92, 0.098], [0.82, -0.92, 0.098], [0.82, 0.22, 0.098], [-0.82, 0.22, 0.098]],
    color: labelPaper,
    specular: 0.05,
  });
  // Colored top stripe on sticker
  quads.push({
    verts: [[-0.82, 0.02, 0.103], [0.82, 0.02, 0.103], [0.82, 0.22, 0.103], [-0.82, 0.22, 0.103]],
    color: accent,
  });
  // Printed "mod list" ruled lines on front sticker
  for (let i = 0; i < 4; i++) {
    const y = -0.18 - i * 0.20;
    const len = i === 3 ? 0.42 : 0.68 - (i % 2) * 0.14;
    quads.push({
      verts: [[-0.68, y - 0.025, 0.104], [len, y - 0.025, 0.104], [len, y + 0.025, 0.104], [-0.68, y + 0.025, 0.104]],
      color: inkLine,
    });
  }

  // Write-protect notch (bottom-right dark square)
  quads.push({
    verts: [[0.78, -0.96, 0.098], [0.94, -0.96, 0.098], [0.94, -0.80, 0.098], [0.78, -0.80, 0.098]],
    color: slotDark,
  });

  // BACK: Silver metal shutter backside
  quads.push({
    verts: [[0.56, 0.42, -0.105], [-0.46, 0.42, -0.105], [-0.46, 1.08, -0.105], [0.56, 1.08, -0.105]],
    color: metal,
    specular: 0.72,
  });
  // BACK: Center metallic spindle hub (octagon approximation)
  const hubSteps = 8;
  const r = 0.34;
  for (let i = 0; i < hubSteps; i++) {
    const a0 = (i / hubSteps) * Math.PI * 2;
    const a1 = ((i + 1) / hubSteps) * Math.PI * 2;
    quads.push({
      verts: [
        [0, -0.12, -0.104],
        [Math.cos(a1) * r, -0.12 + Math.sin(a1) * r, -0.104],
        [Math.cos(a0) * r, -0.12 + Math.sin(a0) * r, -0.104],
        [0, -0.12, -0.104],
      ],
      color: [188, 196, 206],
      specular: 0.85,
    });
  }
  // Center square drive cutout on hub
  quads.push({
    verts: [[0.09, -0.21, -0.11], [-0.09, -0.21, -0.11], [-0.09, -0.03, -0.11], [0.09, -0.03, -0.11]],
    color: slotDark,
  });
  // Back mini spec label
  quads.push({
    verts: [[0.76, -0.92, -0.098], [-0.76, -0.92, -0.098], [-0.76, -0.58, -0.098], [0.76, -0.58, -0.098]],
    color: labelPaper,
  });

  return quads;
}

function buildRetroPcMesh(mounted: boolean, bootFrame: number): Quad[] {
  const quads: Quad[] = [];
  const beige: RGB = [206, 202, 186];
  const darkBezel: RGB = [42, 46, 54];
  const bayGray: RGB = [66, 70, 78];
  const slotBlack: RGB = [14, 16, 20];

  const screenColor: RGB =
    bootFrame > 0
      ? bootFrame % 2 === 0
        ? [38, 224, 118]
        : [16, 118, 62]
      : mounted
      ? [24, 165, 84]
      : [18, 56, 38];

  const ledColor: RGB =
    bootFrame > 0
      ? [72, 255, 140]
      : mounted
      ? [36, 235, 116]
      : [235, 168, 48];

  const playColor: RGB = mounted ? [27, 217, 106] : [88, 98, 108];

  // Desktop base chassis (with A:\ drive bay)
  quads.push(...boxQuads(0, -0.82, -0.15, 1.35, 0.34, 0.92, beige, 0.14));
  // Floppy bay front recess
  quads.push({
    verts: [[-0.95, -0.98, 0.785], [0.42, -0.98, 0.785], [0.42, -0.66, 0.785], [-0.95, -0.66, 0.785]],
    color: bayGray,
  });
  // Horizontal A:\ floppy slot
  quads.push({
    verts: [[-0.84, -0.85, 0.798], [0.22, -0.85, 0.798], [0.22, -0.76, 0.798], [-0.84, -0.76, 0.798]],
    color: slotBlack,
  });
  // Activity LED
  quads.push({
    verts: [[0.28, -0.84, 0.802], [0.38, -0.84, 0.802], [0.38, -0.76, 0.802], [0.28, -0.76, 0.802]],
    color: ledColor,
    emissive: 0.7,
  });
  // Raised physical PLAY button on right side of chassis
  quads.push(...boxQuads(0.86, -0.82, 0.81, 0.28, 0.14, 0.06, playColor, 0.35, mounted ? 0.32 : 0));

  // CRT Monitor housing sitting on top of desktop base
  quads.push(...boxQuads(0, 0.36, -0.18, 1.12, 0.84, 0.86, beige, 0.16));
  // CRT dark bezel
  quads.push({
    verts: [[-0.94, -0.28, 0.695], [0.94, -0.28, 0.695], [0.94, 1.02, 0.695], [-0.94, 1.02, 0.695]],
    color: darkBezel,
  });
  // Glowing phosphor CRT screen
  quads.push({
    verts: [[-0.80, -0.14, 0.708], [0.80, -0.14, 0.708], [0.80, 0.88, 0.708], [-0.80, 0.88, 0.708]],
    color: screenColor,
    emissive: 0.55,
    specular: 0.45,
  });
  // Phosphor scanline accents inside CRT
  for (let i = 0; i < 4; i++) {
    const sy = 0.08 + i * 0.20;
    const len = bootFrame > 0 ? 0.62 : mounted ? 0.46 - (i % 2) * 0.14 : 0.28;
    quads.push({
      verts: [[-0.64, sy - 0.025, 0.715], [-0.64 + len, sy - 0.025, 0.715], [-0.64 + len, sy + 0.025, 0.715], [-0.64, sy + 0.025, 0.715]],
      color: bootFrame > 0 ? [200, 255, 220] : [135, 250, 175],
      emissive: 0.8,
    });
  }

  return quads;
}

class Framebuffer {
  public w: number;
  public h: number;
  public rgb: Uint8Array;
  public zbuf: Float32Array;

  constructor(w: number, h: number, bg: RGB = [15, 17, 22]) {
    this.w = w;
    this.h = h;
    this.rgb = new Uint8Array(w * h * 3);
    this.zbuf = new Float32Array(w * h);
    this.clear(bg);
  }

  public clear(bg: RGB): void {
    for (let i = 0; i < this.w * this.h; i++) {
      this.rgb[i * 3] = bg[0];
      this.rgb[i * 3 + 1] = bg[1];
      this.rgb[i * 3 + 2] = bg[2];
      this.zbuf[i] = Infinity;
    }
    // Subtle desk horizon gradient
    for (let y = Math.floor(this.h * 0.72); y < this.h; y++) {
      const t = (y - this.h * 0.72) / (this.h * 0.28);
      const r = Math.round(bg[0] + t * 14);
      const g = Math.round(bg[1] + t * 17);
      const b = Math.round(bg[2] + t * 22);
      for (let x = 0; x < this.w; x++) {
        const idx = (y * this.w + x) * 3;
        this.rgb[idx] = r;
        this.rgb[idx + 1] = g;
        this.rgb[idx + 2] = b;
      }
    }
  }

  private drawTri(
    ax: number, ay: number, az: number,
    bx: number, by: number, bz: number,
    cx: number, cy: number, cz: number,
    col: RGB
  ): void {
    const minX = Math.max(0, Math.floor(Math.min(ax, bx, cx)));
    const maxX = Math.min(this.w - 1, Math.ceil(Math.max(ax, bx, cx)));
    const minY = Math.max(0, Math.floor(Math.min(ay, by, cy)));
    const maxY = Math.min(this.h - 1, Math.ceil(Math.max(ay, by, cy)));

    const denom = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy);
    if (Math.abs(denom) < 1e-6) return;

    for (let y = minY; y <= maxY; y++) {
      for (let x = minX; x <= maxX; x++) {
        const w1 = ((by - cy) * (x - cx) + (cx - bx) * (y - cy)) / denom;
        const w2 = ((cy - ay) * (x - cx) + (ax - cx) * (y - cy)) / denom;
        const w3 = 1 - w1 - w2;
        if (w1 >= -0.001 && w2 >= -0.001 && w3 >= -0.001) {
          const z = w1 * az + w2 * bz + w3 * cz;
          const pIdx = y * this.w + x;
          if (z < this.zbuf[pIdx]) {
            this.zbuf[pIdx] = z;
            const cIdx = pIdx * 3;
            this.rgb[cIdx] = col[0];
            this.rgb[cIdx + 1] = col[1];
            this.rgb[cIdx + 2] = col[2];
          }
        }
      }
    }
  }

  public renderQuads(
    quads: Quad[],
    transform: (v: Vec3) => Vec3,
    camDist: number,
    scale: number,
    cx: number,
    cy: number
  ): void {
    for (const q of quads) {
      const world = q.verts.map(transform) as [Vec3, Vec3, Vec3, Vec3];
      const e1 = subVec(world[1], world[0]);
      const e2 = subVec(world[2], world[0]);
      const normal = cross(e1, e2);
      // Simple backface cull in view space (camera at +Z looking toward -Z)
      const viewDir: Vec3 = [0, 0, camDist - (world[0][2] + world[2][2]) * 0.5];
      if (!q.twoSided && dot(normal, viewDir) <= 0) continue;

      const lit = shadeColor(q.color, normal, q.specular ?? 0.2, q.emissive ?? 0);
      const proj = world.map((v) => {
        const dz = Math.max(0.4, camDist - v[2]);
        const f = scale / dz;
        return [cx + v[0] * f, cy - v[1] * f, dz] as [number, number, number];
      });

      this.drawTri(
        proj[0][0], proj[0][1], proj[0][2],
        proj[1][0], proj[1][1], proj[1][2],
        proj[2][0], proj[2][1], proj[2][2],
        lit
      );
      this.drawTri(
        proj[0][0], proj[0][1], proj[0][2],
        proj[2][0], proj[2][1], proj[2][2],
        proj[3][0], proj[3][1], proj[3][2],
        lit
      );
    }
  }

  public toHalfBlockLines(): string[] {
    const lines: string[] = [];
    for (let y = 0; y < this.h - 1; y += 2) {
      let row = '';
      for (let x = 0; x < this.w; x++) {
        const top = (y * this.w + x) * 3;
        const bot = ((y + 1) * this.w + x) * 3;
        const tr = this.rgb[top], tg = this.rgb[top + 1], tb = this.rgb[top + 2];
        const br = this.rgb[bot], bg = this.rgb[bot + 1], bb = this.rgb[bot + 2];
        row += `\x1b[38;2;${tr};${tg};${tb};48;2;${br};${bg};${bb}m▀`;
      }
      lines.push(row + c.reset);
    }
    return lines;
  }
}

export function renderFloppyFrame(
  inst: InstanceConfig,
  modNames: string[],
  state: FloppyRenderState
): string {
  const W = state.width || 62;
  const H = state.height || 32; // 16 terminal rows
  const fb = new Framebuffer(W, H);

  const t = Math.max(0, Math.min(1, state.insertProgress));
  const ease = t * t * (3 - 2 * t);
  const shell = hexToRgb(inst.iconColor, loaderRgb(inst));
  const accent = loaderRgb(inst);

  // Retro CRT PC on the right (moves smoothly toward center as diskette inserts)
  const pcX = 1.65 - ease * 1.15;
  const pcY = 0.05;
  const pcZ = -0.75 + ease * 0.35;
  const pcYaw = -0.32 + ease * 0.24;
  const pcMesh = buildRetroPcMesh(state.mounted, state.bootFrame);
  fb.renderQuads(
    pcMesh,
    (v) => addVec(rotXYZ(v, pcYaw, 0.08), [pcX, pcY, pcZ]),
    5.4,
    54,
    W * 0.5,
    H * 0.54
  );

  // Floppy diskette (slides into the PC's A:\ drive slot when insertProgress -> 1)
  if (ease < 0.96 || !state.mounted) {
    const floppyMesh = buildFloppyMesh(shell, accent);
    const dScale = 1 - ease * 0.42;
    const dYaw = state.yaw * (1 - ease) + pcYaw * ease;
    const dPitch = state.pitch * (1 - ease) + (ease * -1.42);
    const dX = -1.25 * (1 - ease) + (pcX - 0.16) * ease;
    const dY = 0.02 * (1 - ease) + (pcY - 0.80) * ease;
    const dZ = 0.45 * (1 - ease) + (pcZ + 0.38) * ease;

    fb.renderQuads(
      floppyMesh,
      (v) => addVec(rotXYZ([v[0] * dScale, v[1] * dScale, v[2] * dScale], dYaw, dPitch), [dX, dY, dZ]),
      5.4,
      54,
      W * 0.5,
      H * 0.54
    );
  }

  const fbLines = fb.toHalfBlockLines();

  // Build side label panel showing the diskette face / back info & installed mods
  const normYaw = ((state.yaw % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
  const showingBack = normYaw > Math.PI * 0.5 && normYaw < Math.PI * 1.5;

  const panel: string[] = [];
  if (state.bootFrame > 0) {
    panel.push(`${c.bold}${c.green}A:\\> BOOTING...${c.reset}`);
    panel.push(`${c.dim}────────────────────────────${c.reset}`);
    panel.push(`${c.white}LOADING: ${inst.name.slice(0, 20)}${c.reset}`);
    panel.push(`${c.green}DRIVE A: READING [${'█'.repeat(Math.min(10, state.bootFrame))}${'░'.repeat(Math.max(0, 10 - state.bootFrame))}]${c.reset}`);
    panel.push(`${c.dim}Starting ${inst.loader.toUpperCase()} runtime...${c.reset}`);
  } else if (state.mounted) {
    panel.push(`${c.bold}${c.green}┌─ A:\\ MOUNTED ────────────┐${c.reset}`);
    panel.push(`${c.bold}${c.white}  ${inst.name.slice(0, 26)}${c.reset}`);
    panel.push(`  ${c.blue}${inst.loader.toUpperCase()}${c.reset} ${c.dim}${inst.mcVersion}${c.reset}`);
    panel.push(`  Модов: ${c.white}${modNames.length}${c.reset} · RAM: ${c.white}${(inst.ramMb / 1024).toFixed(1)} ГБ${c.reset}`);
    panel.push('');
    panel.push(`  ${c.bold}\x1b[48;2;27;217;106m\x1b[38;2;12;16;14m  ▶ PLAY  [Enter / P]  ${c.reset}`);
    panel.push('');
    panel.push(`  ${c.dim}[E] Извлечь дискету${c.reset}`);
    panel.push(`  ${c.dim}[M] Моды и поиск${c.reset}`);
  } else if (showingBack) {
    panel.push(`${c.bold}${c.blue}ОБРАТНАЯ СТОРОНА ДИСКЕТЫ${c.reset}`);
    panel.push(`${c.dim}────────────────────────────${c.reset}`);
    panel.push(`${c.white}${inst.name.slice(0, 26)}${c.reset}`);
    panel.push(`${c.dim}${inst.loader.toUpperCase()} · ${inst.mcVersion} · ${(inst.ramMb / 1024).toFixed(1)} ГБ${c.reset}`);
    panel.push(`${c.dim}Установлено модов: ${modNames.length}${c.reset}`);
    const rest = modNames.slice(0, 9);
    if (rest.length === 0) {
      panel.push(`  ${c.gray}(чистая дискета)${c.reset}`);
    } else {
      for (const m of rest) {
        panel.push(`  ${c.green}▪${c.reset} ${m.slice(0, 25)}`);
      }
      if (modNames.length > 9) {
        panel.push(`  ${c.dim}… ещё ${modNames.length - 9} (нажмите M)${c.reset}`);
      }
    }
  } else {
    panel.push(`${c.bold}${c.white}ЭТИКЕТКА: ${inst.name.slice(0, 18)}${c.reset}`);
    panel.push(`${c.dim}────────────────────────────${c.reset}`);
    panel.push(`${c.green}${inst.loader.toUpperCase()}${c.reset} · ${c.white}${inst.mcVersion}${c.reset} · ${c.dim}${(inst.ramMb / 1024).toFixed(1)} ГБ${c.reset}`);
    panel.push(`${c.dim}На дискете (${modNames.length} мод.):${c.reset}`);
    const shown = modNames.slice(0, 7);
    if (shown.length === 0) {
      panel.push(`  ${c.gray}Нет модов — [M] для поиска${c.reset}`);
    } else {
      for (const m of shown) {
        panel.push(`  ${c.green}•${c.reset} ${m.slice(0, 25)}`);
      }
      if (modNames.length > 7) {
        panel.push(`  ${c.dim}+ ещё ${modNames.length - 7} (A/D перевернуть)${c.reset}`);
      }
    }
    panel.push('');
    panel.push(`${c.dim}Авто-вращение: ${state.autoSpin ? `${c.green}ВКЛ${c.reset}` : 'ВЫКЛ'}`);
  }

  const out: string[] = [];
  for (let i = 0; i < fbLines.length; i++) {
    out.push(`${fbLines[i]}  ${panel[i] || ''}`);
  }
  return out.join('\n');
}

export interface FloppyDeckServices {
  mcCore: MinecraftCore;
  catalog: CatalogService;
  recs: RecommendationEngine;
  doctor: CrashDoctor;
  onLaunch: (instanceId: string) => Promise<void>;
}

async function openDisketteModsMenu(inst: InstanceConfig, s: FloppyDeckServices): Promise<void> {
  while (true) {
    const fresh = s.mcCore.getInstance(inst.id) || inst;
    const content = s.mcCore.getInstalledContent(fresh.id);
    const act = await selectMenu<string>({
      title: `Дискета «${fresh.name}» — Моды и поиск`,
      subtitle: [`${fresh.loader.toUpperCase()} · ${fresh.mcVersion} · Установлено: ${content.length}`],
      items: [
        { label: `▤ Список установленных модов (${content.length})`, value: 'list', description: 'Включение / отключение и удаление' },
        { label: '🔍 Поиск и установка модов (Modrinth)', value: 'search', description: 'Автоподбор под версию и загрузчик + зависимости' },
        { label: '✦ Умные рекомендации (Synergy)', value: 'synergy', description: 'Что ещё стоит записать на эту дискету' },
        { label: '🩺 Auto-Heal проверка совместимости', value: 'health' },
        { label: '← Вернуться к 3D-дискете', value: 'back' },
      ],
    });
    if (!act || act === 'back') return;

    try {
      if (act === 'list') {
        if (content.length === 0) {
          console.log(`\n  ${c.dim}На дискете пока нет модов.${c.reset}`);
          await pauseScreen();
          continue;
        }
        const modPick = await selectMenu({
          title: `Моды на «${fresh.name}»`,
          items: content.map((m) => ({
            label: `${m.enabled ? `${c.green}●` : `${c.gray}○`}${c.reset} ${m.name}`,
            badge: m.versionNumber || m.type,
            value: m,
          })),
        });
        if (modPick) {
          s.mcCore.toggleInstalledContent(fresh.id, modPick.id, !modPick.enabled);
        }
      } else if (act === 'search') {
        const q = await promptText('Поиск мода на Modrinth');
        if (!q) continue;
        clearScreen();
        renderHeader('Поиск модов...', [q]);
        const resSearch = await s.catalog.search({
          query: q,
          type: 'mod',
          source: 'modrinth',
          mcVersion: fresh.loader === 'rust' ? undefined : fresh.mcVersion,
          loader: fresh.loader === 'rust' ? undefined : fresh.loader,
          limit: 12,
        });
        if (resSearch.items.length === 0) {
          console.log(`\n  ${c.yellow}Ничего не найдено.${c.reset}`);
          await pauseScreen();
          continue;
        }
        const hit = await selectMenu({
          title: `Результаты: «${q}»`,
          items: resSearch.items.map((h) => ({
            label: h.title,
            badge: `${h.source}`,
            description: (h.description || '').slice(0, 72),
            value: h,
          })),
        });
        if (!hit) continue;
        clearScreen();
        renderHeader(`Установка: ${hit.title}`, [`→ ${fresh.name}`]);
        const res = await s.catalog.installCatalogItem(fresh.id, hit);
        console.log(`\n  ${c.green}✓${c.reset} Установлено файлов (с зависимостями): ${res.installed.length}`);
        await pauseScreen();
      } else if (act === 'synergy') {
        clearScreen();
        renderHeader('Подбор дополнений (Synergy)...', [fresh.name]);
        const items = await s.recs.getInstanceSynergy(fresh.id);
        if (items.length === 0) {
          console.log(`\n  ${c.dim}Сборка уже отлично сбалансирована.${c.reset}`);
          await pauseScreen();
          continue;
        }
        const pick = await selectMenu({
          title: `Рекомендации для «${fresh.name}»`,
          items: items.map((it) => ({
            label: it.title,
            badge: it.reason.slice(0, 28),
            description: it.description.slice(0, 70),
            value: it,
          })),
        });
        if (!pick) continue;
        const res = await s.catalog.installCatalogItem(fresh.id, {
          id: pick.projectId,
          projectId: pick.projectId,
          source: pick.source,
          slug: pick.slug,
          title: pick.title,
          description: pick.description,
          author: '',
          iconUrl: pick.iconUrl,
          categories: pick.categories,
          downloads: 0,
          updatedAt: new Date().toISOString(),
          type: pick.type,
          loaders: [fresh.loader],
          gameVersions: [fresh.mcVersion],
        });
        console.log(`\n  ${c.green}✓${c.reset} Записано на дискету (${res.installed.length} файл.)`);
        await pauseScreen();
      } else if (act === 'health') {
        clearScreen();
        renderHeader('Auto-Heal проверка...', [fresh.name]);
        const rep = await s.doctor.runHealthCheck(fresh.id);
        console.log(`\n  Статус: ${rep.ok ? `${c.green}OK${c.reset}` : `${c.yellow}Есть проблемы${c.reset}`} · Проверено модов: ${rep.scannedMods} · Замечаний: ${rep.issues.length}`);
        for (const iss of rep.issues.slice(0, 10)) {
          console.log(`  ${c.yellow}!${c.reset} ${iss.title} ${c.dim}${iss.detail}${c.reset}`);
        }
        await pauseScreen();
      }
    } catch (err) {
      console.log(`\n  ${c.red}✗${c.reset} ${(err as Error).message}`);
      await pauseScreen();
    }
  }
}

export async function runFloppy3DDeck(s: FloppyDeckServices): Promise<void> {
  if (!process.stdin.isTTY) {
    console.log(`${c.yellow}3D-режим с дискетами требует интерактивный терминал (TTY).${c.reset}`);
    return;
  }

  let selectedIdx = 0;
  let yaw = 0.25;
  let pitch = 0.14;
  let autoSpin = true;
  let insertProgress = 0;
  let targetInsert = 0;
  let mounted = false;
  let bootFrame = 0;

  while (true) {
    const instances = s.mcCore.getInstances();
    if (instances.length === 0) {
      clearScreen();
      renderHeader('3D-дискеты (Ретро-ПК)');
      console.log(`\n  ${c.yellow}Полка пуста — сначала создайте или импортируйте сборку.${c.reset}`);
      await pauseScreen();
      return;
    }
    if (selectedIdx >= instances.length) selectedIdx = instances.length - 1;
    const inst = instances[selectedIdx];
    const modNames = s.mcCore.getInstalledContent(inst.id).map((m) => m.name);

    const action = await new Promise<'quit' | 'mods' | 'launch'>((resolve) => {
      readline.emitKeypressEvents(process.stdin);
      const wasRaw = process.stdin.isRaw;
      process.stdin.setRawMode(true);
      process.stdin.resume();
      process.stdout.write('\x1b[?25l\x1b[2J');

      let closed = false;
      const cleanup = () => {
        if (closed) return;
        closed = true;
        clearInterval(timer);
        process.stdin.removeListener('keypress', onKey);
        process.stdin.setRawMode(Boolean(wasRaw));
        process.stdout.write('\x1b[?25h');
      };

      const draw = () => {
        const curInst = instances[selectedIdx] || inst;
        const curMods =
          curInst.id === inst.id
            ? modNames
            : s.mcCore.getInstalledContent(curInst.id).map((m) => m.name);

        const shelf = instances
          .map((it, i) => {
            const label = `[${i + 1}] ${it.name.slice(0, 12)}`;
            return i === selectedIdx
              ? `\x1b[48;2;27;217;106m\x1b[38;2;12;16;14m\x1b[1m ${label} ${c.reset}`
              : `${c.dim} ${label} ${c.reset}`;
          })
          .join(' ');

        const frame = renderFloppyFrame(curInst, curMods, {
          yaw,
          pitch,
          insertProgress,
          mounted,
          bootFrame,
          autoSpin,
        });

        const header = `${c.green}╭─ SHIROKIY 3D FLOPPY DECK ─────────────────────────────────────────────────────────────╮${c.reset}`;
        const controls = `${c.dim}[←/→] Полка  [A/D/W/S] Вращать 3D  [R] Авто  [M] Моды/Поиск  [Enter/E] Вставить/Play  [Q] Выход${c.reset}`;
        process.stdout.write(`\x1b[H${header}\n${frame}\n\n${c.bold}Полка:${c.reset} ${shelf}\n${controls}\x1b[J`);
      };

      const timer = setInterval(() => {
        if (bootFrame > 0) {
          bootFrame++;
          if (bootFrame > 10) {
            cleanup();
            resolve('launch');
            return;
          }
        } else {
          if (autoSpin && targetInsert === 0 && insertProgress < 0.05) {
            yaw += 0.07;
          }
          if (Math.abs(targetInsert - insertProgress) > 0.02) {
            insertProgress += (targetInsert - insertProgress) * 0.28;
            if (targetInsert === 1 && insertProgress >= 0.96) {
              insertProgress = 1;
              mounted = true;
            }
            if (targetInsert === 0 && insertProgress <= 0.04) {
              insertProgress = 0;
              mounted = false;
            }
          }
        }
        draw();
      }, 65);

      const onKey = (_str: string, key: readline.Key) => {
        if (!key) return;
        const k = (key.name || '').toLowerCase();
        if (key.ctrl && k === 'c') {
          cleanup();
          resolve('quit');
          return;
        }
        if (k === 'q' || k === 'escape') {
          cleanup();
          resolve('quit');
          return;
        }
        if (k === 'm') {
          cleanup();
          resolve('mods');
          return;
        }
        if (k === 'r') {
          autoSpin = !autoSpin;
          return;
        }
        if (k === 'left') {
          if (instances.length > 1) {
            selectedIdx = (selectedIdx - 1 + instances.length) % instances.length;
            mounted = false;
            targetInsert = 0;
            insertProgress = 0;
            bootFrame = 0;
          }
          return;
        }
        if (k === 'right') {
          if (instances.length > 1) {
            selectedIdx = (selectedIdx + 1) % instances.length;
            mounted = false;
            targetInsert = 0;
            insertProgress = 0;
            bootFrame = 0;
          }
          return;
        }
        if (/^[1-9]$/.test(k)) {
          const idx = parseInt(k, 10) - 1;
          if (idx < instances.length) {
            selectedIdx = idx;
            mounted = false;
            targetInsert = 0;
            insertProgress = 0;
            bootFrame = 0;
          }
          return;
        }
        if (k === 'a') {
          autoSpin = false;
          yaw -= 0.22;
          return;
        }
        if (k === 'd') {
          autoSpin = false;
          yaw += 0.22;
          return;
        }
        if (k === 'w') {
          pitch = Math.max(-0.9, pitch - 0.14);
          return;
        }
        if (k === 's') {
          pitch = Math.min(0.9, pitch + 0.14);
          return;
        }
        if (k === 'e' || k === 'backspace') {
          if (mounted || targetInsert === 1) {
            mounted = false;
            targetInsert = 0;
            bootFrame = 0;
          } else {
            autoSpin = false;
            targetInsert = 1;
          }
          return;
        }
        if (k === 'p') {
          if (mounted) {
            bootFrame = 1;
          } else {
            autoSpin = false;
            targetInsert = 1;
          }
          return;
        }
        if (k === 'return') {
          if (mounted) {
            bootFrame = 1;
          } else {
            autoSpin = false;
            targetInsert = 1;
          }
        }
      };

      process.stdin.on('keypress', onKey);
      draw();
    });

    if (action === 'quit') return;
    if (action === 'mods') {
      await openDisketteModsMenu(instances[selectedIdx], s);
    } else if (action === 'launch') {
      bootFrame = 0;
      await s.onLaunch(instances[selectedIdx].id);
    }
  }
}
