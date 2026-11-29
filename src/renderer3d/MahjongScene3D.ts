import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import {
  GameState,
  Meld,
  Player,
  Tile,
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
}

const WALL_SCALE_Y = 0.72;
const HAND_SCALE = 1.22;
const HAND_BASE_ROT_X = THREE.MathUtils.degToRad(58);
const HAND_BASE_Z = 8.12;
const HAND_BASE_Y = 0.72;

const CAMERA_PRESETS: Record<
  CameraPreset,
  { pos: [number, number, number]; look: [number, number, number] }
> = {
  standard: { pos: [0, 16.0, 16.4], look: [0, 0.05, 1.25] },
  closeup: { pos: [0, 10.1, 15.6], look: [0, 0.5, 4.1] },
  overhead: { pos: [0, 19.8, 12.2], look: [0, -0.2, 0.7] },
};

// Reusable scratch vectors (zero per-frame GC)
const _vec3A = new THREE.Vector3();
const _vec3B = new THREE.Vector3();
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

const VFX_PARTICLE_POOL_SIZE = 90;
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
    grad.addColorStop(0, 'rgba(255,255,255,0.92)');
    grad.addColorStop(0.28, 'rgba(255,255,255,0.46)');
    grad.addColorStop(0.65, 'rgba(255,255,255,0.12)');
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
    grad.addColorStop(0.25, 'rgba(255,255,255,0.85)');
    grad.addColorStop(0.7, 'rgba(255,255,255,0.55)');
    grad.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grad;
    g.fillRect(10, 0, 44, 256);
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
  curY: number;
  curZ: number;
  curRotX: number;
  isDrawn: boolean;
  isAllowed: boolean;
  isDimmed: boolean;
  isSelected: boolean;
  isRiichiCand: boolean;
  isRecommended: boolean;
  visible: boolean;
}

interface ActiveTween {
  cancelled: boolean;
  resolve: () => void;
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
  private riichiSticks: THREE.Group[] = [];
  private latestMarker!: THREE.Mesh;
  private pool: TableTileParts[] = [];
  private poolCursor = 0;
  private highlightableTableMeshes: THREE.Object3D[] = [];

  // Player's own 3D sculpted hand (up to 14 slots)
  private humanSlots: HumanHandSlot[] = [];
  private hoveredSlotIdx = -1;
  private hoveredTableTileId = -1;
  private interaction: HumanHandInteractionState = {
    canDiscard: false,
    allowedUids: new Set(),
    riichiSelectMode: false,
    selectedUid: -1,
    focusedIndex: -1,
  };

  // Sculpted proxy flying tile for parabolic discard animations
  private proxyParts!: SculptedTileParts;
  private hiddenRiverKey: string | null = null;
  private activeTweens: ActiveTween[] = [];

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

  // Additive radial glow plane on felt (replaces PointLight for software-WebGL safety & zero tile blowout)
  private feltGlowMesh!: THREE.Mesh;
  private feltGlowMat!: THREE.MeshBasicMaterial;
  private feltGlowAge = 99;
  private feltGlowDur = 0.65;
  private feltGlowPeakOpacity = 0.42;

  // Riichi tenbou light trail + persistent subtle table aura
  private riichiTrailMesh!: THREE.Mesh;
  private riichiTrailMat!: THREE.MeshBasicMaterial;
  private riichiTrailAge = 99;
  private riichiTrailDur = 0.48;

  private riichiAuraMesh!: THREE.Mesh;
  private riichiAuraMat!: THREE.MeshBasicMaterial;
  private anySeatRiichi = false;

  // Gold-leaf pooled InstancedMesh particle system
  private leafMesh!: THREE.InstancedMesh;
  private leafMat!: THREE.MeshBasicMaterial;
  private leafPos = new Float32Array(VFX_PARTICLE_POOL_SIZE * 3);
  private leafVel = new Float32Array(VFX_PARTICLE_POOL_SIZE * 3);
  private leafRot = new Float32Array(VFX_PARTICLE_POOL_SIZE * 3);
  private leafSpin = new Float32Array(VFX_PARTICLE_POOL_SIZE * 3);
  private leafAge = new Float32Array(VFX_PARTICLE_POOL_SIZE);
  private leafLife = new Float32Array(VFX_PARTICLE_POOL_SIZE);
  private leafScale = new Float32Array(VFX_PARTICLE_POOL_SIZE);
  private activeLeafCount = 0;

  // Damped camera recoil / zoom punch (hover-locked & exact restore)
  private camPunchAge = 99;
  private camPunchDur = 0;
  private camPunchStrength = 0;

  // Raycasting
  private raycaster = new THREE.Raycaster();
  private lastRaycastMs = 0;

  // State & visual flags
  private highlightTileId = -1;
  private lastState: GameState | null = null;
  private openAllHands = false;
  private disposed = false;
  private hasRenderedOnce = false;

  // Render loop handle (rAF or timeout id)
  private frameId = 0;
  private lastTickTime = 0;

  // Disposable extra resources
  private extraGeos: THREE.BufferGeometry[] = [];
  private extraMats: THREE.Material[] = [];
  private extraTexs: THREE.Texture[] = [];

  constructor(container: HTMLElement, callbacks: MahjongSceneCallbacks = {}) {
    this.container = container;
    this.callbacks = callbacks;
    this.isSoftwareGl = detectSoftwareGl();

    try {
      this.initThree();
      this.enabled = true;
    } catch (err) {
      this.enabled = false;
      this.callbacks.onFallback?.(err instanceof Error ? err.message : String(err));
    }
  }

  private initThree(): void {
    const w = Math.max(this.container.clientWidth || window.innerWidth || 1024, 320);
    const h = Math.max(this.container.clientHeight || window.innerHeight || 640, 260);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x070d0a);
    this.scene.fog = new THREE.FogExp2(0x070d0a, 0.013);

    this.camera = new THREE.PerspectiveCamera(34, w / h, 0.2, 120);
    this.renderer = new THREE.WebGLRenderer({
      antialias: !this.isSoftwareGl,
      powerPreference: 'high-performance',
      preserveDrawingBuffer: this.isSoftwareGl,
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.15;
    this.renderer.setPixelRatio(
      this.isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2),
    );
    this.renderer.setSize(w, h);
    this.renderer.shadowMap.enabled = !this.isSoftwareGl;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    this.container.innerHTML = '';
    this.container.appendChild(this.renderer.domElement);
    this.renderer.domElement.style.display = 'block';
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    this.renderer.domElement.style.touchAction = 'none';

    this.renderer.domElement.addEventListener('webglcontextlost', (ev) => {
      ev.preventDefault();
      this.cancelAnimations();
      this.enabled = false;
      this.callbacks.onFallback?.('webglcontextlost');
    });

    // Balanced studio environment map (calibrated low on tiles, warm on patinated brass)
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    const roomEnv = new RoomEnvironment();
    this.envTex = pmrem.fromScene(roomEnv, 0.06).texture;
    this.scene.environment = this.envTex;
    this.scene.environmentIntensity = 0.34;
    roomEnv.dispose();
    pmrem.dispose();

    // Quiet-luxury parlor lighting rig (warm overhead pool + clear shadowless readability):
    // 1) Cool-warm balanced hemisphere fill so outer walls & rivers remain legible
    const hemi = new THREE.HemisphereLight(0xe6eff5, 0x112d21, 0.84);
    this.scene.add(hemi);

    // 2) Crisp warm-ivory overhead key light
    const keyLight = new THREE.DirectionalLight(0xfff2dc, 1.48);
    keyLight.position.set(-2.2, 18.5, -1.8);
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
      keyLight.shadow.bias = -0.0004;
      keyLight.shadow.normalBias = 0.018;
      keyLight.shadow.radius = 3.2;
    }
    this.scene.add(keyLight);

    // 3) Warm pendant table lamp casting an inviting pool over the 4 rivers & center compass
    const pendantPool = new THREE.PointLight(0xffebd0, 38, 22, 1.65);
    pendantPool.position.set(0, 7.0, -0.2);
    this.scene.add(pendantPool);

    // 4) Soft front fill so the player's upright 3D hand faces stay crisp and glare-free
    const frontFill = new THREE.DirectionalLight(0xf6f8fb, 0.44);
    frontFill.position.set(2.4, 9.0, 12.0);
    this.scene.add(frontFill);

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
    this.startLoop();
  }

  private buildLuxuryEbonyTable(maxAniso: number): void {
    const tableGroup = new THREE.Group();

    // Studio parlor surround floor matching fog horizon
    const floorGeo = new THREE.PlaneGeometry(90, 90);
    const floorMat = new THREE.MeshStandardMaterial({
      color: 0x0b1612,
      roughness: 0.94,
      metalness: 0.02,
      envMapIntensity: 0.14,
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
      color: 0x0c0907,
      roughness: 0.85,
      metalness: 0.06,
      envMapIntensity: 0.15,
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

    const matGeo = new THREE.PlaneGeometry(17.2, 17.2);
    matGeo.computeTangents();
    const matMaterial = new THREE.MeshPhysicalMaterial({
      map: feltTex,
      normalMap: feltNormal,
      normalMapType: THREE.TangentSpaceNormalMap,
      normalScale: new THREE.Vector2(0.45, 0.45),
      color: 0xffffff,
      roughness: 0.96,
      metalness: 0.0,
      specularIntensity: 0.14,
      sheen: 0.28,
      sheenRoughness: 0.9,
      sheenColor: new THREE.Color(0x1b523d),
      envMapIntensity: 0.12,
    });
    const matMesh = new THREE.Mesh(matGeo, matMaterial);
    matMesh.rotation.x = -Math.PI / 2;
    matMesh.position.y = 0;
    matMesh.receiveShadow = true;
    tableGroup.add(matMesh);
    this.extraGeos.push(matGeo);
    this.extraMats.push(matMaterial);
    this.extraTexs.push(feltTex, feltNormal);

    // Roasted Japanese Ebony (Kuro-kokutan) Oil-Rubbed Low-Gloss Material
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
      roughness: 0.88,
      metalness: 0.0,
      specularIntensity: 0.3,
      clearcoat: 0.04,
      clearcoatRoughness: 0.74,
      envMapIntensity: 0.14,
    });

    const ebonyDarkStepMat = new THREE.MeshStandardMaterial({
      color: 0x0f0a07,
      roughness: 0.78,
      metalness: 0.0,
      envMapIntensity: 0.12,
    });

    // Patinated Brushed Antique Brass (warm & understated against matte ebony)
    const brassMat = new THREE.MeshStandardMaterial({
      color: 0xb08b43,
      roughness: 0.36,
      metalness: 0.84,
      envMapIntensity: 0.95,
    });

    const brassDarkMat = new THREE.MeshStandardMaterial({
      color: 0x765c2a,
      roughness: 0.44,
      metalness: 0.78,
      envMapIntensity: 0.75,
    });

    this.extraTexs.push(ebonyTex, ebonyBump, ebonyRoughness);
    this.extraMats.push(ebonyMat, ebonyDarkStepMat, brassMat, brassDarkMat);

    // Multi-tiered chamfered Ebony Outer Rails (RoundedBoxGeometry for soft light catch)
    const outerRailSpecs: Array<[number, number, number, number, number, number]> = [
      [19.2, 0.56, 0.94, 0, 0.22, -8.98],
      [19.2, 0.44, 0.94, 0, 0.16, 9.04],
      [0.94, 0.56, 17.4, -8.98, 0.22, 0.03],
      [0.94, 0.56, 17.4, 8.98, 0.22, 0.03],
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
      [17.32, 0.15, 0.24, 0, 0.075, 8.5],
      [0.24, 0.18, 17.1, -8.44, 0.09, 0.03],
      [0.24, 0.18, 17.1, 8.44, 0.09, 0.03],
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
      [17.48, 0.024, 0.045, 0, 0.16, 8.58],
      [0.045, 0.024, 17.15, -8.52, 0.19, 0.03],
      [0.045, 0.024, 17.15, 8.52, 0.19, 0.03],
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
      [-8.98, 0.36, 9.04],
      [8.98, 0.36, 9.04],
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

    // Physical Recessed Dice Pit + 2 Sculpted 3D Ivory Dice inside Center Console
    const pitFrameGeo = new THREE.BoxGeometry(1.1, 0.024, 0.48);
    const pitFrame = new THREE.Mesh(pitFrameGeo, brassDarkMat);
    pitFrame.position.set(0, 0.118, 0.28);
    tableGroup.add(pitFrame);

    const pitWellGeo = new THREE.BoxGeometry(1.0, 0.028, 0.4);
    const pitWellMat = new THREE.MeshStandardMaterial({
      color: 0x072117,
      roughness: 0.94,
    });
    const pitWell = new THREE.Mesh(pitWellGeo, pitWellMat);
    pitWell.position.set(0, 0.122, 0.28);
    tableGroup.add(pitWell);

    const diceGeo = new THREE.BoxGeometry(0.19, 0.19, 0.19);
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
    die1.position.set(-0.2, 0.215, 0.27);
    die1.rotation.set(0, 0.34, 0);
    die1.castShadow = !this.isSoftwareGl;
    tableGroup.add(die1);

    const die2 = new THREE.Mesh(diceGeo, diceMats);
    die2.position.set(0.19, 0.215, 0.29);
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
        curY: HAND_BASE_Y,
        curZ: HAND_BASE_Z,
        curRotX: HAND_BASE_ROT_X,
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

    const markerGeo = new THREE.OctahedronGeometry(0.14, 0);
    const markerMat = new THREE.MeshStandardMaterial({
      color: 0xd9b25a,
      emissive: 0x7c5314,
      emissiveIntensity: 0.45,
      roughness: 0.26,
      metalness: 0.72,
      envMapIntensity: 1.2,
    });
    this.extraGeos.push(markerGeo);
    this.extraMats.push(markerMat);

    this.latestMarker = new THREE.Mesh(markerGeo, markerMat);
    this.latestMarker.visible = false;
    this.scene.add(this.latestMarker);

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

    // 4) Persistent subtle Riichi golden rim aura around the center compass
    const auraGeo = new THREE.RingGeometry(2.04, 2.34, 64);
    auraGeo.rotateX(-Math.PI / 2);
    this.riichiAuraMat = new THREE.MeshBasicMaterial({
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
    this.extraGeos.push(auraGeo);
    this.extraMats.push(this.riichiAuraMat);
    this.riichiAuraMesh = new THREE.Mesh(auraGeo, this.riichiAuraMat);
    this.riichiAuraMesh.position.set(0, 0.028, 0);
    this.riichiAuraMesh.visible = false;
    this.scene.add(this.riichiAuraMesh);

    // 5) Pooled Gold-Leaf InstancedMesh (90 flakes, frustumCulled = false)
    const leafGeo = new THREE.PlaneGeometry(0.16, 0.24);
    this.leafMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.9,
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
      this.leafAge[i] = 99;
      this.leafLife[i] = 1;
      this.leafMesh.setMatrixAt(i, _vfxDummy.matrix);
      this.leafMesh.setColorAt(i, _vfxColor);
    }
    this.leafMesh.instanceMatrix.needsUpdate = true;
    if (this.leafMesh.instanceColor) this.leafMesh.instanceColor.needsUpdate = true;
    this.scene.add(this.leafMesh);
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
      this.impactRingOuterDuration = duration * 1.22;
      this.impactRingOuterMaxScale = maxScale * 1.32;
      this.impactRingOuter.scale.setScalar(1.3);
      this.impactRingOuter.visible = true;
    }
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

  private triggerRiichiTrail(seat: number, duration = 0.52): void {
    if (!this.riichiTrailMesh) return;
    const mid = seatLocalToWorld(seat, 0, 3.25);
    this.riichiTrailMesh.position.set(mid.x, 0.044, mid.z);
    this.riichiTrailMesh.rotation.set(0, mid.rotY, 0);
    this.riichiTrailAge = 0;
    this.riichiTrailDur = duration;
    this.riichiTrailMesh.visible = true;
  }

  private triggerCameraPunch(strength: number, reducedMotion = false): void {
    const ms = resolveCameraPunchMs(this.tempo, reducedMotion);
    if (ms <= 0 || strength <= 0) return;
    this.camPunchAge = 0;
    this.camPunchDur = ms * 0.001;
    this.camPunchStrength = strength;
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
    spreadSpeed = 3.6,
    upSpeed = 4.2,
  ): void {
    if (!this.leafMesh || count <= 0) return;
    const toSpawn = Math.min(count, VFX_PARTICLE_POOL_SIZE);
    let spawned = 0;
    for (let i = 0; i < VFX_PARTICLE_POOL_SIZE && spawned < toSpawn; i++) {
      if (this.leafAge[i] < this.leafLife[i] && spawned < toSpawn) {
        // Reuse oldest slots only if needed on second pass
        continue;
      }
      this.initLeafSlot(i, originX, originZ, palette, spreadSpeed, upSpeed);
      spawned++;
    }
    // If pool was busy, overwrite slots from index 0 cleanly
    for (let i = 0; spawned < toSpawn && i < VFX_PARTICLE_POOL_SIZE; i++) {
      this.initLeafSlot(i, originX, originZ, palette, spreadSpeed, upSpeed);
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
  ): void {
    const i3 = i * 3;
    const angle = Math.random() * Math.PI * 2;
    const radial = 0.25 + Math.random() * 1.15;
    const spd = spreadSpeed * (0.45 + Math.random() * 0.85);
    this.leafPos[i3] = originX + Math.cos(angle) * radial;
    this.leafPos[i3 + 1] = 0.16 + Math.random() * 0.35;
    this.leafPos[i3 + 2] = originZ + Math.sin(angle) * radial;

    this.leafVel[i3] = Math.cos(angle) * spd;
    this.leafVel[i3 + 1] = upSpeed * (0.55 + Math.random() * 0.65);
    this.leafVel[i3 + 2] = Math.sin(angle) * spd;

    this.leafRot[i3] = Math.random() * Math.PI * 2;
    this.leafRot[i3 + 1] = Math.random() * Math.PI * 2;
    this.leafRot[i3 + 2] = Math.random() * Math.PI * 2;

    this.leafSpin[i3] = (Math.random() - 0.5) * 9.0;
    this.leafSpin[i3 + 1] = (Math.random() - 0.5) * 9.0;
    this.leafSpin[i3 + 2] = (Math.random() - 0.5) * 7.0;

    this.leafAge[i] = 0;
    this.leafLife[i] = 0.72 + Math.random() * 0.58;
    this.leafScale[i] = 0.65 + Math.random() * 0.95;

    const hex = palette[i % palette.length];
    _vfxColor.setHex(hex);
    this.leafMesh.setColorAt(i, _vfxColor);
  }

  public triggerCutInVfx(
    kind: 'riichi_declare' | 'riichi_confirm' | 'ron' | 'tsumo' | 'call',
    seat: number,
    opts?: {
      isDealIn?: boolean;
      isDoubleRiichi?: boolean;
      particleCount?: number;
      reducedMotion?: boolean;
    },
  ): void {
    if (!this.enabled) return;
    const reduced = opts?.reducedMotion ?? detectReducedMotion();
    const fast = this.tempo === 'fast';
    const seatOrigin = seatLocalToWorld(seat, 0, 2.2);

    if (kind === 'riichi_declare') {
      // Stage 1: Crisp directional gold flash on the declaring seat without committing stick/aura yet
      this.triggerFeltGlow(0xe8c063, reduced ? 0.16 : 0.28, fast ? 0.38 : 0.52, seatOrigin.x * 0.45, seatOrigin.z * 0.45);
      if (!reduced) {
        this.spawnGoldLeafBurst(
          fast ? 16 : 26,
          seatOrigin.x * 0.5,
          seatOrigin.z * 0.5,
          [0xf5d47a, 0xfff0c2, 0xe25546],
          2.8,
          3.4,
        );
      }
      return;
    }

    if (kind === 'riichi_confirm') {
      // Stage 2: Committed 1000-pt tenbou beam + dual gold-vermilion shockwave + foil burst + recoil
      this.anySeatRiichi = true;
      this.triggerRiichiTrail(seat, fast ? 0.36 : 0.54);
      this.triggerImpactRing(0xe8c063, 7.0, fast ? 0.44 : 0.62, 0, 0, 0xdf4d3f);
      this.triggerFeltGlow(0xe8c063, reduced ? 0.18 : 0.38, fast ? 0.45 : 0.72, 0, 0);
      if (!reduced) {
        const count = opts?.particleCount ?? (fast ? 28 : 48);
        this.spawnGoldLeafBurst(
          count,
          seatOrigin.x * 0.35,
          seatOrigin.z * 0.35,
          [0xf5d47a, 0xfff3c8, 0xe8b048, 0xe35445],
          3.9,
          4.5,
        );
        this.triggerCameraPunch(opts?.isDoubleRiichi ? 0.42 : 0.3, reduced);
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
      this.triggerImpactRing(
        isDealIn ? 0xb8241f : 0xe44a3c,
        8.2,
        fast ? 0.48 : 0.72,
        0,
        0,
        isDealIn ? 0x6e1513 : 0xf4cd70,
      );
      this.triggerFeltGlow(
        isDealIn ? 0x991c18 : 0xd9473a,
        reduced ? 0.2 : isDealIn ? 0.34 : 0.44,
        fast ? 0.5 : 0.8,
        0,
        0,
      );
      if (!reduced) {
        const count = opts?.particleCount ?? (fast ? 38 : 66);
        this.spawnGoldLeafBurst(
          count,
          0,
          0,
          isDealIn
            ? [0xd9382e, 0x8f1a17, 0xd49c48]
            : [0xf7d77e, 0xffefbe, 0xee5544, 0xd9a644],
          4.8,
          5.2,
        );
        this.triggerCameraPunch(isDealIn ? 0.46 : 0.38, reduced);
      }
      return;
    }

    if (kind === 'tsumo') {
      this.riichiTrailAge = 99;
      if (this.riichiTrailMesh) {
        this.riichiTrailMesh.visible = false;
        this.riichiTrailMat.opacity = 0;
      }
      // CUD-friendly high-luminance pale-asagi + warm gold core over deep jade felt
      this.triggerImpactRing(0x7ef3e5, 8.2, fast ? 0.48 : 0.72, 0, 0, 0xf5d47a);
      this.triggerFeltGlow(0x8cf4e6, reduced ? 0.18 : 0.4, fast ? 0.5 : 0.8, 0, 0);
      if (!reduced) {
        const count = opts?.particleCount ?? (fast ? 38 : 66);
        this.spawnGoldLeafBurst(
          count,
          0,
          0,
          [0xf7d77e, 0xe8fffb, 0x7ef3e5, 0xfff3c8],
          4.6,
          5.3,
        );
        this.triggerCameraPunch(0.34, reduced);
      }
      return;
    }

    // Pon / Chi / Kan: brisk golden ring + light foil spark
    this.triggerImpactRing(0xd9b25a, 5.2, fast ? 0.34 : 0.46, 0, 0);
    this.triggerFeltGlow(0xd9b25a, reduced ? 0.1 : 0.2, fast ? 0.28 : 0.4, 0, 0);
    if (!reduced) {
      this.spawnGoldLeafBurst(
        fast ? 12 : 20,
        seatOrigin.x * 0.4,
        seatOrigin.z * 0.4,
        [0xf5d47a, 0xfff0c2],
        2.8,
        3.2,
      );
    }
  }

  /**
   * Synchronously resets all active 3D VFX, particle pools, camera recoil, and tweens.
   */
  public resetAllVfx(): void {
    this.cancelAnimations();
    this.impactRingAge = 99;
    this.impactRingOuterAge = 99;
    this.feltGlowAge = 99;
    this.riichiTrailAge = 99;
    this.camPunchAge = 99;
    this.camPunchDur = 0;
    this.camPunchStrength = 0;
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
    if (this.leafMesh) {
      this.leafMesh.visible = false;
      _vfxDummy.position.set(0, -10, 0);
      _vfxDummy.scale.setScalar(0);
      _vfxDummy.updateMatrix();
      for (let i = 0; i < VFX_PARTICLE_POOL_SIZE; i++) {
        this.leafAge[i] = 99;
        this.leafMesh.setMatrixAt(i, _vfxDummy.matrix);
      }
      this.leafMesh.instanceMatrix.needsUpdate = true;
    }
    if (this.camera) {
      this.camera.position.copy(this.camPosCurrent);
      this.camera.lookAt(this.camLookCurrent);
    }
  }

  private bindPointerEvents(): void {
    const dom = this.renderer.domElement;

    const updateNdcFromEvent = (ev: PointerEvent) => {
      const rect = dom.getBoundingClientRect();
      _ndc.x = ((ev.clientX - rect.left) / Math.max(rect.width, 1)) * 2 - 1;
      _ndc.y = -((ev.clientY - rect.top) / Math.max(rect.height, 1)) * 2 + 1;
      this.pointerParallaxX = THREE.MathUtils.clamp(_ndc.x, -1, 1);
    };

    const pickSlotIndex = (): number => {
      if (this.mode !== 'playing' || this.isCameraPunchActive()) return -1;
      const activeBoxes: THREE.Object3D[] = [];
      for (let i = 0; i < this.humanSlots.length; i++) {
        if (this.humanSlots[i].visible && this.humanSlots[i].tile) {
          activeBoxes.push(this.humanSlots[i].hitbox);
        }
      }
      if (activeBoxes.length === 0) return -1;
      this.raycaster.setFromCamera(_ndc, this.camera);
      const hits = this.raycaster.intersectObjects(activeBoxes, false);
      if (hits.length === 0) return -1;
      return hits[0].object.userData.slotIndex as number;
    };

    const pickTableTileId = (): number => {
      if (this.mode !== 'playing' || this.highlightableTableMeshes.length === 0) return -1;
      this.raycaster.setFromCamera(_ndc, this.camera);
      const hits = this.raycaster.intersectObjects(this.highlightableTableMeshes, false);
      if (hits.length === 0) return -1;
      const tid = hits[0].object.userData.tableTileId;
      return typeof tid === 'number' ? tid : -1;
    };

    const onPointerMove = (ev: PointerEvent) => {
      if (this.disposed || !this.enabled) return;
      updateNdcFromEvent(ev);
      const now = performance.now();
      if (now - this.lastRaycastMs < 24) return;
      this.lastRaycastMs = now;

      const idx = pickSlotIndex();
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

      const tableTid = pickTableTileId();
      if (tableTid !== this.hoveredTableTileId) {
        this.hoveredTableTileId = tableTid;
        this.setHighlightTileId(tableTid);
        this.callbacks.onHoverTableTile?.(tableTid >= 0 ? tableTid : null);
      } else if (leftHand && tableTid === -1) {
        this.setHighlightTileId(-1);
      }
    };

    const onPointerLeave = () => {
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
      updateNdcFromEvent(ev);
      const idx = pickSlotIndex();
      if (idx < 0) return;
      const slot = this.humanSlots[idx];
      if (!slot || !slot.visible || !slot.tile || !slot.isAllowed) return;

      this.callbacks.onClickTile?.(slot.tile, {
        x: slot.parts.group.position.x,
        y: slot.parts.group.position.y,
        z: slot.parts.group.position.z,
      });
    };

    dom.addEventListener('pointermove', onPointerMove);
    dom.addEventListener('pointerleave', onPointerLeave);
    dom.addEventListener('pointerdown', onPointerDown);
  }

  public setMode(mode: 'title' | 'playing'): void {
    this.mode = mode;
    if (mode === 'playing') {
      this.hoveredSlotIdx = -1;
      this.hoveredTableTileId = -1;
    }
  }

  public setCameraPreset(preset: CameraPreset): void {
    this.cameraPreset = preset;
  }

  public getCameraPreset(): CameraPreset {
    return this.cameraPreset;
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
        slot.parts.faceMesh.material = this.lib.faceMats[key];
      } else if (slot.isRecommended) {
        slot.parts.ivoryMesh.material = this.lib.ivoryBodyRecommendMat;
        slot.parts.jadeMesh.material = this.lib.jadeBackCapMat;
        slot.parts.faceMesh.material = this.lib.faceMats[key];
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
    this.renderer.render(this.scene, this.camera);
  }

  private allocTableTile(
    tile: Tile | null,
    faceUp: boolean,
    highlightable: boolean,
  ): TableTileParts | null {
    if (this.poolCursor >= this.pool.length) return null;
    const tp = this.pool[this.poolCursor++];
    tp.group.visible = true;
    tp.group.scale.set(1, 1, 1);
    tp.group.rotation.order = 'YXZ';
    tp.group.rotation.set(0, 0, 0);
    tp.shadowMesh.visible = false;

    if (faceUp && tile) {
      const key = tile.id + (tile.isRed ? 'r' : '');
      const isHi = highlightable && this.highlightTileId === tile.id;
      tp.ivoryMesh.material = isHi ? this.lib.ivoryBodyHighlightMat : this.lib.ivoryBodyMat;
      tp.faceMesh.material = isHi ? this.lib.faceMatsHighlight[key] : this.lib.faceMats[key];
      tp.faceMesh.visible = true;
      if (highlightable) {
        tp.ivoryMesh.userData.tableTileId = tile.id;
        this.highlightableTableMeshes.push(tp.ivoryMesh);
      } else {
        tp.ivoryMesh.userData.tableTileId = -1;
      }
    } else {
      tp.ivoryMesh.material = this.lib.ivoryBodyMat;
      tp.ivoryMesh.userData.tableTileId = -1;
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
    this.highlightTileId = tileId;
    if (!this.enabled) return;
    for (let i = 0; i < this.poolCursor; i++) {
      const tp = this.pool[i];
      if (!tp.faceUp || !tp.highlightable || tp.tileId < 0) continue;
      const key = tp.tileId + (tp.isRed ? 'r' : '');
      const isHi = tp.tileId === this.highlightTileId;
      tp.ivoryMesh.material = isHi ? this.lib.ivoryBodyHighlightMat : this.lib.ivoryBodyMat;
      tp.faceMesh.material = isHi ? this.lib.faceMatsHighlight[key] : this.lib.faceMats[key];
    }
    this.refreshHumanSlotFlags();
  }

  public getRiverSlotTransform(
    seat: number,
    discards: Array<{ isRiichiDeclare: boolean }>,
    targetIdx: number,
    isTargetSideways: boolean,
  ): { x: number; y: number; z: number; rotY: number } {
    const row = targetIdx < 6 ? 0 : targetIdx < 12 ? 1 : 2;
    const rowStart = row === 0 ? 0 : row === 1 ? 6 : 12;
    const gap = 0.045;
    const startX = -2.25;
    const baseZ = 2.65 + row * (TH + 0.065);

    let cursorX = startX;
    for (let i = rowStart; i < targetIdx; i++) {
      const rec = discards[i];
      const w = rec && rec.isRiichiDeclare ? TH : TW;
      cursorX += w + gap;
    }

    const curW = isTargetSideways ? TH : TW;
    const lx = cursorX + curW * 0.5;
    const lz = baseZ + (isTargetSideways ? (TH - TW) * 0.5 : 0);
    const wp = seatLocalToWorld(seat, lx, lz);
    return {
      x: wp.x,
      y: TD * 0.5 + 0.018,
      z: wp.z,
      rotY: wp.rotY + (isTargetSideways ? Math.PI / 2 : 0),
    };
  }

  public syncState(st: GameState, extra?: RenderExtra): void {
    if (!this.enabled || !st) return;
    this.lastState = st;
    if (extra && extra.event === 'round_start') {
      this.openAllHands = false;
      this.hoveredSlotIdx = -1;
      this.hoveredTableTileId = -1;
    } else if (extra && extra.event === 'round_end') {
      this.openAllHands = true;
    }

    for (let i = 0; i < this.poolCursor; i++) {
      this.pool[i].group.visible = false;
      this.pool[i].shadowMesh.visible = false;
    }
    this.poolCursor = 0;
    this.highlightableTableMeshes.length = 0;
    this.latestMarker.visible = false;

    updateCenterHubCanvas(this.hubCanvas, st);
    this.hubTexture.needsUpdate = true;

    // 1. Riichi sticks + subtle persistent Riichi table aura
    let anyRiichi = false;
    for (let rs = 0; rs < 4; rs++) {
      const isR = !!st.players[rs].isRiichi;
      this.riichiSticks[rs].visible = isR;
      if (isR) anyRiichi = true;
    }
    this.anySeatRiichi = anyRiichi;
    if (this.riichiAuraMesh && !anyRiichi) {
      this.riichiAuraMesh.visible = false;
      this.riichiAuraMat.opacity = 0;
    }

    // 2. 2-tier Sculpted Rounded Walls (136 deterministic slots)
    const wallStep = TW * 0.87;
    const wallStartX = -((17 - 1) * wallStep) * 0.5;
    const wallDistBySide = [6.35, 6.22, 6.08, 6.22];
    const wallYOffsetBySide = [-0.06, 0, 0, 0];

    for (let wi = st.drawCursor; wi < st.drawLimit; wi++) {
      const sl = mapWallIndexToSlot(st.dealer, wi);
      const tp = this.allocTableTile(null, false, false);
      if (!tp) break;
      tp.group.scale.set(0.85, WALL_SCALE_Y, 0.85);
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

    const visibleDoraCount = 1 + st.kanCount;
    const deadWallGlobalMap = [
      134, 135, 132, 133,
      130, 128, 126, 124, 122,
      131, 129, 127, 125, 123,
    ];
    for (let di = 0; di < 14; di++) {
      if (di < st.kanCount) continue;
      const dSlot = mapWallIndexToSlot(st.dealer, deadWallGlobalMap[di]);
      const isRevealedDora = di >= 4 && di < 4 + visibleDoraCount;
      const dTile = isRevealedDora ? st.deadWall[di] : null;
      const tp = this.allocTableTile(dTile, isRevealedDora, isRevealedDora);
      if (!tp) break;
      tp.group.scale.set(0.85, WALL_SCALE_Y, 0.85);
      const dlx = wallStartX + dSlot.stackIdx * wallStep;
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

    // 3. Rivers, Melds, CPU Standing Hands (all using rounded beveled tiles + grounded shadows!)
    for (let s = 0; s < 4; s++) {
      const p = st.players[s];
      for (let r = 0; r < p.discards.length; r++) {
        const rec = p.discards[r];
        if (rec.calledBy !== null) continue;
        if (this.hiddenRiverKey === `${s}:${r}`) continue;
        const tr = this.getRiverSlotTransform(s, p.discards, r, rec.isRiichiDeclare);
        const tp = this.allocTableTile(rec.tile, true, true);
        if (!tp) break;
        tp.group.position.set(tr.x, tr.y, tr.z);
        tp.group.rotation.set(0, tr.rotY, 0);
        this.placeTileShadow(tp, tr.x, tr.z, tr.rotY, 1.0, 1.0);

        if (
          st.lastDiscard &&
          !st.lastDiscard.isKakan &&
          st.lastDiscard.seat === s &&
          st.lastDiscard.index === r
        ) {
          this.latestMarker.position.set(tr.x, 0.84, tr.z);
          this.latestMarker.visible = true;
        }
      }

      this.renderSeatMelds(s, p.melds);

      if (s !== 0) {
        this.renderCpuHand(s, p);
      }
    }

    // 4. Player's OWN 3D Sculpted Hand (seat 0)
    this.syncHumanHandSlots(st.players[0], extra?.event === 'round_start');

    if (!this.hasRenderedOnce) {
      this.hasRenderedOnce = true;
      this.renderer.render(this.scene, this.camera);
    }
  }

  private syncHumanHandSlots(human: Player, isRoundStart = false): void {
    const { standing: standingTiles, drawn: drawnTile } = splitPlayerHand(human);

    const ordered: Array<{ tile: Tile; isDrawn: boolean }> = standingTiles.map((t) => ({
      tile: t,
      isDrawn: false,
    }));
    if (drawnTile) ordered.push({ tile: drawnTile, isDrawn: true });

    const count = ordered.length;
    const step = TW * HAND_SCALE + 0.045;
    const tsumoGap = drawnTile ? 0.36 : 0;
    const totalW = Math.max(0, (count - 1) * step + tsumoGap);
    const meldShiftX = human.melds.length > 0 ? -Math.min(human.melds.length * 0.75, 2.1) : 0;
    const startX = -totalW * 0.5 + meldShiftX;

    let playHumanDrawCue = false;

    for (let i = 0; i < this.humanSlots.length; i++) {
      const slot = this.humanSlots[i];
      if (i >= count) {
        slot.visible = false;
        slot.tile = null;
        slot.parts.group.visible = false;
        slot.hitbox.visible = false;
        slot.shadow.visible = false;
        continue;
      }

      const item = ordered[i];
      const prevUid = slot.tile ? slot.tile.uid : -1;
      const isNewTile = prevUid !== item.tile.uid;
      const bx = startX + i * step + (item.isDrawn ? tsumoGap : 0);

      slot.tile = item.tile;
      slot.isDrawn = item.isDrawn;
      slot.baseX = bx;
      slot.baseY = HAND_BASE_Y;
      slot.baseZ = HAND_BASE_Z;
      slot.visible = true;

      slot.parts.group.visible = true;
      slot.hitbox.visible = true;
      slot.shadow.visible = true;

      slot.hitbox.position.set(bx, HAND_BASE_Y + 0.05, HAND_BASE_Z);
      slot.shadow.position.set(bx + 0.03, 0.122, HAND_BASE_Z + 0.08);

      if (isRoundStart && this.mode === 'playing') {
        slot.curY = HAND_BASE_Y - 0.34 - i * 0.032;
        slot.curZ = HAND_BASE_Z + 0.18;
        slot.curRotX = HAND_BASE_ROT_X + 0.32;
      } else if (isNewTile && item.isDrawn) {
        slot.curY = HAND_BASE_Y + 0.52;
        slot.curZ = HAND_BASE_Z - 0.12;
        slot.curRotX = HAND_BASE_ROT_X - 0.14;
        if (this.mode === 'playing') playHumanDrawCue = true;
      } else if (isNewTile) {
        slot.curY = HAND_BASE_Y;
        slot.curZ = HAND_BASE_Z;
        slot.curRotX = HAND_BASE_ROT_X;
      }

      slot.parts.group.position.set(bx, slot.curY, slot.curZ);
      slot.parts.group.rotation.set(slot.curRotX, 0, 0);
    }

    if (playHumanDrawCue) {
      audio.playDraw();
    }

    this.refreshHumanSlotFlags();
  }

  private renderSeatMelds(seat: number, melds: Meld[]): void {
    if (!melds || melds.length === 0) return;
    let cursorX = seat === 0 ? 7.6 : 7.0;
    const laneZ = seat === 0 ? 6.95 : 7.35;
    const gap = 0.035;

    for (let m = 0; m < melds.length; m++) {
      const ml = melds[m];
      const rel = (ml.from - seat + 4) % 4;
      let sidewaysIdx = rel === 3 ? 0 : rel === 2 ? 1 : ml.tiles.length - 1;
      if (ml.type === 'ankan') sidewaysIdx = -1;

      const tilesToDraw = ml.tiles;
      for (let ti = tilesToDraw.length - 1; ti >= 0; ti--) {
        if (ml.type === 'kakan' && ti === tilesToDraw.length - 1) continue;
        const isSide = ti === sidewaysIdx;
        const faceUp = !(ml.type === 'ankan' && (ti === 0 || ti === 3));
        const w = isSide ? TH : TW;
        cursorX -= w * 0.5;

        const wp = seatLocalToWorld(seat, cursorX, laneZ + (isSide ? (TH - TW) * 0.5 : 0));
        const tp = this.allocTableTile(tilesToDraw[ti], faceUp, faceUp);
        if (tp) {
          const rY = wp.rotY + (isSide ? Math.PI / 2 : 0);
          tp.group.position.set(wp.x, TD * 0.5 + 0.018, wp.z);
          tp.group.rotation.set(0, rY, faceUp ? 0 : Math.PI);
          this.placeTileShadow(tp, wp.x, wp.z, rY, 1.0, 1.0);
        }

        if (ml.type === 'kakan' && isSide) {
          const kTile = tilesToDraw[tilesToDraw.length - 1];
          const kwp = seatLocalToWorld(
            seat,
            cursorX,
            laneZ + (TH - TW) * 0.5 - TW - 0.025,
          );
          const ktp = this.allocTableTile(kTile, true, true);
          if (ktp) {
            const krY = kwp.rotY + Math.PI / 2;
            ktp.group.position.set(kwp.x, TD * 0.5 + 0.018, kwp.z);
            ktp.group.rotation.set(0, krY, 0);
            this.placeTileShadow(ktp, kwp.x, kwp.z, krY, 1.0, 1.0);
          }
        }

        cursorX -= w * 0.5 + gap;
      }
      cursorX -= 0.18;
    }
  }

  private renderCpuHand(seat: number, player: Player): void {
    const count = player.hand.length;
    if (count === 0) return;
    const step = TW + 0.035;
    const startX = -((count - 1) * step) * 0.5 - 0.6;
    const zDist = 7.42;

    for (let i = 0; i < count; i++) {
      const t = player.hand[i];
      const isDrawn = !!(player.drawnTile && player.drawnTile.uid === t.uid);
      const lx = startX + i * step + (isDrawn ? 0.26 : 0);
      const wp = seatLocalToWorld(seat, lx, zDist);
      const tp = this.allocTableTile(t, this.openAllHands, this.openAllHands);
      if (!tp) break;

      if (this.openAllHands) {
        tp.group.position.set(wp.x, TD * 0.5 + 0.018, wp.z);
        tp.group.rotation.set(0, wp.rotY, 0);
        this.placeTileShadow(tp, wp.x, wp.z, wp.rotY, 1.0, 1.0);
      } else {
        tp.group.position.set(wp.x, TH * 0.5 + 0.018, wp.z);
        tp.group.rotation.order = 'YXZ';
        tp.group.rotation.set(Math.PI / 2, wp.rotY, 0);
        this.placeTileShadow(tp, wp.x, wp.z, wp.rotY, 0.96, 0.68);
      }
    }
  }

  public cancelAnimations(): void {
    for (let i = 0; i < this.activeTweens.length; i++) {
      this.activeTweens[i].cancelled = true;
      this.activeTweens[i].resolve();
    }
    this.activeTweens = [];
    this.hiddenRiverKey = null;
    if (this.proxyParts) this.proxyParts.group.visible = false;
  }

  public animateEvent(event: VisualEvent, signal: AbortSignal | null): Promise<void> {
    if (!this.enabled || !event) return Promise.resolve();
    if (signal && signal.aborted) return Promise.resolve();
    const reduced = detectReducedMotion();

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
    return new Promise((resolve) => {
      const tween: ActiveTween = { cancelled: false, resolve };
      this.activeTweens.push(tween);
      const timer = window.setTimeout(() => {
        if (!tween.cancelled) {
          tween.cancelled = true;
          resolve();
        }
      }, ms);
      if (signal) {
        signal.addEventListener(
          'abort',
          () => {
            window.clearTimeout(timer);
            if (!tween.cancelled) {
              tween.cancelled = true;
              resolve();
            }
          },
          { once: true },
        );
      }
    });
  }

  private animateRiichiStick(seat: number, signal: AbortSignal | null): Promise<void> {
    const stick = this.riichiSticks[seat];
    if (!stick) return Promise.resolve();
    stick.visible = true;
    const target = seatLocalToWorld(seat, 0, 2.12);
    const start = seatLocalToWorld(seat, 0, 4.4);
    const dur = 220;

    return new Promise((resolve) => {
      const tween: ActiveTween = { cancelled: false, resolve };
      this.activeTweens.push(tween);
      const t0 = performance.now();
      const step = (now: number) => {
        if (tween.cancelled || (signal && signal.aborted)) {
          stick.position.set(target.x, 0.055, target.z);
          resolve();
          return;
        }
        const u = Math.min((now - t0) / dur, 1);
        const e = 1 - Math.pow(1 - u, 3);
        stick.position.set(
          start.x + (target.x - start.x) * e,
          0.055 + Math.sin(u * Math.PI) * 0.28,
          start.z + (target.z - start.z) * e,
        );
        if (u < 1) {
          window.requestAnimationFrame(step);
        } else {
          tween.cancelled = true;
          resolve();
        }
      };
      window.requestAnimationFrame(step);
    });
  }

  private animateDiscard(
    event: Extract<VisualEvent, { type: 'discard' }>,
    signal: AbortSignal | null,
  ): Promise<void> {
    const st = this.lastState;
    if (!st) return Promise.resolve();

    const { seat, tile, discardIndex, isRiichiDeclare, sourceWorldPos } = event;
    const target = this.getRiverSlotTransform(
      seat,
      st.players[seat].discards,
      discardIndex,
      isRiichiDeclare,
    );

    const startX =
      sourceWorldPos?.x ?? (seat === 0 ? 0 : seatLocalToWorld(seat, 0, 7.2).x);
    const startY = sourceWorldPos?.y ?? (seat === 0 ? HAND_BASE_Y + 0.3 : 1.0);
    const startZ =
      sourceWorldPos?.z ?? (seat === 0 ? HAND_BASE_Z : seatLocalToWorld(seat, 0, 7.2).z);
    const startRotX = seat === 0 ? HAND_BASE_ROT_X : 0.4;
    const startScale = seat === 0 ? HAND_SCALE : 1.0;

    const key = tile.id + (tile.isRed ? 'r' : '');
    this.proxyParts.ivoryMesh.material = this.lib.ivoryBodyMat;
    this.proxyParts.jadeMesh.material = this.lib.jadeBackCapMat;
    this.proxyParts.faceMesh.material = this.lib.faceMats[key];
    this.proxyParts.group.visible = true;
    this.hiddenRiverKey = `${seat}:${discardIndex}`;

    const dur = this.tempo === 'fast' ? 128 : 186;
    return new Promise((resolve) => {
      const tween: ActiveTween = { cancelled: false, resolve };
      this.activeTweens.push(tween);
      const t0 = performance.now();

      const step = (now: number) => {
        if (tween.cancelled || (signal && signal.aborted)) {
          this.proxyParts.group.visible = false;
          this.hiddenRiverKey = null;
          resolve();
          return;
        }
        const u = Math.min((now - t0) / dur, 1);
        const e = 1 - Math.pow(1 - u, 3);
        const x = startX + (target.x - startX) * e;
        const z = startZ + (target.z - startZ) * e;
        const arc = Math.sin(u * Math.PI) * 1.15;
        const y = startY + (target.y - startY) * e + arc;
        const rotX = startRotX * (1 - e);
        const sc = startScale + (1.0 - startScale) * e;

        this.proxyParts.group.position.set(x, y, z);
        this.proxyParts.group.rotation.set(rotX, target.rotY * e, 0);
        this.proxyParts.group.scale.setScalar(sc);

        if (u < 1) {
          window.requestAnimationFrame(step);
        } else {
          this.proxyParts.group.visible = false;
          this.hiddenRiverKey = null;
          audio.playDiscard();
          tween.cancelled = true;
          resolve();
        }
      };
      window.requestAnimationFrame(step);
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
      const dt = Math.min(Math.max((now - this.lastTickTime) * 0.001, 0.001), 0.05);
      this.lastTickTime = now;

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
    if (this.mode === 'title') {
      this.titleAngle += dt * 0.22;
    }

    const { pos, look } = this.getTargetCameraVectors(this.camera.aspect);
    const camLambda = 7.5;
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
        // Strict restoration to base camera pose with zero accumulated drift
        this.camPunchDur = 0;
        this.camPunchStrength = 0;
        this.camera.position.copy(this.camPosCurrent);
        this.camera.lookAt(this.camLookCurrent);
      } else {
        const decay = (1 - u) * (1 - u);
        const zoomBell = Math.sin(u * Math.PI) * this.camPunchStrength * 1.1;
        const shakeX = Math.sin(u * Math.PI * 7.5) * this.camPunchStrength * 0.24 * decay;
        const shakeY = Math.cos(u * Math.PI * 6.0) * this.camPunchStrength * 0.16 * decay;
        _vfxDir.subVectors(this.camLookCurrent, this.camPosCurrent).normalize();
        this.camera.position.addScaledVector(_vfxDir, zoomBell);
        this.camera.position.x += shakeX;
        this.camera.position.y += shakeY;
        this.camera.lookAt(this.camLookCurrent);
      }
    } else {
      this.camera.lookAt(this.camLookCurrent);
    }

    if (this.latestMarker.visible) {
      this.latestMarker.position.y = 0.84 + Math.sin(now * 0.006) * 0.08;
      this.latestMarker.rotation.y = now * 0.0025;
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
        this.impactRingMat.opacity = (1 - u) * 0.62;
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
        this.impactRingOuterMat.opacity = (1 - u) * 0.42;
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
        this.feltGlowMesh.scale.setScalar(0.85 + u * 0.55);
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
        this.riichiTrailMat.opacity = env * 0.68;
      }
    }

    // Subtle persistent Riichi table aura around center compass
    if (this.riichiAuraMesh) {
      if (this.anySeatRiichi && this.mode === 'playing') {
        this.riichiAuraMesh.visible = true;
        const pulse = 0.5 + 0.5 * Math.sin(now * 0.0036);
        this.riichiAuraMat.opacity = 0.13 + pulse * 0.11;
      } else if (this.riichiAuraMesh.visible) {
        this.riichiAuraMesh.visible = false;
        this.riichiAuraMat.opacity = 0;
      }
    }

    // Gold-leaf InstancedMesh particles (zero per-frame allocations)
    if (this.leafMesh && this.leafMesh.visible && this.activeLeafCount > 0) {
      let alive = 0;
      for (let i = 0; i < VFX_PARTICLE_POOL_SIZE; i++) {
        const age = this.leafAge[i];
        const life = this.leafLife[i];
        if (age >= life) {
          _vfxDummy.position.set(0, -10, 0);
          _vfxDummy.scale.setScalar(0);
          _vfxDummy.updateMatrix();
          this.leafMesh.setMatrixAt(i, _vfxDummy.matrix);
          continue;
        }
        const nextAge = age + dt;
        this.leafAge[i] = nextAge;
        const u = Math.min(nextAge / life, 1);
        if (u >= 1) {
          _vfxDummy.position.set(0, -10, 0);
          _vfxDummy.scale.setScalar(0);
          _vfxDummy.updateMatrix();
          this.leafMesh.setMatrixAt(i, _vfxDummy.matrix);
          continue;
        }
        alive++;
        const i3 = i * 3;
        // Flutter drag + gentle upward lift tapering into graceful drift
        const drag = Math.exp(-2.1 * dt);
        this.leafVel[i3] *= drag;
        this.leafVel[i3 + 2] *= drag;
        this.leafVel[i3 + 1] = this.leafVel[i3 + 1] * drag - 2.6 * dt;

        this.leafPos[i3] += this.leafVel[i3] * dt;
        this.leafPos[i3 + 1] = Math.max(0.05, this.leafPos[i3 + 1] + this.leafVel[i3 + 1] * dt);
        this.leafPos[i3 + 2] += this.leafVel[i3 + 2] * dt;

        this.leafRot[i3] += this.leafSpin[i3] * dt;
        this.leafRot[i3 + 1] += this.leafSpin[i3 + 1] * dt;
        this.leafRot[i3 + 2] += this.leafSpin[i3 + 2] * dt;

        const fadeScale = (u < 0.14 ? u / 0.14 : 1 - Math.pow((u - 0.14) / 0.86, 2)) * this.leafScale[i];
        _vfxDummy.position.set(this.leafPos[i3], this.leafPos[i3 + 1], this.leafPos[i3 + 2]);
        _vfxDummy.rotation.set(this.leafRot[i3], this.leafRot[i3 + 1], this.leafRot[i3 + 2]);
        _vfxDummy.scale.setScalar(Math.max(0.001, fadeScale));
        _vfxDummy.updateMatrix();
        this.leafMesh.setMatrixAt(i, _vfxDummy.matrix);
      }
      this.leafMesh.instanceMatrix.needsUpdate = true;
      if (alive === 0) {
        this.activeLeafCount = 0;
        this.leafMesh.visible = false;
      }
    }

    // Smoothly damp each 3D tile in the player's own hand + linked contact shadow softness
    const handLambda = 16;
    const focusedIdx = this.interaction.focusedIndex;
    for (let i = 0; i < this.humanSlots.length; i++) {
      const slot = this.humanSlots[i];
      if (!slot.visible) continue;

      const isHovered = this.mode === 'playing' && (i === this.hoveredSlotIdx || i === focusedIdx);
      let targetY = slot.baseY;
      let targetZ = slot.baseZ;
      let targetRotX = HAND_BASE_ROT_X;

      if (slot.isSelected) {
        targetY += 0.42;
        targetZ -= 0.18;
        targetRotX = HAND_BASE_ROT_X - 0.14;
      } else if (isHovered && slot.isAllowed) {
        targetY += 0.34;
        targetZ -= 0.14;
        targetRotX = HAND_BASE_ROT_X - 0.12;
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

      slot.curY = THREE.MathUtils.damp(slot.curY, targetY, handLambda, dt);
      slot.curZ = THREE.MathUtils.damp(slot.curZ, targetZ, handLambda, dt);
      slot.curRotX = THREE.MathUtils.damp(slot.curRotX, targetRotX, handLambda, dt);

      slot.parts.group.position.set(slot.baseX, slot.curY, slot.curZ);
      slot.parts.group.rotation.set(slot.curRotX, 0, 0);

      const liftRatio = THREE.MathUtils.clamp((slot.curY - slot.baseY) / 0.44, 0, 1);
      slot.shadow.scale.setScalar(HAND_SCALE * (1 + liftRatio * 0.14));
      slot.shadowMat.opacity = 0.68 * (1 - liftRatio * 0.46);
    }
  }

  public dispose(): void {
    this.disposed = true;
    this.enabled = false;
    window.cancelAnimationFrame(this.frameId);
    window.clearTimeout(this.frameId);
    this.cancelAnimations();
    this.resizeObserver?.disconnect();
    this.lib?.dispose();
    this.envTex?.dispose();
    for (const g of this.extraGeos) g.dispose();
    for (const m of this.extraMats) m.dispose();
    for (const t of this.extraTexs) t.dispose();
    this.renderer?.dispose();
  }
}
