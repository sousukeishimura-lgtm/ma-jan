import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import {
  GameState,
  HONOR_LABELS,
  KANJI_NUMS,
  WIND_LABELS,
  getRemainingDraws,
  getRoundLabel,
  getSeatWind,
} from '../mahjong/rules';

// ============================================================================
// 1. Procedural Tile Faces, Felt Normal Map, Ebony Wood & Center Hub Textures
// ============================================================================

const INK_SUMI = '#11161f';
const INK_CRIMSON = '#b81414';
const INK_RED_DORA = '#d61616';
const INK_FOREST = '#0b6836';
const INK_INDIGO = '#143c8c';

const PIN_COORDS: Record<number, Array<[number, number, number, string]>> = {
  1: [[128, 176, 62, INK_CRIMSON]],
  2: [
    [128, 106, 40, INK_INDIGO],
    [128, 246, 40, INK_INDIGO],
  ],
  3: [
    [74, 86, 33, INK_INDIGO],
    [128, 176, 33, INK_CRIMSON],
    [182, 266, 33, INK_FOREST],
  ],
  4: [
    [82, 106, 35, INK_INDIGO],
    [174, 106, 35, INK_FOREST],
    [82, 246, 35, INK_FOREST],
    [174, 246, 35, INK_INDIGO],
  ],
  5: [
    [74, 92, 31, INK_INDIGO],
    [182, 92, 31, INK_FOREST],
    [128, 176, 31, INK_CRIMSON],
    [74, 260, 31, INK_FOREST],
    [182, 260, 31, INK_INDIGO],
  ],
  6: [
    [82, 82, 30, INK_FOREST],
    [174, 82, 30, INK_FOREST],
    [82, 182, 30, INK_CRIMSON],
    [174, 182, 30, INK_CRIMSON],
    [82, 266, 30, INK_CRIMSON],
    [174, 266, 30, INK_CRIMSON],
  ],
  7: [
    [68, 76, 27, INK_FOREST],
    [128, 102, 27, INK_FOREST],
    [188, 128, 27, INK_FOREST],
    [82, 196, 27, INK_CRIMSON],
    [174, 196, 27, INK_CRIMSON],
    [82, 272, 27, INK_CRIMSON],
    [174, 272, 27, INK_CRIMSON],
  ],
  8: [
    [82, 68, 26, INK_INDIGO],
    [174, 68, 26, INK_INDIGO],
    [82, 138, 26, INK_INDIGO],
    [174, 138, 26, INK_INDIGO],
    [82, 214, 26, INK_INDIGO],
    [174, 214, 26, INK_INDIGO],
    [82, 284, 26, INK_INDIGO],
    [174, 284, 26, INK_INDIGO],
  ],
  9: [
    [68, 82, 26, INK_FOREST],
    [128, 82, 26, INK_FOREST],
    [188, 82, 26, INK_FOREST],
    [68, 176, 26, INK_CRIMSON],
    [128, 176, 26, INK_CRIMSON],
    [188, 176, 26, INK_CRIMSON],
    [68, 270, 26, INK_INDIGO],
    [128, 270, 26, INK_INDIGO],
    [188, 270, 26, INK_INDIGO],
  ],
};

const SOU_LAYOUTS: Record<number, Array<[number, number, string, number?]>> = {
  2: [
    [128, 106, INK_FOREST],
    [128, 246, INK_FOREST],
  ],
  3: [
    [128, 96, INK_FOREST],
    [82, 246, INK_FOREST],
    [174, 246, INK_FOREST],
  ],
  4: [
    [84, 106, INK_FOREST],
    [172, 106, INK_FOREST],
    [84, 246, INK_FOREST],
    [172, 246, INK_FOREST],
  ],
  5: [
    [74, 102, INK_FOREST],
    [182, 102, INK_FOREST],
    [128, 176, INK_CRIMSON],
    [74, 250, INK_FOREST],
    [182, 250, INK_FOREST],
  ],
  6: [
    [70, 106, INK_FOREST],
    [128, 106, INK_FOREST],
    [186, 106, INK_FOREST],
    [70, 246, INK_FOREST],
    [128, 246, INK_FOREST],
    [186, 246, INK_FOREST],
  ],
  7: [
    [128, 70, INK_CRIMSON],
    [70, 178, INK_FOREST],
    [128, 178, INK_FOREST],
    [186, 178, INK_FOREST],
    [70, 276, INK_FOREST],
    [128, 276, INK_FOREST],
    [186, 276, INK_FOREST],
  ],
  8: [
    [72, 88, INK_FOREST],
    [184, 88, INK_FOREST],
    [104, 134, INK_FOREST, 0.45],
    [152, 134, INK_FOREST, -0.45],
    [104, 218, INK_FOREST, -0.45],
    [152, 218, INK_FOREST, 0.45],
    [72, 264, INK_FOREST],
    [184, 264, INK_FOREST],
  ],
  9: [
    [70, 82, INK_FOREST],
    [128, 82, INK_CRIMSON],
    [186, 82, INK_FOREST],
    [70, 176, INK_FOREST],
    [128, 176, INK_CRIMSON],
    [186, 176, INK_FOREST],
    [70, 270, INK_FOREST],
    [128, 270, INK_CRIMSON],
    [186, 270, INK_FOREST],
  ],
};

type DrawPassMode = 'color' | 'carveShadow' | 'carveRim' | 'bump';

function resolveColor(mode: DrawPassMode, inkColor: string): string {
  if (mode === 'carveShadow') return 'rgba(18, 13, 8, 0.44)';
  if (mode === 'carveRim') return 'rgba(255, 250, 236, 0.62)';
  if (mode === 'bump') return '#222222';
  return inkColor;
}

function drawBambooStickPass(
  g: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  w: number,
  h: number,
  color: string,
  mode: DrawPassMode,
): void {
  const x = cx - w / 2;
  const y = cy - h / 2;
  const r = w * 0.44;
  const fill = resolveColor(mode, color);

  g.fillStyle = fill;
  g.beginPath();
  g.roundRect(x, y, w, h, r);
  g.fill();

  if (mode === 'color') {
    g.strokeStyle = 'rgba(10, 16, 12, 0.38)';
    g.lineWidth = 2.2;
    g.stroke();

    g.fillStyle = '#ddd3ba';
    g.fillRect(x + 2, cy - 4.2, w - 4, 8.4);
    g.fillStyle = fill;
    g.fillRect(x - 2.2, cy - 2.1, w + 4.4, 4.2);

    g.fillStyle = 'rgba(255, 252, 240, 0.34)';
    g.fillRect(x + 4, y + 10, w - 8, 2.5);
    g.fillRect(x + 4, y + h - 13, w - 8, 2.5);

    g.fillStyle = 'rgba(255, 252, 240, 0.22)';
    g.fillRect(cx - w * 0.14, y + 7, w * 0.16, h - 14);
  } else if (mode === 'bump') {
    g.fillStyle = '#b4b4b4';
    g.fillRect(x + 3, cy - 3.5, w - 6, 7);
  }
}

function drawPinDotPass(
  g: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  r: number,
  baseColor: string,
  isOnePin: boolean,
  mode: DrawPassMode,
): void {
  const col = resolveColor(mode, baseColor);
  const ivoryTone = mode === 'bump' ? '#c8c8c8' : '#e0d6be';

  g.beginPath();
  g.arc(cx, cy, r, 0, Math.PI * 2);
  g.fillStyle = col;
  g.fill();

  if (mode === 'carveShadow' || mode === 'carveRim') {
    return;
  }

  if (mode === 'color') {
    g.strokeStyle = 'rgba(12, 10, 8, 0.35)';
    g.lineWidth = 2.2;
    g.stroke();
  }

  if (isOnePin) {
    const outerCol = mode === 'bump' ? '#2c2c2c' : INK_FOREST;
    g.beginPath();
    g.arc(cx, cy, r * 0.88, 0, Math.PI * 2);
    g.strokeStyle = ivoryTone;
    g.lineWidth = 4.5;
    g.stroke();

    const petals = 8;
    for (let k = 0; k < petals; k++) {
      const ang = (k / petals) * Math.PI * 2;
      const px = cx + Math.cos(ang) * r * 0.62;
      const py = cy + Math.sin(ang) * r * 0.62;
      g.beginPath();
      g.arc(px, py, r * 0.16, 0, Math.PI * 2);
      g.fillStyle = k % 2 === 0 ? ivoryTone : outerCol;
      g.fill();
    }

    g.beginPath();
    g.arc(cx, cy, r * 0.38, 0, Math.PI * 2);
    g.fillStyle = ivoryTone;
    g.fill();

    g.beginPath();
    g.arc(cx, cy, r * 0.25, 0, Math.PI * 2);
    g.fillStyle = col;
    g.fill();

    g.beginPath();
    g.arc(cx, cy, r * 0.09, 0, Math.PI * 2);
    g.fillStyle = ivoryTone;
    g.fill();
  } else {
    g.beginPath();
    g.arc(cx, cy, r * 0.58, 0, Math.PI * 2);
    g.strokeStyle = ivoryTone;
    g.lineWidth = Math.max(3, r * 0.14);
    g.stroke();

    g.beginPath();
    g.arc(cx, cy, r * 0.26, 0, Math.PI * 2);
    g.fillStyle = ivoryTone;
    g.fill();

    g.beginPath();
    g.arc(cx, cy, r * 0.13, 0, Math.PI * 2);
    g.fillStyle = col;
    g.fill();
  }
}

function drawTileSymbolsPass(
  g: CanvasRenderingContext2D,
  id: number,
  isRed: boolean,
  mode: DrawPassMode,
): void {
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.lineJoin = 'round';
  g.lineCap = 'round';

  if (id < 9) {
    const k = KANJI_NUMS[id];
    const numCol = resolveColor(mode, isRed ? INK_RED_DORA : INK_SUMI);
    g.font =
      '900 114px "Noto Serif JP", "Hiragino Mincho ProN", "Yu Mincho", "IPAexMincho", serif';
    g.fillStyle = numCol;
    g.strokeStyle = numCol;
    g.lineWidth = mode === 'bump' ? 5 : 3.2;
    g.strokeText(k, 128, 110);
    g.fillText(k, 128, 110);

    const manCol = resolveColor(mode, INK_CRIMSON);
    g.fillStyle = manCol;
    g.strokeStyle = manCol;
    g.lineWidth = mode === 'bump' ? 5 : 3.0;
    g.font =
      '900 110px "Noto Serif JP", "Hiragino Mincho ProN", "Yu Mincho", "IPAexMincho", serif';
    g.strokeText('萬', 128, 248);
    g.fillText('萬', 128, 248);
  } else if (id < 18) {
    const pNum = (id % 9) + 1;
    const dots = PIN_COORDS[pNum];
    for (let i = 0; i < dots.length; i++) {
      const [cx, cy, r, baseCol] = dots[i];
      const col = isRed ? INK_RED_DORA : baseCol;
      drawPinDotPass(g, cx, cy, r, col, pNum === 1, mode);
    }
  } else if (id < 27) {
    const sNum = (id % 9) + 1;
    if (sNum === 1) {
      const green = resolveColor(mode, INK_FOREST);
      const red = resolveColor(mode, INK_CRIMSON);
      const ivory = mode === 'bump' ? '#c8c8c8' : '#e0d6be';
      g.save();
      g.translate(128, 178);
      g.strokeStyle = green;
      g.lineWidth = 12;
      g.beginPath();
      g.arc(0, -14, 62, -Math.PI * 0.85, -Math.PI * 0.15);
      g.stroke();

      g.fillStyle = green;
      g.beginPath();
      g.ellipse(0, 16, 42, 58, 0, 0, Math.PI * 2);
      g.fill();

      if (mode === 'color' || mode === 'bump') {
        g.fillStyle = red;
        g.beginPath();
        g.ellipse(0, 12, 24, 36, 0, 0, Math.PI * 2);
        g.fill();
        g.fillStyle = ivory;
        g.beginPath();
        g.arc(0, -48, 16, 0, Math.PI * 2);
        g.fill();
        g.fillStyle = green;
        g.beginPath();
        g.arc(0, -48, 8, 0, Math.PI * 2);
        g.fill();
      }

      g.strokeStyle = green;
      g.lineWidth = 12;
      g.beginPath();
      g.moveTo(-44, 92);
      g.lineTo(0, 62);
      g.lineTo(44, 92);
      g.moveTo(0, 64);
      g.lineTo(0, 104);
      g.stroke();
      g.restore();
    } else {
      const sticks = SOU_LAYOUTS[sNum];
      const stickW = sNum >= 6 ? 26 : 30;
      const stickH = sNum >= 7 ? 76 : 96;
      for (let i = 0; i < sticks.length; i++) {
        const [sx, sy, col, rot] = sticks[i];
        const finalCol = isRed ? INK_RED_DORA : col;
        g.save();
        g.translate(sx, sy);
        if (rot) g.rotate(rot);
        drawBambooStickPass(g, 0, 0, stickW, stickH, finalCol, mode);
        g.restore();
      }
    }
  } else {
    if (id === 31) {
      const col = resolveColor(mode, INK_INDIGO);
      g.strokeStyle = col;
      g.lineWidth = 14;
      g.strokeRect(46, 56, 164, 240);
      g.lineWidth = 5;
      g.strokeRect(68, 78, 120, 196);
      g.fillStyle = col;
      const corners = [
        [46, 56],
        [196, 56],
        [46, 282],
        [196, 282],
      ];
      for (const [cx, cy] of corners) {
        g.fillRect(cx - 2, cy - 2, 16, 16);
      }
    } else {
      const lbl = HONOR_LABELS[id - 27];
      const col = resolveColor(
        mode,
        id === 32 ? INK_FOREST : id === 33 ? INK_CRIMSON : INK_SUMI,
      );
      g.fillStyle = col;
      g.strokeStyle = col;
      g.lineWidth = mode === 'bump' ? 6 : 4.2;
      g.font =
        '900 154px "Noto Serif JP", "Hiragino Mincho ProN", "Yu Mincho", "IPAexMincho", serif';
      g.strokeText(lbl, 128, 182);
      g.fillText(lbl, 128, 182);
    }
  }

  if (isRed) {
    const dotCol = resolveColor(mode, INK_RED_DORA);
    g.fillStyle = dotCol;
    g.beginPath();
    g.arc(214, 42, 14, 0, Math.PI * 2);
    g.fill();
    if (mode === 'color') {
      g.fillStyle = '#efe6d0';
      g.beginPath();
      g.arc(214, 42, 4.5, 0, Math.PI * 2);
      g.fill();
    }
  }
}

export interface TileFaceAssets {
  colorCanvas: HTMLCanvasElement;
  bumpCanvas: HTMLCanvasElement;
}

export function drawTileFaceAssets(id: number, isRed: boolean): TileFaceAssets {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 704;
  const g = c.getContext('2d')!;
  g.scale(2, 2);

  const bg = g.createLinearGradient(0, 0, 0, 352);
  bg.addColorStop(0, '#f3ede0');
  bg.addColorStop(0.52, '#ebe2ce');
  bg.addColorStop(1, '#dfd2b7');
  g.fillStyle = bg;
  g.fillRect(0, 0, 256, 352);

  let seed = 4219 + id * 131 + (isRed ? 77 : 0);
  for (let i = 0; i < 1400; i++) {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    const x = (seed >>> 16) & 255;
    seed = (seed * 1664525 + 1013904223) >>> 0;
    const y = (seed >>> 16) % 352;
    g.fillStyle = i % 2 === 0 ? 'rgba(255,252,240,0.06)' : 'rgba(92,76,50,0.038)';
    g.fillRect(x, y, 2, 2);
  }

  const leftAo = g.createLinearGradient(0, 0, 22, 0);
  leftAo.addColorStop(0, 'rgba(42, 33, 20, 0.16)');
  leftAo.addColorStop(1, 'rgba(42, 33, 20, 0)');
  g.fillStyle = leftAo;
  g.fillRect(0, 0, 22, 352);

  const rightAo = g.createLinearGradient(256, 0, 234, 0);
  rightAo.addColorStop(0, 'rgba(42, 33, 20, 0.18)');
  rightAo.addColorStop(1, 'rgba(42, 33, 20, 0)');
  g.fillStyle = rightAo;
  g.fillRect(234, 0, 22, 352);

  const topAo = g.createLinearGradient(0, 0, 0, 20);
  topAo.addColorStop(0, 'rgba(50, 40, 24, 0.12)');
  topAo.addColorStop(1, 'rgba(50, 40, 24, 0)');
  g.fillStyle = topAo;
  g.fillRect(0, 0, 256, 20);

  const botAo = g.createLinearGradient(0, 352, 0, 322);
  botAo.addColorStop(0, 'rgba(34, 26, 15, 0.22)');
  botAo.addColorStop(1, 'rgba(34, 26, 15, 0)');
  g.fillStyle = botAo;
  g.fillRect(0, 322, 256, 30);

  g.strokeStyle = 'rgba(130, 114, 86, 0.34)';
  g.lineWidth = 4;
  g.strokeRect(3, 3, 250, 346);
  g.strokeStyle = 'rgba(255, 252, 240, 0.36)';
  g.lineWidth = 1.5;
  g.strokeRect(7, 7, 242, 338);

  g.save();
  g.translate(1.8, 2.2);
  drawTileSymbolsPass(g, id, isRed, 'carveRim');
  g.restore();

  g.save();
  g.translate(-1.3, -1.6);
  drawTileSymbolsPass(g, id, isRed, 'carveShadow');
  g.restore();

  drawTileSymbolsPass(g, id, isRed, 'color');

  const b = document.createElement('canvas');
  b.width = 256;
  b.height = 352;
  const bg2 = b.getContext('2d')!;
  bg2.fillStyle = '#dcdcdc';
  bg2.fillRect(0, 0, 256, 352);

  bg2.strokeStyle = '#9a9a9a';
  bg2.lineWidth = 10;
  bg2.strokeRect(5, 5, 246, 342);

  bg2.save();
  bg2.filter = 'blur(1.2px)';
  drawTileSymbolsPass(bg2, id, isRed, 'bump');
  bg2.restore();

  return { colorCanvas: c, bumpCanvas: b };
}

export function drawFeltTextureCanvas(): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = 1024;
  c.height = 1024;
  const g = c.getContext('2d')!;

  const rad = g.createRadialGradient(512, 512, 48, 512, 512, 690);
  rad.addColorStop(0, '#1b6a4b');
  rad.addColorStop(0.46, '#135037');
  rad.addColorStop(0.8, '#0c3926');
  rad.addColorStop(1, '#072418');
  g.fillStyle = rad;
  g.fillRect(0, 0, 1024, 1024);

  let seed = 1337;
  for (let i = 0; i < 55000; i++) {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    const x = (seed >>> 16) & 1023;
    seed = (seed * 1664525 + 1013904223) >>> 0;
    const y = (seed >>> 16) & 1023;
    g.fillStyle = i % 2 === 0 ? 'rgba(255,248,225,0.022)' : 'rgba(0,0,0,0.048)';
    g.fillRect(x, y, 2, 1);
  }

  const edgeW = 68;
  const topG = g.createLinearGradient(0, 0, 0, edgeW);
  topG.addColorStop(0, 'rgba(0,0,0,0.48)');
  topG.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = topG;
  g.fillRect(0, 0, 1024, edgeW);

  const botG = g.createLinearGradient(0, 1024, 0, 1024 - edgeW);
  botG.addColorStop(0, 'rgba(0,0,0,0.48)');
  botG.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = botG;
  g.fillRect(0, 1024 - edgeW, 1024, edgeW);

  const leftG = g.createLinearGradient(0, 0, edgeW, 0);
  leftG.addColorStop(0, 'rgba(0,0,0,0.48)');
  leftG.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = leftG;
  g.fillRect(0, 0, edgeW, 1024);

  const rightG = g.createLinearGradient(1024, 0, 1024 - edgeW, 0);
  rightG.addColorStop(0, 'rgba(0,0,0,0.48)');
  rightG.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = rightG;
  g.fillRect(1024 - edgeW, 0, edgeW, 1024);

  // Subtle double brass inlay hairlines framing the river arena
  g.strokeStyle = 'rgba(217, 178, 90, 0.36)';
  g.lineWidth = 2;
  g.strokeRect(86, 86, 852, 852);
  g.strokeStyle = 'rgba(217, 178, 90, 0.14)';
  g.lineWidth = 1;
  g.strokeRect(94, 94, 836, 836);
  g.strokeStyle = 'rgba(217, 178, 90, 0.22)';
  g.lineWidth = 1.4;
  g.strokeRect(240, 240, 544, 544);

  return c;
}

export function createFeltNormalTexture(maxAniso = 4): THREE.DataTexture {
  const size = 256;
  const heights = new Float32Array(size * size);

  const hash = (x: number, y: number): number => {
    let n = (Math.imul(x & 255, 374761393) + Math.imul(y & 255, 668265263)) | 0;
    n = Math.imul(n ^ (n >>> 13), 1274126177);
    return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
  };

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const warp = Math.sin((x * Math.PI * 2) / 8);
      const weft = Math.sin((y * Math.PI * 2) / 8);
      const twill = Math.sin(((x + y) * Math.PI * 2) / 8);
      const cross = Math.cos(((x - y) * Math.PI * 2) / 16) * 0.25;
      const woolNap = (hash(x, y) - 0.5) * 0.85 + (hash(x >> 1, y >> 1) - 0.5) * 0.45;
      heights[y * size + x] = warp * 0.34 + weft * 0.34 + twill * 0.26 + cross + woolNap;
    }
  }

  const data = new Uint8Array(size * size * 4);
  const strength = 1.65;
  for (let y = 0; y < size; y++) {
    const ym = (y - 1 + size) & 255;
    const yp = (y + 1) & 255;
    for (let x = 0; x < size; x++) {
      const xm = (x - 1 + size) & 255;
      const xp = (x + 1) & 255;

      const dX = (heights[y * size + xp] - heights[y * size + xm]) * strength;
      const dY = (heights[yp * size + x] - heights[ym * size + x]) * strength;
      let nx = -dX;
      let ny = -dY;
      let nz = 1.0;
      const len = Math.hypot(nx, ny, nz) || 1;
      nx /= len;
      ny /= len;
      nz /= len;

      const idx = (y * size + x) * 4;
      data[idx] = Math.round((nx * 0.5 + 0.5) * 255);
      data[idx + 1] = Math.round((ny * 0.5 + 0.5) * 255);
      data[idx + 2] = Math.round((nz * 0.5 + 0.5) * 255);
      data[idx + 3] = 255;
    }
  }

  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = Math.min(maxAniso, 8);
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

export function drawEbonyWoodCanvas(): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 128;
  const g = c.getContext('2d')!;
  g.fillStyle = '#17100b';
  g.fillRect(0, 0, 512, 128);

  for (let y = 0; y < 128; y++) {
    const wave =
      Math.sin(y * 0.18) * 8 +
      Math.cos(y * 0.47) * 4 +
      Math.sin(y * 0.06) * 5;
    if (wave > 0) {
      g.fillStyle = `rgba(58, 38, 24, ${(0.06 + wave * 0.01).toFixed(3)})`;
    } else {
      g.fillStyle = `rgba(4, 2, 1, ${(0.2 - wave * 0.012).toFixed(3)})`;
    }
    g.fillRect(0, y, 512, 1);
  }

  let seed = 8821;
  for (let i = 0; i < 1100; i++) {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    const x = (seed >>> 16) & 511;
    seed = (seed * 1664525 + 1013904223) >>> 0;
    const y = (seed >>> 16) & 127;
    g.fillStyle = 'rgba(3, 2, 1, 0.36)';
    g.fillRect(x, y, 8 + (i % 14), 1);
  }
  return c;
}

export function drawEbonyBumpCanvas(): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 128;
  const g = c.getContext('2d')!;
  g.fillStyle = '#808080';
  g.fillRect(0, 0, 512, 128);

  for (let y = 0; y < 128; y++) {
    const v = Math.round(128 + Math.sin(y * 0.18) * 16 + Math.cos(y * 0.47) * 7);
    g.fillStyle = `rgb(${v},${v},${v})`;
    g.fillRect(0, y, 512, 1);
  }
  let seed = 8821;
  for (let i = 0; i < 1100; i++) {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    const x = (seed >>> 16) & 511;
    seed = (seed * 1664525 + 1013904223) >>> 0;
    const y = (seed >>> 16) & 127;
    g.fillStyle = '#404040';
    g.fillRect(x, y, 8 + (i % 14), 1);
  }
  return c;
}

export function drawEbonyRoughnessCanvas(): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 128;
  const g = c.getContext('2d')!;
  g.fillStyle = '#b4b4b4';
  g.fillRect(0, 0, 512, 128);

  for (let y = 0; y < 128; y++) {
    const v = Math.round(180 + Math.sin(y * 0.18) * 12 + Math.cos(y * 0.47) * 6);
    g.fillStyle = `rgb(${v},${v},${v})`;
    g.fillRect(0, y, 512, 1);
  }
  let seed = 8821;
  for (let i = 0; i < 1100; i++) {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    const x = (seed >>> 16) & 511;
    seed = (seed * 1664525 + 1013904223) >>> 0;
    const y = (seed >>> 16) & 127;
    g.fillStyle = '#e0e0e0';
    g.fillRect(x, y, 8 + (i % 14), 1);
  }
  return c;
}

export function drawIvorySideGrainCanvas(): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const g = c.getContext('2d')!;
  const grad = g.createLinearGradient(0, 0, 0, 128);
  grad.addColorStop(0, '#f3ede0');
  grad.addColorStop(0.5, '#eae1cc');
  grad.addColorStop(1, '#dacdb1');
  g.fillStyle = grad;
  g.fillRect(0, 0, 128, 128);

  let seed = 31337;
  for (let i = 0; i < 600; i++) {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    const x = (seed >>> 16) & 127;
    seed = (seed * 1664525 + 1013904223) >>> 0;
    const y = (seed >>> 16) & 127;
    g.fillStyle = i % 2 === 0 ? 'rgba(255,250,235,0.08)' : 'rgba(84,68,44,0.06)';
    g.fillRect(x, y, 2, 2);
  }
  return c;
}

export function createContactShadowTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const g = c.getContext('2d')!;
  g.clearRect(0, 0, 128, 128);

  g.save();
  g.filter = 'blur(12px)';
  g.fillStyle = 'rgba(2, 6, 4, 0.72)';
  g.beginPath();
  g.roundRect(22, 22, 84, 84, 16);
  g.fill();
  g.restore();

  g.save();
  g.filter = 'blur(4px)';
  g.fillStyle = 'rgba(1, 4, 3, 0.55)';
  g.beginPath();
  g.roundRect(30, 30, 68, 68, 12);
  g.fill();
  g.restore();

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function drawDiceFaceTexture(pips: number): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const g = c.getContext('2d')!;
  g.fillStyle = '#e4dac4';
  g.fillRect(0, 0, 128, 128);
  g.strokeStyle = 'rgba(90,74,48,0.28)';
  g.lineWidth = 6;
  g.strokeRect(3, 3, 122, 122);

  const coords: Record<number, Array<[number, number]>> = {
    1: [[64, 64]],
    2: [
      [36, 36],
      [92, 92],
    ],
    3: [
      [34, 34],
      [64, 64],
      [94, 94],
    ],
    4: [
      [36, 36],
      [92, 36],
      [36, 92],
      [92, 92],
    ],
    5: [
      [36, 36],
      [92, 36],
      [64, 64],
      [36, 92],
      [92, 92],
    ],
    6: [
      [36, 32],
      [92, 32],
      [36, 64],
      [92, 64],
      [36, 96],
      [92, 96],
    ],
  };

  const list = coords[pips] || coords[1];
  const r = pips === 1 ? 19 : 11;
  g.fillStyle = pips === 1 || pips === 4 ? '#a61616' : '#18202c';
  for (const [px, py] of list) {
    g.beginPath();
    g.arc(px, py, r, 0, Math.PI * 2);
    g.fill();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function updateCenterHubCanvas(
  canvas: HTMLCanvasElement,
  st: GameState,
): void {
  const g = canvas.getContext('2d')!;

  g.fillStyle = '#0a0f0d';
  g.fillRect(0, 0, 512, 512);

  g.strokeStyle = '#6f592d';
  g.lineWidth = 8;
  g.strokeRect(10, 10, 492, 492);
  g.strokeStyle = 'rgba(204, 169, 98, 0.42)';
  g.lineWidth = 2;
  g.strokeRect(22, 22, 468, 468);

  g.fillStyle = '#060a08';
  g.fillRect(136, 134, 240, 244);
  g.strokeStyle = 'rgba(184, 147, 72, 0.25)';
  g.lineWidth = 2;
  g.strokeRect(136, 134, 240, 244);

  g.textAlign = 'center';
  g.textBaseline = 'middle';

  g.fillStyle = '#e9e1cf';
  g.font = '800 40px "Hiragino Sans", "Yu Gothic UI", sans-serif';
  g.fillText(getRoundLabel(st), 256, 164);

  g.fillStyle = '#d4ad58';
  g.font = '700 25px ui-monospace, Menlo, Consolas, monospace';
  g.fillText(`残 ${getRemainingDraws(st)}`, 256, 200);

  g.fillStyle = '#9aa8a1';
  g.font = '600 19px "Hiragino Sans", sans-serif';
  g.fillText(`${st.honba}本場 · 供託 ${st.riichiSticks}`, 256, 358);

  const pos = [
    { x: 256, y: 444, rot: 0 },
    { x: 444, y: 256, rot: -Math.PI / 2 },
    { x: 256, y: 68, rot: Math.PI },
    { x: 68, y: 256, rot: Math.PI / 2 },
  ];

  for (let s = 0; s < 4; s++) {
    const p = st.players[s];
    const wind = WIND_LABELS[getSeatWind(st, s)];
    const isTurn = s === st.turn;
    g.save();
    g.translate(pos[s].x, pos[s].y);
    g.rotate(pos[s].rot);

    g.fillStyle = isTurn ? 'rgba(184, 147, 72, 0.18)' : 'rgba(255, 255, 255, 0.03)';
    g.fillRect(-130, -30, 260, 60);
    g.strokeStyle = isTurn ? '#c9a04c' : 'rgba(255, 255, 255, 0.09)';
    g.lineWidth = isTurn ? 3 : 1.5;
    g.strokeRect(-130, -30, 260, 60);

    g.fillStyle = s === st.dealer ? '#e07a7a' : '#8d9b94';
    g.font = '800 28px "Hiragino Sans", sans-serif';
    g.fillText(wind, -86, 2);

    g.fillStyle = isTurn ? '#f4ead2' : '#d5d2c7';
    g.font = '700 32px ui-monospace, Menlo, Consolas, monospace';
    g.fillText(p.score.toLocaleString(), 28, 2);
    g.restore();
  }
}

// ============================================================================
// 2. Sculpted Tile Geometries & Shared Material Library
// ============================================================================

export const TW = 0.72;
export const TH = 0.98;
export const TD = 0.5;

export interface TileMaterialLibrary {
  ivoryBodyMat: THREE.MeshPhysicalMaterial;
  ivoryBodySelectedMat: THREE.MeshPhysicalMaterial;
  ivoryBodyRecommendMat: THREE.MeshPhysicalMaterial;
  ivoryBodyRiichiMat: THREE.MeshPhysicalMaterial;
  ivoryBodyHighlightMat: THREE.MeshPhysicalMaterial;
  ivoryBodyDimMat: THREE.MeshStandardMaterial;
  jadeBackCapMat: THREE.MeshPhysicalMaterial;
  jadeBackDimMat: THREE.MeshStandardMaterial;
  seamMat: THREE.MeshStandardMaterial;
  contactShadowMat: THREE.MeshBasicMaterial;
  tableShadowMat: THREE.MeshBasicMaterial;
  faceMats: Record<string, THREE.MeshStandardMaterial>;
  faceMatsHighlight: Record<string, THREE.MeshStandardMaterial>;
  faceMatsDim: Record<string, THREE.MeshStandardMaterial>;
  faceMatsSelected: Record<string, THREE.MeshStandardMaterial>;

  handIvoryGeo: THREE.BufferGeometry;
  handJadeGeo: THREE.BufferGeometry;
  handSeamGeo: THREE.BufferGeometry;
  handFaceGeo: THREE.PlaneGeometry;
  handShadowGeo: THREE.PlaneGeometry;

  tableIvoryGeo: THREE.BufferGeometry;
  tableJadeGeo: THREE.BufferGeometry;
  tableFaceGeo: THREE.PlaneGeometry;
  tableShadowGeo: THREE.PlaneGeometry;

  dispose: () => void;
}

export function createTileMaterialLibrary(maxAnisotropy: number): TileMaterialLibrary {
  const aniso = Math.min(maxAnisotropy || 1, 8);
  const textures: THREE.Texture[] = [];
  const materials: THREE.Material[] = [];

  const ivoryGrainTex = new THREE.CanvasTexture(drawIvorySideGrainCanvas());
  ivoryGrainTex.colorSpace = THREE.SRGBColorSpace;
  ivoryGrainTex.anisotropy = aniso;
  textures.push(ivoryGrainTex);

  const ivoryBodyMat = new THREE.MeshPhysicalMaterial({
    map: ivoryGrainTex,
    color: 0xffffff,
    roughness: 0.54,
    metalness: 0.0,
    clearcoat: 0.1,
    clearcoatRoughness: 0.58,
    envMapIntensity: 0.14,
  });

  const ivoryBodySelectedMat = new THREE.MeshPhysicalMaterial({
    map: ivoryGrainTex,
    color: 0xf7ecd2,
    emissive: 0x7c5115,
    emissiveIntensity: 0.18,
    roughness: 0.42,
    metalness: 0.02,
    clearcoat: 0.22,
    clearcoatRoughness: 0.42,
    envMapIntensity: 0.22,
  });

  const ivoryBodyRecommendMat = new THREE.MeshPhysicalMaterial({
    map: ivoryGrainTex,
    color: 0xfcf6e6,
    emissive: 0x9e6818,
    emissiveIntensity: 0.16,
    roughness: 0.45,
    metalness: 0.01,
    clearcoat: 0.18,
    clearcoatRoughness: 0.45,
    envMapIntensity: 0.2,
  });

  const ivoryBodyRiichiMat = new THREE.MeshPhysicalMaterial({
    map: ivoryGrainTex,
    color: 0xf5e9cc,
    emissive: 0x855918,
    emissiveIntensity: 0.14,
    roughness: 0.44,
    metalness: 0.01,
    clearcoat: 0.2,
    clearcoatRoughness: 0.46,
    envMapIntensity: 0.2,
  });

  const ivoryBodyHighlightMat = new THREE.MeshPhysicalMaterial({
    map: ivoryGrainTex,
    color: 0xbce3ff,
    emissive: 0x0369a1,
    emissiveIntensity: 0.48,
    roughness: 0.34,
    metalness: 0.04,
    clearcoat: 0.3,
    clearcoatRoughness: 0.32,
    envMapIntensity: 0.3,
  });

  const ivoryBodyDimMat = new THREE.MeshStandardMaterial({
    color: 0x7a7468,
    roughness: 0.65,
    metalness: 0.0,
    envMapIntensity: 0.1,
  });

  const jadeBackCapMat = new THREE.MeshPhysicalMaterial({
    color: 0x0c4c36,
    roughness: 0.42,
    metalness: 0.02,
    clearcoat: 0.2,
    clearcoatRoughness: 0.46,
    envMapIntensity: 0.24,
  });

  const jadeBackDimMat = new THREE.MeshStandardMaterial({
    color: 0x072b1e,
    roughness: 0.68,
    metalness: 0.0,
    envMapIntensity: 0.1,
  });

  const seamMat = new THREE.MeshStandardMaterial({
    color: 0x082e20,
    roughness: 0.65,
    metalness: 0.02,
    envMapIntensity: 0.12,
  });

  const shadowTex = createContactShadowTexture();
  textures.push(shadowTex);
  const contactShadowMat = new THREE.MeshBasicMaterial({
    map: shadowTex,
    transparent: true,
    depthWrite: false,
    opacity: 0.68,
  });
  const tableShadowMat = new THREE.MeshBasicMaterial({
    map: shadowTex,
    transparent: true,
    depthWrite: false,
    opacity: 0.54,
  });

  materials.push(
    ivoryBodyMat,
    ivoryBodySelectedMat,
    ivoryBodyRecommendMat,
    ivoryBodyRiichiMat,
    ivoryBodyHighlightMat,
    ivoryBodyDimMat,
    jadeBackCapMat,
    jadeBackDimMat,
    seamMat,
    contactShadowMat,
    tableShadowMat,
  );

  const faceMats: Record<string, THREE.MeshStandardMaterial> = {};
  const faceMatsHighlight: Record<string, THREE.MeshStandardMaterial> = {};
  const faceMatsDim: Record<string, THREE.MeshStandardMaterial> = {};
  const faceMatsSelected: Record<string, THREE.MeshStandardMaterial> = {};

  const buildFace = (id: number, isRed: boolean) => {
    const key = id + (isRed ? 'r' : '');
    const { colorCanvas, bumpCanvas } = drawTileFaceAssets(id, isRed);

    const colorTex = new THREE.CanvasTexture(colorCanvas);
    colorTex.colorSpace = THREE.SRGBColorSpace;
    colorTex.anisotropy = aniso;

    const bumpTex = new THREE.CanvasTexture(bumpCanvas);
    bumpTex.anisotropy = aniso;
    textures.push(colorTex, bumpTex);

    const normal = new THREE.MeshStandardMaterial({
      map: colorTex,
      bumpMap: bumpTex,
      bumpScale: 0.022,
      color: 0xffffff,
      roughness: 0.6,
      metalness: 0.0,
      envMapIntensity: 0.11,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });

    const hi = new THREE.MeshStandardMaterial({
      map: colorTex,
      bumpMap: bumpTex,
      bumpScale: 0.022,
      color: 0xc2e6ff,
      roughness: 0.4,
      metalness: 0.03,
      envMapIntensity: 0.24,
      emissive: new THREE.Color(0x0284c7),
      emissiveIntensity: 0.56,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });

    const sel = new THREE.MeshStandardMaterial({
      map: colorTex,
      bumpMap: bumpTex,
      bumpScale: 0.022,
      color: 0xfaf3df,
      roughness: 0.48,
      metalness: 0.02,
      envMapIntensity: 0.16,
      emissive: new THREE.Color(0x9a6516),
      emissiveIntensity: 0.14,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });

    const dim = new THREE.MeshStandardMaterial({
      map: colorTex,
      bumpMap: bumpTex,
      bumpScale: 0.018,
      color: 0x7b766b,
      roughness: 0.68,
      metalness: 0.0,
      envMapIntensity: 0.1,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });

    faceMats[key] = normal;
    faceMatsHighlight[key] = hi;
    faceMatsSelected[key] = sel;
    faceMatsDim[key] = dim;
    materials.push(normal, hi, sel, dim);
  };

  for (let id = 0; id < 34; id++) {
    buildFace(id, false);
    if (id === 4 || id === 13 || id === 22) {
      buildFace(id, true);
    }
  }

  const ivoryH = TD * 0.68;
  const jadeH = TD * 0.36;
  const handIvoryGeo = new RoundedBoxGeometry(TW, ivoryH, TH, 4, 0.068);
  const handJadeGeo = new RoundedBoxGeometry(TW * 0.992, jadeH, TH * 0.992, 4, 0.066);
  const handSeamGeo = new THREE.BoxGeometry(TW * 0.96, 0.018, TH * 0.96);
  const handFaceGeo = new THREE.PlaneGeometry(TW * 0.85, TH * 0.87);
  handFaceGeo.rotateX(-Math.PI / 2);
  const handShadowGeo = new THREE.PlaneGeometry(TW * 1.48, TH * 1.24);
  handShadowGeo.rotateX(-Math.PI / 2);

  const tableIvoryGeo = new RoundedBoxGeometry(TW, ivoryH, TH, 2, 0.055);
  const tableJadeGeo = new RoundedBoxGeometry(TW * 0.99, jadeH, TH * 0.99, 2, 0.054);
  const tableFaceGeo = new THREE.PlaneGeometry(TW * 0.86, TH * 0.87);
  tableFaceGeo.rotateX(-Math.PI / 2);
  const tableShadowGeo = new THREE.PlaneGeometry(TW * 1.38, TH * 1.32);
  tableShadowGeo.rotateX(-Math.PI / 2);

  return {
    ivoryBodyMat,
    ivoryBodySelectedMat,
    ivoryBodyRecommendMat,
    ivoryBodyRiichiMat,
    ivoryBodyHighlightMat,
    ivoryBodyDimMat,
    jadeBackCapMat,
    jadeBackDimMat,
    seamMat,
    contactShadowMat,
    tableShadowMat,
    faceMats,
    faceMatsHighlight,
    faceMatsDim,
    faceMatsSelected,
    handIvoryGeo,
    handJadeGeo,
    handSeamGeo,
    handFaceGeo,
    handShadowGeo,
    tableIvoryGeo,
    tableJadeGeo,
    tableFaceGeo,
    tableShadowGeo,
    dispose: () => {
      handIvoryGeo.dispose();
      handJadeGeo.dispose();
      handSeamGeo.dispose();
      handFaceGeo.dispose();
      handShadowGeo.dispose();
      tableIvoryGeo.dispose();
      tableJadeGeo.dispose();
      tableFaceGeo.dispose();
      tableShadowGeo.dispose();
      for (const m of materials) m.dispose();
      for (const t of textures) t.dispose();
    },
  };
}

export interface SculptedTileParts {
  group: THREE.Group;
  ivoryMesh: THREE.Mesh;
  jadeMesh: THREE.Mesh;
  faceMesh: THREE.Mesh;
}

export function createSculptedTile(
  lib: TileMaterialLibrary,
  castShadow = true,
): SculptedTileParts {
  const group = new THREE.Group();

  const ivoryMesh = new THREE.Mesh(lib.handIvoryGeo, lib.ivoryBodyMat);
  ivoryMesh.position.y = TD * 0.16;
  ivoryMesh.castShadow = castShadow;
  ivoryMesh.receiveShadow = true;
  group.add(ivoryMesh);

  const seamMesh = new THREE.Mesh(lib.handSeamGeo, lib.seamMat);
  seamMesh.position.y = -TD * 0.155;
  group.add(seamMesh);

  const jadeMesh = new THREE.Mesh(lib.handJadeGeo, lib.jadeBackCapMat);
  jadeMesh.position.y = -TD * 0.31;
  jadeMesh.castShadow = castShadow;
  jadeMesh.receiveShadow = true;
  group.add(jadeMesh);

  const faceMesh = new THREE.Mesh(lib.handFaceGeo, lib.faceMats['0']);
  faceMesh.position.y = TD * 0.501;
  faceMesh.receiveShadow = true;
  group.add(faceMesh);

  return { group, ivoryMesh, jadeMesh, faceMesh };
}

export interface TableTileParts {
  group: THREE.Group;
  ivoryMesh: THREE.Mesh;
  jadeMesh: THREE.Mesh;
  faceMesh: THREE.Mesh;
  shadowMesh: THREE.Mesh;
  tileId: number;
  isRed: boolean;
  faceUp: boolean;
  highlightable: boolean;
}

export function createTableTile(
  lib: TileMaterialLibrary,
  castShadow: boolean,
): TableTileParts {
  const group = new THREE.Group();

  const ivoryMesh = new THREE.Mesh(lib.tableIvoryGeo, lib.ivoryBodyMat);
  ivoryMesh.position.y = TD * 0.16;
  ivoryMesh.castShadow = castShadow;
  ivoryMesh.receiveShadow = true;
  group.add(ivoryMesh);

  const jadeMesh = new THREE.Mesh(lib.tableJadeGeo, lib.jadeBackCapMat);
  jadeMesh.position.y = -TD * 0.31;
  jadeMesh.castShadow = castShadow;
  jadeMesh.receiveShadow = true;
  group.add(jadeMesh);

  const faceMesh = new THREE.Mesh(lib.tableFaceGeo, lib.faceMats['0']);
  faceMesh.position.y = TD * 0.501;
  faceMesh.receiveShadow = true;
  faceMesh.visible = false;
  group.add(faceMesh);

  const shadowMesh = new THREE.Mesh(lib.tableShadowGeo, lib.tableShadowMat);
  shadowMesh.visible = false;

  return {
    group,
    ivoryMesh,
    jadeMesh,
    faceMesh,
    shadowMesh,
    tileId: -1,
    isRed: false,
    faceUp: false,
    highlightable: false,
  };
}
