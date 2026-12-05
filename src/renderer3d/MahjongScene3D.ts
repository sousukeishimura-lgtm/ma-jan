import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { RectAreaLightUniformsLib } from 'three/addons/lights/RectAreaLightUniformsLib.js';
import {
  GameState,
  Meld,
  Player,
  Tile,
  getDoraIndicators,
  getNextDoraTileId,
  getWallSideStacks,
  logicalRelSeatToTableSide,
  mapWallIndexToSlot,
  splitPlayerHand,
} from '../mahjong/rules';
import type { SourceWorldPos } from '../mahjong/advisor';
import {
  MatchTempo,
  RenderExtra,
  VisualEvent,
  audio,
} from '../mahjong/runtime';
import {
  WinPerspective,
  WinTier,
  WinTileTarget,
  detectReducedMotion,
  resolveCameraPunchMs,
  resolveCutInDurationMs,
} from '../mahjong/vfx';
import {
  SculptedTileParts,
  TD,
  TH,
  TW,
  TableTileParts,
  TileMaterialLibrary,
  createFeltNormalTexture,
  createSculptedTile,
  createTableTile,
  createTileMaterialLibrary,
  drawDiceFaceTexture,
  drawEbonyBumpCanvas,
  drawEbonyRoughnessCanvas,
  drawEbonyWoodCanvas,
  drawFeltTextureCanvas,
  updateCenterHubCanvas,
} from './assets';
import {
  DiscardTrajectoryInput,
  FrameDeltaSmoother,
  computeHoverNeighborOffset,
  computeHubStateKey,
  getHandMotionTuning,
  resolveTileMotionDurationMs,
  sampleCpuDrawOffset,
  sampleDiscardTrajectory,
  sampleLandingSettle,
  sampleMeldSlideOffset,
  sampleRiichiStickTrajectory,
  sampleRihaiLiftArc,
  stepSmoothDamp,
} from './motion';

export type CameraPreset = 'standard' | 'closeup' | 'overhead';

export interface HumanHandInteractionState {
  canDiscard: boolean;
  allowedUids: Set<number>;
  riichiSelectMode: boolean;
  selectedUid: number;
  focusedIndex: number;
  recommendedUid?: number;
}

export interface MahjongSceneCallbacks {
  onHoverTile?: (tile: Tile | null) => void;
  onHoverTableTile?: (tileId: number | null) => void;
  onClickTile?: (tile: Tile, worldPos: SourceWorldPos) => void;
  onFallback?: (reason: string) => void;
  onHandSafeBottomChange?: (safeBottomPx: number) => void;
}

const WALL_SCALE_Y = 0.72;
const HAND_SCALE = 1.22;
const HAND_BASE_ROT_X = THREE.MathUtils.degToRad(58);
const HAND_BASE_Z = 7.98;
const HAND_BASE_Y = 0.82;

const CAMERA_PRESETS: Record<
  CameraPreset,
  { pos: [number, number, number]; look: [number, number, number] }
> = {
  standard: { pos: [0, 17.2, 17.8], look: [0, 0.0, 1.65] },
  closeup: { pos: [0, 10.6, 16.4], look: [0, 0.45, 4.35] },
  overhead: { pos: [0, 21.0, 14.2], look: [0, -0.2, 1.4] },
};

// Reusable scratch vectors (zero per-frame GC)
const _vec3A = new THREE.Vector3();
const _vec3B = new THREE.Vector3();
const _vec3C = new THREE.Vector3();
const _ndc = new THREE.Vector2();

function detectSoftwareGl(): boolean {
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2') || canvas.getContext('webgl');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param) || '');
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return true;
  }
}

function toVisualSeat(seat: number, playerCount = 4): number {
  return logicalRelSeatToTableSide(seat, playerCount);
}

function seatLocalToWorld(
  seat: number,
  lx: number,
  lz: number,
): { x: number; z: number; rotY: number } {
  if (seat === 0) return { x: lx, z: lz, rotY: 0 };
  if (seat === 1) return { x: lz, z: -lx, rotY: Math.PI / 2 };
  if (seat === 2) return { x: -lx, z: -lz, rotY: Math.PI };
  return { x: -lz, z: lx, rotY: -Math.PI / 2 };
}

const BASE_CAMERA_FOV = 34;
const VFX_PARTICLE_POOL_SIZE = 160;
const _vfxDummy = new THREE.Object3D();
const _vfxColor = new THREE.Color();
const _vfxDir = new THREE.Vector3();

function createRadialGlowTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const g = c.getContext('2d');
  if (g) {
    const grad = g.createRadialGradient(128, 128, 8, 128, 128, 124);
    grad.addColorStop(0, 'rgba(255,255,255,0.95)');
    grad.addColorStop(0.28, 'rgba(255,255,255,0.52)');
    grad.addColorStop(0.65, 'rgba(255,255,255,0.14)');
    grad.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grad;
    g.fillRect(0, 0, 256, 256);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function createTrailBeamTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 256;
  const g = c.getContext('2d');
  if (g) {
    const grad = g.createLinearGradient(0, 0, 0, 256);
    grad.addColorStop(0, 'rgba(255,255,255,0)');
    grad.addColorStop(0.22, 'rgba(255,255,255,0.92)');
    grad.addColorStop(0.72, 'rgba(255,255,255,0.62)');
    grad.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grad;
    g.fillRect(8, 0, 48, 256);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function createLightPillarTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const g = c.getContext('2d');
  if (g) {
    // Vertical energy ribbons + soft top/bottom fade
    const vGrad = g.createLinearGradient(0, 256, 0, 0);
    vGrad.addColorStop(0, 'rgba(255,255,255,0.0)');
    vGrad.addColorStop(0.14, 'rgba(255,255,255,0.88)');
    vGrad.addColorStop(0.45, 'rgba(255,255,255,0.52)');
    vGrad.addColorStop(0.82, 'rgba(255,255,255,0.16)');
    vGrad.addColorStop(1, 'rgba(255,255,255,0.0)');
    g.fillStyle = vGrad;
    g.fillRect(0, 0, 256, 256);

    // Subtle vertical light streaks around the cylinder circumference
    g.globalCompositeOperation = 'destination-in';
    const maskGrad = g.createLinearGradient(0, 0, 256, 0);
    for (let i = 0; i <= 16; i++) {
      const stop = i / 16;
      const alpha = i % 2 === 0 ? 0.96 : 0.28;
      maskGrad.addColorStop(stop, `rgba(255,255,255,${alpha})`);
    }
    g.fillStyle = maskGrad;
    g.fillRect(0, 0, 256, 256);
    g.globalCompositeOperation = 'source-over';
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.needsUpdate = true;
  return tex;
}

function createCeremonialRingTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 512;
  const g = c.getContext('2d');
  if (g) {
    g.translate(256, 256);
    // Soft glowing outer halo ring
    const halo = g.createRadialGradient(0, 0, 160, 0, 0, 248);
    halo.addColorStop(0, 'rgba(255,255,255,0)');
    halo.addColorStop(0.42, 'rgba(255,255,255,0.42)');
    halo.addColorStop(0.68, 'rgba(255,255,255,0.82)');
    halo.addColorStop(0.86, 'rgba(255,255,255,0.22)');
    halo.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = halo;
    g.beginPath();
    g.arc(0, 0, 248, 0, Math.PI * 2);
    g.fill();

    // Double crisp geometric brass circles
    g.strokeStyle = 'rgba(255,255,255,0.95)';
    g.lineWidth = 4;
    g.beginPath();
    g.arc(0, 0, 214, 0, Math.PI * 2);
    g.stroke();

    g.strokeStyle = 'rgba(255,255,255,0.65)';
    g.lineWidth = 2;
    g.beginPath();
    g.arc(0, 0, 192, 0, Math.PI * 2);
    g.stroke();

    // 32 traditional Japanese chrysanthemum-style radial filigree ticks & 8 cardinal diamonds
    for (let i = 0; i < 32; i++) {
      const a = (i / 32) * Math.PI * 2;
      const isMajor = i % 4 === 0;
      g.save();
      g.rotate(a);
      if (isMajor) {
        g.fillStyle = 'rgba(255,255,255,0.95)';
        g.beginPath();
        g.moveTo(0, -238);
        g.lineTo(7, -214);
        g.lineTo(0, -190);
        g.lineTo(-7, -214);
        g.closePath();
        g.fill();
      } else {
        g.strokeStyle = 'rgba(255,255,255,0.72)';
        g.lineWidth = 2;
        g.beginPath();
        g.moveTo(0, -210);
        g.lineTo(0, -194);
        g.stroke();
      }
      g.restore();
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function createSlashBladeTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 128;
  const g = c.getContext('2d');
  if (g) {
    // Tapered glowing katana-energy slash blade
    const hGrad = g.createLinearGradient(0, 64, 512, 64);
    hGrad.addColorStop(0, 'rgba(255,255,255,0)');
    hGrad.addColorStop(0.18, 'rgba(255,255,255,0.85)');
    hGrad.addColorStop(0.5, 'rgba(255,255,255,1)');
    hGrad.addColorStop(0.82, 'rgba(255,255,255,0.85)');
    hGrad.addColorStop(1, 'rgba(255,255,255,0)');

    g.fillStyle = hGrad;
    g.beginPath();
    g.moveTo(6, 64);
    g.quadraticCurveTo(256, 12, 506, 64);
    g.quadraticCurveTo(256, 116, 6, 64);
    g.closePath();
    g.fill();

    // Incandescent core filament
    g.fillStyle = 'rgba(255,255,255,0.96)';
    g.beginPath();
    g.moveTo(40, 64);
    g.quadraticCurveTo(256, 48, 472, 64);
    g.quadraticCurveTo(256, 80, 40, 64);
    g.closePath();
    g.fill();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

interface HumanHandSlot {
  parts: SculptedTileParts;
  hitbox: THREE.Mesh;
  shadow: THREE.Mesh;
  shadowMat: THREE.MeshBasicMaterial;
  tile: Tile | null;
  baseX: number;
  baseY: number;
  baseZ: number;
  curX: number;
  curY: number;
  curZ: number;
  curRotX: number;
  velX: number;
  velY: number;
  velZ: number;
  velRotX: number;
  rihaiArcAgeSec: number;
  rihaiArcDurSec: number;
  rihaiShiftDist: number;
  isDrawn: boolean;
  isAllowed: boolean;
  isDimmed: boolean;
  isSelected: boolean;
  isRiichiCand: boolean;
  isRecommended: boolean;
  visible: boolean;
}

interface HandUidMotionSnapshot {
  x: number;
  y: number;
  z: number;
  rotX: number;
  vx: number;
  vy: number;
  vz: number;
  vRotX: number;
  rihaiArcAgeSec: number;
  rihaiArcDurSec: number;
  rihaiShiftDist: number;
}

interface ActiveTween {
  cancelled: boolean;
  resolve: () => void;
  cleanup?: () => void;
}

interface ActiveDiscardAnim {
  startMs: number;
  durMs: number;
  input: DiscardTrajectoryInput;
  riverKey: string;
  seat: number;
  tween: ActiveTween;
  safetyTimer: number;
  signal: AbortSignal | null;
}

interface ActiveRiichiAnim {
  seat: number;
  startMs: number;
  durMs: number;
  startX: number;
  startZ: number;
  targetX: number;
  targetZ: number;
  reducedMotion: boolean;
  tween: ActiveTween;
  safetyTimer: number;
  signal: AbortSignal | null;
}

interface TableTileMotionDesc {
  kind: 'landing' | 'meld' | 'cpu_draw';
  key: string;
  seat: number;
  startMs: number;
  durMs: number;
  reducedMotion: boolean;
}

interface BoundTableTileAnim {
  desc: TableTileMotionDesc;
  tp: TableTileParts;
  baseX: number;
  baseY: number;
  baseZ: number;
  baseRotX: number;
  baseRotY: number;
  baseRotZ: number;
  shadowBaseX: number;
  shadowBaseZ: number;
}

export class MahjongScene3D {
  private container: HTMLElement;
  private callbacks: MahjongSceneCallbacks;
  public enabled = false;
  public isSoftwareGl = false;

  private scene!: THREE.Scene;
  private camera!: THREE.PerspectiveCamera;
  private renderer!: THREE.WebGLRenderer;
  private lib!: TileMaterialLibrary;
  private envTex: THREE.Texture | null = null;
  private resizeObserver: ResizeObserver | null = null;

  private hubCanvas!: HTMLCanvasElement;
  private hubTexture!: THREE.CanvasTexture;
  private lastHubKey = '';
  private riichiSticks: THREE.Group[] = [];
  private latestMarker!: THREE.Mesh;
  private latestMarkerHalo!: THREE.Mesh;
  private latestMarkerHaloMat!: THREE.MeshBasicMaterial;
  private turnLightBars: THREE.Mesh[] = [];
  private ambientMotes: THREE.Points | null = null;
  private activeDoraIds = new Set<number>();
  private pool: TableTileParts[] = [];
  private poolCursor = 0;
  private highlightableTableMeshes: THREE.Object3D[] = [];

  // Player's own 3D sculpted hand (up to 14 slots) + UID motion tracker for smooth Rihai
  private humanSlots: HumanHandSlot[] = [];
  private handUidSnapshot = new Map<number, HandUidMotionSnapshot>();
  private lastHumanStep = TW * HAND_SCALE + 0.045;
  private hoveredSlotIdx = -1;
  private hoveredTableTileId = -1;
  private interaction: HumanHandInteractionState = {
    canDiscard: false,
    allowedUids: new Set(),
    riichiSelectMode: false,
    selectedUid: -1,
    focusedIndex: -1,
  };

  // Unified single-loop animation states (no independent rAF loops)
  private proxyParts!: SculptedTileParts;
  private hiddenRiverKey: string | null = null;
  private activeTweens: ActiveTween[] = [];
  private activeDiscardAnim: ActiveDiscardAnim | null = null;
  private activeRiichiAnims: ActiveRiichiAnim[] = [];
  private tableMotionDescs = new Map<string, TableTileMotionDesc>();
  private boundTableAnims: BoundTableTileAnim[] = [];
  private prevMeldCounts: [number, number, number, number] = [0, 0, 0, 0];
  private prevCpuDrawnUids: [number, number, number, number] = [-1, -1, -1, -1];

  // Title showcase orbit vs playing camera
  private mode: 'title' | 'playing' = 'title';
  private tempo: MatchTempo = 'normal';
  private cameraPreset: CameraPreset = 'standard';
  private camPosCurrent = new THREE.Vector3(0, 16.0, 16.4);
  private camLookCurrent = new THREE.Vector3(0, 0.05, 1.25);
  private pointerParallaxX = 0;
  private titleAngle = 0;

  // Reusable 3D felt VFX pool (zero per-frame allocations)
  private impactRing!: THREE.Mesh;
  private impactRingMat!: THREE.MeshBasicMaterial;
  private impactRingAge = 99;
  private impactRingDuration = 0.55;
  private impactRingMaxScale = 6.2;

  private impactRingOuter!: THREE.Mesh;
  private impactRingOuterMat!: THREE.MeshBasicMaterial;
  private impactRingOuterAge = 99;
  private impactRingOuterDuration = 0.68;
  private impactRingOuterMaxScale = 8.4;

  // 3rd expanding ceremonial mandala filigree ring
  private crestRingMesh!: THREE.Mesh;
  private crestRingMat!: THREE.MeshBasicMaterial;
  private crestRingAge = 99;
  private crestRingDur = 0.85;
  private crestRingMaxScale = 4.6;

  // Vertical celestial / vermilion light pillar rising from center table
  private pillarMesh!: THREE.Mesh;
  private pillarMat!: THREE.MeshBasicMaterial;
  private pillarTex!: THREE.CanvasTexture;
  private pillarAge = 99;
  private pillarDur = 0.95;
  private pillarPeakOpacity = 0.55;
  private pillarBaseScale = 1.0;

  // Diagonal glowing katana-slash ribbon across felt (Ron / Double Riichi)
  private slashRibbonMesh!: THREE.Mesh;
  private slashRibbonMat!: THREE.MeshBasicMaterial;
  private slashRibbonAge = 99;
  private slashRibbonDur = 0.42;

  // Additive radial glow plane on felt (replaces PointLight for software-WebGL safety & zero tile blowout)
  private feltGlowMesh!: THREE.Mesh;
  private feltGlowMat!: THREE.MeshBasicMaterial;
  private feltGlowAge = 99;
  private feltGlowDur = 0.65;
  private feltGlowPeakOpacity = 0.42;

  // Riichi tenbou light trail + persistent rotating ceremonial table aura
  private riichiTrailMesh!: THREE.Mesh;
  private riichiTrailMat!: THREE.MeshBasicMaterial;
  private riichiTrailAge = 99;
  private riichiTrailDur = 0.48;

  private riichiAuraMesh!: THREE.Mesh;
  private riichiAuraMat!: THREE.MeshBasicMaterial;
  private anySeatRiichi = false;

  // Gold-leaf pooled InstancedMesh particle vortex system
  private leafMesh!: THREE.InstancedMesh;
  private leafMat!: THREE.MeshBasicMaterial;
  private leafPos = new Float32Array(VFX_PARTICLE_POOL_SIZE * 3);
  private leafVel = new Float32Array(VFX_PARTICLE_POOL_SIZE * 3);
  private leafRot = new Float32Array(VFX_PARTICLE_POOL_SIZE * 3);
  private leafSpin = new Float32Array(VFX_PARTICLE_POOL_SIZE * 3);
  private leafAge = new Float32Array(VFX_PARTICLE_POOL_SIZE);
  private leafLife = new Float32Array(VFX_PARTICLE_POOL_SIZE);
  private leafScale = new Float32Array(VFX_PARTICLE_POOL_SIZE);
  private leafSwirl = new Float32Array(VFX_PARTICLE_POOL_SIZE);
  private leafOriginX = new Float32Array(VFX_PARTICLE_POOL_SIZE);
  private leafOriginZ = new Float32Array(VFX_PARTICLE_POOL_SIZE);
  private activeLeafCount = 0;

  // Winning-tile 3D spotlight cone + spinning halo ring (targets actual winning tile)
  private winSpotBeamMesh!: THREE.Mesh;
  private winSpotBeamMat!: THREE.MeshBasicMaterial;
  private winSpotHaloMesh!: THREE.Mesh;
  private winSpotHaloMat!: THREE.MeshBasicMaterial;
  private winSpotAge = 99;
  private winSpotDur = 1.25;
  private winSpotPeakOpacity = 0.72;

  // 3D jagged lightning bolt cluster (Haneman azure-violet & Yakuman imperial gold)
  private lightningGroup!: THREE.Group;
  private lightningMat!: THREE.MeshBasicMaterial;
  private lightningAge = 99;
  private lightningDur = 1.15;
  private lightningPeakOpacity = 0.92;

  // Twin helical 3D dragon energy ribbons (Sanbaiman cyan-gold & Yakuman imperial gold-crimson)
  private dragonRibbonGroup!: THREE.Group;
  private dragonRibbonMatA!: THREE.MeshBasicMaterial;
  private dragonRibbonMatB!: THREE.MeshBasicMaterial;
  private dragonRibbonAge = 99;
  private dragonRibbonDur = 1.65;
  private dragonRibbonPeakOpacity = 0.85;
  private lastReportedHandSafeBottomPx = -1;
  private lastSafeCamPosX = NaN;
  private lastSafeCamPosY = NaN;
  private lastSafeCamPosZ = NaN;
  private lastSafeCamLookX = NaN;
  private lastSafeCamLookY = NaN;
  private lastSafeCamLookZ = NaN;
  private lastSafeCamAspect = NaN;
  private lastSafeViewportH = -1;

  // Damped camera recoil / zoom + FOV punch (hover-locked & exact restore)
  private camPunchAge = 99;
  private camPunchDur = 0;
  private camPunchStrength = 0;
  private camPunchFovDelta = 0;

  // Frame-coalesced zero-GC raycasting
  private raycaster = new THREE.Raycaster();
  private activeHitboxes: THREE.Object3D[] = [];
  private raycastHits: THREE.Intersection[] = [];
  private cachedDomRect: DOMRect | null = null;
  private pointerClientX = 0;
  private pointerClientY = 0;
  private pointerDirty = false;
  private pointerMoveHandler: ((ev: PointerEvent) => void) | null = null;
  private pointerLeaveHandler: (() => void) | null = null;
  private pointerDownHandler: ((ev: PointerEvent) => void) | null = null;
  private visibilityHandler: (() => void) | null = null;
  private contextLostHandler: ((ev: Event) => void) | null = null;
  private reducedMotion = false;
  private reducedMotionMql: MediaQueryList | null = null;
  private reducedMotionHandler: ((ev: MediaQueryListEvent) => void) | null = null;

  // State & visual flags
  private highlightTileId = -1;
  private lastState: GameState | null = null;
  private openAllHands = false;
  private disposed = false;
  private hasRenderedOnce = false;

  // Render loop handle (rAF or timeout id) + delta smoother
  private frameId = 0;
  private lastTickTime = 0;
  private deltaSmoother = new FrameDeltaSmoother();

  // Disposable extra resources
  private extraGeos: THREE.BufferGeometry[] = [];
  private extraMats: THREE.Material[] = [];
  private extraTexs: THREE.Texture[] = [];

  constructor(container: HTMLElement, callbacks: MahjongSceneCallbacks = {}) {
    this.container = container;
    this.callbacks = callbacks;
    this.isSoftwareGl = detectSoftwareGl();
    this.reducedMotion = detectReducedMotion();
    if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
      try {
        this.reducedMotionMql = window.matchMedia('(prefers-reduced-motion: reduce)');
        this.reducedMotion = this.reducedMotionMql.matches;
        this.reducedMotionHandler = (ev: MediaQueryListEvent) => {
          this.reducedMotion = ev.matches;
        };
        if (typeof this.reducedMotionMql.addEventListener === 'function') {
          this.reducedMotionMql.addEventListener('change', this.reducedMotionHandler);
        } else if (typeof this.reducedMotionMql.addListener === 'function') {
          this.reducedMotionMql.addListener(this.reducedMotionHandler);
        }
      } catch {
        this.reducedMotionMql = null;
        this.reducedMotionHandler = null;
      }
    }

    try {
      this.initThree();
      this.enabled = true;
      if (typeof document !== 'undefined' && document.fonts && document.fonts.ready) {
        document.fonts.ready
          .then(() => {
            if (this.disposed || !this.enabled) return;
            this.lastHubKey = '';
            if (this.lastState) {
              updateCenterHubCanvas(this.hubCanvas, this.lastState);
              this.hubTexture.needsUpdate = true;
            }
          })
          .catch(() => {});
      }
    } catch (err) {
      this.enabled = false;
      try {
        this.dispose();
      } catch {
        // ignore partial-init disposal errors
      }
      this.callbacks.onFallback?.(err instanceof Error ? err.message : String(err));
    }
  }

  private initThree(): void {
    const w = Math.max(this.container.clientWidth || window.innerWidth || 1024, 320);
    const h = Math.max(this.container.clientHeight || window.innerHeight || 640, 260);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x040707);
    this.scene.fog = new THREE.FogExp2(0x040707, 0.017);

    this.camera = new THREE.PerspectiveCamera(BASE_CAMERA_FOV, w / h, 0.2, 120);
    this.renderer = new THREE.WebGLRenderer({
      antialias: !this.isSoftwareGl,
      powerPreference: 'high-performance',
      preserveDrawingBuffer: this.isSoftwareGl,
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 0.94;
    this.renderer.setPixelRatio(
      this.isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2),
    );
    this.renderer.setSize(w, h);
    this.renderer.shadowMap.enabled = !this.isSoftwareGl;
    this.renderer.shadowMap.type = this.isSoftwareGl
      ? THREE.PCFShadowMap
      : THREE.PCFSoftShadowMap;

    this.container.innerHTML = '';
    this.container.appendChild(this.renderer.domElement);
    this.renderer.domElement.style.display = 'block';
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    this.renderer.domElement.style.touchAction = 'none';

    this.contextLostHandler = (ev: Event) => {
      ev.preventDefault();
      this.cancelAnimations();
      this.enabled = false;
      this.callbacks.onFallback?.('webglcontextlost');
    };
    this.renderer.domElement.addEventListener('webglcontextlost', this.contextLostHandler);

    // Restrained studio environment map (keeps dark wood deep while catching crisp brass & porcelain speculars)
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    const roomEnv = new RoomEnvironment();
    this.envTex = pmrem.fromScene(roomEnv, 0.05).texture;
    this.scene.environment = this.envTex;
    this.scene.environmentIntensity = 0.34;
    roomEnv.dispose();
    pmrem.dispose();

    // Prestigious VIP Japanese salon lighting rig (sculpted chiaroscuro pool + crisp tile legibility):
    // 1) Restrained cool-over-deep-pine hemisphere fill so shadows & bevels stay sculptural
    const hemi = new THREE.HemisphereLight(0xcfe0f2, 0x071911, 0.34);
    this.scene.add(hemi);

    // 2) Focused warm champagne overhead pendant SpotLight creating a luminous center pool with natural perimeter falloff
    const parlorSpot = new THREE.SpotLight(0xffe6ba, 118, 36, Math.PI * 0.34, 0.72, 1.48);
    parlorSpot.position.set(0, 14.2, 0.6);
    parlorSpot.target.position.set(0, 0, 0.4);
    this.scene.add(parlorSpot);
    this.scene.add(parlorSpot.target);

    // 3) Angled warm-ivory directional key light for crisp tactile tile-side relief & soft table shadows
    const keyLight = new THREE.DirectionalLight(0xffe6bd, 1.02);
    keyLight.position.set(-4.6, 16.5, -2.6);
    if (!this.isSoftwareGl) {
      keyLight.castShadow = true;
      keyLight.shadow.mapSize.width = 2048;
      keyLight.shadow.mapSize.height = 2048;
      keyLight.shadow.camera.near = 4;
      keyLight.shadow.camera.far = 36;
      keyLight.shadow.camera.left = -10.4;
      keyLight.shadow.camera.right = 10.4;
      keyLight.shadow.camera.top = 10.4;
      keyLight.shadow.camera.bottom = -10.4;
      keyLight.shadow.bias = -0.00045;
      keyLight.shadow.normalBias = 0.022;
      keyLight.shadow.radius = 3.0;
      keyLight.shadow.intensity = 0.92;
    }
    this.scene.add(keyLight);

    // 4) Gentle warm-champagne front fill so the player's upright 3D hand stays creamy & razor-clear
    const frontFill = new THREE.DirectionalLight(0xfff1d8, 0.38);
    frontFill.position.set(1.8, 7.6, 13.5);
    this.scene.add(frontFill);

    // 5) Understated sapphire rim light from rear-right for porcelain edge separation & brass catchlight
    const rimLight = new THREE.DirectionalLight(0x7aa4e6, 0.32);
    rimLight.position.set(8.8, 9.6, -12.0);
    this.scene.add(rimLight);

    // 6) GPU-only overhead chandelier RectAreaLight softbox + subtle floating gold motes
    if (!this.isSoftwareGl) {
      RectAreaLightUniformsLib.init();
      const softbox = new THREE.RectAreaLight(0xffdfab, 1.15, 7.8, 7.8);
      softbox.position.set(0, 11.6, 0.2);
      softbox.lookAt(0, 0, 0);
      this.scene.add(softbox);

      const moteCount = 36;
      const motePositions = new Float32Array(moteCount * 3);
      for (let i = 0; i < moteCount; i++) {
        const angle = (i / moteCount) * Math.PI * 2 + (i % 5) * 0.37;
        const radius = 5.0 + (i % 7) * 0.68;
        motePositions[i * 3] = Math.cos(angle) * radius;
        motePositions[i * 3 + 1] = 1.4 + ((i * 19) % 10) * 0.42;
        motePositions[i * 3 + 2] = Math.sin(angle) * radius;
      }
      const moteGeo = new THREE.BufferGeometry();
      moteGeo.setAttribute('position', new THREE.BufferAttribute(motePositions, 3));
      const moteMat = new THREE.PointsMaterial({
        color: 0xf4d27a,
        size: 0.08,
        transparent: true,
        opacity: 0.2,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      this.ambientMotes = new THREE.Points(moteGeo, moteMat);
      this.ambientMotes.visible = !this.reducedMotion;
      this.scene.add(this.ambientMotes);
      this.extraGeos.push(moteGeo);
      this.extraMats.push(moteMat);
    }

    const maxAniso = this.renderer.capabilities.getMaxAnisotropy();
    this.lib = createTileMaterialLibrary(maxAniso);

    this.buildLuxuryEbonyTable(maxAniso);
    this.buildTableTilePool();
    this.buildHuman3DHandSlots();
    this.buildRiichiSticksAndMarker();
    this.buildVfxPool();

    this.proxyParts = createSculptedTile(this.lib, !this.isSoftwareGl);
    this.proxyParts.group.visible = false;
    this.scene.add(this.proxyParts.group);

    this.bindPointerEvents();
    this.cachedDomRect = this.renderer.domElement.getBoundingClientRect();

    this.visibilityHandler = () => {
      if (document.visibilityState === 'visible') {
        this.lastTickTime = performance.now();
        this.deltaSmoother.reset();
        this.cachedDomRect = this.renderer?.domElement.getBoundingClientRect() ?? null;
      }
    };
    document.addEventListener('visibilitychange', this.visibilityHandler);

    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(this.container);

    this.applyImmediateCamera(w / h);

    // Pre-warm shaders including VFX pool meshes so the very first Riichi / Ron never hitches
    if (!this.isSoftwareGl) {
      this.setVfxMeshesVisibleForWarmup(true);
      this.renderer.compile(this.scene, this.camera);
      this.setVfxMeshesVisibleForWarmup(false);
    }

    this.lastTickTime = performance.now();
    this.deltaSmoother.reset();
    this.startLoop();
  }

  private buildLuxuryEbonyTable(maxAniso: number): void {
    const tableGroup = new THREE.Group();

    // Deep obsidian parlor surround floor so the illuminated table commands the viewport
    const floorGeo = new THREE.PlaneGeometry(90, 90);
    const floorMat = new THREE.MeshStandardMaterial({
      color: 0x050809,
      roughness: 0.9,
      metalness: 0.04,
      envMapIntensity: 0.06,
    });
    const floorMesh = new THREE.Mesh(floorGeo, floorMat);
    floorMesh.rotation.x = -Math.PI / 2;
    floorMesh.position.y = -0.82;
    tableGroup.add(floorMesh);
    this.extraGeos.push(floorGeo);
    this.extraMats.push(floorMat);

    // Recessed solid table plinth cleanly below the felt (top at y = -0.14, zero z-fighting)
    const skirtGeo = new THREE.BoxGeometry(17.8, 0.68, 17.8);
    const skirtMat = new THREE.MeshStandardMaterial({
      color: 0x080605,
      roughness: 0.82,
      metalness: 0.06,
      envMapIntensity: 0.12,
    });
    const skirtMesh = new THREE.Mesh(skirtGeo, skirtMat);
    skirtMesh.position.y = -0.48;
    tableGroup.add(skirtMesh);
    this.extraGeos.push(skirtGeo);
    this.extraMats.push(skirtMat);

    // Plush Deep-Emerald Wool Felt Mat + High-Frequency Woven Normal Map
    const feltTex = new THREE.CanvasTexture(drawFeltTextureCanvas());
    feltTex.colorSpace = THREE.SRGBColorSpace;
    feltTex.anisotropy = Math.min(maxAniso, 8);

    const feltNormal = createFeltNormalTexture(maxAniso);
    feltNormal.repeat.set(34, 34);

    const matGeo = new THREE.PlaneGeometry(17.2, 17.56);
    matGeo.computeTangents();
    const matMaterial = new THREE.MeshPhysicalMaterial({
      map: feltTex,
      normalMap: feltNormal,
      normalMapType: THREE.TangentSpaceNormalMap,
      normalScale: new THREE.Vector2(0.48, 0.48),
      color: 0xffffff,
      roughness: 0.96,
      metalness: 0.0,
      specularIntensity: 0.12,
      sheen: 0.24,
      sheenRoughness: 0.88,
      sheenColor: new THREE.Color(0x113a2a),
      envMapIntensity: 0.08,
    });
    const matMesh = new THREE.Mesh(matGeo, matMaterial);
    matMesh.rotation.x = -Math.PI / 2;
    matMesh.position.set(0, 0, 0.16);
    matMesh.receiveShadow = true;
    tableGroup.add(matMesh);
    this.extraGeos.push(matGeo);
    this.extraMats.push(matMaterial);
    this.extraTexs.push(feltTex, feltNormal);

    // Hand-Rubbed Kuro-Urushi Ebony Lacquer Material
    const ebonyTex = new THREE.CanvasTexture(drawEbonyWoodCanvas());
    ebonyTex.colorSpace = THREE.SRGBColorSpace;
    ebonyTex.wrapS = THREE.RepeatWrapping;
    ebonyTex.wrapT = THREE.RepeatWrapping;
    ebonyTex.repeat.set(4, 1);
    ebonyTex.anisotropy = Math.min(maxAniso, 8);

    const ebonyBump = new THREE.CanvasTexture(drawEbonyBumpCanvas());
    ebonyBump.wrapS = THREE.RepeatWrapping;
    ebonyBump.wrapT = THREE.RepeatWrapping;
    ebonyBump.repeat.set(4, 1);

    const ebonyRoughness = new THREE.CanvasTexture(drawEbonyRoughnessCanvas());
    ebonyRoughness.wrapS = THREE.RepeatWrapping;
    ebonyRoughness.wrapT = THREE.RepeatWrapping;
    ebonyRoughness.repeat.set(4, 1);

    const ebonyMat = new THREE.MeshPhysicalMaterial({
      map: ebonyTex,
      bumpMap: ebonyBump,
      bumpScale: 0.014,
      roughnessMap: ebonyRoughness,
      color: 0xffffff,
      roughness: 0.52,
      metalness: 0.0,
      specularIntensity: 0.48,
      clearcoat: 0.58,
      clearcoatRoughness: 0.24,
      envMapIntensity: 0.42,
    });

    const ebonyDarkStepMat = new THREE.MeshStandardMaterial({
      color: 0x0d0806,
      roughness: 0.62,
      metalness: 0.04,
      envMapIntensity: 0.22,
    });

    // Anisotropic Brushed Champagne-Brass (warm metallic luster gleaming against dark urushi rails)
    const brassMat = new THREE.MeshPhysicalMaterial({
      color: 0xdcb256,
      roughness: 0.22,
      metalness: 0.92,
      anisotropy: 0.72,
      clearcoat: 0.28,
      clearcoatRoughness: 0.24,
      envMapIntensity: 1.55,
    });

    const brassDarkMat = new THREE.MeshStandardMaterial({
      color: 0x8f6f33,
      roughness: 0.32,
      metalness: 0.86,
      envMapIntensity: 1.15,
    });

    this.extraTexs.push(ebonyTex, ebonyBump, ebonyRoughness);
    this.extraMats.push(ebonyMat, ebonyDarkStepMat, brassMat, brassDarkMat);

    // Multi-tiered chamfered Ebony Outer Rails (RoundedBoxGeometry for soft light catch)
    // Front rail is stepped slightly lower & outward so standing 3D hand tiles are 100% unobstructed
    const outerRailSpecs: Array<[number, number, number, number, number, number]> = [
      [19.2, 0.56, 0.94, 0, 0.22, -8.98],
      [19.2, 0.28, 0.94, 0, 0.09, 9.34],
      [0.94, 0.56, 17.7, -8.98, 0.22, 0.18],
      [0.94, 0.56, 17.7, 8.98, 0.22, 0.18],
    ];
    for (const [w, h, d, x, y, z] of outerRailSpecs) {
      const g = new RoundedBoxGeometry(w, h, d, 3, 0.065);
      const m = new THREE.Mesh(g, ebonyMat);
      m.position.set(x, y, z);
      m.castShadow = !this.isSoftwareGl;
      m.receiveShadow = true;
      tableGroup.add(m);
      this.extraGeos.push(g);
    }

    // Inner recessed stepped ebony lip framing the deep-emerald felt
    const innerStepSpecs: Array<[number, number, number, number, number, number]> = [
      [17.32, 0.18, 0.24, 0, 0.09, -8.44],
      [17.32, 0.12, 0.24, 0, 0.06, 8.8],
      [0.24, 0.18, 17.4, -8.44, 0.09, 0.18],
      [0.24, 0.18, 17.4, 8.44, 0.09, 0.18],
    ];
    for (const [w, h, d, x, y, z] of innerStepSpecs) {
      const g = new THREE.BoxGeometry(w, h, d);
      const m = new THREE.Mesh(g, ebonyDarkStepMat);
      m.position.set(x, y, z);
      m.receiveShadow = true;
      tableGroup.add(m);
      this.extraGeos.push(g);
    }

    // Thin brushed antique-brass inlaid hairline along the inner frame rim
    const brassFilletSpecs: Array<[number, number, number, number, number, number]> = [
      [17.48, 0.024, 0.045, 0, 0.19, -8.52],
      [17.48, 0.024, 0.045, 0, 0.13, 8.88],
      [0.045, 0.024, 17.45, -8.52, 0.19, 0.18],
      [0.045, 0.024, 17.45, 8.52, 0.19, 0.18],
    ];
    for (const [w, h, d, x, y, z] of brassFilletSpecs) {
      const g = new THREE.BoxGeometry(w, h, d);
      const m = new THREE.Mesh(g, brassMat);
      m.position.set(x, y, z);
      tableGroup.add(m);
      this.extraGeos.push(g);
    }

    // Decorative inlaid point-stick drawer trim plates on the 4 outer armrests
    const drawerPlateGeo = new THREE.BoxGeometry(3.4, 0.018, 0.22);
    const drawerCoords: Array<[number, number, number, number]> = [
      [0, 0.505, -8.98, 0],
      [-8.98, 0.505, 0, Math.PI / 2],
      [8.98, 0.505, 0, Math.PI / 2],
    ];
    for (const [dx, dy, dz, rotY] of drawerCoords) {
      const pm = new THREE.Mesh(drawerPlateGeo, brassDarkMat);
      pm.position.set(dx, dy, dz);
      pm.rotation.y = rotY;
      tableGroup.add(pm);
    }
    this.extraGeos.push(drawerPlateGeo);

    // 4 Mitered Brushed Antique-Brass Corner Brackets + Micro Corner Rivets
    const cornerGeo = new RoundedBoxGeometry(1.02, 0.09, 1.02, 2, 0.025);
    const rivetGeo = new THREE.CylinderGeometry(0.036, 0.036, 0.03, 10);
    const cornerCoords: Array<[number, number, number]> = [
      [-8.98, 0.48, -8.98],
      [8.98, 0.48, -8.98],
      [-8.98, 0.24, 9.34],
      [8.98, 0.24, 9.34],
    ];
    for (const [cx, cy, cz] of cornerCoords) {
      const cm = new THREE.Mesh(cornerGeo, brassMat);
      cm.position.set(cx, cy, cz);
      tableGroup.add(cm);

      const offsets: Array<[number, number]> = [
        [-0.32, -0.32],
        [0.32, -0.32],
        [-0.32, 0.32],
        [0.32, 0.32],
      ];
      for (const [ox, oz] of offsets) {
        const rv = new THREE.Mesh(rivetGeo, brassDarkMat);
        rv.position.set(cx + ox, cy + 0.05, cz + oz);
        tableGroup.add(rv);
      }
    }
    this.extraGeos.push(cornerGeo, rivetGeo);

    // Sculpted Ebony & Antique-Brass Hand Resting Tray beneath the player's 3D hand
    const rackGeo = new RoundedBoxGeometry(14.5, 0.1, 0.72, 2, 0.03);
    const rackMesh = new THREE.Mesh(rackGeo, ebonyMat);
    rackMesh.position.set(0, 0.05, HAND_BASE_Z + 0.1);
    rackMesh.receiveShadow = true;
    tableGroup.add(rackMesh);
    this.extraGeos.push(rackGeo);

    const rackFeltNormal = createFeltNormalTexture(maxAniso);
    rackFeltNormal.repeat.set(28, 1.2);
    const rackFeltGeo = new THREE.BoxGeometry(14.1, 0.025, 0.5);
    rackFeltGeo.computeTangents();
    const rackFeltMat = new THREE.MeshStandardMaterial({
      color: 0x072218,
      normalMap: rackFeltNormal,
      normalScale: new THREE.Vector2(0.4, 0.4),
      roughness: 0.97,
      metalness: 0.0,
      envMapIntensity: 0.1,
    });
    const rackFelt = new THREE.Mesh(rackFeltGeo, rackFeltMat);
    rackFelt.position.set(0, 0.105, HAND_BASE_Z + 0.06);
    rackFelt.receiveShadow = true;
    tableGroup.add(rackFelt);
    this.extraGeos.push(rackFeltGeo);
    this.extraMats.push(rackFeltMat);
    this.extraTexs.push(rackFeltNormal);

    const rackBrassGeo = new THREE.BoxGeometry(14.54, 0.028, 0.045);
    const rackBrass = new THREE.Mesh(rackBrassGeo, brassMat);
    rackBrass.position.set(0, 0.112, HAND_BASE_Z - 0.25);
    tableGroup.add(rackBrass);
    this.extraGeos.push(rackBrassGeo);

    // Center Automated Score & 3D Dice Console (中央サイコロBOX)
    this.hubCanvas = document.createElement('canvas');
    this.hubCanvas.width = 512;
    this.hubCanvas.height = 512;
    this.hubTexture = new THREE.CanvasTexture(this.hubCanvas);
    this.hubTexture.colorSpace = THREE.SRGBColorSpace;
    this.hubTexture.anisotropy = Math.min(maxAniso, 8);

    const hubOuterGeo = new RoundedBoxGeometry(3.74, 0.09, 3.74, 2, 0.03);
    const hubOuterMat = new THREE.MeshStandardMaterial({
      color: 0x101614,
      roughness: 0.64,
      metalness: 0.12,
      envMapIntensity: 0.18,
    });
    const hubOuter = new THREE.Mesh(hubOuterGeo, hubOuterMat);
    hubOuter.position.set(0, 0.045, 0);
    hubOuter.receiveShadow = true;
    tableGroup.add(hubOuter);

    const hubBrassRingGeo = new THREE.BoxGeometry(3.56, 0.025, 3.56);
    const hubBrassRing = new THREE.Mesh(hubBrassRingGeo, brassDarkMat);
    hubBrassRing.position.set(0, 0.092, 0);
    tableGroup.add(hubBrassRing);

    const hubGeo = new THREE.BoxGeometry(3.46, 0.08, 3.46);
    const hubSideMat = new THREE.MeshStandardMaterial({ color: 0x090e0c, roughness: 0.55 });
    const hubTopMat = new THREE.MeshStandardMaterial({
      map: this.hubTexture,
      color: 0xffffff,
      roughness: 0.48,
      metalness: 0.06,
      envMapIntensity: 0.22,
    });
    const hubMesh = new THREE.Mesh(hubGeo, [
      hubSideMat,
      hubSideMat,
      hubTopMat,
      hubSideMat,
      hubSideMat,
      hubSideMat,
    ]);
    hubMesh.position.set(0, 0.075, 0);
    hubMesh.receiveShadow = true;
    tableGroup.add(hubMesh);

    // 4 Illuminated Active-Turn Golden Edge Bars along the center compass perimeter
    const turnBarGeo = new THREE.BoxGeometry(2.1, 0.022, 0.07);
    const turnBarMat = new THREE.MeshBasicMaterial({
      color: 0xffe488,
      transparent: true,
      opacity: 0.92,
    });
    this.extraGeos.push(turnBarGeo);
    this.extraMats.push(turnBarMat);
    this.turnLightBars = [];
    for (let ts = 0; ts < 4; ts++) {
      const bar = new THREE.Mesh(turnBarGeo, turnBarMat);
      const wp = seatLocalToWorld(ts, 0, 1.78);
      bar.position.set(wp.x, 0.118, wp.z);
      bar.rotation.y = wp.rotY;
      bar.visible = false;
      tableGroup.add(bar);
      this.turnLightBars.push(bar);
    }

    // Physical Recessed Dice Pit + 2 Sculpted 3D Ivory Dice inside Center Console
    // Positioned below the remaining-draws readout so perspective height never obscures "残 XX"
    const pitFrameGeo = new THREE.BoxGeometry(0.98, 0.022, 0.42);
    const pitFrame = new THREE.Mesh(pitFrameGeo, brassDarkMat);
    pitFrame.position.set(0, 0.118, 0.42);
    tableGroup.add(pitFrame);

    const pitWellGeo = new THREE.BoxGeometry(0.88, 0.026, 0.34);
    const pitWellMat = new THREE.MeshStandardMaterial({
      color: 0x072117,
      roughness: 0.94,
    });
    const pitWell = new THREE.Mesh(pitWellGeo, pitWellMat);
    pitWell.position.set(0, 0.122, 0.42);
    tableGroup.add(pitWell);

    const diceGeo = new THREE.BoxGeometry(0.155, 0.155, 0.155);
    const diceMats: THREE.MeshStandardMaterial[] = [1, 6, 3, 4, 2, 5].map((p) => {
      const t = drawDiceFaceTexture(p);
      this.extraTexs.push(t);
      const m = new THREE.MeshStandardMaterial({
        map: t,
        roughness: 0.44,
        metalness: 0.02,
        envMapIntensity: 0.2,
      });
      this.extraMats.push(m);
      return m;
    });

    const die1 = new THREE.Mesh(diceGeo, diceMats);
    die1.position.set(-0.17, 0.195, 0.41);
    die1.rotation.set(0, 0.34, 0);
    die1.castShadow = !this.isSoftwareGl;
    tableGroup.add(die1);

    const die2 = new THREE.Mesh(diceGeo, diceMats);
    die2.position.set(0.16, 0.195, 0.43);
    die2.rotation.set(0, -0.48, Math.PI / 2);
    die2.castShadow = !this.isSoftwareGl;
    tableGroup.add(die2);

    this.extraGeos.push(
      hubOuterGeo,
      hubBrassRingGeo,
      hubGeo,
      pitFrameGeo,
      pitWellGeo,
      diceGeo,
    );
    this.extraMats.push(hubOuterMat, hubSideMat, hubTopMat, pitWellMat);
    this.extraTexs.push(this.hubTexture);

    this.scene.add(tableGroup);
  }

  private buildTableTilePool(): void {
    this.pool = [];
    this.poolCursor = 0;
    const cast = !this.isSoftwareGl;
    for (let p = 0; p < 210; p++) {
      const tp = createTableTile(this.lib, cast);
      tp.group.visible = false;
      tp.shadowMesh.visible = false;
      this.scene.add(tp.group);
      this.scene.add(tp.shadowMesh);
      this.pool.push(tp);
    }
  }

  private buildHuman3DHandSlots(): void {
    const hitboxGeo = new THREE.BoxGeometry(TW * HAND_SCALE * 1.03, TH * HAND_SCALE * 1.15, 0.98);
    const hitboxMat = new THREE.MeshBasicMaterial({ visible: false });
    this.extraGeos.push(hitboxGeo);
    this.extraMats.push(hitboxMat);

    this.humanSlots = [];
    const cast = !this.isSoftwareGl;

    for (let i = 0; i < 14; i++) {
      const parts = createSculptedTile(this.lib, cast);
      parts.group.scale.setScalar(HAND_SCALE);
      parts.group.visible = false;
      this.scene.add(parts.group);

      const hitbox = new THREE.Mesh(hitboxGeo, hitboxMat);
      hitbox.visible = false;
      hitbox.userData = { slotIndex: i };
      this.scene.add(hitbox);

      // Per-slot shadow material so lifting a tile smoothly fades its contact shadow
      const shadowMat = this.lib.contactShadowMat.clone();
      this.extraMats.push(shadowMat);
      const shadow = new THREE.Mesh(this.lib.handShadowGeo, shadowMat);
      shadow.position.y = 0.122;
      shadow.scale.setScalar(HAND_SCALE);
      shadow.visible = false;
      this.scene.add(shadow);

      this.humanSlots.push({
        parts,
        hitbox,
        shadow,
        shadowMat,
        tile: null,
        baseX: 0,
        baseY: HAND_BASE_Y,
        baseZ: HAND_BASE_Z,
        curX: 0,
        curY: HAND_BASE_Y,
        curZ: HAND_BASE_Z,
        curRotX: HAND_BASE_ROT_X,
        velX: 0,
        velY: 0,
        velZ: 0,
        velRotX: 0,
        rihaiArcAgeSec: 0,
        rihaiArcDurSec: 0,
        rihaiShiftDist: 0,
        isDrawn: false,
        isAllowed: false,
        isDimmed: false,
        isSelected: false,
        isRiichiCand: false,
        isRecommended: false,
        visible: false,
      });
    }
  }

  private buildRiichiSticksAndMarker(): void {
    const stickGeo = new RoundedBoxGeometry(1.72, 0.08, 0.16, 2, 0.02);
    const stickMat = new THREE.MeshStandardMaterial({
      color: 0xe6dec9,
      roughness: 0.36,
      metalness: 0.02,
      envMapIntensity: 0.2,
    });
    const dotGeo = new THREE.CylinderGeometry(0.052, 0.052, 0.09, 14);
    const dotMat = new THREE.MeshStandardMaterial({
      color: 0xa61616,
      roughness: 0.32,
      envMapIntensity: 0.25,
    });
    this.extraGeos.push(stickGeo, dotGeo);
    this.extraMats.push(stickMat, dotMat);

    this.riichiSticks = [];
    for (let rs = 0; rs < 4; rs++) {
      const grp = new THREE.Group();
      const bar = new THREE.Mesh(stickGeo, stickMat);
      bar.castShadow = !this.isSoftwareGl;
      const dot = new THREE.Mesh(dotGeo, dotMat);
      dot.position.y = 0.008;
      grp.add(bar, dot);
      const wp = seatLocalToWorld(rs, 0, 2.12);
      grp.position.set(wp.x, 0.055, wp.z);
      grp.rotation.y = wp.rotY;
      grp.visible = false;
      this.scene.add(grp);
      this.riichiSticks.push(grp);
    }

    const markerGeo = new THREE.OctahedronGeometry(0.16, 0);
    const markerMat = new THREE.MeshStandardMaterial({
      color: 0xffe07a,
      emissive: 0xc47b14,
      emissiveIntensity: 0.68,
      roughness: 0.2,
      metalness: 0.76,
      envMapIntensity: 1.35,
    });
    this.extraGeos.push(markerGeo);
    this.extraMats.push(markerMat);

    this.latestMarker = new THREE.Mesh(markerGeo, markerMat);
    this.latestMarker.visible = false;
    this.scene.add(this.latestMarker);

    // Soft golden ground halo around the latest discarded tile
    const haloGeo = new THREE.RingGeometry(0.46, 0.68, 32);
    haloGeo.rotateX(-Math.PI / 2);
    this.latestMarkerHaloMat = new THREE.MeshBasicMaterial({
      color: 0xffdc78,
      transparent: true,
      opacity: 0.65,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
      side: THREE.DoubleSide,
    });
    this.extraGeos.push(haloGeo);
    this.extraMats.push(this.latestMarkerHaloMat);
    this.latestMarkerHalo = new THREE.Mesh(haloGeo, this.latestMarkerHaloMat);
    this.latestMarkerHalo.visible = false;
    this.scene.add(this.latestMarkerHalo);

    // Primary inner brass-gold shockwave ring on felt
    const ringGeo = new THREE.RingGeometry(0.82, 0.98, 56);
    ringGeo.rotateX(-Math.PI / 2);
    this.impactRingMat = new THREE.MeshBasicMaterial({
      color: 0xe6be63,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
      side: THREE.DoubleSide,
    });
    this.extraGeos.push(ringGeo);
    this.extraMats.push(this.impactRingMat);
    this.impactRing = new THREE.Mesh(ringGeo, this.impactRingMat);
    this.impactRing.position.set(0, 0.032, 0);
    this.impactRing.visible = false;
    this.scene.add(this.impactRing);
  }

  private buildVfxPool(): void {
    // 1) Secondary outer shockwave ring
    const outerRingGeo = new THREE.RingGeometry(0.92, 1.0, 56);
    outerRingGeo.rotateX(-Math.PI / 2);
    this.impactRingOuterMat = new THREE.MeshBasicMaterial({
      color: 0xf7df9c,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
      side: THREE.DoubleSide,
    });
    this.extraGeos.push(outerRingGeo);
    this.extraMats.push(this.impactRingOuterMat);
    this.impactRingOuter = new THREE.Mesh(outerRingGeo, this.impactRingOuterMat);
    this.impactRingOuter.position.set(0, 0.036, 0);
    this.impactRingOuter.visible = false;
    this.scene.add(this.impactRingOuter);

    // 2) Additive radial glow plane directly above felt (zero PointLight cost, zero tile blowout)
    const glowTex = createRadialGlowTexture();
    const glowGeo = new THREE.PlaneGeometry(11.6, 11.6);
    glowGeo.rotateX(-Math.PI / 2);
    this.feltGlowMat = new THREE.MeshBasicMaterial({
      color: 0xe8c063,
      map: glowTex,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });
    this.extraTexs.push(glowTex);
    this.extraGeos.push(glowGeo);
    this.extraMats.push(this.feltGlowMat);
    this.feltGlowMesh = new THREE.Mesh(glowGeo, this.feltGlowMat);
    this.feltGlowMesh.position.set(0, 0.024, 0);
    this.feltGlowMesh.visible = false;
    this.scene.add(this.feltGlowMesh);

    // 3) Riichi tenbou light trail ribbon
    const trailTex = createTrailBeamTexture();
    const trailGeo = new THREE.PlaneGeometry(0.76, 3.8);
    trailGeo.rotateX(-Math.PI / 2);
    this.riichiTrailMat = new THREE.MeshBasicMaterial({
      color: 0xf5d276,
      map: trailTex,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });
    this.extraTexs.push(trailTex);
    this.extraGeos.push(trailGeo);
    this.extraMats.push(this.riichiTrailMat);
    this.riichiTrailMesh = new THREE.Mesh(trailGeo, this.riichiTrailMat);
    this.riichiTrailMesh.position.set(0, 0.044, 0);
    this.riichiTrailMesh.visible = false;
    this.scene.add(this.riichiTrailMesh);

    // 4) Persistent rotating ceremonial mandala Riichi aura around the center compass
    const crestTex = createCeremonialRingTexture();
    const auraGeo = new THREE.PlaneGeometry(5.35, 5.35);
    auraGeo.rotateX(-Math.PI / 2);
    this.riichiAuraMat = new THREE.MeshBasicMaterial({
      color: 0xf2cb6c,
      map: crestTex,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
      side: THREE.DoubleSide,
    });
    this.extraTexs.push(crestTex);
    this.extraGeos.push(auraGeo);
    this.extraMats.push(this.riichiAuraMat);
    this.riichiAuraMesh = new THREE.Mesh(auraGeo, this.riichiAuraMat);
    this.riichiAuraMesh.position.set(0, 0.028, 0);
    this.riichiAuraMesh.visible = false;
    this.scene.add(this.riichiAuraMesh);

    // 5) Expanding ceremonial mandala filigree shockwave ring (shares crestTex)
    const crestGeo = new THREE.PlaneGeometry(3.2, 3.2);
    crestGeo.rotateX(-Math.PI / 2);
    this.crestRingMat = new THREE.MeshBasicMaterial({
      color: 0xf6d478,
      map: crestTex,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
      side: THREE.DoubleSide,
    });
    this.extraGeos.push(crestGeo);
    this.extraMats.push(this.crestRingMat);
    this.crestRingMesh = new THREE.Mesh(crestGeo, this.crestRingMat);
    this.crestRingMesh.position.set(0, 0.04, 0);
    this.crestRingMesh.visible = false;
    this.scene.add(this.crestRingMesh);

    // 6) Vertical celestial / vermilion light pillar rising from table center
    this.pillarTex = createLightPillarTexture();
    const pillarGeo = new THREE.CylinderGeometry(1.15, 2.55, 8.6, 36, 1, true);
    pillarGeo.translate(0, 4.3, 0);
    this.pillarMat = new THREE.MeshBasicMaterial({
      color: 0xf7d87c,
      map: this.pillarTex,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.extraTexs.push(this.pillarTex);
    this.extraGeos.push(pillarGeo);
    this.extraMats.push(this.pillarMat);
    this.pillarMesh = new THREE.Mesh(pillarGeo, this.pillarMat);
    this.pillarMesh.position.set(0, 0.03, 0);
    this.pillarMesh.visible = false;
    this.scene.add(this.pillarMesh);

    // 7) Diagonal glowing katana-slash ribbon across felt (Ron / Double Riichi)
    const slashTex = createSlashBladeTexture();
    const slashGeo = new THREE.PlaneGeometry(15.2, 1.55);
    slashGeo.rotateX(-Math.PI / 2);
    this.slashRibbonMat = new THREE.MeshBasicMaterial({
      color: 0xffe49e,
      map: slashTex,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
      side: THREE.DoubleSide,
    });
    this.extraTexs.push(slashTex);
    this.extraGeos.push(slashGeo);
    this.extraMats.push(this.slashRibbonMat);
    this.slashRibbonMesh = new THREE.Mesh(slashGeo, this.slashRibbonMat);
    this.slashRibbonMesh.position.set(0, 0.48, 0);
    this.slashRibbonMesh.visible = false;
    this.scene.add(this.slashRibbonMesh);

    // 8) Pooled Gold-Leaf Vortex InstancedMesh (160 flakes, frustumCulled = false)
    const leafGeo = new THREE.PlaneGeometry(0.18, 0.27);
    this.leafMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.94,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.extraGeos.push(leafGeo);
    this.extraMats.push(this.leafMat);

    this.leafMesh = new THREE.InstancedMesh(leafGeo, this.leafMat, VFX_PARTICLE_POOL_SIZE);
    this.leafMesh.frustumCulled = false;
    this.leafMesh.visible = false;
    _vfxDummy.position.set(0, -10, 0);
    _vfxDummy.scale.setScalar(0);
    _vfxDummy.updateMatrix();
    _vfxColor.setHex(0xf3cf72);
    for (let i = 0; i < VFX_PARTICLE_POOL_SIZE; i++) {
      this.leafAge[i] = -1;
      this.leafLife[i] = 1;
      this.leafMesh.setMatrixAt(i, _vfxDummy.matrix);
      this.leafMesh.setColorAt(i, _vfxColor);
    }
    this.leafMesh.instanceMatrix.needsUpdate = true;
    if (this.leafMesh.instanceColor) this.leafMesh.instanceColor.needsUpdate = true;
    this.scene.add(this.leafMesh);

    // 9) Winning-Tile Focused 3D Spotlight Cone + Spinning Halo Ring
    const spotBeamGeo = new THREE.CylinderGeometry(0.52, 1.38, 8.2, 28, 1, true);
    spotBeamGeo.translate(0, 4.1, 0);
    this.winSpotBeamMat = new THREE.MeshBasicMaterial({
      color: 0xffb824,
      map: this.pillarTex,
      transparent: true,
      opacity: 0,
      blending: THREE.NormalBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.extraGeos.push(spotBeamGeo);
    this.extraMats.push(this.winSpotBeamMat);
    this.winSpotBeamMesh = new THREE.Mesh(spotBeamGeo, this.winSpotBeamMat);
    this.winSpotBeamMesh.position.set(0, 0.04, 0);
    this.winSpotBeamMesh.visible = false;
    this.scene.add(this.winSpotBeamMesh);

    const spotHaloGeo = new THREE.RingGeometry(0.68, 1.32, 36);
    spotHaloGeo.rotateX(-Math.PI / 2);
    this.winSpotHaloMat = new THREE.MeshBasicMaterial({
      color: 0xffdf5e,
      transparent: true,
      opacity: 0,
      blending: THREE.NormalBlending,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
      side: THREE.DoubleSide,
    });
    this.extraGeos.push(spotHaloGeo);
    this.extraMats.push(this.winSpotHaloMat);
    this.winSpotHaloMesh = new THREE.Mesh(spotHaloGeo, this.winSpotHaloMat);
    this.winSpotHaloMesh.position.set(0, 0.06, 0);
    this.winSpotHaloMesh.visible = false;
    this.scene.add(this.winSpotHaloMesh);

    // 10) Pre-allocated 3D Jagged Lightning Bolt Cluster (Haneman / Yakuman)
    this.lightningGroup = new THREE.Group();
    this.lightningGroup.visible = false;
    this.lightningMat = new THREE.MeshBasicMaterial({
      color: 0x7de8ff,
      transparent: true,
      opacity: 0,
      blending: THREE.NormalBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.extraMats.push(this.lightningMat);
    for (let b = 0; b < 4; b++) {
      const segs = 11;
      const positions: number[] = [];
      const indices: number[] = [];
      const baseAngle = (b * Math.PI) / 2 + 0.35;
      const radius = b === 0 ? 0.45 : 1.75 + (b % 2) * 0.7;
      const ox = Math.cos(baseAngle) * radius;
      const oz = Math.sin(baseAngle) * radius;
      for (let s = 0; s <= segs; s++) {
        const t = s / segs;
        const y = 0.12 + t * 7.8;
        const jitter = s === 0 || s === segs ? 0 : Math.sin(s * 2.7 + b * 1.9) * 0.62;
        const jitterZ = s === 0 || s === segs ? 0 : Math.cos(s * 3.1 + b * 2.3) * 0.52;
        const halfW = 0.18 * (1 - t * 0.42);
        const px = ox + jitter;
        const pz = oz + jitterZ;
        const tx = -Math.sin(baseAngle) * halfW;
        const tz = Math.cos(baseAngle) * halfW;
        positions.push(px - tx, y, pz - tz, px + tx, y, pz + tz);
        if (s < segs) {
          const i0 = s * 2;
          indices.push(i0, i0 + 1, i0 + 2, i0 + 1, i0 + 3, i0 + 2);
        }
      }
      const boltGeo = new THREE.BufferGeometry();
      boltGeo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
      boltGeo.setIndex(indices);
      this.extraGeos.push(boltGeo);
      const boltMesh = new THREE.Mesh(boltGeo, this.lightningMat);
      this.lightningGroup.add(boltMesh);
    }
    this.scene.add(this.lightningGroup);

    // 11) Pre-allocated Twin Helical 3D Dragon Energy Ribbons (Sanbaiman / Yakuman)
    this.dragonRibbonGroup = new THREE.Group();
    this.dragonRibbonGroup.visible = false;
    this.dragonRibbonMatA = new THREE.MeshBasicMaterial({
      color: 0x5ce1e6,
      transparent: true,
      opacity: 0,
      blending: THREE.NormalBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.dragonRibbonMatB = new THREE.MeshBasicMaterial({
      color: 0xffc830,
      transparent: true,
      opacity: 0,
      blending: THREE.NormalBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.extraMats.push(this.dragonRibbonMatA, this.dragonRibbonMatB);

    const buildHelixGeo = (phaseOffset: number): THREE.TubeGeometry => {
      const pts: THREE.Vector3[] = [];
      const steps = 36;
      for (let i = 0; i <= steps; i++) {
        const t = i / steps;
        const angle = phaseOffset + t * Math.PI * 4.2;
        const rad = 3.2 - t * 1.45 + Math.sin(t * Math.PI * 3) * 0.25;
        pts.push(new THREE.Vector3(Math.cos(angle) * rad, 0.2 + t * 7.2, Math.sin(angle) * rad));
      }
      const curve = new THREE.CatmullRomCurve3(pts);
      return new THREE.TubeGeometry(curve, 56, 0.13, 6, false);
    };
    const helixGeoA = buildHelixGeo(0);
    const helixGeoB = buildHelixGeo(Math.PI);
    this.extraGeos.push(helixGeoA, helixGeoB);
    this.dragonRibbonGroup.add(new THREE.Mesh(helixGeoA, this.dragonRibbonMatA));
    this.dragonRibbonGroup.add(new THREE.Mesh(helixGeoB, this.dragonRibbonMatB));
    this.scene.add(this.dragonRibbonGroup);
  }

  private setVfxMeshesVisibleForWarmup(vis: boolean): void {
    const op = vis ? 0.001 : 0;
    if (this.impactRing) {
      this.impactRing.visible = vis;
      this.impactRingMat.opacity = op;
    }
    if (this.impactRingOuter) {
      this.impactRingOuter.visible = vis;
      this.impactRingOuterMat.opacity = op;
    }
    if (this.crestRingMesh) {
      this.crestRingMesh.visible = vis;
      this.crestRingMat.opacity = op;
    }
    if (this.pillarMesh) {
      this.pillarMesh.visible = vis;
      this.pillarMat.opacity = op;
    }
    if (this.slashRibbonMesh) {
      this.slashRibbonMesh.visible = vis;
      this.slashRibbonMat.opacity = op;
    }
    if (this.feltGlowMesh) {
      this.feltGlowMesh.visible = vis;
      this.feltGlowMat.opacity = op;
    }
    if (this.riichiTrailMesh) {
      this.riichiTrailMesh.visible = vis;
      this.riichiTrailMat.opacity = op;
    }
    if (this.riichiAuraMesh) {
      this.riichiAuraMesh.visible = vis;
      this.riichiAuraMat.opacity = op;
    }
    if (this.winSpotBeamMesh) {
      this.winSpotBeamMesh.visible = vis;
      this.winSpotBeamMat.opacity = op;
    }
    if (this.winSpotHaloMesh) {
      this.winSpotHaloMesh.visible = vis;
      this.winSpotHaloMat.opacity = op;
    }
    if (this.lightningGroup) {
      this.lightningGroup.visible = vis;
      this.lightningMat.opacity = op;
    }
    if (this.dragonRibbonGroup) {
      this.dragonRibbonGroup.visible = vis;
      this.dragonRibbonMatA.opacity = op;
      this.dragonRibbonMatB.opacity = op;
    }
    if (this.leafMesh) {
      this.leafMesh.visible = vis;
    }
  }

  public setTempo(tempo: MatchTempo): void {
    this.tempo = tempo;
  }

  private isCameraPunchActive(): boolean {
    return this.camPunchDur > 0 && this.camPunchAge < this.camPunchDur;
  }

  private triggerImpactRing(
    colorHex: number,
    maxScale = 6.2,
    duration = 0.52,
    originX = 0,
    originZ = 0,
    outerColorHex?: number,
  ): void {
    if (!this.impactRing) return;
    this.impactRing.position.set(originX, 0.032, originZ);
    this.impactRingMat.color.setHex(colorHex);
    this.impactRingAge = 0;
    this.impactRingDuration = duration;
    this.impactRingMaxScale = maxScale;
    this.impactRing.scale.setScalar(1.1);
    this.impactRing.visible = true;

    if (outerColorHex !== undefined && this.impactRingOuter) {
      this.impactRingOuter.position.set(originX, 0.036, originZ);
      this.impactRingOuterMat.color.setHex(outerColorHex);
      this.impactRingOuterAge = 0;
      this.impactRingOuterDuration = duration * 1.24;
      this.impactRingOuterMaxScale = maxScale * 1.38;
      this.impactRingOuter.scale.setScalar(1.3);
      this.impactRingOuter.visible = true;
    }
  }

  private triggerCrestRing(
    colorHex: number,
    maxScale = 4.6,
    duration = 0.88,
    originX = 0,
    originZ = 0,
  ): void {
    if (!this.crestRingMesh) return;
    this.crestRingMesh.position.set(originX, 0.04, originZ);
    this.crestRingMat.color.setHex(colorHex);
    this.crestRingAge = 0;
    this.crestRingDur = duration;
    this.crestRingMaxScale = maxScale;
    this.crestRingMesh.scale.setScalar(0.55);
    this.crestRingMesh.rotation.y = 0;
    this.crestRingMesh.visible = true;
  }

  private triggerLightPillar(
    colorHex: number,
    peakOpacity = 0.52,
    duration = 0.95,
    baseScale = 1.0,
    originX = 0,
    originZ = 0,
  ): void {
    if (!this.pillarMesh || peakOpacity <= 0) return;
    this.pillarMesh.position.set(originX, 0.03, originZ);
    this.pillarMat.color.setHex(colorHex);
    this.pillarAge = 0;
    this.pillarDur = duration;
    this.pillarPeakOpacity = peakOpacity;
    this.pillarBaseScale = baseScale;
    this.pillarMesh.scale.set(baseScale * 0.55, 0.25, baseScale * 0.55);
    this.pillarMesh.visible = true;
  }

  private triggerSlashRibbon(colorHex: number, angleY = 0.52, duration = 0.42): void {
    if (!this.slashRibbonMesh) return;
    this.slashRibbonMat.color.setHex(colorHex);
    this.slashRibbonMesh.position.set(0, 0.52, 0);
    this.slashRibbonMesh.rotation.set(0, angleY, 0);
    this.slashRibbonMesh.scale.set(0.18, 1, 1.45);
    this.slashRibbonAge = 0;
    this.slashRibbonDur = duration;
    this.slashRibbonMesh.visible = true;
  }

  private triggerFeltGlow(
    colorHex: number,
    peakOpacity = 0.36,
    duration = 0.65,
    originX = 0,
    originZ = 0,
  ): void {
    if (!this.feltGlowMesh) return;
    this.feltGlowMesh.position.set(originX, 0.024, originZ);
    this.feltGlowMat.color.setHex(colorHex);
    this.feltGlowAge = 0;
    this.feltGlowDur = duration;
    this.feltGlowPeakOpacity = peakOpacity;
    this.feltGlowMesh.scale.setScalar(0.8);
    this.feltGlowMesh.visible = true;
  }

  private vSeat(seat: number): number {
    return toVisualSeat(seat, this.lastState?.players.length ?? 4);
  }

  private triggerRiichiTrail(seat: number, duration = 0.52): void {
    if (!this.riichiTrailMesh) return;
    const mid = seatLocalToWorld(this.vSeat(seat), 0, 3.25);
    this.riichiTrailMesh.position.set(mid.x, 0.044, mid.z);
    this.riichiTrailMesh.rotation.set(0, mid.rotY, 0);
    this.riichiTrailAge = 0;
    this.riichiTrailDur = duration;
    this.riichiTrailMesh.visible = true;
  }

  private triggerCameraPunch(
    strength: number,
    reducedMotion = false,
    fovDelta = -1.8,
  ): void {
    const ms = resolveCameraPunchMs(this.tempo, reducedMotion);
    if (ms <= 0 || strength <= 0) return;
    this.camPunchAge = 0;
    this.camPunchDur = ms * 0.001;
    this.camPunchStrength = strength;
    this.camPunchFovDelta = fovDelta;
    // Clear hover immediately during recoil so pointer cannot mis-select an adjacent tile
    if (this.hoveredSlotIdx !== -1) {
      this.hoveredSlotIdx = -1;
      this.callbacks.onHoverTile?.(null);
    }
  }

  private spawnGoldLeafBurst(
    count: number,
    originX: number,
    originZ: number,
    palette: readonly number[],
    spreadSpeed = 3.8,
    upSpeed = 4.6,
    swirlSpeed = 3.2,
  ): void {
    if (!this.leafMesh || count <= 0) return;
    const toSpawn = Math.min(count, VFX_PARTICLE_POOL_SIZE);
    let spawned = 0;
    for (let i = 0; i < VFX_PARTICLE_POOL_SIZE && spawned < toSpawn; i++) {
      if (this.leafAge[i] >= 0 && this.leafAge[i] < this.leafLife[i]) {
        continue;
      }
      this.initLeafSlot(i, originX, originZ, palette, spreadSpeed, upSpeed, swirlSpeed);
      spawned++;
    }
    for (let i = 0; spawned < toSpawn && i < VFX_PARTICLE_POOL_SIZE; i++) {
      this.initLeafSlot(i, originX, originZ, palette, spreadSpeed, upSpeed, swirlSpeed);
      spawned++;
    }
    this.activeLeafCount = VFX_PARTICLE_POOL_SIZE;
    this.leafMesh.visible = true;
    if (this.leafMesh.instanceColor) this.leafMesh.instanceColor.needsUpdate = true;
  }

  private initLeafSlot(
    i: number,
    originX: number,
    originZ: number,
    palette: readonly number[],
    spreadSpeed: number,
    upSpeed: number,
    swirlSpeed: number,
  ): void {
    const i3 = i * 3;
    const angle = Math.random() * Math.PI * 2;
    const radial = 0.22 + Math.random() * 1.45;
    const spd = spreadSpeed * (0.4 + Math.random() * 0.9);
    this.leafOriginX[i] = originX;
    this.leafOriginZ[i] = originZ;

    this.leafPos[i3] = originX + Math.cos(angle) * radial;
    this.leafPos[i3 + 1] = 0.14 + Math.random() * 0.42;
    this.leafPos[i3 + 2] = originZ + Math.sin(angle) * radial;

    // Combine radial outward push + tangential vortex swirl
    const tanX = -Math.sin(angle);
    const tanZ = Math.cos(angle);
    const swirlDir = i % 5 === 0 ? -0.65 : 1;
    const swirlMag = swirlSpeed * swirlDir * (0.65 + Math.random() * 0.6);

    this.leafVel[i3] = Math.cos(angle) * spd + tanX * swirlMag;
    this.leafVel[i3 + 1] = upSpeed * (0.55 + Math.random() * 0.72);
    this.leafVel[i3 + 2] = Math.sin(angle) * spd + tanZ * swirlMag;
    this.leafSwirl[i] = swirlSpeed * swirlDir * 0.55;

    this.leafRot[i3] = Math.random() * Math.PI * 2;
    this.leafRot[i3 + 1] = Math.random() * Math.PI * 2;
    this.leafRot[i3 + 2] = Math.random() * Math.PI * 2;

    this.leafSpin[i3] = (Math.random() - 0.5) * 10.5;
    this.leafSpin[i3 + 1] = (Math.random() - 0.5) * 10.5;
    this.leafSpin[i3 + 2] = (Math.random() - 0.5) * 8.0;

    this.leafAge[i] = 0;
    this.leafLife[i] = 0.92 + Math.random() * 0.85;
    this.leafScale[i] = 0.68 + Math.random() * 1.08;

    const hex = palette[i % palette.length];
    _vfxColor.setHex(hex);
    this.leafMesh.setColorAt(i, _vfxColor);
  }

  /**
   * Resolves the 3D table world (x, z) coordinates of the actual winning tile:
   * - Tsumo: the winning player's drawn tile slot (human 3D hand or CPU hand edge)
   * - Ron / Chankan: the loser's latest river discard tile
   */
  private resolveWinTileWorldPos(target?: WinTileTarget): { x: number; z: number } {
    if (!target) return { x: 0, z: 0 };
    if (target.winType === 'tsumo') {
      if (target.winnerSeat === 0) {
        if (typeof target.winTileUid === 'number') {
          const exact = this.getSlotWorldPosByUid(target.winTileUid);
          if (exact) return { x: exact.x, z: exact.z };
        }
        // Fallback to rightmost visible hand slot (drawn tile position)
        for (let i = this.humanSlots.length - 1; i >= 0; i--) {
          const s = this.humanSlots[i];
          if (s.visible && s.tile) {
            return { x: s.baseX, z: s.baseZ };
          }
        }
      }
      const cpuDraw = seatLocalToWorld(this.vSeat(target.winnerSeat), 3.3, 5.4);
      return { x: cpuDraw.x, z: cpuDraw.z };
    }

    if (target.winType === 'chankan') {
      const loserSeat =
        target.loserSeat >= 0 ? target.loserSeat : this.lastState?.lastDiscard?.seat ?? -1;
      if (loserSeat >= 0) {
        const vLoser = this.vSeat(loserSeat);
        const melds = this.lastState?.players[loserSeat]?.melds ?? [];
        const laneZ = loserSeat === 0 ? 6.95 : 7.35;
        if (melds.length > 0) {
          let targetMeldIdx = melds.length - 1;
          for (let m = melds.length - 1; m >= 0; m--) {
            if (
              melds[m].type === 'kakan' ||
              (typeof target.winTileUid === 'number' &&
                melds[m].tiles.some((t) => t.uid === target.winTileUid))
            ) {
              targetMeldIdx = m;
              break;
            }
          }
          const lx = Math.max(-4.5, (loserSeat === 0 ? 6.2 : 5.6) - targetMeldIdx * 2.5);
          const wp = seatLocalToWorld(vLoser, lx, laneZ);
          return { x: wp.x, z: wp.z };
        }
        const fallback = seatLocalToWorld(vLoser, 0, laneZ);
        return { x: fallback.x, z: fallback.z };
      }
      return { x: 0, z: 0 };
    }

    // Ron: locate loser's latest discard tile on the river
    const loserSeat = target.loserSeat >= 0 ? target.loserSeat : this.lastState?.lastDiscard?.seat ?? -1;
    if (loserSeat >= 0 && this.lastState) {
      const discards = this.lastState.players[loserSeat]?.discards;
      if (discards && discards.length > 0) {
        const lastIdx = discards.length - 1;
        const tr = this.getRiverSlotTransform(
          loserSeat,
          discards,
          lastIdx,
          discards[lastIdx].isRiichiDeclare,
        );
        return { x: tr.x, z: tr.z };
      }
      const fallback = seatLocalToWorld(this.vSeat(loserSeat), 0, 2.2);
      return { x: fallback.x, z: fallback.z };
    }
    return { x: 0, z: 0 };
  }

  private triggerWinTileSpotlight(
    colorHex: number,
    haloColorHex: number,
    originX: number,
    originZ: number,
    duration = 1.3,
    peakOpacity = 0.72,
  ): void {
    if (!this.winSpotBeamMesh || !this.winSpotHaloMesh) return;
    this.winSpotBeamMesh.position.set(originX, 0.04, originZ);
    this.winSpotBeamMat.color.setHex(colorHex);
    this.winSpotHaloMesh.position.set(originX, 0.055, originZ);
    this.winSpotHaloMat.color.setHex(haloColorHex);
    this.winSpotAge = 0;
    this.winSpotDur = duration;
    this.winSpotPeakOpacity = peakOpacity;
    this.winSpotBeamMesh.scale.set(0.7, 0.2, 0.7);
    this.winSpotHaloMesh.scale.setScalar(0.6);
    this.winSpotBeamMesh.visible = true;
    this.winSpotHaloMesh.visible = true;
  }

  private triggerLightningBolts(
    colorHex: number,
    originX = 0,
    originZ = 0,
    duration = 1.15,
    peakOpacity = 0.92,
  ): void {
    if (!this.lightningGroup) return;
    this.lightningGroup.position.set(originX, 0.05, originZ);
    this.lightningGroup.rotation.y = Math.random() * Math.PI * 2;
    this.lightningMat.color.setHex(colorHex);
    this.lightningAge = 0;
    this.lightningDur = duration;
    this.lightningPeakOpacity = peakOpacity;
    this.lightningGroup.visible = true;
  }

  private triggerDragonRibbons(
    colorAHex: number,
    colorBHex: number,
    duration = 1.65,
    peakOpacity = 0.85,
  ): void {
    if (!this.dragonRibbonGroup) return;
    this.dragonRibbonGroup.position.set(0, 0, 0);
    this.dragonRibbonGroup.rotation.y = 0;
    this.dragonRibbonMatA.color.setHex(colorAHex);
    this.dragonRibbonMatB.color.setHex(colorBHex);
    this.dragonRibbonAge = 0;
    this.dragonRibbonDur = duration;
    this.dragonRibbonPeakOpacity = peakOpacity;
    this.dragonRibbonGroup.scale.set(0.7, 0.15, 0.7);
    this.dragonRibbonGroup.visible = true;
  }

  public triggerCutInVfx(
    kind: 'riichi_declare' | 'riichi_confirm' | 'ron' | 'tsumo' | 'call',
    seat: number,
    opts?: {
      isDealIn?: boolean;
      isDoubleRiichi?: boolean;
      particleCount?: number;
      reducedMotion?: boolean;
      loserSeat?: number;
    },
  ): void {
    if (!this.enabled) return;
    const reduced = opts?.reducedMotion ?? this.reducedMotion;
    const fast = this.tempo === 'fast';
    const seatOrigin = seatLocalToWorld(this.vSeat(seat), 0, 2.2);

    if (kind === 'riichi_declare') {
      // Stage 1: Crisp directional gold flash + swirling burst on the declaring seat
      this.triggerFeltGlow(
        0xf2cc6c,
        reduced ? 0.18 : 0.34,
        fast ? 0.42 : 0.58,
        seatOrigin.x * 0.45,
        seatOrigin.z * 0.45,
      );
      if (!reduced) {
        this.spawnGoldLeafBurst(
          fast ? 22 : 36,
          seatOrigin.x * 0.5,
          seatOrigin.z * 0.5,
          [0xf7d77e, 0xfff3c8, 0xe85a47, 0xf2be4b],
          3.1,
          4.0,
          2.6,
        );
      }
      return;
    }

    if (kind === 'riichi_confirm') {
      // Stage 2: Committed 1000-pt tenbou lance + golden celestial pillar + mandala shockwave + swirling foil storm
      this.anySeatRiichi = true;
      this.triggerRiichiTrail(seat, fast ? 0.4 : 0.62);
      this.triggerImpactRing(0xf5d47a, 7.8, fast ? 0.48 : 0.68, 0, 0, 0xe35243);
      this.triggerCrestRing(0xf7d77e, 4.4, fast ? 0.58 : 0.86, 0, 0);
      this.triggerLightPillar(
        opts?.isDoubleRiichi ? 0xffdf80 : 0xf4cd6c,
        reduced ? 0.16 : opts?.isDoubleRiichi ? 0.62 : 0.48,
        fast ? 0.6 : 0.96,
        opts?.isDoubleRiichi ? 1.25 : 0.98,
        0,
        0,
      );
      this.triggerFeltGlow(0xf2cb6c, reduced ? 0.2 : 0.46, fast ? 0.5 : 0.82, 0, 0);
      if (!reduced) {
        if (opts?.isDoubleRiichi) {
          this.triggerSlashRibbon(0xffe696, 0.46, 0.46);
        }
        const count = opts?.particleCount ?? (fast ? 48 : opts?.isDoubleRiichi ? 112 : 84);
        this.spawnGoldLeafBurst(
          count,
          seatOrigin.x * 0.3,
          seatOrigin.z * 0.3,
          [0xffe596, 0xfff5d4, 0xf0be4a, 0xe85445],
          4.2,
          5.3,
          3.9,
        );
        this.triggerCameraPunch(
          opts?.isDoubleRiichi ? 0.52 : 0.36,
          reduced,
          opts?.isDoubleRiichi ? -2.8 : -1.9,
        );
      }
      return;
    }

    if (kind === 'ron') {
      this.riichiTrailAge = 99;
      if (this.riichiTrailMesh) {
        this.riichiTrailMesh.visible = false;
        this.riichiTrailMat.opacity = 0;
      }
      const isDealIn = !!opts?.isDealIn;
      const tilePos = this.resolveWinTileWorldPos({
        winType: 'ron',
        winnerSeat: seat,
        loserSeat: opts?.loserSeat ?? this.lastState?.lastDiscard?.seat ?? -1,
      });
      this.triggerWinTileSpotlight(
        isDealIn ? 0xe03a2f : 0xffe48c,
        isDealIn ? 0xff7060 : 0xfff4c4,
        tilePos.x,
        tilePos.z,
        fast ? 0.92 : 1.55,
        reduced ? 0.24 : 0.78,
      );
      this.triggerImpactRing(
        isDealIn ? 0xc8221c : 0xff3b2c,
        9.4,
        fast ? 0.68 : 1.1,
        tilePos.x,
        tilePos.z,
        isDealIn ? 0x7d1714 : 0xffc858,
      );
      this.triggerCrestRing(
        isDealIn ? 0xc4241e : 0xff5e42,
        5.2,
        fast ? 0.8 : 1.28,
        tilePos.x,
        tilePos.z,
      );
      this.triggerLightPillar(
        isDealIn ? 0xb51c17 : 0xff3e2b,
        reduced ? 0.18 : isDealIn ? 0.54 : 0.76,
        fast ? 0.82 : 1.4,
        1.26,
        0,
        0,
      );
      this.triggerFeltGlow(
        isDealIn ? 0xab1c17 : 0xf23f2e,
        reduced ? 0.22 : isDealIn ? 0.46 : 0.62,
        fast ? 0.7 : 1.2,
        tilePos.x * 0.6,
        tilePos.z * 0.6,
      );
      if (!reduced) {
        this.triggerSlashRibbon(isDealIn ? 0xeb382c : 0xff7048, 0.54, fast ? 0.44 : 0.68);
        const count = opts?.particleCount ?? (fast ? 68 : 118);
        this.spawnGoldLeafBurst(
          count,
          tilePos.x * 0.5,
          tilePos.z * 0.5,
          isDealIn
            ? [0xe33e32, 0x991c18, 0xd8a048, 0xff8a7a]
            : [0xffe796, 0xfff6d4, 0xf25544, 0xf0bc48],
          5.1,
          6.0,
          4.5,
        );
        this.triggerCameraPunch(isDealIn ? 0.56 : 0.46, reduced, isDealIn ? -3.0 : -2.6);
      }
      return;
    }

    if (kind === 'tsumo') {
      this.riichiTrailAge = 99;
      if (this.riichiTrailMesh) {
        this.riichiTrailMesh.visible = false;
        this.riichiTrailMat.opacity = 0;
      }
      const tilePos = this.resolveWinTileWorldPos({
        winType: 'tsumo',
        winnerSeat: seat,
        loserSeat: -1,
      });
      this.triggerWinTileSpotlight(
        0x92fff0,
        0xffe99c,
        tilePos.x,
        tilePos.z,
        fast ? 0.92 : 1.55,
        reduced ? 0.24 : 0.78,
      );
      // CUD-friendly high-luminance pale-asagi + warm imperial gold celestial eruption
      this.triggerImpactRing(0x88f7ea, 9.2, fast ? 0.68 : 1.1, tilePos.x, tilePos.z, 0xffe494);
      this.triggerCrestRing(0xa6fff5, 5.1, fast ? 0.8 : 1.28, 0, 0);
      this.triggerLightPillar(0x8ff5e8, reduced ? 0.18 : 0.6, fast ? 0.82 : 1.4, 1.24, 0, 0);
      this.triggerFeltGlow(0x8cf4e6, reduced ? 0.2 : 0.5, fast ? 0.7 : 1.2, 0, 0);
      if (!reduced) {
        const count = opts?.particleCount ?? (fast ? 68 : 118);
        this.spawnGoldLeafBurst(
          count,
          tilePos.x * 0.45,
          tilePos.z * 0.45,
          [0xffe796, 0xe8fffb, 0x7ef3e5, 0xfff6d6],
          4.9,
          6.2,
          4.4,
        );
        this.triggerCameraPunch(0.42, reduced, -2.2);
      }
      return;
    }

    // Pon / Chi / Kan: crisp golden ring + light mandala spark + flutter burst
    this.triggerImpactRing(0xe6c164, 5.8, fast ? 0.36 : 0.5, 0, 0, 0xfff0c2);
    this.triggerCrestRing(0xe6c164, 3.3, fast ? 0.4 : 0.58, seatOrigin.x * 0.3, seatOrigin.z * 0.3);
    this.triggerFeltGlow(0xe6c164, reduced ? 0.12 : 0.26, fast ? 0.3 : 0.46, 0, 0);
    if (!reduced) {
      this.spawnGoldLeafBurst(
        fast ? 18 : 30,
        seatOrigin.x * 0.4,
        seatOrigin.z * 0.4,
        [0xf7d77e, 0xfff3c8, 0xe8b048],
        3.1,
        3.8,
        1.8,
      );
    }
  }

  /**
   * 6-Tier Mahjong Soul-inspired 3D table celebration synchronized with Act 2 & Act 3 overlays.
   */
  public triggerWinCelebrationVfx(
    tier: WinTier,
    perspective: WinPerspective,
    reducedMotion = false,
    target?: WinTileTarget,
  ): void {
    if (!this.enabled) return;
    const spotPos = this.resolveWinTileWorldPos(target);

    if (reducedMotion) {
      this.triggerWinTileSpotlight(
        perspective === 'deal_in' ? 0xc82e26 : 0xf2cf72,
        0xfff2c6,
        spotPos.x,
        spotPos.z,
        1.1,
        0.25,
      );
      return;
    }

    if (perspective === 'deal_in') {
      this.triggerWinTileSpotlight(0xd9352c, 0xff7060, spotPos.x, spotPos.z, 1.85, 0.74);
      this.triggerImpactRing(0xba2620, 9.0, 1.15, spotPos.x, spotPos.z, 0x731412);
      this.triggerLightPillar(0x9e1b18, 0.46, 1.55, 1.15, 0, 0);
      this.triggerFeltGlow(0x961c18, 0.44, 1.35, 0, 0);
      this.spawnGoldLeafBurst(
        tier === 'yakuman' ? 104 : tier === 'sanbaiman' || tier === 'baiman' ? 76 : 48,
        spotPos.x * 0.5,
        spotPos.z * 0.5,
        [0xd9382e, 0x8f1a17, 0xd49c48],
        4.6,
        5.2,
        3.2,
      );
      return;
    }

    if (tier === 'yakuman') {
      // 金龍降臨・天地鳴動: Twin imperial-gold & vermilion dragon helices + golden lightning + 160 meteor storm + spotlight
      this.triggerWinTileSpotlight(0xffc933, 0xffe878, spotPos.x, spotPos.z, 3.1, 0.96);
      this.triggerImpactRing(0xffaa18, 11.4, 1.55, 0, 0, 0xf24830);
      this.triggerCrestRing(0xffc42e, 6.2, 2.05, 0, 0);
      this.triggerLightPillar(0xff9e14, 0.74, 2.6, 1.56, 0, 0);
      this.triggerFeltGlow(0xff9914, 0.58, 2.3, 0, 0);
      this.triggerSlashRibbon(0xffd04a, 0.42, 0.85);
      this.triggerLightningBolts(0xffdf55, 0, 0, 1.9, 0.96);
      this.triggerDragonRibbons(0xffcf38, 0xff4b26, 2.75, 0.94);
      this.spawnGoldLeafBurst(
        160,
        0,
        0,
        [0xffe066, 0xffb71c, 0xfff5c2, 0xf04832],
        5.6,
        7.0,
        5.2,
      );
      this.triggerCameraPunch(0.58, false, -3.2);
      return;
    }

    if (tier === 'sanbaiman') {
      // 蒼穹双龍・極光嵐: Twin cyan/gold dragon helices + aurora pillar + 138 prism storm + spotlight
      this.triggerWinTileSpotlight(0x5ce1e6, 0xffdf73, spotPos.x, spotPos.z, 2.65, 0.9);
      this.triggerImpactRing(0x5ce1e6, 10.6, 1.4, 0, 0, 0xffdf73);
      this.triggerCrestRing(0x96f6ff, 5.6, 1.85, 0, 0);
      this.triggerLightPillar(0x5ce1e6, 0.7, 2.3, 1.42, 0, 0);
      this.triggerFeltGlow(0x5ce1e6, 0.56, 2.05, 0, 0);
      this.triggerDragonRibbons(0x5ce1e6, 0xffdf73, 2.45, 0.88);
      this.spawnGoldLeafBurst(
        138,
        0,
        0,
        [0x5ce1e6, 0xffdf73, 0xa5f3fc, 0xfff7d6],
        5.2,
        6.5,
        4.8,
      );
      this.triggerCameraPunch(0.5, false, -2.7);
      return;
    }

    if (tier === 'baiman') {
      // 紅蓮業火・鳳凰翼: Crimson-gold flame pillar + katana flame slash + 118 ember vortex + spotlight
      this.triggerWinTileSpotlight(0xff6b42, 0xffd166, spotPos.x, spotPos.z, 2.4, 0.86);
      this.triggerImpactRing(0xff5a36, 9.8, 1.3, 0, 0, 0xffd166);
      this.triggerCrestRing(0xffa448, 5.2, 1.7, 0, 0);
      this.triggerLightPillar(0xff5a36, 0.66, 2.05, 1.34, 0, 0);
      this.triggerFeltGlow(0xff6438, 0.54, 1.85, 0, 0);
      this.triggerSlashRibbon(0xffa24c, -0.48, 0.78);
      this.spawnGoldLeafBurst(
        118,
        0,
        0,
        [0xff5a36, 0xff9b3d, 0xffd166, 0xfff3c8],
        5.0,
        6.2,
        4.5,
      );
      this.triggerCameraPunch(0.45, false, -2.4);
      return;
    }

    if (tier === 'haneman') {
      // 紫電一閃・蒼雷撃: 3D jagged lightning bolts + azure-violet pillar + 96 spark storm + spotlight
      this.triggerWinTileSpotlight(0x7de8ff, 0xc4b5fd, spotPos.x, spotPos.z, 2.25, 0.84);
      this.triggerImpactRing(0x7de8ff, 9.2, 1.2, spotPos.x * 0.5, spotPos.z * 0.5, 0xa78bfa);
      this.triggerCrestRing(0x9eeeff, 4.8, 1.55, 0, 0);
      this.triggerLightPillar(0x7de8ff, 0.6, 1.85, 1.24, 0, 0);
      this.triggerFeltGlow(0x88b4ff, 0.48, 1.65, 0, 0);
      this.triggerLightningBolts(0x7de8ff, spotPos.x * 0.4, spotPos.z * 0.4, 1.65, 0.96);
      this.spawnGoldLeafBurst(
        96,
        spotPos.x * 0.35,
        spotPos.z * 0.35,
        [0x7de8ff, 0xa78bfa, 0xe8fbff, 0xffe494],
        4.8,
        5.8,
        4.1,
      );
      this.triggerCameraPunch(0.38, false, -2.0);
      return;
    }

    if (tier === 'mangan') {
      // 桜吹雪と金波: Sakura-pink & warm-gold vortex + spotlight on winning tile
      this.triggerWinTileSpotlight(0xf8a5c2, 0xf7d77e, spotPos.x, spotPos.z, 2.05, 0.8);
      this.triggerImpactRing(0xf8a5c2, 8.4, 1.12, spotPos.x * 0.5, spotPos.z * 0.5, 0xf7d77e);
      this.triggerCrestRing(0xffc2d8, 4.5, 1.45, 0, 0);
      this.triggerLightPillar(0xf5cf6e, 0.5, 1.65, 1.12, 0, 0);
      this.triggerFeltGlow(0xf5a8c4, 0.42, 1.48, 0, 0);
      this.spawnGoldLeafBurst(
        74,
        spotPos.x * 0.3,
        spotPos.z * 0.3,
        [0xffb3cf, 0xffd6e6, 0xf7d77e, 0xfff3c8],
        4.4,
        5.5,
        3.7,
      );
      return;
    }

    // Standard self win: crisp focused winning-tile spotlight + light golden uplift
    if (perspective === 'self_win') {
      this.triggerWinTileSpotlight(0xf2cf72, 0xfff2c2, spotPos.x, spotPos.z, 1.45, 0.66);
      this.triggerImpactRing(0xe8c063, 6.4, 0.88, spotPos.x, spotPos.z);
      this.triggerFeltGlow(0xe8c063, 0.28, 0.96, spotPos.x, spotPos.z);
      this.spawnGoldLeafBurst(34, spotPos.x * 0.5, spotPos.z * 0.5, [0xf7d77e, 0xfff3c8], 3.5, 4.4, 2.5);
    }
  }

  /**
   * Synchronously resets all active 3D VFX, particle pools, camera recoil, and tweens.
   */
  public resetAllVfx(): void {
    this.cancelAnimations();
    this.impactRingAge = 99;
    this.impactRingOuterAge = 99;
    this.crestRingAge = 99;
    this.pillarAge = 99;
    this.slashRibbonAge = 99;
    this.feltGlowAge = 99;
    this.riichiTrailAge = 99;
    this.winSpotAge = 99;
    this.lightningAge = 99;
    this.dragonRibbonAge = 99;
    this.camPunchAge = 99;
    this.camPunchDur = 0;
    this.camPunchStrength = 0;
    this.camPunchFovDelta = 0;
    this.anySeatRiichi = false;
    this.activeLeafCount = 0;

    if (this.impactRing) {
      this.impactRing.visible = false;
      this.impactRingMat.opacity = 0;
    }
    if (this.impactRingOuter) {
      this.impactRingOuter.visible = false;
      this.impactRingOuterMat.opacity = 0;
    }
    if (this.crestRingMesh) {
      this.crestRingMesh.visible = false;
      this.crestRingMat.opacity = 0;
    }
    if (this.pillarMesh) {
      this.pillarMesh.visible = false;
      this.pillarMat.opacity = 0;
    }
    if (this.slashRibbonMesh) {
      this.slashRibbonMesh.visible = false;
      this.slashRibbonMat.opacity = 0;
    }
    if (this.feltGlowMesh) {
      this.feltGlowMesh.visible = false;
      this.feltGlowMat.opacity = 0;
    }
    if (this.riichiTrailMesh) {
      this.riichiTrailMesh.visible = false;
      this.riichiTrailMat.opacity = 0;
    }
    if (this.riichiAuraMesh) {
      this.riichiAuraMesh.visible = false;
      this.riichiAuraMat.opacity = 0;
    }
    if (this.winSpotBeamMesh) {
      this.winSpotBeamMesh.visible = false;
      this.winSpotBeamMat.opacity = 0;
    }
    if (this.winSpotHaloMesh) {
      this.winSpotHaloMesh.visible = false;
      this.winSpotHaloMat.opacity = 0;
    }
    if (this.lightningGroup) {
      this.lightningGroup.visible = false;
      this.lightningMat.opacity = 0;
    }
    if (this.dragonRibbonGroup) {
      this.dragonRibbonGroup.visible = false;
      this.dragonRibbonMatA.opacity = 0;
      this.dragonRibbonMatB.opacity = 0;
    }
    if (this.leafMesh) {
      this.leafMesh.visible = false;
      _vfxDummy.position.set(0, -10, 0);
      _vfxDummy.scale.setScalar(0);
      _vfxDummy.updateMatrix();
      for (let i = 0; i < VFX_PARTICLE_POOL_SIZE; i++) {
        this.leafAge[i] = -1;
        this.leafMesh.setMatrixAt(i, _vfxDummy.matrix);
      }
      this.leafMesh.instanceMatrix.needsUpdate = true;
    }
    if (this.camera) {
      if (this.camera.fov !== BASE_CAMERA_FOV) {
        this.camera.fov = BASE_CAMERA_FOV;
        this.camera.updateProjectionMatrix();
      }
      this.camera.position.copy(this.camPosCurrent);
      this.camera.lookAt(this.camLookCurrent);
    }
  }

  private updateNdcFromClient(clientX: number, clientY: number, forceRectRefresh = false): void {
    if (forceRectRefresh || !this.cachedDomRect || this.cachedDomRect.width <= 0) {
      this.cachedDomRect = this.renderer.domElement.getBoundingClientRect();
    }
    const rect = this.cachedDomRect;
    _ndc.x = ((clientX - rect.left) / Math.max(rect.width, 1)) * 2 - 1;
    _ndc.y = -((clientY - rect.top) / Math.max(rect.height, 1)) * 2 + 1;
    this.pointerParallaxX = THREE.MathUtils.clamp(_ndc.x, -1, 1);
  }

  private pickSlotIndex(): number {
    if (this.mode !== 'playing' || this.isCameraPunchActive()) return -1;
    this.activeHitboxes.length = 0;
    for (let i = 0; i < this.humanSlots.length; i++) {
      if (this.humanSlots[i].visible && this.humanSlots[i].tile) {
        this.activeHitboxes.push(this.humanSlots[i].hitbox);
      }
    }
    if (this.activeHitboxes.length === 0) return -1;
    this.raycaster.setFromCamera(_ndc, this.camera);
    this.raycastHits.length = 0;
    this.raycaster.intersectObjects(this.activeHitboxes, false, this.raycastHits);
    if (this.raycastHits.length === 0) return -1;
    return this.raycastHits[0].object.userData.slotIndex as number;
  }

  private pickTableTileId(): number {
    if (this.mode !== 'playing' || this.highlightableTableMeshes.length === 0) return -1;
    this.raycaster.setFromCamera(_ndc, this.camera);
    this.raycastHits.length = 0;
    this.raycaster.intersectObjects(this.highlightableTableMeshes, false, this.raycastHits);
    if (this.raycastHits.length === 0) return -1;
    const tid = this.raycastHits[0].object.userData.tableTileId;
    return typeof tid === 'number' ? tid : -1;
  }

  private processPendingPointerPick(): void {
    if (!this.pointerDirty) return;
    this.pointerDirty = false;
    if (this.disposed || !this.enabled) return;

    const dom = this.renderer.domElement;
    this.updateNdcFromClient(this.pointerClientX, this.pointerClientY, false);

    const idx = this.pickSlotIndex();
    if (idx >= 0) {
      if (this.hoveredTableTileId !== -1) {
        this.hoveredTableTileId = -1;
        this.callbacks.onHoverTableTile?.(null);
      }
      if (idx !== this.hoveredSlotIdx) {
        this.hoveredSlotIdx = idx;
        const slot = this.humanSlots[idx];
        if (slot && slot.tile) {
          dom.style.cursor = slot.isAllowed ? 'pointer' : 'default';
          this.setHighlightTileId(slot.tile.id);
          if (slot.isAllowed) audio.playHoverTick();
          this.callbacks.onHoverTile?.(slot.tile);
        }
      }
      return;
    }

    const leftHand = this.hoveredSlotIdx !== -1;
    if (leftHand) {
      this.hoveredSlotIdx = -1;
      this.callbacks.onHoverTile?.(null);
    }
    dom.style.cursor = 'default';

    const tableTid = this.pickTableTileId();
    if (tableTid !== this.hoveredTableTileId) {
      this.hoveredTableTileId = tableTid;
      this.setHighlightTileId(tableTid);
      this.callbacks.onHoverTableTile?.(tableTid >= 0 ? tableTid : null);
    } else if (leftHand && tableTid === -1) {
      this.setHighlightTileId(-1);
    }
  }

  private bindPointerEvents(): void {
    const dom = this.renderer.domElement;

    const onPointerMove = (ev: PointerEvent) => {
      if (this.disposed || !this.enabled) return;
      this.pointerClientX = ev.clientX;
      this.pointerClientY = ev.clientY;
      this.pointerDirty = true;
    };

    const onPointerLeave = () => {
      this.pointerDirty = false;
      this.pointerParallaxX = 0;
      const hadHand = this.hoveredSlotIdx !== -1;
      const hadTable = this.hoveredTableTileId !== -1;
      if (hadHand || hadTable) {
        this.hoveredSlotIdx = -1;
        this.hoveredTableTileId = -1;
        dom.style.cursor = 'default';
        this.setHighlightTileId(-1);
        if (hadHand) this.callbacks.onHoverTile?.(null);
        if (hadTable) this.callbacks.onHoverTableTile?.(null);
      }
    };

    const onPointerDown = (ev: PointerEvent) => {
      if (this.disposed || !this.enabled || this.mode !== 'playing') return;
      if (ev.button !== 0) return;
      this.pointerDirty = false;
      this.updateNdcFromClient(ev.clientX, ev.clientY, true);
      const idx = this.pickSlotIndex();
      if (idx < 0) return;
      const slot = this.humanSlots[idx];
      if (!slot || !slot.visible || !slot.tile || !slot.isAllowed) return;

      this.callbacks.onClickTile?.(slot.tile, {
        x: slot.parts.group.position.x,
        y: slot.parts.group.position.y,
        z: slot.parts.group.position.z,
      });
    };

    this.pointerMoveHandler = onPointerMove;
    this.pointerLeaveHandler = onPointerLeave;
    this.pointerDownHandler = onPointerDown;

    dom.addEventListener('pointermove', onPointerMove, { passive: true });
    dom.addEventListener('pointerleave', onPointerLeave, { passive: true });
    dom.addEventListener('pointerdown', onPointerDown);
  }

  public setMode(mode: 'title' | 'playing'): void {
    this.mode = mode;
    if (mode === 'playing') {
      this.hoveredSlotIdx = -1;
      this.hoveredTableTileId = -1;
      this.lastReportedHandSafeBottomPx = -1;
      this.emitHandSafeBottom(true);
    }
  }

  public setCameraPreset(preset: CameraPreset): void {
    this.cameraPreset = preset;
    this.emitHandSafeBottom(true);
  }

  public getCameraPreset(): CameraPreset {
    return this.cameraPreset;
  }

  /**
   * Projects the upper-back edge of the human 3D hand (including hover lift) into viewport pixels
   * so HUD docks & action buttons always sit cleanly above the 3D tiles across every aspect ratio.
   */
  private projectHandSafeBottomForCamera(h: number): number {
    this.camera.updateMatrixWorld();

    // Sample full 14-tile hand width (including rightmost drawn slot & hover/selected lift)
    const sampleY = HAND_BASE_Y + 0.42 + 0.8 * Math.sin(HAND_BASE_ROT_X);
    const sampleZ = HAND_BASE_Z - 0.8 * Math.cos(HAND_BASE_ROT_X);
    let maxNdcY = -1;
    const xs = [-6.6, -3.3, 0, 3.3, 6.6];
    for (let i = 0; i < xs.length; i++) {
      _vec3C.set(xs[i], sampleY, sampleZ).project(this.camera);
      if (_vec3C.z <= 1 && _vec3C.y > maxNdcY) maxNdcY = _vec3C.y;
    }

    const handTopPx = (1 - maxNdcY) * 0.5 * h;
    const rawBottom = Math.ceil(h - handTopPx) + 18;
    return Math.max(84, Math.min(rawBottom, Math.round(h * 0.48)));
  }

  private emitHandSafeBottom(includeTargetCamera = false): void {
    if (!this.enabled || !this.camera || !this.renderer || this.mode !== 'playing') return;
    if (!this.callbacks.onHandSafeBottomChange) return;
    if (this.isCameraPunchActive()) return;

    const h = Math.max(this.container.clientHeight || window.innerHeight || 600, 260);
    const savedPosX = this.camera.position.x;
    const savedPosY = this.camera.position.y;
    const savedPosZ = this.camera.position.z;
    const aspect = this.camera.aspect;

    if (
      !includeTargetCamera &&
      this.lastReportedHandSafeBottomPx >= 0 &&
      this.lastSafeViewportH === h &&
      Math.abs(savedPosX - this.lastSafeCamPosX) <= 1e-4 &&
      Math.abs(savedPosY - this.lastSafeCamPosY) <= 1e-4 &&
      Math.abs(savedPosZ - this.lastSafeCamPosZ) <= 1e-4 &&
      Math.abs(this.camLookCurrent.x - this.lastSafeCamLookX) <= 1e-4 &&
      Math.abs(this.camLookCurrent.y - this.lastSafeCamLookY) <= 1e-4 &&
      Math.abs(this.camLookCurrent.z - this.lastSafeCamLookZ) <= 1e-4 &&
      Math.abs(aspect - this.lastSafeCamAspect) <= 1e-4
    ) {
      return;
    }

    this.lastSafeCamPosX = savedPosX;
    this.lastSafeCamPosY = savedPosY;
    this.lastSafeCamPosZ = savedPosZ;
    this.lastSafeCamLookX = this.camLookCurrent.x;
    this.lastSafeCamLookY = this.camLookCurrent.y;
    this.lastSafeCamLookZ = this.camLookCurrent.z;
    this.lastSafeCamAspect = aspect;
    this.lastSafeViewportH = h;

    // Always measure the currently rendered camera pose so HUD never overlaps tiles while transitioning
    let safeBottom = this.projectHandSafeBottomForCamera(h);

    if (includeTargetCamera) {
      const { pos, look } = this.getTargetCameraVectors(aspect);
      this.camera.position.copy(pos);
      this.camera.lookAt(look);
      const targetSafeBottom = this.projectHandSafeBottomForCamera(h);
      if (targetSafeBottom > safeBottom) safeBottom = targetSafeBottom;

      this.camera.position.set(savedPosX, savedPosY, savedPosZ);
      this.camera.lookAt(this.camLookCurrent);
      this.camera.updateMatrixWorld();
    }

    if (
      this.lastReportedHandSafeBottomPx < 0 ||
      Math.abs(safeBottom - this.lastReportedHandSafeBottomPx) >= 3
    ) {
      this.lastReportedHandSafeBottomPx = safeBottom;
      this.callbacks.onHandSafeBottomChange(safeBottom);
    }
  }

  public setInteractionState(next: HumanHandInteractionState): void {
    this.interaction = next;
    this.refreshHumanSlotFlags();
  }

  public getSlotWorldPosByUid(uid: number): SourceWorldPos | null {
    for (let i = 0; i < this.humanSlots.length; i++) {
      const s = this.humanSlots[i];
      if (s.visible && s.tile && s.tile.uid === uid) {
        return {
          x: s.parts.group.position.x,
          y: s.parts.group.position.y,
          z: s.parts.group.position.z,
        };
      }
    }
    return null;
  }

  private isTileDoraActive(tileId: number, isRed: boolean): boolean {
    return isRed || (tileId >= 0 && this.activeDoraIds.has(tileId));
  }

  private refreshHumanSlotFlags(): void {
    const inter = this.interaction;
    for (let i = 0; i < this.humanSlots.length; i++) {
      const slot = this.humanSlots[i];
      if (!slot.visible || !slot.tile) continue;
      const uid = slot.tile.uid;
      const isAllowed = inter.canDiscard && inter.allowedUids.has(uid);
      slot.isAllowed = isAllowed;
      slot.isSelected = inter.selectedUid === uid;
      slot.isRiichiCand = inter.riichiSelectMode && isAllowed;
      slot.isRecommended = !inter.riichiSelectMode && isAllowed && inter.recommendedUid === uid;
      slot.isDimmed = inter.canDiscard && !isAllowed;

      const key = slot.tile.id + (slot.tile.isRed ? 'r' : '');
      const isSameTileHi =
        this.highlightTileId >= 0 &&
        slot.tile.id === this.highlightTileId &&
        (this.hoveredTableTileId >= 0 || i !== this.hoveredSlotIdx);
      const isDora = this.isTileDoraActive(slot.tile.id, slot.tile.isRed);

      if (slot.isDimmed) {
        slot.parts.ivoryMesh.material = this.lib.ivoryBodyDimMat;
        slot.parts.jadeMesh.material = this.lib.jadeBackDimMat;
        slot.parts.faceMesh.material = this.lib.faceMatsDim[key];
      } else if (slot.isSelected) {
        slot.parts.ivoryMesh.material = this.lib.ivoryBodySelectedMat;
        slot.parts.jadeMesh.material = this.lib.jadeBackCapMat;
        slot.parts.faceMesh.material = this.lib.faceMatsSelected[key];
      } else if (isSameTileHi) {
        slot.parts.ivoryMesh.material = this.lib.ivoryBodyHighlightMat;
        slot.parts.jadeMesh.material = this.lib.jadeBackCapMat;
        slot.parts.faceMesh.material = this.lib.faceMatsHighlight[key];
      } else if (slot.isRiichiCand) {
        slot.parts.ivoryMesh.material = this.lib.ivoryBodyRiichiMat;
        slot.parts.jadeMesh.material = this.lib.jadeBackCapMat;
        slot.parts.faceMesh.material = isDora ? this.lib.faceMatsDora[key] : this.lib.faceMats[key];
      } else if (slot.isRecommended) {
        slot.parts.ivoryMesh.material = this.lib.ivoryBodyRecommendMat;
        slot.parts.jadeMesh.material = this.lib.jadeBackCapMat;
        slot.parts.faceMesh.material = isDora ? this.lib.faceMatsDora[key] : this.lib.faceMats[key];
      } else if (isDora) {
        slot.parts.ivoryMesh.material = this.lib.ivoryBodyDoraMat;
        slot.parts.jadeMesh.material = this.lib.jadeBackCapMat;
        slot.parts.faceMesh.material = this.lib.faceMatsDora[key];
      } else {
        slot.parts.ivoryMesh.material = this.lib.ivoryBodyMat;
        slot.parts.jadeMesh.material = this.lib.jadeBackCapMat;
        slot.parts.faceMesh.material = this.lib.faceMats[key];
      }
    }
  }

  private getTargetCameraVectors(aspect: number): { pos: THREE.Vector3; look: THREE.Vector3 } {
    const preset = CAMERA_PRESETS[this.cameraPreset];
    const aspectScale = aspect < 1.38 ? 1.38 / Math.max(aspect, 0.72) : 1.0;

    if (this.mode === 'title') {
      const r = 17.8 * aspectScale;
      const px = Math.sin(this.titleAngle) * r * 0.42;
      const pz = Math.cos(this.titleAngle) * r * 0.22 + 14.5 * aspectScale;
      _vec3A.set(px, 13.4 * aspectScale, pz);
      _vec3B.set(0, 0.2, 2.2);
      return { pos: _vec3A, look: _vec3B };
    }

    const parallax = this.hoveredSlotIdx >= 0 ? 0 : this.pointerParallaxX * 0.25;
    _vec3A.set(
      preset.pos[0] + parallax,
      preset.pos[1] * aspectScale,
      preset.pos[2] * aspectScale,
    );
    _vec3B.set(preset.look[0], preset.look[1], preset.look[2]);
    return { pos: _vec3A, look: _vec3B };
  }

  private applyImmediateCamera(aspect: number): void {
    this.camera.aspect = aspect;
    const { pos, look } = this.getTargetCameraVectors(aspect);
    this.camPosCurrent.copy(pos);
    this.camLookCurrent.copy(look);
    this.camera.position.copy(this.camPosCurrent);
    this.camera.lookAt(this.camLookCurrent);
    this.camera.updateProjectionMatrix();
  }

  public resize(): void {
    if (this.disposed || !this.enabled || !this.renderer) return;
    const w = Math.max(this.container.clientWidth || window.innerWidth || 800, 320);
    const h = Math.max(this.container.clientHeight || window.innerHeight || 480, 260);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
    this.cachedDomRect = this.renderer.domElement.getBoundingClientRect();
    this.renderer.render(this.scene, this.camera);
    this.emitHandSafeBottom(true);
  }

  private allocTableTile(
    tile: Tile | null,
    faceUp: boolean,
    highlightable: boolean,
    allowDoraAura = true,
  ): TableTileParts | null {
    if (this.poolCursor >= this.pool.length) return null;
    const tp = this.pool[this.poolCursor++];
    tp.group.visible = true;
    tp.group.scale.set(1, 1, 1);
    tp.group.rotation.order = 'YXZ';
    tp.group.rotation.set(0, 0, 0);
    tp.shadowMesh.visible = false;

    if (faceUp && tile && tile.id >= 0) {
      const key = tile.id + (tile.isRed ? 'r' : '');
      const isHi = highlightable && this.highlightTileId === tile.id;
      const isDora = allowDoraAura && this.isTileDoraActive(tile.id, !!tile.isRed);
      tp.ivoryMesh.material = isHi
        ? this.lib.ivoryBodyHighlightMat
        : isDora
          ? this.lib.ivoryBodyDoraMat
          : this.lib.ivoryBodyMat;
      tp.faceMesh.material = isHi
        ? this.lib.faceMatsHighlight[key]
        : isDora
          ? this.lib.faceMatsDora[key]
          : this.lib.faceMats[key];
      tp.faceMesh.visible = true;
      tp.ivoryMesh.userData.allowDoraAura = allowDoraAura;
      if (highlightable) {
        tp.ivoryMesh.userData.tableTileId = tile.id;
        this.highlightableTableMeshes.push(tp.ivoryMesh);
      } else {
        tp.ivoryMesh.userData.tableTileId = -1;
      }
    } else {
      tp.ivoryMesh.material = this.lib.ivoryBodyMat;
      tp.ivoryMesh.userData.tableTileId = -1;
      tp.ivoryMesh.userData.allowDoraAura = false;
      tp.faceMesh.visible = false;
    }

    tp.tileId = tile ? tile.id : -1;
    tp.isRed = tile ? !!tile.isRed : false;
    tp.faceUp = faceUp;
    tp.highlightable = highlightable;
    return tp;
  }

  private placeTileShadow(
    tp: TableTileParts,
    x: number,
    z: number,
    rotY: number,
    sx = 1,
    sz = 1,
  ): void {
    tp.shadowMesh.visible = true;
    tp.shadowMesh.position.set(x + 0.04, 0.012, z + 0.05);
    tp.shadowMesh.rotation.set(0, rotY, 0);
    tp.shadowMesh.scale.set(sx, 1, sz);
  }

  public setHighlightTileId(tileId: number): void {
    if (tileId === this.highlightTileId) return;
    this.highlightTileId = tileId;
    if (!this.enabled) return;
    for (let i = 0; i < this.poolCursor; i++) {
      const tp = this.pool[i];
      if (!tp.faceUp || !tp.highlightable || tp.tileId < 0) continue;
      const key = tp.tileId + (tp.isRed ? 'r' : '');
      const isHi = tp.tileId === this.highlightTileId;
      const isDora =
        tp.ivoryMesh.userData.allowDoraAura !== false &&
        this.isTileDoraActive(tp.tileId, tp.isRed);
      tp.ivoryMesh.material = isHi
        ? this.lib.ivoryBodyHighlightMat
        : isDora
          ? this.lib.ivoryBodyDoraMat
          : this.lib.ivoryBodyMat;
      tp.faceMesh.material = isHi
        ? this.lib.faceMatsHighlight[key]
        : isDora
          ? this.lib.faceMatsDora[key]
          : this.lib.faceMats[key];
    }
    this.refreshHumanSlotFlags();
  }

  public getRiverSlotTransform(
    seat: number,
    discards: Array<{ isRiichiDeclare: boolean; calledBy?: number | null }>,
    targetIdx: number,
    isTargetSideways: boolean,
  ): { x: number; y: number; z: number; rotY: number } {
    const visibleBefore: Array<{ isRiichiDeclare: boolean }> = [];
    const limit = Math.min(targetIdx, discards.length);
    for (let i = 0; i < limit; i++) {
      const rec = discards[i];
      if (rec && rec.calledBy !== undefined && rec.calledBy !== null) continue;
      visibleBefore.push(rec);
    }
    const visualIdx = visibleBefore.length;
    const row = visualIdx < 6 ? 0 : visualIdx < 12 ? 1 : 2;
    const rowStart = row === 0 ? 0 : row === 1 ? 6 : 12;
    const gap = 0.045;
    const startX = -2.25;
    const baseZ = 2.65 + row * (TH + 0.065);

    let cursorX = startX;
    for (let i = rowStart; i < visualIdx; i++) {
      const rec = visibleBefore[i];
      const w = rec && rec.isRiichiDeclare ? TH : TW;
      cursorX += w + gap;
    }

    const curW = isTargetSideways ? TH : TW;
    const lx = cursorX + curW * 0.5;
    const lz = baseZ + (isTargetSideways ? (TH - TW) * 0.5 : 0);
    const wp = seatLocalToWorld(this.vSeat(seat), lx, lz);
    return {
      x: wp.x,
      y: TD * 0.5 + 0.018,
      z: wp.z,
      rotY: wp.rotY + (isTargetSideways ? Math.PI / 2 : 0),
    };
  }

  private registerTableTileMotion(
    kind: TableTileMotionDesc['kind'],
    key: string,
    seat: number,
    durMs: number,
    reducedMotion: boolean,
    now: number,
  ): void {
    if (durMs <= 0) return;
    this.tableMotionDescs.set(key, {
      kind,
      key,
      seat,
      startMs: now,
      durMs,
      reducedMotion,
    });
  }

  private bindTableTileAnimIfActive(
    key: string,
    tp: TableTileParts,
    baseX: number,
    baseY: number,
    baseZ: number,
    baseRotX: number,
    baseRotY: number,
    baseRotZ: number,
    shadowBaseX: number,
    shadowBaseZ: number,
    now: number,
  ): void {
    const desc = this.tableMotionDescs.get(key);
    if (!desc) return;
    if (now - desc.startMs >= desc.durMs) {
      this.tableMotionDescs.delete(key);
      return;
    }
    const binding: BoundTableTileAnim = {
      desc,
      tp,
      baseX,
      baseY,
      baseZ,
      baseRotX,
      baseRotY,
      baseRotZ,
      shadowBaseX,
      shadowBaseZ,
    };
    this.boundTableAnims.push(binding);
    this.applyBoundTableAnimPose(binding, now);
  }

  private applyBoundTableAnimPose(b: BoundTableTileAnim, now: number): boolean {
    const elapsed = now - b.desc.startMs;
    const u = Math.min(Math.max(elapsed / Math.max(b.desc.durMs, 1), 0), 1);

    if (u >= 1) {
      b.tp.group.position.set(b.baseX, b.baseY, b.baseZ);
      b.tp.group.rotation.set(b.baseRotX, b.baseRotY, b.baseRotZ);
      b.tp.group.scale.set(1, 1, 1);
      if (b.tp.shadowMesh.visible) {
        b.tp.shadowMesh.position.set(b.shadowBaseX, 0.012, b.shadowBaseZ);
      }
      return true;
    }

    if (b.desc.kind === 'landing') {
      const s = sampleLandingSettle(u, b.desc.reducedMotion);
      b.tp.group.position.set(b.baseX, b.baseY + s.offsetY, b.baseZ);
      b.tp.group.rotation.set(b.baseRotX + s.offsetRotX, b.baseRotY, b.baseRotZ);
      b.tp.group.scale.set(1, s.scaleY, 1);
      return false;
    }

    if (b.desc.kind === 'meld') {
      const s = sampleMeldSlideOffset(u, b.desc.reducedMotion);
      const d = seatLocalToWorld(this.vSeat(b.desc.seat), s.offsetX, s.offsetZ);
      b.tp.group.position.set(b.baseX + d.x, b.baseY + s.offsetY, b.baseZ + d.z);
      b.tp.group.rotation.set(b.baseRotX + s.offsetRotX, b.baseRotY, b.baseRotZ);
      if (b.tp.shadowMesh.visible) {
        b.tp.shadowMesh.position.set(b.shadowBaseX + d.x, 0.012, b.shadowBaseZ + d.z);
      }
      return false;
    }

    // cpu_draw
    const s = sampleCpuDrawOffset(u, b.desc.reducedMotion);
    const d = seatLocalToWorld(this.vSeat(b.desc.seat), s.offsetX, s.offsetZ);
    b.tp.group.position.set(b.baseX + d.x, b.baseY + s.offsetY, b.baseZ + d.z);
    b.tp.group.rotation.set(b.baseRotX + s.offsetRotX, b.baseRotY, b.baseRotZ);
    if (b.tp.shadowMesh.visible) {
      b.tp.shadowMesh.position.set(b.shadowBaseX + d.x, 0.012, b.shadowBaseZ + d.z);
    }
    return false;
  }

  public syncState(st: GameState, extra?: RenderExtra): void {
    if (!this.enabled || !st) return;
    const now = performance.now();
    const isRoundStart = extra?.event === 'round_start';
    const reduced = this.reducedMotion;
    this.lastState = st;

    if (isRoundStart) {
      this.openAllHands = false;
      this.hoveredSlotIdx = -1;
      this.hoveredTableTileId = -1;
      this.tableMotionDescs.clear();
      this.boundTableAnims.length = 0;
      this.prevMeldCounts = [0, 0, 0, 0];
      this.prevCpuDrawnUids = [-1, -1, -1, -1];
    } else if (extra && extra.event === 'round_end') {
      this.openAllHands = true;
    }

    // Prune expired table-tile motion descriptors before rebinding
    if (this.tableMotionDescs.size > 0) {
      for (const [key, desc] of this.tableMotionDescs) {
        if (now - desc.startMs >= desc.durMs) {
          this.tableMotionDescs.delete(key);
        }
      }
    }
    this.boundTableAnims.length = 0;

    const playerCount = st.players.length;

    // Detect newly added melds & newly drawn CPU tiles for smooth non-blocking transitions
    if (this.mode === 'playing' && !isRoundStart) {
      const meldDur = resolveTileMotionDurationMs('meld_slide', this.tempo, reduced);
      const cpuDrawDur = resolveTileMotionDurationMs('cpu_draw', this.tempo, reduced);
      for (let s = 0; s < playerCount; s++) {
        const p = st.players[s];
        if (p.melds.length > this.prevMeldCounts[s]) {
          for (let m = this.prevMeldCounts[s]; m < p.melds.length; m++) {
            this.registerTableTileMotion('meld', `meld:${s}:${m}`, s, meldDur, reduced, now);
          }
        }
        this.prevMeldCounts[s] = p.melds.length;

        if (s !== 0 && !this.openAllHands) {
          const curUid = p.drawnTile ? p.drawnTile.uid : -1;
          if (curUid !== -1 && curUid !== this.prevCpuDrawnUids[s]) {
            this.registerTableTileMotion(
              'cpu_draw',
              `cpudraw:${s}:${curUid}`,
              s,
              cpuDrawDur,
              reduced,
              now,
            );
          }
          this.prevCpuDrawnUids[s] = curUid;
        }
      }
    } else {
      for (let s = 0; s < playerCount; s++) {
        this.prevMeldCounts[s] = st.players[s].melds.length;
        this.prevCpuDrawnUids[s] =
          s !== 0 && st.players[s].drawnTile ? st.players[s].drawnTile!.uid : -1;
      }
    }

    for (let i = 0; i < this.poolCursor; i++) {
      this.pool[i].group.visible = false;
      this.pool[i].shadowMesh.visible = false;
    }
    this.poolCursor = 0;
    this.highlightableTableMeshes.length = 0;
    this.latestMarker.visible = false;
    if (this.latestMarkerHalo) this.latestMarkerHalo.visible = false;

    // Resolve live Dora tile IDs so hands, rivers, and melds shimmer subtly
    this.activeDoraIds.clear();
    const indicators = getDoraIndicators(st);
    for (let i = 0; i < indicators.length; i++) {
      const ind = indicators[i];
      if (ind && ind.id >= 0) {
        this.activeDoraIds.add(getNextDoraTileId(ind.id, playerCount === 3 ? 3 : 4));
      }
    }

    // Update 3D active-turn golden light bars on center compass bezel
    const activeVisualTurn = toVisualSeat(st.turn, playerCount);
    for (let ts = 0; ts < this.turnLightBars.length; ts++) {
      this.turnLightBars[ts].visible = ts === activeVisualTurn;
    }

    // Dirty-checked Center Hub GPU upload (skips redundant 512x512 redraws & uploads)
    const hubKey = computeHubStateKey(st);
    if (hubKey !== this.lastHubKey) {
      this.lastHubKey = hubKey;
      updateCenterHubCanvas(this.hubCanvas, st);
      this.hubTexture.needsUpdate = true;
    }

    // 1. Riichi sticks + subtle persistent Riichi table aura
    let anyRiichi = false;
    for (let rs = 0; rs < this.riichiSticks.length; rs++) {
      this.riichiSticks[rs].visible = false;
    }
    for (let rs = 0; rs < playerCount; rs++) {
      const isR = !!st.players[rs].isRiichi;
      const vs = toVisualSeat(rs, playerCount);
      if (this.riichiSticks[vs]) {
        this.riichiSticks[vs].visible = isR;
      }
      if (isR) anyRiichi = true;
    }
    this.anySeatRiichi = anyRiichi;
    if (this.riichiAuraMesh && !anyRiichi) {
      this.riichiAuraMesh.visible = false;
      this.riichiAuraMat.opacity = 0;
    }

    // 2. 2-tier Sculpted Rounded Walls (136 slots for 4p, 108 slots for 3p)
    const totalWallTiles = st.wall.length + st.deadWall.length;
    const liveLimit = totalWallTiles - 14;
    const wallStep = TW * 0.87;
    const wallDistBySide = [6.35, 6.22, 6.08, 6.22];
    const wallYOffsetBySide = [-0.06, 0, 0, 0];

    for (let wi = st.drawCursor; wi < st.drawLimit; wi++) {
      const sl = mapWallIndexToSlot(st.dealer, wi, totalWallTiles);
      const tp = this.allocTableTile(null, false, false);
      if (!tp) break;
      tp.group.scale.set(0.85, WALL_SCALE_Y, 0.85);
      const sideStacks = getWallSideStacks(sl.side, totalWallTiles);
      const wallStartX = -((sideStacks - 1) * wallStep) * 0.5;
      const lx = wallStartX + sl.stackIdx * wallStep;
      const wp = seatLocalToWorld(sl.side, lx, wallDistBySide[sl.side]);
      const yBase =
        TD * WALL_SCALE_Y * 0.5 +
        sl.tier * (TD * WALL_SCALE_Y + 0.01) +
        wallYOffsetBySide[sl.side];
      tp.group.position.set(wp.x, Math.max(0.14, yBase), wp.z);
      // Flip Z by PI so deep forest-jade back faces UP on face-down wall stacks
      tp.group.rotation.set(0, wp.rotY, Math.PI);
      if (sl.tier === 0) {
        this.placeTileShadow(tp, wp.x, wp.z, wp.rotY, 0.88, 0.88);
      }
    }

    const visibleDoraCount =
      typeof st.revealedDoraCount === 'number'
        ? Math.max(1, Math.min(5, st.revealedDoraCount))
        : Math.max(1, Math.min(5, 1 + st.kanCount));
    const deadWallOffsets = [
      12, 13, 10, 11,
      8, 6, 4, 2, 0,
      9, 7, 5, 3, 1,
    ];
    for (let di = 0; di < 14; di++) {
      if (di < st.kanCount) continue;
      const dSlot = mapWallIndexToSlot(st.dealer, liveLimit + deadWallOffsets[di], totalWallTiles);
      const dCandidate = di >= 4 && di < 4 + visibleDoraCount ? st.deadWall[di] : null;
      const isRevealedDora = !!(dCandidate && dCandidate.id >= 0);
      const dTile = isRevealedDora ? dCandidate : null;
      const tp = this.allocTableTile(dTile, isRevealedDora, isRevealedDora, false);
      if (!tp) break;
      tp.group.scale.set(0.85, WALL_SCALE_Y, 0.85);
      const dSideStacks = getWallSideStacks(dSlot.side, totalWallTiles);
      const dWallStartX = -((dSideStacks - 1) * wallStep) * 0.5;
      const dlx = dWallStartX + dSlot.stackIdx * wallStep;
      const dwp = seatLocalToWorld(dSlot.side, dlx, wallDistBySide[dSlot.side]);
      const dy =
        TD * WALL_SCALE_Y * 0.5 +
        dSlot.tier * (TD * WALL_SCALE_Y + 0.01) +
        wallYOffsetBySide[dSlot.side];
      tp.group.position.set(dwp.x, Math.max(0.14, dy), dwp.z);
      tp.group.rotation.set(0, dwp.rotY, isRevealedDora ? 0 : Math.PI);
      if (dSlot.tier === 0) {
        this.placeTileShadow(tp, dwp.x, dwp.z, dwp.rotY, 0.88, 0.88);
      }
    }

    // 3. Rivers, Melds, Kita North Tiles, CPU Standing Hands
    for (let s = 0; s < playerCount; s++) {
      const p = st.players[s];
      for (let r = 0; r < p.discards.length; r++) {
        const rec = p.discards[r];
        if (rec.calledBy !== null) continue;
        const riverKey = `${s}:${r}`;
        if (this.hiddenRiverKey === riverKey) continue;
        const tr = this.getRiverSlotTransform(s, p.discards, r, rec.isRiichiDeclare);
        const tp = this.allocTableTile(rec.tile, true, true);
        if (!tp) break;
        tp.group.position.set(tr.x, tr.y, tr.z);
        tp.group.rotation.set(0, tr.rotY, 0);
        this.placeTileShadow(tp, tr.x, tr.z, tr.rotY, 1.0, 1.0);

        this.bindTableTileAnimIfActive(
          `land:${riverKey}`,
          tp,
          tr.x,
          tr.y,
          tr.z,
          0,
          tr.rotY,
          0,
          tr.x + 0.04,
          tr.z + 0.05,
          now,
        );

        if (
          st.lastDiscard &&
          !st.lastDiscard.isKakan &&
          st.lastDiscard.seat === s &&
          st.lastDiscard.index === r
        ) {
          this.latestMarker.position.set(tr.x, 0.9, tr.z);
          this.latestMarker.visible = true;
          if (this.latestMarkerHalo) {
            this.latestMarkerHalo.position.set(tr.x, 0.036, tr.z);
            this.latestMarkerHalo.visible = true;
          }
        }
      }

      this.renderSeatMelds(s, p.melds, p.kitaTiles, now, playerCount);

      if (s !== 0) {
        this.renderCpuHand(s, p, now, playerCount);
      }
    }

    // 4. Player's OWN 3D Sculpted Hand (seat 0) with UID-tracked smooth Rihai
    this.syncHumanHandSlots(st.players[0], isRoundStart, now, reduced);

    if (!this.hasRenderedOnce) {
      this.hasRenderedOnce = true;
      this.renderer.render(this.scene, this.camera);
    }
  }

  private syncHumanHandSlots(
    human: Player,
    isRoundStart = false,
    now = performance.now(),
    reducedMotion = this.reducedMotion,
  ): void {
    const { standing: standingTiles, drawn: drawnTile } = splitPlayerHand(human);

    const ordered: Array<{ tile: Tile; isDrawn: boolean }> = standingTiles.map((t) => ({
      tile: t,
      isDrawn: false,
    }));
    if (drawnTile) ordered.push({ tile: drawnTile, isDrawn: true });

    // Capture exact live poses, velocities & rihai arc state keyed by tile.uid BEFORE re-indexing slots
    this.handUidSnapshot.clear();
    if (!isRoundStart) {
      for (let i = 0; i < this.humanSlots.length; i++) {
        const prevSlot = this.humanSlots[i];
        if (prevSlot.visible && prevSlot.tile) {
          this.handUidSnapshot.set(prevSlot.tile.uid, {
            x: prevSlot.curX,
            y: prevSlot.curY,
            z: prevSlot.curZ,
            rotX: prevSlot.curRotX,
            vx: prevSlot.velX,
            vy: prevSlot.velY,
            vz: prevSlot.velZ,
            vRotX: prevSlot.velRotX,
            rihaiArcAgeSec: prevSlot.rihaiArcAgeSec,
            rihaiArcDurSec: prevSlot.rihaiArcDurSec,
            rihaiShiftDist: prevSlot.rihaiShiftDist,
          });
        }
      }
    }

    const count = ordered.length;
    const step = TW * HAND_SCALE + 0.045;
    this.lastHumanStep = step;
    const tsumoGap = drawnTile ? 0.36 : 0;
    const totalW = Math.max(0, (count - 1) * step + tsumoGap);
    const meldShiftX = human.melds.length > 0 ? -Math.min(human.melds.length * 0.75, 2.1) : 0;
    const startX = -totalW * 0.5 + meldShiftX;
    const rihaiArcDurSec =
      resolveTileMotionDurationMs('rihai_arc', this.tempo, reducedMotion) * 0.001;

    let playHumanDrawCue = false;

    for (let i = 0; i < this.humanSlots.length; i++) {
      const slot = this.humanSlots[i];
      if (i >= count) {
        slot.visible = false;
        slot.tile = null;
        slot.parts.group.visible = false;
        slot.hitbox.visible = false;
        slot.shadow.visible = false;
        slot.velX = 0;
        slot.velY = 0;
        slot.velZ = 0;
        slot.velRotX = 0;
        slot.rihaiArcAgeSec = 0;
        slot.rihaiArcDurSec = 0;
        slot.rihaiShiftDist = 0;
        continue;
      }

      const item = ordered[i];
      const bx = startX + i * step + (item.isDrawn ? tsumoGap : 0);
      const prev = this.handUidSnapshot.get(item.tile.uid);

      slot.tile = item.tile;
      slot.isDrawn = item.isDrawn;
      slot.baseX = bx;
      slot.baseY = HAND_BASE_Y;
      slot.baseZ = HAND_BASE_Z;
      slot.visible = true;

      slot.parts.group.visible = true;
      slot.hitbox.visible = true;
      slot.shadow.visible = true;

      // Hitbox stays anchored at final slot position so rapid clicks always land reliably
      slot.hitbox.position.set(bx, HAND_BASE_Y + 0.05, HAND_BASE_Z);

      if (isRoundStart && this.mode === 'playing') {
        slot.curX = bx;
        slot.curY = reducedMotion ? HAND_BASE_Y : HAND_BASE_Y - 0.34 - i * 0.026;
        slot.curZ = reducedMotion ? HAND_BASE_Z : HAND_BASE_Z + 0.16;
        slot.curRotX = reducedMotion ? HAND_BASE_ROT_X : HAND_BASE_ROT_X + 0.28;
        slot.velX = 0;
        slot.velY = 0;
        slot.velZ = 0;
        slot.velRotX = 0;
        slot.rihaiArcAgeSec = 0;
        slot.rihaiArcDurSec = 0;
        slot.rihaiShiftDist = 0;
      } else if (prev) {
        // Silky UID-tracked Rihai glide: inherit live position & spring momentum seamlessly!
        slot.curX = prev.x;
        slot.curY = prev.y;
        slot.curZ = prev.z;
        slot.curRotX = prev.rotX;
        slot.velX = prev.vx;
        slot.velY = prev.vy;
        slot.velZ = prev.vz;
        slot.velRotX = prev.vRotX;

        const shiftDist = Math.abs(bx - prev.x);
        if (shiftDist > step * 1.35 && rihaiArcDurSec > 0 && this.mode === 'playing') {
          slot.rihaiArcAgeSec = 0;
          slot.rihaiArcDurSec = rihaiArcDurSec;
          slot.rihaiShiftDist = shiftDist;
        } else if (shiftDist < 0.05) {
          slot.rihaiArcAgeSec = 0;
          slot.rihaiArcDurSec = 0;
          slot.rihaiShiftDist = 0;
        } else {
          slot.rihaiArcAgeSec = prev.rihaiArcAgeSec;
          slot.rihaiArcDurSec = prev.rihaiArcDurSec;
          slot.rihaiShiftDist = prev.rihaiShiftDist;
        }
      } else if (item.isDrawn) {
        // Fresh drawn tile descends softly into the right-hand tsumo position with subtle wrist roll
        slot.curX = reducedMotion ? bx : bx + 0.14;
        slot.curY = reducedMotion ? HAND_BASE_Y + 0.16 : HAND_BASE_Y + 0.56;
        slot.curZ = reducedMotion ? HAND_BASE_Z : HAND_BASE_Z - 0.14;
        slot.curRotX = reducedMotion ? HAND_BASE_ROT_X : HAND_BASE_ROT_X - 0.18;
        slot.velX = 0;
        slot.velY = reducedMotion ? 0 : -0.5;
        slot.velZ = 0;
        slot.velRotX = 0;
        slot.rihaiArcAgeSec = 0;
        slot.rihaiArcDurSec = 0;
        slot.rihaiShiftDist = 0;
        if (this.mode === 'playing') playHumanDrawCue = true;
      } else {
        slot.curX = bx;
        slot.curY = HAND_BASE_Y;
        slot.curZ = HAND_BASE_Z;
        slot.curRotX = HAND_BASE_ROT_X;
        slot.velX = 0;
        slot.velY = 0;
        slot.velZ = 0;
        slot.velRotX = 0;
        slot.rihaiArcAgeSec = 0;
        slot.rihaiArcDurSec = 0;
        slot.rihaiShiftDist = 0;
      }

      slot.parts.group.position.set(slot.curX, slot.curY, slot.curZ);
      slot.parts.group.rotation.set(slot.curRotX, 0, 0);
      slot.shadow.position.set(slot.curX + 0.03, 0.122, slot.curZ + 0.08);
    }

    if (this.hoveredSlotIdx >= count) {
      this.hoveredSlotIdx = -1;
      if (this.renderer?.domElement) {
        this.renderer.domElement.style.cursor = 'default';
      }
      this.setHighlightTileId(-1);
      this.callbacks.onHoverTile?.(null);
    }

    if (playHumanDrawCue) {
      audio.playDraw();
    }

    this.refreshHumanSlotFlags();
  }

  private renderSeatMelds(
    seat: number,
    melds: Meld[],
    kitaTiles: Tile[],
    now: number,
    playerCount: number,
  ): void {
    const vs = toVisualSeat(seat, playerCount);
    const laneZ = seat === 0 ? 6.95 : 7.35;
    const gap = 0.035;

    if (melds && melds.length > 0) {
      let cursorX = seat === 0 ? 7.6 : 7.0;

      for (let m = 0; m < melds.length; m++) {
        const ml = melds[m];
        const meldKey = `meld:${seat}:${m}`;
        const logicalRel = (((ml.from - seat) % playerCount) + playerCount) % playerCount;
        const baseLen = ml.type === 'kakan' ? ml.tiles.length - 1 : ml.tiles.length;
        let sidewaysIdx: number;
        if (ml.type === 'ankan') {
          sidewaysIdx = -1;
        } else if (playerCount === 3) {
          // In 3-player Sanma: logicalRel 2 = kamicha (left), logicalRel 1 = shimocha (right)
          sidewaysIdx = logicalRel === 2 ? 0 : baseLen - 1;
        } else {
          sidewaysIdx = logicalRel === 3 ? 0 : logicalRel === 2 ? 1 : baseLen - 1;
        }

        const tilesToDraw = ml.tiles;
        for (let ti = tilesToDraw.length - 1; ti >= 0; ti--) {
          if (ml.type === 'kakan' && ti === tilesToDraw.length - 1) continue;
          const isSide = ti === sidewaysIdx;
          const faceUp = !(ml.type === 'ankan' && (ti === 0 || ti === 3));
          const w = isSide ? TH : TW;
          cursorX -= w * 0.5;

          const wp = seatLocalToWorld(vs, cursorX, laneZ + (isSide ? (TH - TW) * 0.5 : 0));
          const tp = this.allocTableTile(tilesToDraw[ti], faceUp, faceUp);
          if (tp) {
            const rY = wp.rotY + (isSide ? Math.PI / 2 : 0);
            const rZ = faceUp ? 0 : Math.PI;
            const baseY = TD * 0.5 + 0.018;
            tp.group.position.set(wp.x, baseY, wp.z);
            tp.group.rotation.set(0, rY, rZ);
            this.placeTileShadow(tp, wp.x, wp.z, rY, 1.0, 1.0);
            this.bindTableTileAnimIfActive(
              meldKey,
              tp,
              wp.x,
              baseY,
              wp.z,
              0,
              rY,
              rZ,
              wp.x + 0.04,
              wp.z + 0.05,
              now,
            );
          }

          if (ml.type === 'kakan' && isSide) {
            const kTile = tilesToDraw[tilesToDraw.length - 1];
            const kwp = seatLocalToWorld(
              vs,
              cursorX,
              laneZ + (TH - TW) * 0.5 - TW - 0.025,
            );
            const ktp = this.allocTableTile(kTile, true, true);
            if (ktp) {
              const krY = kwp.rotY + Math.PI / 2;
              const baseY = TD * 0.5 + 0.018;
              ktp.group.position.set(kwp.x, baseY, kwp.z);
              ktp.group.rotation.set(0, krY, 0);
              this.placeTileShadow(ktp, kwp.x, kwp.z, krY, 1.0, 1.0);
              this.bindTableTileAnimIfActive(
                meldKey,
                ktp,
                kwp.x,
                baseY,
                kwp.z,
                0,
                krY,
                0,
                kwp.x + 0.04,
                kwp.z + 0.05,
                now,
              );
            }
          }

          cursorX -= w * 0.5 + gap;
        }
        cursorX -= 0.18;
      }
    }

    // Sanma extracted North tiles (北抜きドラ) displayed neatly face-up in a dedicated inner row
    if (kitaTiles && kitaTiles.length > 0) {
      let kitaX = seat === 0 ? 7.45 : 6.9;
      const kitaLaneZ = laneZ - TH - 0.16;
      for (let ki = 0; ki < kitaTiles.length; ki++) {
        kitaX -= TW * 0.5;
        const wp = seatLocalToWorld(vs, kitaX, kitaLaneZ);
        const tp = this.allocTableTile(kitaTiles[ki], true, true);
        if (tp) {
          const baseY = TD * 0.5 + 0.018;
          tp.group.position.set(wp.x, baseY, wp.z);
          tp.group.rotation.set(0, wp.rotY, 0);
          this.placeTileShadow(tp, wp.x, wp.z, wp.rotY, 1.0, 1.0);
        }
        kitaX -= TW * 0.5 + gap;
      }
    }
  }

  private renderCpuHand(seat: number, player: Player, now: number, playerCount: number): void {
    const count = player.hand.length;
    if (count === 0) return;
    const vs = toVisualSeat(seat, playerCount);
    const step = TW + 0.035;
    const startX = -((count - 1) * step) * 0.5 - 0.6;
    const zDist = 7.42;

    for (let i = 0; i < count; i++) {
      const t = player.hand[i];
      const isDrawn = !!(player.drawnTile && player.drawnTile.uid === t.uid);
      const lx = startX + i * step + (isDrawn ? 0.26 : 0);
      const wp = seatLocalToWorld(vs, lx, zDist);
      const showFace = this.openAllHands && t.id >= 0;
      const tp = this.allocTableTile(t, showFace, showFace);
      if (!tp) break;

      if (showFace) {
        tp.group.position.set(wp.x, TD * 0.5 + 0.018, wp.z);
        tp.group.rotation.set(0, wp.rotY, 0);
        this.placeTileShadow(tp, wp.x, wp.z, wp.rotY, 1.0, 1.0);
      } else if (this.openAllHands) {
        tp.group.position.set(wp.x, TD * 0.5 + 0.018, wp.z);
        tp.group.rotation.set(0, wp.rotY, Math.PI);
        this.placeTileShadow(tp, wp.x, wp.z, wp.rotY, 1.0, 1.0);
      } else {
        const baseY = TH * 0.5 + 0.018;
        tp.group.position.set(wp.x, baseY, wp.z);
        tp.group.rotation.order = 'YXZ';
        tp.group.rotation.set(Math.PI / 2, wp.rotY, 0);
        this.placeTileShadow(tp, wp.x, wp.z, wp.rotY, 0.96, 0.68);
        if (isDrawn) {
          this.bindTableTileAnimIfActive(
            `cpudraw:${seat}:${t.uid}`,
            tp,
            wp.x,
            baseY,
            wp.z,
            Math.PI / 2,
            wp.rotY,
            0,
            wp.x + 0.04,
            wp.z + 0.05,
            now,
          );
        }
      }
    }
  }

  private removeActiveTween(tween: ActiveTween): void {
    const idx = this.activeTweens.indexOf(tween);
    if (idx >= 0) this.activeTweens.splice(idx, 1);
  }

  public cancelAnimations(): void {
    if (this.activeDiscardAnim) {
      const da = this.activeDiscardAnim;
      this.activeDiscardAnim = null;
      window.clearTimeout(da.safetyTimer);
      da.tween.cleanup?.();
      if (!da.tween.cancelled) {
        da.tween.cancelled = true;
        da.tween.resolve();
      }
    }
    const riichiList = this.activeRiichiAnims.slice();
    this.activeRiichiAnims.length = 0;
    for (let i = 0; i < riichiList.length; i++) {
      const ra = riichiList[i];
      window.clearTimeout(ra.safetyTimer);
      const stick = this.riichiSticks[ra.seat];
      if (stick) stick.position.set(ra.targetX, 0.055, ra.targetZ);
      ra.tween.cleanup?.();
      if (!ra.tween.cancelled) {
        ra.tween.cancelled = true;
        ra.tween.resolve();
      }
    }

    const pendingTweens = this.activeTweens.slice();
    this.activeTweens.length = 0;
    for (let i = 0; i < pendingTweens.length; i++) {
      const tw = pendingTweens[i];
      tw.cleanup?.();
      if (!tw.cancelled) {
        tw.cancelled = true;
        tw.resolve();
      }
    }
    this.tableMotionDescs.clear();
    this.boundTableAnims.length = 0;
    this.hiddenRiverKey = null;
    if (this.proxyParts) this.proxyParts.group.visible = false;
  }

  public animateEvent(event: VisualEvent, signal: AbortSignal | null): Promise<void> {
    if (!this.enabled || !event) return Promise.resolve();
    if (signal && signal.aborted) return Promise.resolve();
    const reduced = this.reducedMotion;

    if (event.type === 'discard' && this.lastState) {
      return this.animateDiscard(event, signal);
    }
    if (event.type === 'riichi_declare') {
      audio.playRiichiDeclare(!!event.isDoubleRiichi);
      this.triggerCutInVfx('riichi_declare', event.seat, {
        isDoubleRiichi: event.isDoubleRiichi,
        reducedMotion: reduced,
      });
      // Stage 1 brief declaration beat before sideways tile flies out; cut-in stays non-blocking
      const beatMs = reduced ? 240 : this.tempo === 'fast' ? 210 : 340;
      return this.waitMs(beatMs, signal);
    }
    if (event.type === 'riichi') {
      audio.playRiichi();
      this.anySeatRiichi = true;
      this.triggerCutInVfx('riichi_confirm', event.seat, {
        isDoubleRiichi: event.isDoubleRiichi,
        reducedMotion: reduced,
      });
      const stickP = this.animateRiichiStick(event.seat, signal);
      const confirmMs = Math.max(
        260,
        resolveCutInDurationMs('riichi', this.tempo, reduced) - (reduced ? 240 : this.tempo === 'fast' ? 210 : 340),
      );
      return Promise.all([stickP, this.waitMs(confirmMs, signal)]).then(() => undefined);
    }
    if (event.type === 'call_banner') {
      const isRon = event.label === 'ロン';
      const isTsumo = event.label === 'ツモ';
      const isWin = isRon || isTsumo;
      if (isWin) {
        const winSeats = event.seats && event.seats.length > 0 ? event.seats : [event.seat];
        const isDealIn =
          isRon &&
          !winSeats.includes(0) &&
          this.lastState?.lastDiscard?.seat === 0;
        audio.playWinImpact(isRon ? 'ron' : 'tsumo', isDealIn);
        this.triggerCutInVfx(isRon ? 'ron' : 'tsumo', event.seat, {
          isDealIn,
          reducedMotion: reduced,
          loserSeat: this.lastState?.lastDiscard?.seat ?? -1,
        });
        const phase1Ms = resolveCutInDurationMs(isRon ? 'ron' : 'tsumo', this.tempo, reduced);
        return this.waitMs(phase1Ms, signal);
      }
      audio.playCall();
      this.triggerCutInVfx('call', event.seat, { reducedMotion: reduced });
      const callMs = resolveCutInDurationMs('call', this.tempo, reduced);
      return this.waitMs(callMs, signal);
    }
    return Promise.resolve();
  }

  private waitMs(ms: number, signal: AbortSignal | null): Promise<void> {
    if (signal && signal.aborted) return Promise.resolve();
    return new Promise((resolve) => {
      let cleaned = false;
      let timer = 0;
      const onAbort = () => {
        finish();
      };
      const cleanup = () => {
        if (cleaned) return;
        cleaned = true;
        window.clearTimeout(timer);
        if (signal) signal.removeEventListener('abort', onAbort);
        this.removeActiveTween(tween);
      };
      const finish = () => {
        cleanup();
        if (!tween.cancelled) {
          tween.cancelled = true;
          resolve();
        }
      };
      const tween: ActiveTween = { cancelled: false, resolve, cleanup };
      this.activeTweens.push(tween);
      timer = window.setTimeout(finish, ms);
      if (signal) {
        signal.addEventListener('abort', onAbort, { once: true });
      }
    });
  }

  private finishDiscardAnim(anim: ActiveDiscardAnim, playAudioAndSettle: boolean, now: number): void {
    window.clearTimeout(anim.safetyTimer);
    anim.tween.cleanup?.();
    if (this.activeDiscardAnim === anim) {
      this.activeDiscardAnim = null;
    }
    if (this.proxyParts) {
      this.proxyParts.group.visible = false;
    }
    this.hiddenRiverKey = null;
    if (playAudioAndSettle) {
      audio.playDiscard();
      const landDur = resolveTileMotionDurationMs(
        'landing',
        this.tempo,
        anim.input.reducedMotion,
      );
      if (landDur > 0) {
        this.registerTableTileMotion(
          'landing',
          `land:${anim.riverKey}`,
          anim.seat,
          landDur,
          anim.input.reducedMotion,
          now,
        );
      }
    }
    if (!anim.tween.cancelled) {
      anim.tween.cancelled = true;
      anim.tween.resolve();
    }
  }

  private finishRiichiAnim(anim: ActiveRiichiAnim): void {
    window.clearTimeout(anim.safetyTimer);
    anim.tween.cleanup?.();
    const stick = this.riichiSticks[anim.seat];
    if (stick) {
      stick.position.set(anim.targetX, 0.055, anim.targetZ);
    }
    if (!anim.tween.cancelled) {
      anim.tween.cancelled = true;
      anim.tween.resolve();
    }
  }

  private stepUnifiedTweens(now: number): void {
    // 1. Flying discard proxy tile (unified inside single render loop — zero dual-rAF jitter)
    const da = this.activeDiscardAnim;
    if (da) {
      if (da.tween.cancelled || (da.signal && da.signal.aborted)) {
        this.finishDiscardAnim(da, false, now);
      } else {
        const u = Math.min(Math.max((now - da.startMs) / Math.max(da.durMs, 1), 0), 1);
        const pose = sampleDiscardTrajectory(u, da.input);
        this.proxyParts.group.position.set(pose.x, pose.y, pose.z);
        this.proxyParts.group.rotation.order = 'YXZ';
        this.proxyParts.group.rotation.set(pose.rotX, pose.rotY, pose.rotZ);
        this.proxyParts.group.scale.setScalar(pose.scale);

        if (u >= 1) {
          this.finishDiscardAnim(da, true, now);
        }
      }
    }

    // 2. Riichi stick glide animations
    if (this.activeRiichiAnims.length > 0) {
      for (let i = this.activeRiichiAnims.length - 1; i >= 0; i--) {
        const ra = this.activeRiichiAnims[i];
        if (ra.tween.cancelled || (ra.signal && ra.signal.aborted)) {
          this.activeRiichiAnims.splice(i, 1);
          this.finishRiichiAnim(ra);
          continue;
        }
        const u = Math.min(Math.max((now - ra.startMs) / Math.max(ra.durMs, 1), 0), 1);
        const pose = sampleRiichiStickTrajectory(
          u,
          ra.startX,
          ra.startZ,
          ra.targetX,
          ra.targetZ,
          ra.reducedMotion,
        );
        const stick = this.riichiSticks[ra.seat];
        if (stick) {
          stick.position.set(pose.x, pose.y, pose.z);
        }
        if (u >= 1) {
          this.activeRiichiAnims.splice(i, 1);
          this.finishRiichiAnim(ra);
        }
      }
    }

    // 3. Non-blocking table-tile transitions (river landing settle, meld slide-in, CPU draw drop)
    if (this.boundTableAnims.length > 0) {
      for (let i = this.boundTableAnims.length - 1; i >= 0; i--) {
        const b = this.boundTableAnims[i];
        const done = this.applyBoundTableAnimPose(b, now);
        if (done) {
          this.tableMotionDescs.delete(b.desc.key);
          this.boundTableAnims.splice(i, 1);
        }
      }
    }
  }

  private animateRiichiStick(seat: number, signal: AbortSignal | null): Promise<void> {
    const vs = this.vSeat(seat);
    const stick = this.riichiSticks[vs];
    if (!stick) return Promise.resolve();
    const reduced = this.reducedMotion;
    stick.visible = true;
    const target = seatLocalToWorld(vs, 0, 2.12);
    if (signal && signal.aborted) {
      stick.position.set(target.x, 0.055, target.z);
      return Promise.resolve();
    }
    const start = seatLocalToWorld(vs, 0, 4.4);
    const durMs = resolveTileMotionDurationMs('riichi_stick', this.tempo, reduced);
    const startMs = performance.now();

    stick.position.set(start.x, 0.055, start.z);

    return new Promise((resolve) => {
      let cleaned = false;
      let animRef: ActiveRiichiAnim | null = null;
      const onAbort = () => {
        if (!animRef) return;
        const idx = this.activeRiichiAnims.indexOf(animRef);
        if (idx >= 0) this.activeRiichiAnims.splice(idx, 1);
        this.finishRiichiAnim(animRef);
      };
      const cleanup = () => {
        if (cleaned) return;
        cleaned = true;
        if (animRef) window.clearTimeout(animRef.safetyTimer);
        if (signal) signal.removeEventListener('abort', onAbort);
        this.removeActiveTween(tween);
      };
      const tween: ActiveTween = { cancelled: false, resolve, cleanup };
      this.activeTweens.push(tween);

      const anim: ActiveRiichiAnim = {
        seat: vs,
        startMs,
        durMs,
        startX: start.x,
        startZ: start.z,
        targetX: target.x,
        targetZ: target.z,
        reducedMotion: reduced,
        tween,
        safetyTimer: 0,
        signal,
      };
      animRef = anim;
      // Background-tab deadlock guard: resolve cleanly if rAF pauses while tab is hidden
      anim.safetyTimer = window.setTimeout(() => {
        const idx = this.activeRiichiAnims.indexOf(anim);
        if (idx >= 0) this.activeRiichiAnims.splice(idx, 1);
        this.finishRiichiAnim(anim);
      }, durMs + 180);

      if (signal) {
        signal.addEventListener('abort', onAbort, { once: true });
      }
      this.activeRiichiAnims.push(anim);
    });
  }

  private animateDiscard(
    event: Extract<VisualEvent, { type: 'discard' }>,
    signal: AbortSignal | null,
  ): Promise<void> {
    const st = this.lastState;
    if (!st || (signal && signal.aborted)) return Promise.resolve();
    const reduced = this.reducedMotion;

    // Flush any stale discard animation cleanly before launching the next
    if (this.activeDiscardAnim) {
      this.finishDiscardAnim(this.activeDiscardAnim, false, performance.now());
    }

    const { seat, tile, discardIndex, isRiichiDeclare, sourceWorldPos } = event;
    const vs = this.vSeat(seat);
    const target = this.getRiverSlotTransform(
      seat,
      st.players[seat].discards,
      discardIndex,
      isRiichiDeclare,
    );

    const startX =
      sourceWorldPos?.x ?? (seat === 0 ? 0 : seatLocalToWorld(vs, 0, 7.2).x);
    const startY = sourceWorldPos?.y ?? (seat === 0 ? HAND_BASE_Y + 0.3 : 1.0);
    const startZ =
      sourceWorldPos?.z ?? (seat === 0 ? HAND_BASE_Z : seatLocalToWorld(vs, 0, 7.2).z);
    const startRotX = seat === 0 ? HAND_BASE_ROT_X : 0.4;
    const startRotY = seatLocalToWorld(vs, 0, 0).rotY;
    const startScale = seat === 0 ? HAND_SCALE : 1.0;

    const key = tile.id + (tile.isRed ? 'r' : '');
    this.proxyParts.ivoryMesh.material = this.lib.ivoryBodyMat;
    this.proxyParts.jadeMesh.material = this.lib.jadeBackCapMat;
    this.proxyParts.faceMesh.material = this.lib.faceMats[key];
    this.proxyParts.group.visible = true;
    const riverKey = `${seat}:${discardIndex}`;
    this.hiddenRiverKey = riverKey;

    const input: DiscardTrajectoryInput = {
      startX,
      startY,
      startZ,
      startRotX,
      startRotY,
      startScale,
      targetX: target.x,
      targetY: target.y,
      targetZ: target.z,
      targetRotY: target.rotY,
      isRiichiDeclare,
      reducedMotion: reduced,
    };

    const initialPose = sampleDiscardTrajectory(0, input);
    this.proxyParts.group.position.set(initialPose.x, initialPose.y, initialPose.z);
    this.proxyParts.group.rotation.order = 'YXZ';
    this.proxyParts.group.rotation.set(initialPose.rotX, initialPose.rotY, initialPose.rotZ);
    this.proxyParts.group.scale.setScalar(initialPose.scale);

    const durMs = resolveTileMotionDurationMs('discard', this.tempo, reduced);
    const startMs = performance.now();

    return new Promise((resolve) => {
      let cleaned = false;
      let animRef: ActiveDiscardAnim | null = null;
      const onAbort = () => {
        if (animRef && this.activeDiscardAnim === animRef) {
          this.finishDiscardAnim(animRef, false, performance.now());
        }
      };
      const cleanup = () => {
        if (cleaned) return;
        cleaned = true;
        if (animRef) window.clearTimeout(animRef.safetyTimer);
        if (signal) signal.removeEventListener('abort', onAbort);
        this.removeActiveTween(tween);
      };
      const tween: ActiveTween = { cancelled: false, resolve, cleanup };
      this.activeTweens.push(tween);

      const anim: ActiveDiscardAnim = {
        startMs,
        durMs,
        input,
        riverKey,
        seat,
        tween,
        safetyTimer: 0,
        signal,
      };
      animRef = anim;
      // Background-tab deadlock guard: resolve cleanly if rAF pauses while tab is hidden
      anim.safetyTimer = window.setTimeout(() => {
        if (this.activeDiscardAnim === anim) {
          this.finishDiscardAnim(anim, true, performance.now());
        }
      }, durMs + 180);

      if (signal) {
        signal.addEventListener('abort', onAbort, { once: true });
      }
      this.activeDiscardAnim = anim;
    });
  }

  private afterDraw(cb: () => void): void {
    const gl = this.renderer.getContext() as WebGL2RenderingContext;
    if (!gl || typeof gl.fenceSync !== 'function') {
      this.frameId = window.setTimeout(cb, 80);
      return;
    }
    const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    gl.flush();
    const poll = () => {
      if (this.disposed) {
        if (sync) gl.deleteSync(sync);
        return;
      }
      const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
      if (state === gl.UNSIGNALED) {
        this.frameId = window.setTimeout(poll, 5);
      } else {
        if (sync) gl.deleteSync(sync);
        this.frameId = window.setTimeout(cb, 80);
      }
    };
    this.frameId = window.setTimeout(poll, 5);
  }

  private startLoop(): void {
    const tick = () => {
      if (this.disposed || !this.enabled) return;
      const now = performance.now();
      const rawDeltaMs = now - this.lastTickTime;
      this.lastTickTime = now;
      const dt = this.deltaSmoother.step(rawDeltaMs, this.isSoftwareGl);

      this.updateFrame(dt, now);
      this.renderer.render(this.scene, this.camera);

      if (this.isSoftwareGl) {
        this.afterDraw(tick);
      } else {
        this.frameId = window.requestAnimationFrame(tick);
      }
    };

    if (this.isSoftwareGl) {
      this.frameId = window.setTimeout(tick, 16);
    } else {
      this.frameId = window.requestAnimationFrame(tick);
    }
  }

  private updateFrame(dt: number, now: number): void {
    // 1. Frame-coalesced pointer hover resolution (max 1 raycast per frame, zero GC)
    this.processPendingPointerPick();

    // 2. Step all unified 3D tile tweens (discard flight, riichi stick, landing, melds, CPU draw)
    this.stepUnifiedTweens(now);

    if (this.mode === 'title') {
      this.titleAngle += dt * 0.22;
    }

    const { pos, look } = this.getTargetCameraVectors(this.camera.aspect);
    const camLambda = this.mode === 'playing' ? 9.0 : 7.5;
    this.camPosCurrent.x = THREE.MathUtils.damp(this.camPosCurrent.x, pos.x, camLambda, dt);
    this.camPosCurrent.y = THREE.MathUtils.damp(this.camPosCurrent.y, pos.y, camLambda, dt);
    this.camPosCurrent.z = THREE.MathUtils.damp(this.camPosCurrent.z, pos.z, camLambda, dt);

    this.camLookCurrent.x = THREE.MathUtils.damp(this.camLookCurrent.x, look.x, camLambda, dt);
    this.camLookCurrent.y = THREE.MathUtils.damp(this.camLookCurrent.y, look.y, camLambda, dt);
    this.camLookCurrent.z = THREE.MathUtils.damp(this.camLookCurrent.z, look.z, camLambda, dt);

    this.camera.position.copy(this.camPosCurrent);
    if (this.camPunchDur > 0 && this.camPunchAge < this.camPunchDur) {
      this.camPunchAge += dt;
      const u = Math.min(this.camPunchAge / this.camPunchDur, 1);
      if (u >= 1) {
        // Strict restoration to base camera pose & base FOV with zero drift
        this.camPunchDur = 0;
        this.camPunchStrength = 0;
        this.camPunchFovDelta = 0;
        if (this.camera.fov !== BASE_CAMERA_FOV) {
          this.camera.fov = BASE_CAMERA_FOV;
          this.camera.updateProjectionMatrix();
        }
        this.camera.position.copy(this.camPosCurrent);
        this.camera.lookAt(this.camLookCurrent);
      } else {
        const decay = (1 - u) * (1 - u);
        const bell = Math.sin(u * Math.PI);
        const zoomBell = bell * this.camPunchStrength * 1.25;
        const shakeX = Math.sin(u * Math.PI * 8.5) * this.camPunchStrength * 0.28 * decay;
        const shakeY = Math.cos(u * Math.PI * 6.5) * this.camPunchStrength * 0.19 * decay;
        _vfxDir.subVectors(this.camLookCurrent, this.camPosCurrent).normalize();
        this.camera.position.addScaledVector(_vfxDir, zoomBell);
        this.camera.position.x += shakeX;
        this.camera.position.y += shakeY;
        const targetFov = BASE_CAMERA_FOV + bell * this.camPunchFovDelta;
        if (Math.abs(this.camera.fov - targetFov) > 0.01) {
          this.camera.fov = targetFov;
          this.camera.updateProjectionMatrix();
        }
        this.camera.lookAt(this.camLookCurrent);
      }
    } else {
      if (this.camera.fov !== BASE_CAMERA_FOV) {
        this.camera.fov = BASE_CAMERA_FOV;
        this.camera.updateProjectionMatrix();
      }
      this.camera.lookAt(this.camLookCurrent);
      if (this.mode === 'playing') {
        this.emitHandSafeBottom(false);
      }
    }

    if (this.latestMarker.visible) {
      const bob = this.reducedMotion ? 0 : Math.sin(now * 0.0062) * 0.085;
      this.latestMarker.position.y = 0.9 + bob;
      this.latestMarker.rotation.y = this.reducedMotion ? 0.4 : now * 0.0028;
      if (this.latestMarkerHalo && this.latestMarkerHalo.visible) {
        const pulse = this.reducedMotion ? 0.5 : 0.5 + 0.5 * Math.sin(now * 0.0055);
        this.latestMarkerHalo.scale.setScalar(0.95 + pulse * 0.18);
        this.latestMarkerHaloMat.opacity = 0.42 + pulse * 0.34;
      }
    }

    // Subtle slow golden parlor motes (GPU-only, auto-hidden when prefers-reduced-motion)
    if (this.ambientMotes) {
      const showMotes = !this.reducedMotion;
      if (this.ambientMotes.visible !== showMotes) {
        this.ambientMotes.visible = showMotes;
      }
      if (showMotes) {
        this.ambientMotes.rotation.y += dt * 0.045;
        this.ambientMotes.position.y = Math.sin(now * 0.0007) * 0.16;
      }
    }

    // Inner shockwave ring
    if (this.impactRing && this.impactRing.visible) {
      this.impactRingAge += dt;
      const u = Math.min(this.impactRingAge / this.impactRingDuration, 1);
      if (u >= 1) {
        this.impactRing.visible = false;
        this.impactRingMat.opacity = 0;
      } else {
        const eased = 1 - Math.pow(1 - u, 3);
        this.impactRing.scale.setScalar(1.1 + eased * this.impactRingMaxScale);
        this.impactRingMat.opacity = (1 - u) * 0.7;
      }
    }

    // Outer secondary shockwave ring
    if (this.impactRingOuter && this.impactRingOuter.visible) {
      this.impactRingOuterAge += dt;
      const u = Math.min(this.impactRingOuterAge / this.impactRingOuterDuration, 1);
      if (u >= 1) {
        this.impactRingOuter.visible = false;
        this.impactRingOuterMat.opacity = 0;
      } else {
        const eased = 1 - Math.pow(1 - u, 2.5);
        this.impactRingOuter.scale.setScalar(1.3 + eased * this.impactRingOuterMaxScale);
        this.impactRingOuterMat.opacity = (1 - u) * 0.48;
      }
    }

    // 3rd expanding ceremonial mandala filigree ring
    if (this.crestRingMesh && this.crestRingMesh.visible) {
      this.crestRingAge += dt;
      const u = Math.min(this.crestRingAge / this.crestRingDur, 1);
      if (u >= 1) {
        this.crestRingMesh.visible = false;
        this.crestRingMat.opacity = 0;
      } else {
        const eased = 1 - Math.pow(1 - u, 2.8);
        this.crestRingMesh.scale.setScalar(0.55 + eased * this.crestRingMaxScale);
        this.crestRingMesh.rotation.y += dt * 1.15;
        const env = u < 0.14 ? u / 0.14 : Math.pow(1 - (u - 0.14) / 0.86, 1.5);
        this.crestRingMat.opacity = env * 0.68;
      }
    }

    // Vertical celestial / vermilion light pillar
    if (this.pillarMesh && this.pillarMesh.visible) {
      this.pillarAge += dt;
      const u = Math.min(this.pillarAge / this.pillarDur, 1);
      if (u >= 1) {
        this.pillarMesh.visible = false;
        this.pillarMat.opacity = 0;
      } else {
        const rise = 1 - Math.pow(1 - Math.min(u / 0.24, 1), 3);
        const fade = u < 0.16 ? u / 0.16 : Math.pow(1 - (u - 0.16) / 0.84, 1.7);
        const radiusScale = this.pillarBaseScale * (0.68 + u * 0.62);
        this.pillarMesh.scale.set(radiusScale, 0.22 + rise * 0.92, radiusScale);
        this.pillarMesh.rotation.y += dt * 1.35;
        if (this.pillarTex) {
          this.pillarTex.offset.x = (this.pillarTex.offset.x + dt * 0.42) % 1;
        }
        this.pillarMat.opacity = fade * this.pillarPeakOpacity;
      }
    }

    // Diagonal glowing katana-slash ribbon across felt
    if (this.slashRibbonMesh && this.slashRibbonMesh.visible) {
      this.slashRibbonAge += dt;
      const u = Math.min(this.slashRibbonAge / this.slashRibbonDur, 1);
      if (u >= 1) {
        this.slashRibbonMesh.visible = false;
        this.slashRibbonMat.opacity = 0;
      } else {
        const sweep = 1 - Math.pow(1 - Math.min(u / 0.35, 1), 3);
        const fade = u < 0.18 ? u / 0.18 : Math.pow(1 - (u - 0.18) / 0.82, 1.8);
        this.slashRibbonMesh.scale.set(0.18 + sweep * 1.05, 1, 1.45 * (1 - u * 0.55));
        this.slashRibbonMat.opacity = fade * 0.92;
      }
    }

    // Additive felt radial glow flash
    if (this.feltGlowMesh && this.feltGlowMesh.visible) {
      this.feltGlowAge += dt;
      const u = Math.min(this.feltGlowAge / this.feltGlowDur, 1);
      if (u >= 1) {
        this.feltGlowMesh.visible = false;
        this.feltGlowMat.opacity = 0;
      } else {
        const env = u < 0.16 ? u / 0.16 : Math.pow(1 - (u - 0.16) / 0.84, 1.8);
        this.feltGlowMat.opacity = env * this.feltGlowPeakOpacity;
        this.feltGlowMesh.scale.setScalar(0.85 + u * 0.6);
      }
    }

    // Riichi tenbou light trail ribbon
    if (this.riichiTrailMesh && this.riichiTrailMesh.visible) {
      this.riichiTrailAge += dt;
      const u = Math.min(this.riichiTrailAge / this.riichiTrailDur, 1);
      if (u >= 1) {
        this.riichiTrailMesh.visible = false;
        this.riichiTrailMat.opacity = 0;
      } else {
        const env = u < 0.2 ? u / 0.2 : Math.pow(1 - (u - 0.2) / 0.8, 1.5);
        this.riichiTrailMat.opacity = env * 0.78;
      }
    }

    // Rotating persistent Riichi ceremonial mandala aura around center compass
    if (this.riichiAuraMesh) {
      if (this.anySeatRiichi && this.mode === 'playing') {
        this.riichiAuraMesh.visible = true;
        this.riichiAuraMesh.rotation.y += dt * 0.42;
        const pulse = 0.5 + 0.5 * Math.sin(now * 0.0042);
        this.riichiAuraMat.opacity = 0.18 + pulse * 0.16;
        const breathe = 0.98 + pulse * 0.04;
        this.riichiAuraMesh.scale.setScalar(breathe);
      } else if (this.riichiAuraMesh.visible) {
        this.riichiAuraMesh.visible = false;
        this.riichiAuraMat.opacity = 0;
      }
    }

    // Winning-tile focused 3D spotlight beam + spinning filigree halo
    if (this.winSpotBeamMesh && this.winSpotBeamMesh.visible) {
      this.winSpotAge += dt;
      const u = Math.min(this.winSpotAge / this.winSpotDur, 1);
      if (u >= 1) {
        this.winSpotBeamMesh.visible = false;
        this.winSpotHaloMesh.visible = false;
        this.winSpotBeamMat.opacity = 0;
        this.winSpotHaloMat.opacity = 0;
      } else {
        const rise = 1 - Math.pow(1 - Math.min(u / 0.2, 1), 3);
        const fade = u < 0.14 ? u / 0.14 : Math.pow(1 - (u - 0.14) / 0.86, 1.5);
        this.winSpotBeamMesh.scale.set(0.75 + u * 0.45, 0.25 + rise * 0.95, 0.75 + u * 0.45);
        this.winSpotBeamMesh.rotation.y += dt * 1.8;
        this.winSpotBeamMat.opacity = fade * this.winSpotPeakOpacity;
        this.winSpotHaloMesh.scale.setScalar(0.65 + rise * 0.85 + Math.sin(u * Math.PI * 3) * 0.08);
        this.winSpotHaloMesh.rotation.y -= dt * 2.4;
        this.winSpotHaloMat.opacity = fade * Math.min(0.95, this.winSpotPeakOpacity * 1.15);
      }
    }

    // 3D jagged lightning bolt strobe (Haneman & Yakuman)
    if (this.lightningGroup && this.lightningGroup.visible) {
      this.lightningAge += dt;
      const u = Math.min(this.lightningAge / this.lightningDur, 1);
      if (u >= 1) {
        this.lightningGroup.visible = false;
        this.lightningMat.opacity = 0;
      } else {
        const strobe = 0.35 + 0.65 * Math.abs(Math.sin(this.lightningAge * 36.0));
        const env = u < 0.12 ? u / 0.12 : Math.pow(1 - (u - 0.12) / 0.88, 1.45);
        this.lightningGroup.rotation.y += dt * 1.2;
        this.lightningMat.opacity = env * strobe * this.lightningPeakOpacity;
      }
    }

    // Twin 3D helical dragon energy ribbons (Sanbaiman & Yakuman)
    if (this.dragonRibbonGroup && this.dragonRibbonGroup.visible) {
      this.dragonRibbonAge += dt;
      const u = Math.min(this.dragonRibbonAge / this.dragonRibbonDur, 1);
      if (u >= 1) {
        this.dragonRibbonGroup.visible = false;
        this.dragonRibbonMatA.opacity = 0;
        this.dragonRibbonMatB.opacity = 0;
      } else {
        const rise = 1 - Math.pow(1 - Math.min(u / 0.28, 1), 3);
        const fade = u < 0.15 ? u / 0.15 : Math.pow(1 - (u - 0.15) / 0.85, 1.4);
        const radScale = 0.72 + u * 0.48;
        this.dragonRibbonGroup.scale.set(radScale, 0.2 + rise * 0.95, radScale);
        this.dragonRibbonGroup.rotation.y += dt * 2.85;
        this.dragonRibbonMatA.opacity = fade * this.dragonRibbonPeakOpacity;
        this.dragonRibbonMatB.opacity = fade * this.dragonRibbonPeakOpacity * 0.92;
      }
    }

    // Gold-leaf swirling vortex InstancedMesh particles (zero per-frame allocations)
    if (this.leafMesh && this.leafMesh.visible && this.activeLeafCount > 0) {
      let alive = 0;
      let matrixDirty = false;
      for (let i = 0; i < VFX_PARTICLE_POOL_SIZE; i++) {
        const age = this.leafAge[i];
        if (age < 0) continue;
        const life = this.leafLife[i];
        const nextAge = age + dt;
        if (nextAge >= life) {
          this.leafAge[i] = -1;
          _vfxDummy.position.set(0, -10, 0);
          _vfxDummy.scale.setScalar(0);
          _vfxDummy.updateMatrix();
          this.leafMesh.setMatrixAt(i, _vfxDummy.matrix);
          matrixDirty = true;
          continue;
        }
        this.leafAge[i] = nextAge;
        const u = Math.min(nextAge / life, 1);
        alive++;
        const i3 = i * 3;
        // Flutter drag + subtle ongoing tangential vortex acceleration + graceful drift
        const drag = Math.exp(-1.75 * dt);
        const rx = this.leafPos[i3] - this.leafOriginX[i];
        const rz = this.leafPos[i3 + 2] - this.leafOriginZ[i];
        const rLen = Math.hypot(rx, rz) + 0.35;
        const swirlAccel = this.leafSwirl[i] * (1 - u) * 0.85;
        this.leafVel[i3] = this.leafVel[i3] * drag + (-rz / rLen) * swirlAccel * dt;
        this.leafVel[i3 + 2] = this.leafVel[i3 + 2] * drag + (rx / rLen) * swirlAccel * dt;
        this.leafVel[i3 + 1] = this.leafVel[i3 + 1] * drag - 2.35 * dt;

        const flutter = Math.sin(nextAge * 10.5 + i * 1.7) * 0.28 * dt;
        this.leafPos[i3] += this.leafVel[i3] * dt + flutter;
        this.leafPos[i3 + 1] = Math.max(0.05, this.leafPos[i3 + 1] + this.leafVel[i3 + 1] * dt);
        this.leafPos[i3 + 2] += this.leafVel[i3 + 2] * dt - flutter * 0.7;

        this.leafRot[i3] += this.leafSpin[i3] * dt;
        this.leafRot[i3 + 1] += this.leafSpin[i3 + 1] * dt;
        this.leafRot[i3 + 2] += this.leafSpin[i3 + 2] * dt;

        const fadeScale =
          (u < 0.12 ? u / 0.12 : 1 - Math.pow((u - 0.12) / 0.88, 2.2)) * this.leafScale[i];
        _vfxDummy.position.set(this.leafPos[i3], this.leafPos[i3 + 1], this.leafPos[i3 + 2]);
        _vfxDummy.rotation.set(this.leafRot[i3], this.leafRot[i3 + 1], this.leafRot[i3 + 2]);
        _vfxDummy.scale.setScalar(Math.max(0.001, fadeScale));
        _vfxDummy.updateMatrix();
        this.leafMesh.setMatrixAt(i, _vfxDummy.matrix);
        matrixDirty = true;
      }
      if (matrixDirty) {
        this.leafMesh.instanceMatrix.needsUpdate = true;
      }
      if (alive === 0) {
        this.activeLeafCount = 0;
        this.leafMesh.visible = false;
      }
    }

    // Critically-damped 2nd-order spring kinematics for the player's 3D hand + UID Rihai glide
    const reduced = this.reducedMotion;
    const tuning = getHandMotionTuning(this.tempo, reduced);
    const focusedIdx = this.interaction.focusedIndex;
    const activeHoverIdx =
      this.mode === 'playing'
        ? this.hoveredSlotIdx >= 0
          ? this.hoveredSlotIdx
          : focusedIdx
        : -1;
    const isActiveHoverAllowed =
      activeHoverIdx >= 0 &&
      activeHoverIdx < this.humanSlots.length &&
      this.humanSlots[activeHoverIdx].visible &&
      this.humanSlots[activeHoverIdx].isAllowed;

    for (let i = 0; i < this.humanSlots.length; i++) {
      const slot = this.humanSlots[i];
      if (!slot.visible) continue;

      const isHovered = this.mode === 'playing' && (i === this.hoveredSlotIdx || i === focusedIdx);
      const neighborOffset = computeHoverNeighborOffset(
        i,
        activeHoverIdx,
        isActiveHoverAllowed,
        tuning.neighborNudge,
      );

      const targetX = slot.baseX + neighborOffset;
      let targetY = slot.baseY;
      let targetZ = slot.baseZ;
      let targetRotX = HAND_BASE_ROT_X;

      if (slot.isSelected) {
        targetY += 0.44;
        targetZ -= 0.2;
        targetRotX = HAND_BASE_ROT_X - 0.15;
      } else if (isHovered && slot.isAllowed) {
        targetY += 0.36;
        targetZ -= 0.15;
        targetRotX = HAND_BASE_ROT_X - 0.13;
      } else if (slot.isRiichiCand) {
        targetY += 0.16;
        targetZ -= 0.06;
        targetRotX = HAND_BASE_ROT_X - 0.05;
      } else if (slot.isRecommended) {
        targetY += 0.12;
        targetZ -= 0.04;
        targetRotX = HAND_BASE_ROT_X - 0.04;
      } else if (isHovered) {
        targetY += 0.12;
      }

      const sx = stepSmoothDamp(slot.curX, targetX, slot.velX, tuning.smoothTimeX, dt);
      slot.curX = sx.value;
      slot.velX = sx.velocity;

      const sy = stepSmoothDamp(slot.curY, targetY, slot.velY, tuning.smoothTimeY, dt);
      slot.curY = sy.value;
      slot.velY = sy.velocity;

      const sz = stepSmoothDamp(slot.curZ, targetZ, slot.velZ, tuning.smoothTimeZ, dt);
      slot.curZ = sz.value;
      slot.velZ = sz.velocity;

      const sr = stepSmoothDamp(slot.curRotX, targetRotX, slot.velRotX, tuning.smoothTimeRotX, dt);
      slot.curRotX = sr.value;
      slot.velRotX = sr.velocity;

      // Graceful micro-lift + forward Z clearance arc synced in dt with horizontal Rihai spring
      let arcLiftY = 0;
      let arcLiftZ = 0;
      let arcTiltX = 0;
      if (slot.rihaiArcDurSec > 0) {
        slot.rihaiArcAgeSec += dt;
        const arcU = slot.rihaiArcAgeSec / slot.rihaiArcDurSec;
        if (arcU >= 1) {
          slot.rihaiArcDurSec = 0;
          slot.rihaiArcAgeSec = 0;
          slot.rihaiShiftDist = 0;
        } else {
          const arc = sampleRihaiLiftArc(arcU, slot.rihaiShiftDist, this.lastHumanStep, reduced);
          arcLiftY = arc.liftY;
          arcLiftZ = arc.liftZ;
          arcTiltX = arc.tiltX;
        }
      }

      const renderY = slot.curY + arcLiftY;
      const renderZ = slot.curZ + arcLiftZ;
      const renderRotX = slot.curRotX + arcTiltX;

      slot.parts.group.position.set(slot.curX, renderY, renderZ);
      slot.parts.group.rotation.set(renderRotX, 0, 0);

      const liftRatio = THREE.MathUtils.clamp((renderY - slot.baseY) / 0.46, 0, 1);
      slot.shadow.position.set(slot.curX + 0.03, 0.122, renderZ + 0.08);
      slot.shadow.scale.setScalar(HAND_SCALE * (1 + liftRatio * 0.15));
      slot.shadowMat.opacity = 0.68 * (1 - liftRatio * 0.48);
    }
  }

  public dispose(): void {
    this.disposed = true;
    this.enabled = false;
    window.cancelAnimationFrame(this.frameId);
    window.clearTimeout(this.frameId);
    if (this.visibilityHandler) {
      document.removeEventListener('visibilitychange', this.visibilityHandler);
      this.visibilityHandler = null;
    }
    if (this.reducedMotionMql && this.reducedMotionHandler) {
      if (typeof this.reducedMotionMql.removeEventListener === 'function') {
        this.reducedMotionMql.removeEventListener('change', this.reducedMotionHandler);
      } else if (typeof this.reducedMotionMql.removeListener === 'function') {
        this.reducedMotionMql.removeListener(this.reducedMotionHandler);
      }
      this.reducedMotionMql = null;
      this.reducedMotionHandler = null;
    }
    const dom = this.renderer?.domElement;
    if (dom) {
      if (this.pointerMoveHandler) {
        dom.removeEventListener('pointermove', this.pointerMoveHandler);
        this.pointerMoveHandler = null;
      }
      if (this.pointerLeaveHandler) {
        dom.removeEventListener('pointerleave', this.pointerLeaveHandler);
        this.pointerLeaveHandler = null;
      }
      if (this.pointerDownHandler) {
        dom.removeEventListener('pointerdown', this.pointerDownHandler);
        this.pointerDownHandler = null;
      }
      if (this.contextLostHandler) {
        dom.removeEventListener('webglcontextlost', this.contextLostHandler);
        this.contextLostHandler = null;
      }
      dom.parentElement?.removeChild(dom);
    }
    this.cancelAnimations();
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
    this.lib?.dispose();
    this.envTex?.dispose();
    this.envTex = null;
    for (const g of this.extraGeos) g.dispose();
    for (const m of this.extraMats) m.dispose();
    for (const t of this.extraTexs) t.dispose();
    this.extraGeos.length = 0;
    this.extraMats.length = 0;
    this.extraTexs.length = 0;
    this.renderer?.forceContextLoss?.();
    this.renderer?.dispose();
  }
}
