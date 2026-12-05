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
  logicalRelSeatToTableSide,
} from '../mahjong/rules';

// ============================================================================
// 1. Procedural Tile Faces, Felt Normal Map, Ebony Wood & Center Hub Textures
// ============================================================================

const INK_SUMI = '#101622';
const INK_CRIMSON = '#c4181e';
const INK_RED_DORA = '#e01b22';
const INK_FOREST = '#0b733d';
const INK_INDIGO = '#15449c';
const INK_GOLD_ACCENT = '#c7922e';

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
    g.arc(cx, cy, r * 0.9, 0, Math.PI * 2);
    g.strokeStyle = ivoryTone;
    g.lineWidth = 4.6;
    g.stroke();

    if (mode === 'color') {
      g.beginPath();
      g.arc(cx, cy, r * 0.96, 0, Math.PI * 2);
      g.strokeStyle = INK_GOLD_ACCENT;
      g.lineWidth = 2.0;
      g.stroke();
    }

    const petals = 8;
    for (let k = 0; k < petals; k++) {
      const ang = (k / petals) * Math.PI * 2;
      const px = cx + Math.cos(ang) * r * 0.62;
      const py = cy + Math.sin(ang) * r * 0.62;
      g.beginPath();
      g.arc(px, py, r * 0.165, 0, Math.PI * 2);
      g.fillStyle = k % 2 === 0 ? ivoryTone : outerCol;
      g.fill();
    }

    g.beginPath();
    g.arc(cx, cy, r * 0.39, 0, Math.PI * 2);
    g.fillStyle = ivoryTone;
    g.fill();

    g.beginPath();
    g.arc(cx, cy, r * 0.27, 0, Math.PI * 2);
    g.fillStyle = col;
    g.fill();

    g.beginPath();
    g.arc(cx, cy, r * 0.1, 0, Math.PI * 2);
    g.fillStyle = mode === 'color' ? '#fce8b0' : ivoryTone;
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
      '800 114px "Kaisei Tokumin", "Noto Serif JP", "Hiragino Mincho ProN", "Yu Mincho", "IPAexMincho", serif';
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
      '800 110px "Kaisei Tokumin", "Noto Serif JP", "Hiragino Mincho ProN", "Yu Mincho", "IPAexMincho", serif';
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
        '800 154px "Kaisei Tokumin", "Noto Serif JP", "Hiragino Mincho ProN", "Yu Mincho", "IPAexMincho", serif';
      g.strokeText(lbl, 128, 182);
      g.fillText(lbl, 128, 182);
    }
  }

  if (isRed) {
    const dotCol = resolveColor(mode, INK_RED_DORA);
    g.fillStyle = dotCol;
    g.beginPath();
    g.arc(214, 42, 15, 0, Math.PI * 2);
    g.fill();
    if (mode === 'color') {
      g.strokeStyle = '#f2c75c';
      g.lineWidth = 2.6;
      g.stroke();
      g.fillStyle = '#fff5d4';
      g.beginPath();
      g.arc(212, 39, 5, 0, Math.PI * 2);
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
  bg.addColorStop(0, isRed ? '#fdf6ec' : '#faf4e8');
  bg.addColorStop(0.5, isRed ? '#f5ead6' : '#f1e7d2');
  bg.addColorStop(1, isRed ? '#e9d6b8' : '#e4d6ba');
  g.fillStyle = bg;
  g.fillRect(0, 0, 256, 352);

  // Subtle porcelain upper-left light bloom for vivid face clarity
  const sheen = g.createRadialGradient(84, 72, 12, 128, 160, 220);
  sheen.addColorStop(0, 'rgba(255, 253, 245, 0.36)');
  sheen.addColorStop(1, 'rgba(255, 253, 245, 0)');
  g.fillStyle = sheen;
  g.fillRect(0, 0, 256, 352);

  let seed = 4219 + id * 131 + (isRed ? 77 : 0);
  for (let i = 0; i < 1200; i++) {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    const x = (seed >>> 16) & 255;
    seed = (seed * 1664525 + 1013904223) >>> 0;
    const y = (seed >>> 16) % 352;
    g.fillStyle = i % 2 === 0 ? 'rgba(255,253,242,0.06)' : 'rgba(92,76,50,0.032)';
    g.fillRect(x, y, 2, 2);
  }

  const leftAo = g.createLinearGradient(0, 0, 20, 0);
  leftAo.addColorStop(0, 'rgba(42, 33, 20, 0.14)');
  leftAo.addColorStop(1, 'rgba(42, 33, 20, 0)');
  g.fillStyle = leftAo;
  g.fillRect(0, 0, 20, 352);

  const rightAo = g.createLinearGradient(256, 0, 236, 0);
  rightAo.addColorStop(0, 'rgba(42, 33, 20, 0.15)');
  rightAo.addColorStop(1, 'rgba(42, 33, 20, 0)');
  g.fillStyle = rightAo;
  g.fillRect(236, 0, 20, 352);

  const topAo = g.createLinearGradient(0, 0, 0, 18);
  topAo.addColorStop(0, 'rgba(50, 40, 24, 0.1)');
  topAo.addColorStop(1, 'rgba(50, 40, 24, 0)');
  g.fillStyle = topAo;
  g.fillRect(0, 0, 256, 18);

  const botAo = g.createLinearGradient(0, 352, 0, 324);
  botAo.addColorStop(0, 'rgba(34, 26, 15, 0.19)');
  botAo.addColorStop(1, 'rgba(34, 26, 15, 0)');
  g.fillStyle = botAo;
  g.fillRect(0, 324, 256, 28);

  g.strokeStyle = isRed ? 'rgba(196, 54, 46, 0.42)' : 'rgba(146, 126, 92, 0.34)';
  g.lineWidth = 4;
  g.strokeRect(3, 3, 250, 346);
  g.strokeStyle = isRed ? 'rgba(248, 212, 128, 0.56)' : 'rgba(255, 253, 242, 0.54)';
  g.lineWidth = 1.6;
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

  const rad = g.createRadialGradient(512, 512, 36, 512, 512, 690);
  rad.addColorStop(0, '#14573e');
  rad.addColorStop(0.42, '#0d402c');
  rad.addColorStop(0.76, '#07291c');
  rad.addColorStop(1, '#03150e');
  g.fillStyle = rad;
  g.fillRect(0, 0, 1024, 1024);

  // Tone-on-tone traditional Japanese Asanoha (hemp-leaf) diamond weave across the felt arena
  g.save();
  g.strokeStyle = 'rgba(238, 206, 136, 0.042)';
  g.lineWidth = 1;
  const tileStep = 64;
  for (let gy = 0; gy < 1024 + tileStep; gy += tileStep) {
    for (let gx = 0; gx < 1024 + tileStep; gx += tileStep) {
      const cx = gx;
      const cy = gy;
      const half = tileStep * 0.5;
      g.beginPath();
      g.moveTo(cx, cy - half);
      g.lineTo(cx + half, cy);
      g.lineTo(cx, cy + half);
      g.lineTo(cx - half, cy);
      g.closePath();
      g.moveTo(cx - half, cy);
      g.lineTo(cx + half, cy);
      g.moveTo(cx, cy - half);
      g.lineTo(cx, cy + half);
      g.stroke();
    }
  }
  g.restore();

  let seed = 1337;
  for (let i = 0; i < 55000; i++) {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    const x = (seed >>> 16) & 1023;
    seed = (seed * 1664525 + 1013904223) >>> 0;
    const y = (seed >>> 16) & 1023;
    g.fillStyle = i % 2 === 0 ? 'rgba(255,244,214,0.018)' : 'rgba(0,0,0,0.056)';
    g.fillRect(x, y, 2, 1);
  }

  const edgeW = 92;
  const topG = g.createLinearGradient(0, 0, 0, edgeW);
  topG.addColorStop(0, 'rgba(0,0,0,0.68)');
  topG.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = topG;
  g.fillRect(0, 0, 1024, edgeW);

  const botG = g.createLinearGradient(0, 1024, 0, 1024 - edgeW);
  botG.addColorStop(0, 'rgba(0,0,0,0.68)');
  botG.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = botG;
  g.fillRect(0, 1024 - edgeW, 1024, edgeW);

  const leftG = g.createLinearGradient(0, 0, edgeW, 0);
  leftG.addColorStop(0, 'rgba(0,0,0,0.68)');
  leftG.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = leftG;
  g.fillRect(0, 0, edgeW, 1024);

  const rightG = g.createLinearGradient(1024, 0, 1024 - edgeW, 0);
  rightG.addColorStop(0, 'rgba(0,0,0,0.68)');
  rightG.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = rightG;
  g.fillRect(1024 - edgeW, 0, edgeW, 1024);

  // Subtle double antique-brass inlaid borders framing the arena + river zone
  g.strokeStyle = 'rgba(228, 186, 94, 0.38)';
  g.lineWidth = 2.0;
  g.strokeRect(86, 86, 852, 852);
  g.strokeStyle = 'rgba(228, 186, 94, 0.16)';
  g.lineWidth = 1.0;
  g.strokeRect(95, 95, 834, 834);

  // Ornamental Japanese corner filigree diamonds on the outer brass border
  const cornerPts: Array<[number, number]> = [
    [86, 86],
    [938, 86],
    [86, 938],
    [938, 938],
  ];
  for (const [cx, cy] of cornerPts) {
    g.save();
    g.translate(cx, cy);
    g.fillStyle = 'rgba(232, 192, 98, 0.56)';
    g.beginPath();
    g.moveTo(0, -10);
    g.lineTo(10, 0);
    g.lineTo(0, 10);
    g.lineTo(-10, 0);
    g.closePath();
    g.fill();
    g.strokeStyle = 'rgba(255, 242, 196, 0.5)';
    g.lineWidth = 1.2;
    g.stroke();
    g.restore();
  }

  // Inner river-guide brass hairline + crisp L-bracket corner ticks
  g.strokeStyle = 'rgba(228, 186, 94, 0.26)';
  g.lineWidth = 1.4;
  g.strokeRect(240, 240, 544, 544);

  g.strokeStyle = 'rgba(244, 208, 118, 0.48)';
  g.lineWidth = 2.4;
  const bracketLen = 22;
  const rCorners: Array<[number, number, number, number]> = [
    [240, 240, 1, 1],
    [784, 240, -1, 1],
    [240, 784, 1, -1],
    [784, 784, -1, -1],
  ];
  for (const [rx, ry, dx, dy] of rCorners) {
    g.beginPath();
    g.moveTo(rx + dx * bracketLen, ry);
    g.lineTo(rx, ry);
    g.lineTo(rx, ry + dy * bracketLen);
    g.stroke();
  }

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
  g.fillStyle = '#160e09';
  g.fillRect(0, 0, 512, 128);

  for (let y = 0; y < 128; y++) {
    const wave =
      Math.sin(y * 0.18) * 8 +
      Math.cos(y * 0.47) * 4 +
      Math.sin(y * 0.06) * 5;
    if (wave > 0) {
      g.fillStyle = `rgba(74, 42, 22, ${(0.09 + wave * 0.011).toFixed(3)})`;
    } else {
      g.fillStyle = `rgba(4, 2, 1, ${(0.28 - wave * 0.012).toFixed(3)})`;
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

  const bgGrad = g.createRadialGradient(256, 256, 40, 256, 256, 360);
  bgGrad.addColorStop(0, '#16243d');
  bgGrad.addColorStop(1, '#0b1220');
  g.fillStyle = bgGrad;
  g.fillRect(0, 0, 512, 512);

  g.strokeStyle = '#b98e3d';
  g.lineWidth = 9;
  g.strokeRect(10, 10, 492, 492);
  g.strokeStyle = 'rgba(248, 214, 128, 0.58)';
  g.lineWidth = 2;
  g.strokeRect(22, 22, 468, 468);

  // Corner brass filigree squares
  g.fillStyle = '#d4a64a';
  const corners = [
    [22, 22],
    [480, 22],
    [22, 480],
    [480, 480],
  ];
  for (const [cx, cy] of corners) {
    g.fillRect(cx - 5, cy - 5, 10, 10);
  }

  g.fillStyle = '#09101d';
  g.fillRect(136, 134, 240, 244);
  g.strokeStyle = 'rgba(228, 184, 88, 0.44)';
  g.lineWidth = 2.2;
  g.strokeRect(136, 134, 240, 244);

  g.textAlign = 'center';
  g.textBaseline = 'middle';

  g.fillStyle = '#fff5dc';
  g.font = '800 40px "Kaisei Tokumin", "Hiragino Mincho ProN", "Yu Mincho", serif';
  g.fillText(getRoundLabel(st), 256, 152);

  g.fillStyle = '#f6cc68';
  g.font = '800 28px "Barlow Condensed", "M PLUS 1p", "Hiragino Kaku Gothic ProN", sans-serif';
  g.fillText(`残 ${getRemainingDraws(st)}`, 256, 189);

  g.fillStyle = '#c8d4e6';
  g.font = '700 18px "M PLUS 1p", "Hiragino Kaku Gothic ProN", "Yu Gothic", sans-serif';
  g.fillText(`${st.honba}本場 · 供託 ${st.riichiSticks}`, 256, 365);

  const pos = [
    { x: 256, y: 444, rot: 0 },
    { x: 444, y: 256, rot: -Math.PI / 2 },
    { x: 256, y: 68, rot: Math.PI },
    { x: 68, y: 256, rot: Math.PI / 2 },
  ];

  const n = st.players.length;
  if (n === 3) {
    g.save();
    g.translate(pos[2].x, pos[2].y);
    g.fillStyle = 'rgba(18, 28, 46, 0.72)';
    g.fillRect(-116, -24, 232, 48);
    g.strokeStyle = 'rgba(201, 158, 73, 0.34)';
    g.lineWidth = 1.5;
    g.strokeRect(-116, -24, 232, 48);
    g.fillStyle = 'rgba(228, 184, 88, 0.76)';
    g.font = '700 22px "Kaisei Tokumin", "Hiragino Mincho ProN", serif';
    g.fillText('三 人 麻 雀', 0, 1);
    g.restore();
  }

  for (let s = 0; s < n; s++) {
    const p = st.players[s];
    const vSeat = logicalRelSeatToTableSide(s, n);
    const wind = WIND_LABELS[getSeatWind(st, s)];
    const isTurn = s === st.turn;
    const isDealer = s === st.dealer;
    g.save();
    g.translate(pos[vSeat].x, pos[vSeat].y);
    g.rotate(pos[vSeat].rot);

    if (isTurn) {
      const turnGrad = g.createLinearGradient(0, -32, 0, 32);
      turnGrad.addColorStop(0, 'rgba(248, 212, 114, 0.34)');
      turnGrad.addColorStop(1, 'rgba(202, 146, 40, 0.16)');
      g.fillStyle = turnGrad;
    } else {
      g.fillStyle = 'rgba(255, 255, 255, 0.045)';
    }
    g.fillRect(-132, -31, 264, 62);
    g.strokeStyle = isTurn ? '#fbe28c' : 'rgba(201, 158, 73, 0.28)';
    g.lineWidth = isTurn ? 3.5 : 1.5;
    g.strokeRect(-132, -31, 264, 62);

    // Luminous directional golden bar on active turn seat
    if (isTurn) {
      g.fillStyle = '#fff1b5';
      g.fillRect(-118, -31, 236, 5);
    }

    // Dealer / seat wind badge
    if (isDealer) {
      g.fillStyle = '#b91f24';
      g.fillRect(-112, -19, 38, 38);
      g.strokeStyle = '#f8d880';
      g.lineWidth = 2;
      g.strokeRect(-112, -19, 38, 38);
      g.fillStyle = '#fff5d9';
    } else {
      g.fillStyle = isTurn ? '#fce49e' : '#b8c4d9';
    }
    g.font = '800 28px "Kaisei Tokumin", "Hiragino Mincho ProN", serif';
    g.fillText(wind, -93, 1);

    g.fillStyle = isTurn ? '#fff8e2' : '#ebe2cc';
    g.font = '800 36px "Barlow Condensed", "M PLUS 1p", "DIN Alternate", sans-serif';
    g.fillText(p.score.toLocaleString(), 24, 2);

    // Subtle crimson accent dot when seat has declared Riichi
    if (p.isRiichi) {
      g.fillStyle = '#e53835';
      g.beginPath();
      g.arc(110, 0, 7, 0, Math.PI * 2);
      g.fill();
      g.strokeStyle = '#fde293';
      g.lineWidth = 1.6;
      g.stroke();
    }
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
  ivoryBodyDoraMat: THREE.MeshPhysicalMaterial;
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
  faceMatsDora: Record<string, THREE.MeshStandardMaterial>;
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

  // Polished antique-porcelain ivory tile body
  const ivoryBodyMat = new THREE.MeshPhysicalMaterial({
    map: ivoryGrainTex,
    color: 0xfbf6ec,
    roughness: 0.3,
    metalness: 0.0,
    clearcoat: 0.64,
    clearcoatRoughness: 0.18,
    envMapIntensity: 0.42,
  });

  // Subtle gilded warm aura for Dora & Red Five tiles on 3D hand / table
  const ivoryBodyDoraMat = new THREE.MeshPhysicalMaterial({
    map: ivoryGrainTex,
    color: 0xfff5d8,
    emissive: 0xd99b22,
    emissiveIntensity: 0.3,
    roughness: 0.26,
    metalness: 0.05,
    clearcoat: 0.76,
    clearcoatRoughness: 0.14,
    envMapIntensity: 0.56,
  });

  const ivoryBodySelectedMat = new THREE.MeshPhysicalMaterial({
    map: ivoryGrainTex,
    color: 0xfbf1d8,
    emissive: 0x8f5d16,
    emissiveIntensity: 0.22,
    roughness: 0.3,
    metalness: 0.02,
    clearcoat: 0.58,
    clearcoatRoughness: 0.2,
    envMapIntensity: 0.42,
  });

  const ivoryBodyRecommendMat = new THREE.MeshPhysicalMaterial({
    map: ivoryGrainTex,
    color: 0xfef7e6,
    emissive: 0xb3741a,
    emissiveIntensity: 0.2,
    roughness: 0.32,
    metalness: 0.02,
    clearcoat: 0.54,
    clearcoatRoughness: 0.22,
    envMapIntensity: 0.38,
  });

  const ivoryBodyRiichiMat = new THREE.MeshPhysicalMaterial({
    map: ivoryGrainTex,
    color: 0xfaeed0,
    emissive: 0x9c6718,
    emissiveIntensity: 0.18,
    roughness: 0.32,
    metalness: 0.02,
    clearcoat: 0.55,
    clearcoatRoughness: 0.22,
    envMapIntensity: 0.38,
  });

  const ivoryBodyHighlightMat = new THREE.MeshPhysicalMaterial({
    map: ivoryGrainTex,
    color: 0xbce3ff,
    emissive: 0x0369a1,
    emissiveIntensity: 0.52,
    roughness: 0.28,
    metalness: 0.04,
    clearcoat: 0.52,
    clearcoatRoughness: 0.22,
    envMapIntensity: 0.44,
  });

  const ivoryBodyDimMat = new THREE.MeshStandardMaterial({
    color: 0x7a7468,
    roughness: 0.65,
    metalness: 0.0,
    envMapIntensity: 0.1,
  });

  // Rich deep imperial-jade lacquered tile back with crisp bevel sheen
  const jadeBackCapMat = new THREE.MeshPhysicalMaterial({
    color: 0x0a4b35,
    roughness: 0.22,
    metalness: 0.05,
    clearcoat: 0.74,
    clearcoatRoughness: 0.16,
    envMapIntensity: 0.54,
  });

  const jadeBackDimMat = new THREE.MeshStandardMaterial({
    color: 0x052117,
    roughness: 0.68,
    metalness: 0.0,
    envMapIntensity: 0.1,
  });

  const seamMat = new THREE.MeshStandardMaterial({
    color: 0x06261b,
    roughness: 0.58,
    metalness: 0.02,
    envMapIntensity: 0.16,
  });

  const shadowTex = createContactShadowTexture();
  textures.push(shadowTex);
  const contactShadowMat = new THREE.MeshBasicMaterial({
    map: shadowTex,
    transparent: true,
    depthWrite: false,
    opacity: 0.78,
  });
  const tableShadowMat = new THREE.MeshBasicMaterial({
    map: shadowTex,
    transparent: true,
    depthWrite: false,
    opacity: 0.68,
  });

  materials.push(
    ivoryBodyMat,
    ivoryBodyDoraMat,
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
  const faceMatsDora: Record<string, THREE.MeshStandardMaterial> = {};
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

    const normal = new THREE.MeshPhysicalMaterial({
      map: colorTex,
      bumpMap: bumpTex,
      bumpScale: 0.026,
      color: 0xffffff,
      roughness: 0.38,
      metalness: 0.0,
      clearcoat: 0.42,
      clearcoatRoughness: 0.24,
      envMapIntensity: 0.24,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });

    const dora = new THREE.MeshPhysicalMaterial({
      map: colorTex,
      bumpMap: bumpTex,
      bumpScale: 0.026,
      color: 0xfff6dc,
      roughness: 0.28,
      metalness: 0.04,
      clearcoat: 0.66,
      clearcoatRoughness: 0.16,
      envMapIntensity: 0.42,
      emissive: new THREE.Color(isRed ? 0xd45218 : 0xd99b22),
      emissiveIntensity: 0.22,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });

    const hi = new THREE.MeshStandardMaterial({
      map: colorTex,
      bumpMap: bumpTex,
      bumpScale: 0.024,
      color: 0xc2e6ff,
      roughness: 0.34,
      metalness: 0.03,
      envMapIntensity: 0.28,
      emissive: new THREE.Color(0x0284c7),
      emissiveIntensity: 0.56,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });

    const sel = new THREE.MeshPhysicalMaterial({
      map: colorTex,
      bumpMap: bumpTex,
      bumpScale: 0.026,
      color: 0xfcf4df,
      roughness: 0.34,
      metalness: 0.02,
      clearcoat: 0.48,
      clearcoatRoughness: 0.22,
      envMapIntensity: 0.26,
      emissive: new THREE.Color(0xa66e16),
      emissiveIntensity: 0.16,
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
    faceMatsDora[key] = dora;
    faceMatsHighlight[key] = hi;
    faceMatsSelected[key] = sel;
    faceMatsDim[key] = dim;
    materials.push(normal, dora, hi, sel, dim);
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
    ivoryBodyDoraMat,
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
    faceMatsDora,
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
