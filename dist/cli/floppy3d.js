"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.mapFloppyAction = mapFloppyAction;
exports.parseSgrMouseEvent = parseSgrMouseEvent;
exports.renderFloppyFrame = renderFloppyFrame;
exports.runFloppy3DDeck = runFloppy3DDeck;
const ui_1 = require("./ui");
// Compact 5x7 bitmap font (Latin + Cyrillic + digits + punctuation)
const FONT_5X7 = {
    ' ': ['00000', '00000', '00000', '00000', '00000', '00000', '00000'],
    '.': ['00000', '00000', '00000', '00000', '00000', '01100', '01100'],
    ',': ['00000', '00000', '00000', '00000', '01100', '00100', '01000'],
    ':': ['00000', '01100', '01100', '00000', '01100', '01100', '00000'],
    '-': ['00000', '00000', '00000', '11111', '00000', '00000', '00000'],
    '+': ['00000', '00100', '00100', '11111', '00100', '00100', '00000'],
    '/': ['00001', '00010', '00010', '00100', '01000', '01000', '10000'],
    '\\': ['10000', '01000', '01000', '00100', '00010', '00010', '00001'],
    '(': ['00010', '00100', '01000', '01000', '01000', '00100', '00010'],
    ')': ['01000', '00100', '00010', '00010', '00010', '00100', '01000'],
    '>': ['10000', '01000', '00100', '00010', '00100', '01000', '10000'],
    '0': ['01110', '10001', '10011', '10101', '11001', '10001', '01110'],
    '1': ['00100', '01100', '00100', '00100', '00100', '00100', '01110'],
    '2': ['01110', '10001', '00001', '00110', '01000', '10000', '11111'],
    '3': ['11110', '00001', '00001', '01110', '00001', '00001', '11110'],
    '4': ['00010', '00110', '01010', '10010', '11111', '00010', '00010'],
    '5': ['11111', '10000', '11110', '00001', '00001', '10001', '01110'],
    '6': ['01110', '10000', '10000', '11110', '10001', '10001', '01110'],
    '7': ['11111', '00001', '00010', '00100', '01000', '01000', '01000'],
    '8': ['01110', '10001', '10001', '01110', '10001', '10001', '01110'],
    '9': ['01110', '10001', '10001', '01111', '00001', '00010', '01100'],
    'A': ['01110', '10001', '10001', '11111', '10001', '10001', '10001'],
    'B': ['11110', '10001', '10001', '11110', '10001', '10001', '11110'],
    'C': ['01110', '10001', '10000', '10000', '10000', '10001', '01110'],
    'D': ['11100', '10010', '10001', '10001', '10001', '10010', '11100'],
    'E': ['11111', '10000', '10000', '11110', '10000', '10000', '11111'],
    'F': ['11111', '10000', '10000', '11110', '10000', '10000', '10000'],
    'G': ['01110', '10001', '10000', '10111', '10001', '10001', '01110'],
    'H': ['10001', '10001', '10001', '11111', '10001', '10001', '10001'],
    'I': ['01110', '00100', '00100', '00100', '00100', '00100', '01110'],
    'J': ['00111', '00010', '00010', '00010', '10010', '10010', '01100'],
    'K': ['10001', '10010', '10100', '11000', '10100', '10010', '10001'],
    'L': ['10000', '10000', '10000', '10000', '10000', '10000', '11111'],
    'M': ['10001', '11011', '10101', '10101', '10001', '10001', '10001'],
    'N': ['10001', '11001', '10101', '10011', '10001', '10001', '10001'],
    'O': ['01110', '10001', '10001', '10001', '10001', '10001', '01110'],
    'P': ['11110', '10001', '10001', '11110', '10000', '10000', '10000'],
    'Q': ['01110', '10001', '10001', '10001', '10101', '10010', '01101'],
    'R': ['11110', '10001', '10001', '11110', '10100', '10010', '10001'],
    'S': ['01111', '10000', '10000', '01110', '00001', '00001', '11110'],
    'T': ['11111', '00100', '00100', '00100', '00100', '00100', '00100'],
    'U': ['10001', '10001', '10001', '10001', '10001', '10001', '01110'],
    'V': ['10001', '10001', '10001', '10001', '10001', '01010', '00100'],
    'W': ['10001', '10001', '10001', '10101', '10101', '11011', '10001'],
    'X': ['10001', '10001', '01010', '00100', '01010', '10001', '10001'],
    'Y': ['10001', '10001', '01010', '00100', '00100', '00100', '00100'],
    'Z': ['11111', '00001', '00010', '00100', '01000', '10000', '11111'],
    'А': ['01110', '10001', '10001', '11111', '10001', '10001', '10001'],
    'Б': ['11111', '10000', '10000', '11110', '10001', '10001', '11110'],
    'В': ['11110', '10001', '10001', '11110', '10001', '10001', '11110'],
    'Г': ['11111', '10000', '10000', '10000', '10000', '10000', '10000'],
    'Д': ['00110', '01010', '01010', '01010', '01010', '11111', '10001'],
    'Е': ['11111', '10000', '10000', '11110', '10000', '10000', '11111'],
    'Ё': ['01010', '11111', '10000', '11110', '10000', '10000', '11111'],
    'Ж': ['10101', '10101', '01110', '00100', '01110', '10101', '10101'],
    'З': ['01110', '10001', '00001', '00110', '00001', '10001', '01110'],
    'И': ['10001', '10011', '10101', '10101', '11001', '10001', '10001'],
    'Й': ['01110', '00000', '10011', '10101', '11001', '10001', '10001'],
    'К': ['10001', '10010', '10100', '11000', '10100', '10010', '10001'],
    'Л': ['00111', '01001', '01001', '01001', '01001', '10001', '10001'],
    'М': ['10001', '11011', '10101', '10101', '10001', '10001', '10001'],
    'Н': ['10001', '10001', '10001', '11111', '10001', '10001', '10001'],
    'О': ['01110', '10001', '10001', '10001', '10001', '10001', '01110'],
    'П': ['11111', '10001', '10001', '10001', '10001', '10001', '10001'],
    'Р': ['11110', '10001', '10001', '11110', '10000', '10000', '10000'],
    'С': ['01110', '10001', '10000', '10000', '10000', '10001', '01110'],
    'Т': ['11111', '00100', '00100', '00100', '00100', '00100', '00100'],
    'У': ['10001', '10001', '01001', '00111', '00001', '00010', '01100'],
    'Ф': ['00100', '01110', '10101', '10101', '01110', '00100', '00100'],
    'Х': ['10001', '10001', '01010', '00100', '01010', '10001', '10001'],
    'Ц': ['10010', '10010', '10010', '10010', '10010', '11111', '00001'],
    'Ч': ['10001', '10001', '10001', '01111', '00001', '00001', '00001'],
    'Ш': ['10101', '10101', '10101', '10101', '10101', '10101', '11111'],
    'Щ': ['10101', '10101', '10101', '10101', '10101', '11111', '00001'],
    'Ь': ['10000', '10000', '10000', '11110', '10001', '10001', '11110'],
    'Ы': ['10001', '10001', '10001', '11101', '10011', '10011', '11101'],
    'Ъ': ['11000', '01000', '01000', '01110', '01001', '01001', '01110'],
    'Э': ['01110', '10001', '00001', '00111', '00001', '10001', '01110'],
    'Ю': ['10010', '10101', '10101', '11101', '10101', '10101', '10010'],
    'Я': ['01111', '10001', '10001', '01111', '00101', '01001', '10001'],
};
function makeTex(w, h, bg) {
    const data = new Uint8Array(w * h * 3);
    for (let i = 0; i < w * h; i++) {
        data[i * 3] = bg[0];
        data[i * 3 + 1] = bg[1];
        data[i * 3 + 2] = bg[2];
    }
    return { w, h, data };
}
function texRect(tex, x0, y0, rw, rh, col) {
    const xe = Math.min(tex.w, x0 + rw);
    const ye = Math.min(tex.h, y0 + rh);
    for (let y = Math.max(0, y0); y < ye; y++) {
        for (let x = Math.max(0, x0); x < xe; x++) {
            const idx = (y * tex.w + x) * 3;
            tex.data[idx] = col[0];
            tex.data[idx + 1] = col[1];
            tex.data[idx + 2] = col[2];
        }
    }
}
function texText(tex, text, x0, y0, col, scale = 1) {
    const up = text.toUpperCase();
    let cx = x0;
    for (const ch of up) {
        const glyph = FONT_5X7[ch] || FONT_5X7[' '];
        for (let r = 0; r < 7; r++) {
            for (let colIdx = 0; colIdx < 5; colIdx++) {
                if (glyph[r][colIdx] === '1') {
                    texRect(tex, cx + colIdx * scale, y0 + r * scale, scale, scale, col);
                }
            }
        }
        cx += 6 * scale;
        if (cx >= tex.w - 2)
            break;
    }
}
function hexToRgb(hex, fallback = [27, 217, 106]) {
    if (!hex)
        return fallback;
    const clean = hex.replace('#', '');
    if (clean.length !== 6)
        return fallback;
    const n = parseInt(clean, 16);
    if (!Number.isFinite(n))
        return fallback;
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
function loaderRgb(inst) {
    if (inst.loader === 'rust')
        return [229, 148, 56];
    if (inst.loader === 'bedrock')
        return [72, 149, 239];
    if (inst.loader === 'neoforge')
        return [217, 122, 62];
    if (inst.loader === 'forge')
        return [120, 140, 195];
    if (inst.loader === 'quilt')
        return [154, 118, 224];
    if (inst.loader === 'fabric')
        return [27, 217, 106];
    return hexToRgb(inst.iconColor, [65, 198, 122]);
}
function makeFrontStickerTex(inst, modNames, accent) {
    const tex = makeTex(90, 68, [244, 240, 230]);
    // Colored top header stripe
    texRect(tex, 0, 0, 90, 16, accent);
    texText(tex, `${inst.loader.toUpperCase()} ${inst.mcVersion}`.slice(0, 14), 4, 4, [15, 18, 22], 1);
    // Title line
    texText(tex, inst.name.slice(0, 14), 4, 20, [20, 24, 32], 1);
    texRect(tex, 4, 29, 82, 1, [160, 156, 146]);
    // Ruled lines + mod names
    const shown = modNames.slice(0, 4);
    if (shown.length === 0) {
        texText(tex, `MODS: 0`, 4, 33, [85, 92, 104], 1);
        texText(tex, `PRESS M`, 4, 45, accent, 1);
    }
    else {
        for (let i = 0; i < shown.length; i++) {
            texText(tex, shown[i].slice(0, 14), 4, 32 + i * 9, [38, 46, 58], 1);
        }
    }
    return tex;
}
function makeBackStickerTex(inst, modNames) {
    const tex = makeTex(90, 40, [238, 234, 224]);
    texRect(tex, 0, 0, 90, 10, [48, 54, 66]);
    texText(tex, `MODS: ${modNames.length}`, 4, 2, [235, 240, 245], 1);
    const shown = modNames.slice(0, 3);
    if (shown.length === 0) {
        texText(tex, `${(inst.ramMb / 1024).toFixed(1)}GB RAM`, 4, 15, [48, 54, 66], 1);
    }
    else {
        for (let i = 0; i < shown.length; i++) {
            texText(tex, shown[i].slice(0, 14), 4, 12 + i * 9, [35, 42, 52], 1);
        }
    }
    return tex;
}
function makeCrtScreenTex(inst, mounted, bootFrame) {
    const bg = bootFrame > 0 ? (bootFrame % 2 === 0 ? [22, 64, 38] : [14, 44, 26]) : mounted ? [12, 46, 26] : [10, 26, 20];
    const tex = makeTex(86, 54, bg);
    const bright = [72, 245, 136];
    const soft = [42, 185, 98];
    if (bootFrame > 0) {
        texText(tex, 'SHIROKIY OS', 4, 6, bright, 1);
        texText(tex, 'BOOT A:\\...', 4, 18, bright, 1);
        const barW = Math.min(76, Math.round((bootFrame / 10) * 76));
        texRect(tex, 4, 30, 76, 8, [24, 60, 38]);
        texRect(tex, 4, 30, barW, 8, bright);
    }
    else if (mounted) {
        texText(tex, 'A:\\MOUNTED', 4, 5, bright, 1);
        texText(tex, inst.name.slice(0, 13), 4, 17, [230, 255, 236], 1);
        texText(tex, `${inst.loader.toUpperCase()}`, 4, 28, soft, 1);
        texRect(tex, 4, 39, 64, 11, bright);
        texText(tex, '> PLAY', 12, 41, [8, 22, 14], 1);
    }
    else {
        texText(tex, 'SHIROKIY PC', 4, 6, bright, 1);
        texText(tex, 'A:\\EMPTY', 4, 20, soft, 1);
        texText(tex, 'PRESS ENTER', 4, 34, soft, 1);
    }
    return tex;
}
function rotXYZ(v, yaw, pitch) {
    let [x, y, z] = v;
    const cy = Math.cos(yaw);
    const sy = Math.sin(yaw);
    const x1 = x * cy + z * sy;
    const z1 = -x * sy + z * cy;
    x = x1;
    z = z1;
    const cx = Math.cos(pitch);
    const sx = Math.sin(pitch);
    const y2 = y * cx - z * sx;
    const z2 = y * sx + z * cx;
    return [x, y2, z2];
}
function addVec(a, b) {
    return [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
}
function subVec(a, b) {
    return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}
function cross(a, b) {
    return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}
function normalize(v) {
    const len = Math.hypot(v[0], v[1], v[2]) || 1;
    return [v[0] / len, v[1] / len, v[2] / len];
}
function dot(a, b) {
    return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}
function computeLight(normal, specular = 0.25, emissive = 0) {
    const light = normalize([0.42, 0.58, 0.72]);
    const n = normalize(normal);
    const ndl = Math.max(0, dot(n, light));
    const half = normalize([light[0], light[1], light[2] + 1]);
    const spec = Math.pow(Math.max(0, dot(n, half)), 12) * specular;
    const intensity = Math.min(1.25, 0.42 + emissive + ndl * 0.62);
    return { intensity, spec };
}
function boxQuads(cx, cy, cz, hx, hy, hz, color, specular = 0.2, emissive = 0) {
    const p = (sx, sy, sz) => [cx + sx * hx, cy + sy * hy, cz + sz * hz];
    return [
        { verts: [p(-1, -1, 1), p(1, -1, 1), p(1, 1, 1), p(-1, 1, 1)], color, specular, emissive },
        { verts: [p(1, -1, -1), p(-1, -1, -1), p(-1, 1, -1), p(1, 1, -1)], color, specular, emissive },
        { verts: [p(-1, 1, 1), p(1, 1, 1), p(1, 1, -1), p(-1, 1, -1)], color, specular, emissive },
        { verts: [p(-1, -1, -1), p(1, -1, -1), p(1, -1, 1), p(-1, -1, 1)], color, specular, emissive },
        { verts: [p(1, -1, 1), p(1, -1, -1), p(1, 1, -1), p(1, 1, 1)], color, specular, emissive },
        { verts: [p(-1, -1, -1), p(-1, -1, 1), p(-1, 1, 1), p(-1, 1, -1)], color, specular, emissive },
    ];
}
function buildFloppyMesh(shell, frontTex, backTex) {
    const quads = [];
    const metal = [196, 204, 214];
    const slotDark = [22, 24, 30];
    quads.push(...boxQuads(0, 0, 0, 1.06, 1.12, 0.085, shell, 0.28));
    // FRONT: Silver sliding metal shutter
    quads.push({
        verts: [[-0.58, 0.48, 0.102], [0.46, 0.48, 0.102], [0.46, 1.12, 0.102], [-0.58, 1.12, 0.102]],
        color: metal, specular: 0.78,
    });
    quads.push({
        verts: [[0.06, 0.56, 0.108], [0.34, 0.56, 0.108], [0.34, 1.02, 0.108], [0.06, 1.02, 0.108]],
        color: slotDark,
    });
    // FRONT: UV-mapped paper label with crisp text!
    quads.push({
        verts: [[-0.90, -0.96, 0.098], [0.90, -0.96, 0.098], [0.90, 0.36, 0.098], [-0.90, 0.36, 0.098]],
        uvs: [[0, 1], [1, 1], [1, 0], [0, 0]],
        texture: frontTex,
        color: [244, 240, 230],
        specular: 0.04,
    });
    // Write-protect hole
    quads.push({
        verts: [[0.78, -1.04, 0.099], [0.95, -1.04, 0.099], [0.95, -0.88, 0.099], [0.78, -0.88, 0.099]],
        color: slotDark,
    });
    // BACK: shutter + shiny metallic spindle hub
    quads.push({
        verts: [[0.58, 0.48, -0.102], [-0.46, 0.48, -0.102], [-0.46, 1.12, -0.102], [0.58, 1.12, -0.102]],
        color: metal, specular: 0.72,
    });
    const hubSteps = 10;
    const r = 0.33;
    for (let i = 0; i < hubSteps; i++) {
        const a0 = (i / hubSteps) * Math.PI * 2;
        const a1 = ((i + 1) / hubSteps) * Math.PI * 2;
        quads.push({
            verts: [
                [0, 0.04, -0.104],
                [Math.cos(a1) * r, 0.04 + Math.sin(a1) * r, -0.104],
                [Math.cos(a0) * r, 0.04 + Math.sin(a0) * r, -0.104],
                [0, 0.04, -0.104],
            ],
            color: [192, 200, 210],
            specular: 0.88,
        });
    }
    quads.push({
        verts: [[0.09, -0.05, -0.108], [-0.09, -0.05, -0.108], [-0.09, 0.13, -0.108], [0.09, 0.13, -0.108]],
        color: slotDark,
    });
    // BACK: UV-mapped mod summary sticker
    quads.push({
        verts: [[0.86, -0.96, -0.099], [-0.86, -0.96, -0.099], [-0.86, -0.34, -0.099], [0.86, -0.34, -0.099]],
        uvs: [[0, 1], [1, 1], [1, 0], [0, 0]],
        texture: backTex,
        color: [238, 234, 224],
        specular: 0.04,
    });
    return quads;
}
function buildRetroPcAndDeskMesh(screenTex, mounted, bootFrame) {
    const quads = [];
    const beige = [204, 198, 180];
    const darkBezel = [38, 42, 50];
    const bayGray = [62, 66, 74];
    const slotBlack = [12, 14, 18];
    const keyLight = [184, 180, 166];
    const ledColor = bootFrame > 0 ? [84, 255, 148] : mounted ? [34, 230, 114] : [235, 166, 46];
    const playColor = mounted ? [27, 217, 106] : [86, 94, 104];
    // Desktop base chassis
    quads.push(...boxQuads(0, -0.82, -0.15, 1.38, 0.34, 0.90, beige, 0.15));
    quads.push({
        verts: [[-0.95, -0.98, 0.76], [0.42, -0.98, 0.76], [0.42, -0.66, 0.76], [-0.95, -0.66, 0.76]],
        color: bayGray,
    });
    quads.push({
        verts: [[-0.84, -0.85, 0.77], [0.22, -0.85, 0.77], [0.22, -0.76, 0.77], [-0.84, -0.76, 0.77]],
        color: slotBlack,
    });
    quads.push({
        verts: [[0.28, -0.84, 0.78], [0.38, -0.84, 0.78], [0.38, -0.76, 0.78], [0.28, -0.76, 0.78]],
        color: ledColor, emissive: 0.72,
    });
    // Physical PLAY button
    quads.push(...boxQuads(0.86, -0.82, 0.79, 0.28, 0.14, 0.06, playColor, 0.35, mounted ? 0.32 : 0));
    // CRT Monitor housing
    quads.push(...boxQuads(0, 0.36, -0.18, 1.16, 0.84, 0.84, beige, 0.16));
    quads.push({
        verts: [[-0.98, -0.28, 0.675], [0.98, -0.28, 0.675], [0.98, 1.02, 0.675], [-0.98, 1.02, 0.675]],
        color: darkBezel,
    });
    // Live UV-mapped CRT screen!
    quads.push({
        verts: [[-0.86, -0.16, 0.688], [0.86, -0.16, 0.688], [0.86, 0.90, 0.688], [-0.86, 0.90, 0.688]],
        uvs: [[0, 1], [1, 1], [1, 0], [0, 0]],
        texture: screenTex,
        color: [24, 180, 96],
        emissive: 0.65,
        specular: 0.35,
    });
    // 3D Mechanical Keyboard in front of PC
    quads.push(...boxQuads(-0.08, -1.16, 1.24, 1.24, 0.08, 0.36, [172, 168, 154], 0.12));
    for (let r = 0; r < 3; r++) {
        quads.push({
            verts: [[-1.12, -1.07, 1.02 + r * 0.16], [0.96, -1.07, 1.02 + r * 0.16], [0.96, -1.07, 1.12 + r * 0.16], [-1.12, -1.07, 1.12 + r * 0.16]],
            color: keyLight,
        });
    }
    return quads;
}
let cachedBackdrop = null;
class Framebuffer {
    w;
    h;
    rgb;
    zbuf;
    constructor(w, h) {
        this.w = w;
        this.h = h;
        this.rgb = new Uint8Array(w * h * 3);
        this.zbuf = new Float32Array(w * h);
        this.paintRoomBackdrop();
    }
    paintRoomBackdrop() {
        if (cachedBackdrop && cachedBackdrop.w === this.w && cachedBackdrop.h === this.h) {
            this.rgb.set(cachedBackdrop.rgb);
            this.zbuf.fill(Infinity);
            return;
        }
        const deskStartY = Math.floor(this.h * 0.64);
        for (let y = 0; y < this.h; y++) {
            for (let x = 0; x < this.w; x++) {
                const idx = (y * this.w + x) * 3;
                if (y < deskStartY) {
                    // Warm dark studio room wall with subtle overhead lamp glow
                    const nx = (x / this.w - 0.56) * 2;
                    const ny = (y / deskStartY - 0.18) * 1.4;
                    const glow = Math.max(0, 1 - Math.hypot(nx, ny) * 0.85);
                    const plank = ((x % 14 === 0) ? -4 : 0);
                    this.rgb[idx] = Math.max(10, Math.min(255, Math.round(24 + glow * 30 + plank)));
                    this.rgb[idx + 1] = Math.max(12, Math.min(255, Math.round(27 + glow * 26 + plank)));
                    this.rgb[idx + 2] = Math.max(16, Math.min(255, Math.round(35 + glow * 20 + plank)));
                }
                else {
                    // Perspective oak desk surface
                    const t = (y - deskStartY) / Math.max(1, this.h - deskStartY);
                    const grain = (Math.sin(y * 0.85) * 4 + (((x + Math.floor(t * 20)) % 18 === 0) ? -5 : 0));
                    const spot = Math.max(0, 1 - Math.abs(x / this.w - 0.55) * 1.5);
                    this.rgb[idx] = Math.max(12, Math.min(255, Math.round(52 + t * 24 + spot * 28 + grain)));
                    this.rgb[idx + 1] = Math.max(10, Math.min(255, Math.round(38 + t * 18 + spot * 18 + grain * 0.7)));
                    this.rgb[idx + 2] = Math.max(8, Math.min(255, Math.round(28 + t * 10 + spot * 8 + grain * 0.4)));
                }
                this.zbuf[y * this.w + x] = Infinity;
            }
        }
        cachedBackdrop = { w: this.w, h: this.h, rgb: this.rgb.slice() };
    }
    drawTri(ax, ay, az, au, av, bx, by, bz, bu, bv, cx, cy, cz, cu, cv, col, intensity, spec, texture) {
        const minX = Math.max(0, Math.floor(Math.min(ax, bx, cx)));
        const maxX = Math.min(this.w - 1, Math.ceil(Math.max(ax, bx, cx)));
        const minY = Math.max(0, Math.floor(Math.min(ay, by, cy)));
        const maxY = Math.min(this.h - 1, Math.ceil(Math.max(ay, by, cy)));
        const denom = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy);
        if (Math.abs(denom) < 1e-6)
            return;
        const flatR = Math.min(255, Math.round(col[0] * intensity + 255 * spec));
        const flatG = Math.min(255, Math.round(col[1] * intensity + 255 * spec));
        const flatB = Math.min(255, Math.round(col[2] * intensity + 255 * spec));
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
                        if (texture) {
                            const u = Math.max(0, Math.min(0.999, w1 * au + w2 * bu + w3 * cu));
                            const v = Math.max(0, Math.min(0.999, w1 * av + w2 * bv + w3 * cv));
                            const tx = Math.floor(u * texture.w);
                            const ty = Math.floor(v * texture.h);
                            const ti = (ty * texture.w + tx) * 3;
                            this.rgb[cIdx] = Math.min(255, Math.round(texture.data[ti] * intensity + 255 * spec));
                            this.rgb[cIdx + 1] = Math.min(255, Math.round(texture.data[ti + 1] * intensity + 255 * spec));
                            this.rgb[cIdx + 2] = Math.min(255, Math.round(texture.data[ti + 2] * intensity + 255 * spec));
                        }
                        else {
                            this.rgb[cIdx] = flatR;
                            this.rgb[cIdx + 1] = flatG;
                            this.rgb[cIdx + 2] = flatB;
                        }
                    }
                }
            }
        }
    }
    renderQuads(quads, transform, camDist, scale, cx, cy) {
        for (const q of quads) {
            const world = q.verts.map(transform);
            const normal = cross(subVec(world[1], world[0]), subVec(world[2], world[0]));
            const viewDir = [0, 0, camDist - (world[0][2] + world[2][2]) * 0.5];
            if (!q.twoSided && dot(normal, viewDir) <= 0)
                continue;
            const { intensity, spec } = computeLight(normal, q.specular ?? 0.2, q.emissive ?? 0);
            const uvs = q.uvs || [[0, 0], [1, 0], [1, 1], [0, 1]];
            const proj = world.map((v) => {
                const dz = Math.max(0.4, camDist - v[2]);
                const f = scale / dz;
                return [cx + v[0] * f, cy - v[1] * f, dz];
            });
            this.drawTri(proj[0][0], proj[0][1], proj[0][2], uvs[0][0], uvs[0][1], proj[1][0], proj[1][1], proj[1][2], uvs[1][0], uvs[1][1], proj[2][0], proj[2][1], proj[2][2], uvs[2][0], uvs[2][1], q.color, intensity, spec, q.texture);
            this.drawTri(proj[0][0], proj[0][1], proj[0][2], uvs[0][0], uvs[0][1], proj[2][0], proj[2][1], proj[2][2], uvs[2][0], uvs[2][1], proj[3][0], proj[3][1], proj[3][2], uvs[3][0], uvs[3][1], q.color, intensity, spec, q.texture);
        }
    }
    toHalfBlockLines() {
        const lines = [];
        for (let y = 0; y < this.h - 1; y += 2) {
            let row = '';
            for (let x = 0; x < this.w; x++) {
                const top = (y * this.w + x) * 3;
                const bot = ((y + 1) * this.w + x) * 3;
                row += `\x1b[38;2;${this.rgb[top]};${this.rgb[top + 1]};${this.rgb[top + 2]};48;2;${this.rgb[bot]};${this.rgb[bot + 1]};${this.rgb[bot + 2]}m▀`;
            }
            lines.push(row + ui_1.c.reset);
        }
        return lines;
    }
}
function mapFloppyAction(str, keyName) {
    const k = (keyName || '').toLowerCase();
    const ch = (str || '').toLowerCase();
    if (k === 'escape' || k === 'q' || ch === 'й')
        return 'quit';
    if (k === 'm' || ch === 'ь')
        return 'mods';
    if (k === 'r' || ch === 'к')
        return 'spin';
    if (k === 'a' || ch === 'ф')
        return 'rot_left';
    if (k === 'd' || ch === 'в')
        return 'rot_right';
    if (k === 'w' || ch === 'ц')
        return 'tilt_up';
    if (k === 's' || ch === 'ы')
        return 'tilt_down';
    if (k === 'left')
        return 'prev';
    if (k === 'right' || k === 'tab')
        return 'next';
    if (k === 'e' || k === 'backspace' || ch === 'у')
        return 'eject_toggle';
    if (k === 'p' || ch === 'з')
        return 'play';
    if (k === 'return' || k === 'enter')
        return 'enter';
    if (/^[1-9]$/.test(ch))
        return `slot_${ch}`;
    return null;
}
function parseSgrMouseEvent(seq) {
    const m = seq.match(/\x1b\[<(\d+);(\d+);(\d+)([Mm])/);
    if (!m)
        return null;
    return {
        btn: parseInt(m[1], 10),
        x: parseInt(m[2], 10),
        y: parseInt(m[3], 10),
        down: m[4] === 'M',
    };
}
function renderFloppyFrame(inst, modNames, state, allInstances = [inst]) {
    const cols = process.stdout.columns || 120;
    const rows = process.stdout.rows || 34;
    const sideW = cols >= 112 ? 36 : 30;
    const W = state.width || Math.max(58, cols - sideW - 3);
    const H = state.height || Math.max(32, (rows - 5) * 2);
    const scale = Math.min(W * 0.72, H * 1.18);
    const fb = new Framebuffer(W, H);
    const t = Math.max(0, Math.min(1, state.insertProgress));
    const ease = t * t * (3 - 2 * t);
    const shell = hexToRgb(inst.iconColor, loaderRgb(inst));
    const accent = loaderRgb(inst);
    // Back wooden wall shelf + miniature 3D floppy diskettes for all other instances
    const shelfMesh = boxQuads(-1.25, 1.48, -2.05, 2.35, 0.08, 0.36, [118, 84, 56], 0.12);
    fb.renderQuads(shelfMesh, (v) => v, 5.2, scale, W * 0.5, H * 0.56);
    const shelfCount = Math.min(allInstances.length, 6);
    for (let i = 0; i < shelfCount; i++) {
        if (i === (state.selectedIndex ?? 0))
            continue; // pulled off shelf!
        const other = allInstances[i];
        const miniX = -3.1 + i * 0.72;
        const mini = boxQuads(miniX, 1.88, -2.02, 0.24, 0.32, 0.04, hexToRgb(other.iconColor, loaderRgb(other)), 0.2);
        fb.renderQuads(mini, (v) => v, 5.2, scale, W * 0.5, H * 0.56);
    }
    // Retro CRT workstation + 3D mechanical keyboard on desk
    const pcX = 1.68 - ease * 1.25;
    const pcY = -0.10;
    const pcZ = -0.65 + ease * 0.38;
    const pcYaw = -0.34 + ease * 0.26;
    const screenTex = makeCrtScreenTex(inst, state.mounted, state.bootFrame);
    const pcMesh = buildRetroPcAndDeskMesh(screenTex, state.mounted, state.bootFrame);
    fb.renderQuads(pcMesh, (v) => addVec(rotXYZ(v, pcYaw, 0.10), [pcX, pcY, pcZ]), 5.2, scale, W * 0.5, H * 0.56);
    // Held 3D floppy diskette with UV-mapped readable text!
    if (ease < 0.96 || !state.mounted) {
        const frontTex = makeFrontStickerTex(inst, modNames, accent);
        const backTex = makeBackStickerTex(inst, modNames);
        const floppyMesh = buildFloppyMesh(shell, frontTex, backTex);
        const dScale = 1.18 - ease * 0.58;
        const dYaw = state.yaw * (1 - ease) + pcYaw * ease;
        const dPitch = state.pitch * (1 - ease) + ease * -1.42;
        const dX = -1.20 * (1 - ease) + (pcX - 0.18) * ease;
        const dY = 0.06 * (1 - ease) + (pcY - 0.80) * ease;
        const dZ = 0.72 * (1 - ease) + (pcZ + 0.42) * ease;
        fb.renderQuads(floppyMesh, (v) => addVec(rotXYZ([v[0] * dScale, v[1] * dScale, v[2] * dScale], dYaw, dPitch), [dX, dY, dZ]), 5.2, scale, W * 0.5, H * 0.56);
    }
    const fbLines = fb.toHalfBlockLines();
    const normYaw = ((state.yaw % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
    const showingBack = normYaw > Math.PI * 0.5 && normYaw < Math.PI * 1.5;
    const panel = [];
    if (state.bootFrame > 0) {
        panel.push(`${ui_1.c.bold}${ui_1.c.green}A:\\> BOOTING...${ui_1.c.reset}`);
        panel.push(`${ui_1.c.dim}${'─'.repeat(sideW - 2)}${ui_1.c.reset}`);
        panel.push(`${ui_1.c.white}${inst.name.slice(0, sideW - 2)}${ui_1.c.reset}`);
        panel.push(`${ui_1.c.green}[${'█'.repeat(Math.min(10, state.bootFrame))}${'░'.repeat(Math.max(0, 10 - state.bootFrame))}]${ui_1.c.reset}`);
    }
    else if (state.mounted) {
        panel.push(`${ui_1.c.bold}${ui_1.c.green}A:\\ MOUNTED${ui_1.c.reset}`);
        panel.push(`${ui_1.c.dim}${'─'.repeat(sideW - 2)}${ui_1.c.reset}`);
        panel.push(`${ui_1.c.bold}${ui_1.c.white}${inst.name.slice(0, sideW - 2)}${ui_1.c.reset}`);
        panel.push(`${ui_1.c.blue}${inst.loader.toUpperCase()}${ui_1.c.reset} ${ui_1.c.dim}${inst.mcVersion}${ui_1.c.reset}`);
        panel.push(`Модов: ${ui_1.c.white}${modNames.length}${ui_1.c.reset} · RAM: ${ui_1.c.white}${(inst.ramMb / 1024).toFixed(1)} ГБ${ui_1.c.reset}`);
        panel.push('');
        panel.push(`${ui_1.c.bold}\x1b[48;2;27;217;106m\x1b[38;2;10;18;12m   ▶ PLAY  [Enter / P]   ${ui_1.c.reset}`);
        panel.push('');
        panel.push(`${ui_1.c.dim}[E / У] Извлечь дискету${ui_1.c.reset}`);
        panel.push(`${ui_1.c.dim}[M / Ь] Моды и поиск${ui_1.c.reset}`);
    }
    else {
        panel.push(`${ui_1.c.bold}${showingBack ? ui_1.c.blue : ui_1.c.white}${showingBack ? 'ОБОРОТ ДИСКЕТЫ' : 'ЭТИКЕТКА ДИСКЕТЫ'}${ui_1.c.reset}`);
        panel.push(`${ui_1.c.dim}${'─'.repeat(sideW - 2)}${ui_1.c.reset}`);
        panel.push(`${ui_1.c.bold}${ui_1.c.white}${inst.name.slice(0, sideW - 2)}${ui_1.c.reset}`);
        panel.push(`${ui_1.c.green}${inst.loader.toUpperCase()}${ui_1.c.reset} · ${ui_1.c.white}${inst.mcVersion}${ui_1.c.reset} · ${(inst.ramMb / 1024).toFixed(1)}ГБ`);
        panel.push(`${ui_1.c.dim}Модов на дискете: ${modNames.length}${ui_1.c.reset}`);
        const maxMods = Math.max(5, Math.min(12, fbLines.length - 8));
        if (modNames.length === 0) {
            panel.push(`  ${ui_1.c.gray}Нет модов — нажмите [M]${ui_1.c.reset}`);
        }
        else {
            for (const m of modNames.slice(0, maxMods)) {
                panel.push(`  ${ui_1.c.green}•${ui_1.c.reset} ${m.slice(0, sideW - 5)}`);
            }
            if (modNames.length > maxMods) {
                panel.push(`  ${ui_1.c.dim}… ещё ${modNames.length - maxMods} ([M] все)${ui_1.c.reset}`);
            }
        }
        panel.push('');
        panel.push(`${ui_1.c.dim}Мышь: тянуть ЛКМ = крутить${ui_1.c.reset}`);
        panel.push(`${ui_1.c.dim}Авто-вращение: ${state.autoSpin ? `${ui_1.c.green}ВКЛ` : 'ВЫКЛ'}${ui_1.c.reset}`);
    }
    const out = [];
    for (let i = 0; i < fbLines.length; i++) {
        out.push(`${fbLines[i]}  ${panel[i] || ''}`);
    }
    return out.join('\n');
}
async function openDisketteModsMenu(inst, s) {
    while (true) {
        const fresh = s.mcCore.getInstance(inst.id) || inst;
        const content = s.mcCore.getInstalledContent(fresh.id);
        const act = await (0, ui_1.selectMenu)({
            title: `Дискета «${fresh.name}» — Моды и поиск`,
            subtitle: [`${fresh.loader.toUpperCase()} · ${fresh.mcVersion} · Установлено: ${content.length}`],
            items: [
                { label: `▤ Список установленных модов (${content.length})`, value: 'list', description: 'Включение / отключение' },
                { label: '🔍 Поиск и установка модов (Modrinth)', value: 'search', description: 'Автоподбор под версию и загрузчик + зависимости' },
                { label: '✦ Умные рекомендации (Synergy)', value: 'synergy', description: 'Что ещё стоит записать на эту дискету' },
                { label: '🩺 Auto-Heal проверка совместимости', value: 'health' },
                { label: '← Вернуться в 3D-комнату', value: 'back' },
            ],
        });
        if (!act || act === 'back')
            return;
        try {
            if (act === 'list') {
                if (content.length === 0) {
                    console.log(`\n  ${ui_1.c.dim}На дискете пока нет модов.${ui_1.c.reset}`);
                    await (0, ui_1.pauseScreen)();
                    continue;
                }
                const modPick = await (0, ui_1.selectMenu)({
                    title: `Моды на «${fresh.name}»`,
                    items: content.map((m) => ({
                        label: `${m.enabled ? `${ui_1.c.green}●` : `${ui_1.c.gray}○`}${ui_1.c.reset} ${m.name}`,
                        badge: m.versionNumber || m.type,
                        value: m,
                    })),
                });
                if (modPick)
                    s.mcCore.toggleInstalledContent(fresh.id, modPick.id, !modPick.enabled);
            }
            else if (act === 'search') {
                const q = await (0, ui_1.promptText)('Поиск мода на Modrinth');
                if (!q)
                    continue;
                (0, ui_1.clearScreen)();
                (0, ui_1.renderHeader)('Поиск модов...', [q]);
                const resSearch = await s.catalog.search({
                    query: q,
                    type: 'mod',
                    source: 'modrinth',
                    mcVersion: fresh.loader === 'rust' ? undefined : fresh.mcVersion,
                    loader: fresh.loader === 'rust' ? undefined : fresh.loader,
                    limit: 12,
                });
                if (resSearch.items.length === 0) {
                    console.log(`\n  ${ui_1.c.yellow}Ничего не найдено.${ui_1.c.reset}`);
                    await (0, ui_1.pauseScreen)();
                    continue;
                }
                const hit = await (0, ui_1.selectMenu)({
                    title: `Результаты: «${q}»`,
                    items: resSearch.items.map((h) => ({
                        label: h.title,
                        badge: h.source,
                        description: (h.description || '').slice(0, 72),
                        value: h,
                    })),
                });
                if (!hit)
                    continue;
                const res = await s.catalog.installCatalogItem(fresh.id, hit);
                console.log(`\n  ${ui_1.c.green}✓${ui_1.c.reset} Установлено файлов (с зависимостями): ${res.installed.length}`);
                await (0, ui_1.pauseScreen)();
            }
            else if (act === 'synergy') {
                (0, ui_1.clearScreen)();
                (0, ui_1.renderHeader)('Подбор дополнений (Synergy)...', [fresh.name]);
                const items = await s.recs.getInstanceSynergy(fresh.id);
                if (items.length === 0) {
                    console.log(`\n  ${ui_1.c.dim}Сборка уже отлично сбалансирована.${ui_1.c.reset}`);
                    await (0, ui_1.pauseScreen)();
                    continue;
                }
                const pick = await (0, ui_1.selectMenu)({
                    title: `Рекомендации для «${fresh.name}»`,
                    items: items.map((it) => ({
                        label: it.title,
                        badge: it.reason.slice(0, 28),
                        description: it.description.slice(0, 70),
                        value: it,
                    })),
                });
                if (!pick)
                    continue;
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
                console.log(`\n  ${ui_1.c.green}✓${ui_1.c.reset} Записано на дискету (${res.installed.length} файл.)`);
                await (0, ui_1.pauseScreen)();
            }
            else if (act === 'health') {
                (0, ui_1.clearScreen)();
                (0, ui_1.renderHeader)('Auto-Heal проверка...', [fresh.name]);
                const rep = await s.doctor.runHealthCheck(fresh.id);
                console.log(`\n  Статус: ${rep.ok ? `${ui_1.c.green}OK${ui_1.c.reset}` : `${ui_1.c.yellow}Есть проблемы${ui_1.c.reset}`} · Проверено: ${rep.scannedMods} · Замечаний: ${rep.issues.length}`);
                for (const iss of rep.issues.slice(0, 10)) {
                    console.log(`  ${ui_1.c.yellow}!${ui_1.c.reset} ${iss.title} ${ui_1.c.dim}${iss.detail}${ui_1.c.reset}`);
                }
                await (0, ui_1.pauseScreen)();
            }
        }
        catch (err) {
            console.log(`\n  ${ui_1.c.red}✗${ui_1.c.reset} ${err.message}`);
            await (0, ui_1.pauseScreen)();
        }
    }
}
async function runFloppy3DDeck(s) {
    if (!process.stdin.isTTY) {
        console.log(`${ui_1.c.yellow}3D-режим с дискетами требует интерактивный терминал (TTY).${ui_1.c.reset}`);
        return;
    }
    let selectedIdx = 0;
    let yaw = 0.20;
    let pitch = 0.12;
    let autoSpin = false; // Default false so label is immediately readable and user spins freely!
    let insertProgress = 0;
    let targetInsert = 0;
    let mounted = false;
    let bootFrame = 0;
    let dragging = false;
    let lastMouseX = 0;
    let lastMouseY = 0;
    while (true) {
        const instances = s.mcCore.getInstances();
        if (instances.length === 0) {
            (0, ui_1.clearScreen)();
            (0, ui_1.renderHeader)('3D-дискеты (Ретро-ПК)');
            console.log(`\n  ${ui_1.c.yellow}Полка пуста — сначала создайте или импортируйте сборку.${ui_1.c.reset}`);
            await (0, ui_1.pauseScreen)();
            return;
        }
        if (selectedIdx >= instances.length)
            selectedIdx = instances.length - 1;
        const modsCache = new Map();
        const getMods = (id) => {
            if (!modsCache.has(id)) {
                modsCache.set(id, s.mcCore.getInstalledContent(id).map((m) => m.name));
            }
            return modsCache.get(id);
        };
        const action = await new Promise((resolve) => {
            const wasRaw = Boolean(process.stdin.isRaw);
            process.stdin.setRawMode(true);
            process.stdin.resume();
            // Enable SGR mouse tracking + hide cursor
            process.stdout.write('\x1b[?25l\x1b[?1000h\x1b[?1002h\x1b[?1006h\x1b[2J');
            let closed = false;
            const cleanup = () => {
                if (closed)
                    return;
                closed = true;
                clearInterval(timer);
                process.stdin.removeListener('data', onData);
                process.stdout.removeListener('resize', draw);
                process.stdout.write('\x1b[?1006l\x1b[?1002l\x1b[?1000l\x1b[?25h');
                try {
                    process.stdin.setRawMode(wasRaw);
                }
                catch { /* ignore */ }
            };
            let downMouseX = 0;
            let downMouseY = 0;
            let shelfHits = [];
            let lastShelfRow = 24;
            let lastPlayRow = 8;
            let lastPanelStartCol = 80;
            const draw = () => {
                const curInst = instances[selectedIdx];
                const cols = Math.max(60, process.stdout.columns || 120);
                shelfHits = [];
                let cursorCol = 8; // "Полка: " = 7 chars, 1-indexed col 8
                const shelf = instances
                    .map((it, i) => {
                    const label = ` [${i + 1}] ${it.name.slice(0, 14)} `;
                    shelfHits.push({ startCol: cursorCol, endCol: cursorCol + label.length - 1, idx: i });
                    cursorCol += label.length + 1;
                    return i === selectedIdx
                        ? `\x1b[48;2;27;217;106m\x1b[38;2;10;18;12m\x1b[1m${label}${ui_1.c.reset}`
                        : `${ui_1.c.dim}${label}${ui_1.c.reset}`;
                })
                    .join(' ');
                const frame = renderFloppyFrame(curInst, getMods(curInst.id), { yaw, pitch, insertProgress, mounted, bootFrame, autoSpin, selectedIndex: selectedIdx }, instances);
                const frameLineCount = frame.split('\n').length;
                lastShelfRow = 1 + frameLineCount + 2;
                const sideW = Math.max(26, Math.min(38, Math.floor(cols * 0.30)));
                lastPanelStartCol = Math.max(1, cols - sideW - 1);
                lastPlayRow = 8; // header(1) + panel lines 0..6 (PLAY button at index 6)
                const bar = '─'.repeat(Math.max(10, cols - 28));
                const header = (0, ui_1.truncateVisible)(`${ui_1.c.green}╭─ SHIROKIY 3D FLOPPY ROOM ${bar}╮${ui_1.c.reset}`, cols - 1);
                const shelfLine = (0, ui_1.truncateVisible)(`${ui_1.c.bold}Полка:${ui_1.c.reset} ${shelf}`, cols - 1);
                const controls = (0, ui_1.truncateVisible)(`${ui_1.c.dim}Мышь: ЛКМ+тянуть = 3D  Колесо = полка  Клик = полка/PLAY  |  [←/→] Полка  [A/D/W/S] Вращать  [R] Авто  [M] Моды  [Enter] Play  [Q] Выход${ui_1.c.reset}`, cols - 1);
                process.stdout.write(`\x1b[H${header}\n${frame}\n\n${shelfLine}\n${controls}\x1b[J`);
            };
            const timer = setInterval(() => {
                if (bootFrame > 0) {
                    bootFrame++;
                    if (bootFrame > 10) {
                        cleanup();
                        resolve('launch');
                        return;
                    }
                    draw();
                    return;
                }
                let dirty = false;
                if (autoSpin && targetInsert === 0 && insertProgress < 0.05) {
                    yaw += 0.07;
                    dirty = true;
                }
                if (Math.abs(targetInsert - insertProgress) > 0.02) {
                    insertProgress += (targetInsert - insertProgress) * 0.28;
                    dirty = true;
                    if (targetInsert === 1 && insertProgress >= 0.96) {
                        insertProgress = 1;
                        mounted = true;
                    }
                    if (targetInsert === 0 && insertProgress <= 0.04) {
                        insertProgress = 0;
                        mounted = false;
                    }
                }
                if (dirty)
                    draw();
            }, 65);
            const handleAction = (act) => {
                if (!act)
                    return;
                if (act === 'quit') {
                    cleanup();
                    resolve('quit');
                    return;
                }
                if (act === 'mods') {
                    cleanup();
                    resolve('mods');
                    return;
                }
                if (act === 'spin') {
                    autoSpin = !autoSpin;
                    draw();
                    return;
                }
                if (act === 'rot_left') {
                    autoSpin = false;
                    yaw -= 0.24;
                    draw();
                    return;
                }
                if (act === 'rot_right') {
                    autoSpin = false;
                    yaw += 0.24;
                    draw();
                    return;
                }
                if (act === 'tilt_up') {
                    autoSpin = false;
                    pitch = Math.max(-0.95, pitch - 0.14);
                    draw();
                    return;
                }
                if (act === 'tilt_down') {
                    autoSpin = false;
                    pitch = Math.min(0.95, pitch + 0.14);
                    draw();
                    return;
                }
                if (act === 'prev') {
                    selectedIdx = (selectedIdx - 1 + instances.length) % instances.length;
                    mounted = false;
                    targetInsert = 0;
                    insertProgress = 0;
                    bootFrame = 0;
                    draw();
                    return;
                }
                if (act === 'next') {
                    selectedIdx = (selectedIdx + 1) % instances.length;
                    mounted = false;
                    targetInsert = 0;
                    insertProgress = 0;
                    bootFrame = 0;
                    draw();
                    return;
                }
                if (act.startsWith('slot_')) {
                    const idx = parseInt(act.slice(5), 10) - 1;
                    if (idx >= 0 && idx < instances.length) {
                        selectedIdx = idx;
                        mounted = false;
                        targetInsert = 0;
                        insertProgress = 0;
                        bootFrame = 0;
                        draw();
                    }
                    return;
                }
                if (act === 'eject_toggle') {
                    if (mounted || targetInsert === 1) {
                        mounted = false;
                        targetInsert = 0;
                        bootFrame = 0;
                    }
                    else {
                        autoSpin = false;
                        targetInsert = 1;
                    }
                    draw();
                    return;
                }
                if (act === 'play' || act === 'enter') {
                    if (mounted) {
                        bootFrame = 1;
                    }
                    else {
                        autoSpin = false;
                        targetInsert = 1;
                    }
                    draw();
                }
            };
            const onData = (buf) => {
                const raw = buf.toString('utf-8');
                if (raw === '\x03') {
                    cleanup();
                    resolve('quit');
                    return;
                }
                // SGR mouse events
                if (raw.includes('\x1b[<')) {
                    const m = parseSgrMouseEvent(raw);
                    if (m) {
                        if (m.btn === 64) {
                            handleAction('prev');
                            return;
                        }
                        if (m.btn === 65) {
                            handleAction('next');
                            return;
                        }
                        if (m.btn === 0 && m.down) {
                            dragging = true;
                            lastMouseX = m.x;
                            lastMouseY = m.y;
                            downMouseX = m.x;
                            downMouseY = m.y;
                        }
                        else if (m.btn === 0 && !m.down) {
                            const wasClick = Math.abs(m.x - downMouseX) < 2 && Math.abs(m.y - downMouseY) < 2;
                            dragging = false;
                            if (wasClick) {
                                if (m.y === lastShelfRow) {
                                    const hit = shelfHits.find((h) => m.x >= h.startCol && m.x <= h.endCol);
                                    if (hit)
                                        handleAction(`slot_${hit.idx + 1}`);
                                }
                                else if (mounted && m.x >= lastPanelStartCol && m.y >= lastPlayRow - 1 && m.y <= lastPlayRow + 1) {
                                    handleAction('play');
                                }
                            }
                        }
                        else if ((m.btn === 32 || m.btn === 34) && dragging) {
                            autoSpin = false;
                            yaw += (m.x - lastMouseX) * 0.08;
                            pitch = Math.max(-0.95, Math.min(0.95, pitch + (m.y - lastMouseY) * 0.08));
                            lastMouseX = m.x;
                            lastMouseY = m.y;
                            draw();
                        }
                    }
                    return;
                }
                // Arrow keys & special sequences
                if (raw === '\x1b[D') {
                    handleAction('prev');
                    return;
                }
                if (raw === '\x1b[C') {
                    handleAction('next');
                    return;
                }
                if (raw === '\x1b[A') {
                    handleAction('tilt_up');
                    return;
                }
                if (raw === '\x1b[B') {
                    handleAction('tilt_down');
                    return;
                }
                if (raw === '\x1b') {
                    handleAction('quit');
                    return;
                }
                if (raw === '\r' || raw === '\n') {
                    handleAction('enter');
                    return;
                }
                if (raw === '\t') {
                    handleAction('next');
                    return;
                }
                if (raw === '\x7f' || raw === '\b') {
                    handleAction('eject_toggle');
                    return;
                }
                handleAction(mapFloppyAction(raw, raw));
            };
            process.stdin.on('data', onData);
            process.stdout.on('resize', draw);
            draw();
        });
        if (action === 'quit')
            return;
        if (action === 'mods') {
            await openDisketteModsMenu(instances[selectedIdx], s);
        }
        else if (action === 'launch') {
            bootFrame = 0;
            await s.onLaunch(instances[selectedIdx].id);
        }
    }
}
