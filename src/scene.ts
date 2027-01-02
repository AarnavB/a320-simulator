import * as THREE from "three";
import { Sky } from "three/addons/objects/Sky.js";
import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { RenderPass } from "three/addons/postprocessing/RenderPass.js";
import { AfterimagePass } from "three/addons/postprocessing/AfterimagePass.js";
import { WORLD_AIRPORTS, WORLD_RUNWAYS, type Airport } from "./airports";
import {
  clamp, deterministicNoise, lerp, smoothstep, worldPositionForAirport,
  worldTerrainElevation, worldWaterLevel, WORLD_TILE_METERS
} from "./world-model";
import { generateTerrainChunkData, type TerrainChunkData } from "./terrain-data";
import type { TerrainWorkerResponse } from "./terrain-protocol";
import {
  A320_MAIN_GEAR_STATION_M,
  A320_MAIN_GEAR_TRACK_M,
  A320_MAIN_TIRE_CENTRE_SPACING_M,
  A320_MAIN_TIRE_RADIUS_M,
  A320_NOSE_GEAR_STATION_M,
  A320_NOSE_TIRE_CENTRE_SPACING_M,
  A320_NOSE_TIRE_RADIUS_M,
  A320_WHEEL_CONTACTS,
  toSceneWheelContact
} from "./aircraft-contacts";
import type { FlightControls, FlightState } from "./simulation";
import {
  advanceFanSpoolRpm,
  advanceHighPressureSpoolRpm,
  LEAP1A_FAN_TIP_RADIUS_M
} from "./engine-animation";
import {
  A320_FIN_STATIONS,
  A320_FUSELAGE_STATIONS,
  A320_DOOR_REFERENCE_STATIONS,
  A320_CARGO_DOOR_DIMENSIONS,
  A320_TAILPLANE_STATIONS,
  A320_WING_STATIONS,
  createControlPanelGeometry,
  createFuselageGeometry,
  createFuselagePatchGeometry,
  createFuselagePaneGeometry,
  createAxialNacelleGeometry,
  createTurbofanFanBladeGeometry,
  createLiftingSurfacePanelGeometry,
  createRoundedAccessPanelGeometry,
  createVerticalFinPanelGeometry,
  verticalSurfacePointAtHeight,
  fuselageSurfacePointAt,
  createLiftingSurfaceGeometry,
  createVerticalControlPanelGeometry,
  createVerticalFinGeometry,
  airfoilUpperSurfaceOffset,
  airfoilLowerSurfaceOffset,
  surfacePointAtSpan
} from "./aircraft-geometry";

export type CameraMode = "chase" | "cockpit" | "tower";

type ActionHandler = (action: string) => void;

const sharedWorldGeometries = new Map<string, THREE.BufferGeometry>();
const sharedWorldMaterials = new Map<string, THREE.Material>();
const sharedWorldTextures = new Map<string, THREE.Texture>();

interface ExhaustTrail {
  points: THREE.Points;
  positions: Float32Array;
  sizes: Float32Array;
  alphas: Float32Array;
  seed: number;
}

function sharedGeometry<T extends THREE.BufferGeometry>(key: string, factory: () => T): T {
  let geometry = sharedWorldGeometries.get(key);
  if (!geometry) {
    geometry = factory();
    geometry.userData["sharedAsset"] = true;
    sharedWorldGeometries.set(key, geometry);
  }
  return geometry as T;
}
function sharedMaterial<T extends THREE.Material>(key: string, factory: () => T): T {
  let material = sharedWorldMaterials.get(key);
  if (!material) {
    material = factory();
    material.userData["sharedAsset"] = true;
    sharedWorldMaterials.set(key, material);
  }
  return material as T;
}
function sharedTexture<T extends THREE.Texture>(key: string, factory: () => T): T {
  let texture = sharedWorldTextures.get(key);
  if (!texture) {
    texture = factory();
    texture.userData["sharedAsset"] = true;
    sharedWorldTextures.set(key, texture);
  }
  return texture as T;
}

function disposeObjectTree(root: THREE.Object3D): void {
  const geometries = new Set<THREE.BufferGeometry>();
  const materials = new Set<THREE.Material>();
  const textures = new Set<THREE.Texture>();
  root.traverse(object => {
    const mesh = object as THREE.Mesh;
    if (mesh.geometry && !mesh.geometry.userData["sharedAsset"]) geometries.add(mesh.geometry);
    const list = Array.isArray(mesh.material) ? mesh.material : mesh.material ? [mesh.material] : [];
    for (const material of list) {
      if (material.userData["sharedAsset"]) continue;
      materials.add(material);
      for (const value of Object.values(material) as unknown[]) {
        if (value instanceof THREE.Texture && !value.userData["sharedAsset"]) textures.add(value);
      }
    }
  });
  textures.forEach(texture => texture.dispose());
  materials.forEach(material => material.dispose());
  geometries.forEach(geometry => geometry.dispose());
}

function disposeSharedWorldAssets(): void {
  for (const texture of sharedWorldTextures.values()) texture.dispose();
  for (const material of sharedWorldMaterials.values()) material.dispose();
  for (const geometry of sharedWorldGeometries.values()) geometry.dispose();
  sharedWorldTextures.clear();
  sharedWorldMaterials.clear();
  sharedWorldGeometries.clear();
}

function makeTerrainSkirtGeometry(positions: Float32Array, segments: number, depth: number): THREE.BufferGeometry {
  const stride = segments + 1;
  const perimeter: number[] = [];
  for (let column = 0; column <= segments; column++) perimeter.push(column);
  for (let row = 1; row <= segments; row++) perimeter.push(row * stride + segments);
  for (let column = segments - 1; column >= 0; column--) perimeter.push(segments * stride + column);
  for (let row = segments - 1; row > 0; row--) perimeter.push(row * stride);

  const skirtPositions = new Float32Array(perimeter.length * 2 * 3);
  const indices: number[] = [];
  for (let i = 0; i < perimeter.length; i++) {
    const current = perimeter[i], next = perimeter[(i + 1) % perimeter.length];
    const offset = i * 6;
    for (let axis = 0; axis < 3; axis++) {
      skirtPositions[offset + axis] = positions[current * 3 + axis];
      skirtPositions[offset + 3 + axis] = positions[next * 3 + axis];
    }
    skirtPositions[offset + 1] -= depth;
    skirtPositions[offset + 4] -= depth;
    const a = i * 2, b = a + 1, d = a + 3, lowerA = a + 2;
    indices.push(a, lowerA, b, b, lowerA, d);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(skirtPositions, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

function makeWindowTexture(): THREE.CanvasTexture {
  return sharedTexture("world-window-texture", () => {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 128;
    const context = canvas.getContext("2d")!;
    context.fillStyle = "#172431";
    context.fillRect(0, 0, 128, 128);
    for (let y = 7; y < 124; y += 14) for (let x = 7; x < 124; x += 13) {
      const seed = deterministicNoise(x * 1.13, y * 1.37);
      context.fillStyle = seed > 0.57 ? (seed > 0.82 ? "#d4b47d" : "#88adba") : "#07121c";
      context.fillRect(x, y, 6, 8);
    }
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.magFilter = THREE.LinearFilter;
    texture.minFilter = THREE.LinearMipmapLinearFilter;
    return texture;
  });
}

interface TerrainTileCandidate {
  tileX: number;
  tileZ: number;
  key: string;
  distance: number;
  segments: number;
}

function makeRoadRibbonGeometry(
  lines: Array<{ points: THREE.Vector2[]; width: number }>,
  originX: number,
  originZ: number,
  verticalOffset: number
): THREE.BufferGeometry | null {
  const positions: number[] = [];
  const indices: number[] = [];
  for (const line of lines) {
    if (line.points.length < 2) continue;
    const base = positions.length / 3;
    for (let i = 0; i < line.points.length; i++) {
      const previous = line.points[Math.max(0, i - 1)];
      const next = line.points[Math.min(line.points.length - 1, i + 1)];
      const tangent = new THREE.Vector2(next.x - previous.x, next.y - previous.y).normalize();
      const perpendicular = new THREE.Vector2(-tangent.y, tangent.x);
      const point = line.points[i];
      for (const side of [-1, 1]) {
        const x = point.x + perpendicular.x * line.width * 0.5 * side;
        const z = point.y + perpendicular.y * line.width * 0.5 * side;
        positions.push(x - originX, worldTerrainElevation(x, z) - verticalOffset + 0.85, z - originZ);
      }
      if (i > 0) {
        const a = base + (i - 1) * 2;
        const b = a + 1;
        const c = base + i * 2;
        const d = c + 1;
        indices.push(a, c, b, b, c, d);
      }
    }
  }
  if (indices.length < 3) return null;
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

function makeOceanMaterial(): THREE.MeshPhysicalMaterial {
  const material = new THREE.MeshPhysicalMaterial({
    color: 0x174b62, metalness: 0.18, roughness: 0.16,
    clearcoat: 1, clearcoatRoughness: 0.11,
    envMapIntensity: 1.65
  });
  const oceanUniforms = { uOceanTime: { value: 0 }, uOceanAmplitude: { value: 1 } };
  material.onBeforeCompile = shader => {
    shader.uniforms["uOceanTime"] = oceanUniforms.uOceanTime;
    shader.vertexShader = shader.vertexShader.replace(
      "#include <common>",
      "#include <common>\nuniform float uOceanTime;\nuniform float uOceanAmplitude;"
    );
    shader.vertexShader = shader.vertexShader.replace(
      "#include <begin_vertex>",
      `#include <begin_vertex>
      vec2 oceanWorld = (modelMatrix * vec4(position, 1.0)).xz;
      float waveA = sin(dot(oceanWorld, vec2(0.0041, 0.0022)) + uOceanTime * 0.78) * 0.62;
      float waveB = sin(dot(oceanWorld, vec2(-0.0018, 0.0054)) - uOceanTime * 0.53) * 0.34;
      float waveC = sin(dot(oceanWorld, vec2(0.0091, -0.0068)) + uOceanTime * 1.21) * 0.12;
      transformed.y += (waveA + waveB + waveC) * uOceanAmplitude;`
    );
  };
  material.customProgramCacheKey = () => "a320-ocean-spectrum-v1";
  material.userData["oceanUniforms"] = oceanUniforms;
  return material;
}

function proceduralMaps(): { normal: THREE.CanvasTexture; roughness: THREE.CanvasTexture; ao: THREE.CanvasTexture } {
  const size = 256;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext("2d")!;
  const image = ctx.createImageData(size, size);
  const normal = ctx.createImageData(size, size);
  const ao = ctx.createImageData(size, size);
  const noise = (x: number, y: number) => {
    const n = Math.sin(x * 12.9898 + y * 78.233) * 43758.5453;
    return n - Math.floor(n);
  };
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const i = (y * size + x) * 4;
    const n1 = noise(x, y);
    const n2 = noise(x * 0.25, y * 0.25);
    const n3 = noise(x * 0.06, y * 0.06);
    // Aircraft paint is satin and visually smooth; keep procedural texture
    // variation broad and subtle rather than a high-frequency speckle field.
    image.data[i] = 208 + n1 * 14;
    image.data[i + 1] = 208 + n2 * 12;
    image.data[i + 2] = 208 + n3 * 10;
    image.data[i + 3] = 255;
    normal.data[i] = 128 + (noise(x + 1, y) - noise(x - 1, y)) * 8;
    normal.data[i + 1] = 128 + (noise(x, y + 1) - noise(x, y - 1)) * 8;
    normal.data[i + 2] = 245;
    normal.data[i + 3] = 255;
    const shade = 226 + n1 * 18 - n3 * 8;
    ao.data[i] = ao.data[i + 1] = ao.data[i + 2] = shade;
    ao.data[i + 3] = 255;
  }
  ctx.putImageData(image, 0, 0);
  const rough = new THREE.CanvasTexture(canvas);
  const normalCanvas = document.createElement("canvas");
  normalCanvas.width = normalCanvas.height = size;
  normalCanvas.getContext("2d")!.putImageData(normal, 0, 0);
  const aoCanvas = document.createElement("canvas");
  aoCanvas.width = aoCanvas.height = size;
  aoCanvas.getContext("2d")!.putImageData(ao, 0, 0);
  return {
    roughness: rough,
    normal: new THREE.CanvasTexture(normalCanvas),
    ao: new THREE.CanvasTexture(aoCanvas)
  };
}

function surfaceGeometry(geometry: THREE.BufferGeometry): THREE.BufferGeometry {
  const uv = geometry.getAttribute("uv");
  if (uv && !geometry.getAttribute("uv2")) geometry.setAttribute("uv2", new THREE.BufferAttribute(new Float32Array(uv.array), 2));
  return geometry;
}

function makePbrSurfaceMaps(seed = 1): {
  map: THREE.CanvasTexture;
  roughness: THREE.CanvasTexture;
  normal: THREE.CanvasTexture;
} {
  const size = 256;
  const canvases = [document.createElement("canvas"), document.createElement("canvas"), document.createElement("canvas")];
  for (const canvas of canvases) canvas.width = canvas.height = size;
  const contexts = canvases.map(canvas => canvas.getContext("2d")!);
  const images = contexts.map(context => context.createImageData(size, size));
  const noise = (x: number, y: number): number => {
    const value = Math.sin((x + seed) * 127.1 + (y - seed) * 311.7) * 43758.5453123;
    return value - Math.floor(value);
  };
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const i = (y * size + x) * 4;
    const grain = noise(x, y);
    const broad = noise(Math.floor(x / 8), Math.floor(y / 8));
    const aggregate = noise(Math.floor(x / 24), Math.floor(y / 24));
    const seam = Math.pow(Math.max(0, Math.sin((x + noise(y, seed) * 5) * 0.22)), 22) * 10;
    const shade = 104 + (grain - 0.5) * 22 + (broad - 0.5) * 16 + (aggregate - 0.5) * 12 - seam;
    images[0].data[i] = shade * 0.94;
    images[0].data[i + 1] = shade * 0.99;
    images[0].data[i + 2] = shade * 1.04;
    images[0].data[i + 3] = 255;
    const rough = 202 + grain * 45 - broad * 10;
    images[1].data[i] = images[1].data[i + 1] = images[1].data[i + 2] = rough;
    images[1].data[i + 3] = 255;
    images[2].data[i] = 128 + (noise(x + 1, y) - noise(x - 1, y)) * 58;
    images[2].data[i + 1] = 128 + (noise(x, y + 1) - noise(x, y - 1)) * 58;
    images[2].data[i + 2] = 244;
    images[2].data[i + 3] = 255;
  }
  images.forEach((image, i) => contexts[i].putImageData(image, 0, 0));
  const [map, roughness, normal] = canvases.map(canvas => new THREE.CanvasTexture(canvas));
  map.colorSpace = THREE.SRGBColorSpace;
  for (const texture of [map, roughness, normal]) {
    texture.wrapS = THREE.RepeatWrapping;
    texture.wrapT = THREE.RepeatWrapping;
    texture.anisotropy = 4;
  }
  return { map, roughness, normal };
}


function createWingPanelHingeSeamGeometry(
  stations: readonly import("./aircraft-geometry").LiftingSurfaceStation[],
  side: -1 | 1,
  spanStart: number,
  spanEnd: number,
  chordFraction: number,
  thicknessRatio = 0.115,
  surfaceOffset = 0.012
): THREE.BufferGeometry {
  const points: THREE.Vector3[] = [];
  const samples = 32;
  for (let sample = 0; sample <= samples; sample++) {
    const span = THREE.MathUtils.lerp(spanStart, spanEnd, sample / samples);
    const section = surfacePointAtSpan(stations, span);
    points.push(new THREE.Vector3(
      side * span,
      section.baseY + airfoilUpperSurfaceOffset(chordFraction, section.chord, thicknessRatio) + surfaceOffset,
      section.leadingZ + section.chord * chordFraction
    ));
  }
  return new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points), 64, 0.0065, 6, false);
}

function addRotorBladeRow(
  group: THREE.Group,
  geometry: THREE.BufferGeometry,
  material: THREE.Material,
  bladeCount: number,
  axialOffset: number,
  phaseOffset = 0
): THREE.InstancedMesh {
  const row = new THREE.InstancedMesh(geometry, material, bladeCount);
  const bladePose = new THREE.Object3D();
  for (let blade = 0; blade < bladeCount; blade++) {
    bladePose.position.set(0, 0, 0);
    bladePose.rotation.set(0, 0, blade / bladeCount * Math.PI * 2 + phaseOffset);
    bladePose.updateMatrix();
    row.setMatrixAt(blade, bladePose.matrix);
  }
  row.position.z = axialOffset;
  row.castShadow = true;
  row.receiveShadow = true;
  row.instanceMatrix.needsUpdate = true;
  group.add(row);
  return row;
}

export class A320Scene {
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(56, 1, 0.1, 52000);
  readonly renderer: THREE.WebGLRenderer;
  private composer?: EffectComposer;
  private motionBlurPass?: AfterimagePass;
  private readonly highQuality: boolean;
  private readonly lowPowerDevice: boolean;
  private readonly visualQaMode: boolean;
  private visibleTileLimit: number;
  private readonly baseVisibleTileLimit: number;
  private readonly maxPixelRatio: number;
  private currentPixelRatio = 1;
  private averageFrameMs = 16.7;
  private lastFrameTimestamp = 0;
  private lastQualityUpdateMs = 0;
  private lastShadowRefreshMs = 0;
  private lastTileCommitMs = 0;
  private lastTrafficUpdateMs = 0;
  private readonly terrainWorker: Worker | null;
  private terrainWorkerFailed = false;
  private terrainWorkerBusy = false;
  private nextTerrainJobId = 1;
  private readonly terrainJobs = new Map<number, TerrainTileCandidate>();
  private pendingTerrainTiles: TerrainTileCandidate[] = [];
  private readonly completedTerrainTiles: Array<{ candidate: TerrainTileCandidate; data: TerrainChunkData }> = [];
  private readonly desiredTerrainTiles = new Set<string>();
  private readonly desiredTerrainLevels = new Map<string, number>();
  private readonly hemisphereLight: THREE.HemisphereLight;
  private readonly sunLight: THREE.DirectionalLight;
  private readonly sunDirection = new THREE.Vector3(-0.88, 0.24, 0.40).normalize();
  private readonly skyMaterial: THREE.ShaderMaterial;
  private readonly environmentSky: Sky;
  private readonly environmentScene = new THREE.Scene();
  private readonly pmremGenerator?: THREE.PMREMGenerator;
  private lastEnvironmentBakeSeconds = 0;
  private readonly cloudLayer: THREE.Mesh;
  private readonly cloudUniforms: {
    uTime: { value: number };
    uCoverage: { value: number };
    uCloudBase: { value: number };
    uCloudColor: { value: THREE.Color };
    uSunDirection: { value: THREE.Vector3 };
    uSteps: { value: number };
  };
  private readonly weatherLayer = new THREE.Group();
  private readonly rainLines: THREE.LineSegments;
  private readonly rainPositions: Float32Array;
  private readonly rainSpeeds: Float32Array;
  private readonly snowPoints: THREE.Points;
  private readonly snowPositions: Float32Array;
  private readonly snowSpeeds: Float32Array;
  private readonly oceanMaterials = new Set<THREE.MeshPhysicalMaterial>();
  private readonly wetSurfaces = new Set<THREE.MeshPhysicalMaterial>();
  private readonly nightMaterials: Array<{ material: THREE.MeshStandardMaterial; day: number; night: number }> = [];
  private readonly nightLights: Array<{ light: THREE.PointLight; day: number; night: number }> = [];
  private elapsedSeconds = 0;
  private lastEnvironmentLabelSeconds = 0;
  private particleSeed = 982451653;
  private dayClockHours = 16.6;
  private weatherElapsedSeconds = 18;
  private rainStrength = 0;
  private snowStrength = 0;
  private cloudCoverage = 0.22;
  private readonly previousCameraPosition = new THREE.Vector3();
  private readonly previousCameraQuaternion = new THREE.Quaternion();
  private hasPreviousCamera = false;
  readonly aircraft = new THREE.Group();
  readonly airportLayer = new THREE.Group();
  readonly terrainLayer = new THREE.Group();
  readonly effectLayer = new THREE.Group();
  private readonly raycaster = new THREE.Raycaster();
  private readonly pointer = new THREE.Vector2();
  private readonly clickable: THREE.Object3D[] = [];
  private readonly screenCanvases: Array<{ canvas: HTMLCanvasElement; texture: THREE.CanvasTexture; kind: string }> = [];
  private readonly engineGlow: THREE.Mesh[] = [];
  private readonly engineFans: THREE.Group[] = [];
  private readonly engineFanBlurDiscs: THREE.Mesh[] = [];
  private readonly engineCoreFans: THREE.Group[] = [];
  private readonly engineFanRpm: number[] = [];
  private readonly engineHighPressureRotors: THREE.Group[] = [];
  private readonly engineHighPressureRpm: number[] = [];
  private readonly exhaustTrails: ExhaustTrail[] = [];
  private readonly wheelMeshes: THREE.Mesh[] = [];
  private readonly movingSurfaces: Array<{
    group: THREE.Group;
    kind: "flap" | "slat" | "aileron" | "spoiler" | "elevator" | "rudder";
    side: number;
    index?: number;
    baseZ: number;
    baseY: number;
  }> = [];
  private readonly mainGearAssemblies: Array<{ group: THREE.Group; side: number; axle: THREE.Group }> = [];
  private noseGearAxleAssembly?: THREE.Group;
  private horizontalStabilizerAssembly?: THREE.Group;
  private readonly mainGearDoors: Array<{ group: THREE.Group; side: number }> = [];
  private noseGearAssembly?: THREE.Group;
  private readonly noseGearDoors: THREE.Group[] = [];
  private readonly antiCollisionBeacons: THREE.Mesh[] = [];
  private readonly landingLights: THREE.SpotLight[] = [];
  private readonly cockpitSticks: THREE.Mesh[] = [];
  private readonly cockpitRudderPedals: THREE.Mesh[] = [];
  private readonly cockpitThrottleLevers: THREE.Mesh[] = [];
  private cockpitFlapLever?: THREE.Mesh;
  private cockpitSpeedBrakeLever?: THREE.Mesh;
  private cockpitGearLever?: THREE.Mesh;
  private cockpitParkingBrakeLever?: THREE.Mesh;
  private readonly collisionMeshes: THREE.Mesh[] = [];
  private actionHandler?: ActionHandler;
  private origin?: Airport;
  private worldOriginX = 0;
  private worldOriginZ = 0;
  private worldOriginElevationM = 0;
  private cameraMode: CameraMode = "chase";
  private orbitYaw = 0.16;
  private orbitPitch = 0.40;
  private pointerDown = false;
  private lastPointer = { x: 0, y: 0 };
  private runwayHeadingDeg = 0;
  private lastTerrainStreamMs = 0;
  private readonly terrainFrustum = new THREE.Frustum();
  private readonly terrainProjection = new THREE.Matrix4();
  private readonly tileGroups = new Map<string, THREE.Group>();
  private worldAirports: Airport[] = [...WORLD_AIRPORTS];
  private activeAirportIdent = "";
  private readonly highwayTileLines = new Map<string, Array<{ points: THREE.Vector2[]; width: number }>>();
  private readonly trafficRecords: Array<{
    mesh: THREE.InstancedMesh;
    vehicles: Array<{ axis: "x" | "z"; x: number; z: number; lane: number; speed: number; direction: number; min: number; max: number }>;
    tileOriginX: number;
    tileOriginZ: number;
    group: THREE.Group;
  }> = [];
  private lastScreenUpdateMs = 0;
  private lastParticleUpdateMs = 0;
  private readonly eventAbort = new AbortController();
  private disposed = false;

  constructor(private readonly canvas: HTMLCanvasElement) {
    this.visualQaMode = new URLSearchParams(window.location.search).get("visual-qa") === "1";
    const lowPowerDevice =
      window.matchMedia("(max-width: 760px)").matches ||
      (navigator.hardwareConcurrency > 0 && navigator.hardwareConcurrency <= 4);
    this.lowPowerDevice = lowPowerDevice;
    if (this.visualQaMode) {
      // Use a high sun for mesh inspection so a low-angle wing shadow cannot
      // be mistaken for a protruding dorsal panel or a fuselage seam defect.
      this.sunDirection.set(-0.25, 0.92, 0.29).normalize();
    }
    this.highQuality = !this.visualQaMode && !lowPowerDevice &&
      navigator.hardwareConcurrency >= 8 && window.matchMedia("(min-width: 1280px)").matches;
    this.baseVisibleTileLimit = this.highQuality ? 48 : 30;
    this.visibleTileLimit = this.baseVisibleTileLimit;
    this.maxPixelRatio = this.visualQaMode
      ? 0.75
      : Math.min(window.devicePixelRatio || 1, this.highQuality ? 1.0 : 0.85);
    this.currentPixelRatio = Math.min(this.maxPixelRatio, 1.0);
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: !lowPowerDevice && !this.visualQaMode,
      alpha: false,
      powerPreference: "high-performance"
    });
    this.renderer.setPixelRatio(this.currentPixelRatio);
    this.renderer.shadowMap.enabled = !this.visualQaMode;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.shadowMap.autoUpdate = false;
    if (this.highQuality && !this.visualQaMode) {
      this.composer = new EffectComposer(this.renderer);
      this.composer.addPass(new RenderPass(this.scene, this.camera));
      this.motionBlurPass = new AfterimagePass(0.0);
      this.composer.addPass(this.motionBlurPass);
    }

    try {
      this.terrainWorker = new Worker(new URL("./terrain-worker.ts", import.meta.url), { type: "module" });
      this.terrainWorker.addEventListener("message", (event: MessageEvent<TerrainWorkerResponse>) => {
        const response = event.data;
        const candidate = this.terrainJobs.get(response.jobId);
        this.terrainJobs.delete(response.jobId);
        this.terrainWorkerBusy = false;
        if (!candidate || !this.desiredTerrainTiles.has(candidate.key) ||
            this.desiredTerrainLevels.get(candidate.key) !== candidate.segments) return;
        if (!response.ok || !response.positions || !response.colors || !response.indices ||
            !response.waterPositions || !response.waterIndices) {
          this.terrainWorkerFailed = true;
          this.pendingTerrainTiles.unshift(candidate);
          return;
        }
        this.completedTerrainTiles.push({
          candidate,
          data: {
            positions: new Float32Array(response.positions),
            colors: new Float32Array(response.colors),
            indices: new Uint32Array(response.indices),
            waterPositions: new Float32Array(response.waterPositions),
            waterIndices: new Uint32Array(response.waterIndices)
          }
        });
      });
      this.terrainWorker.addEventListener("error", () => {
        this.terrainWorkerFailed = true;
        this.terrainWorkerBusy = false;
        for (const candidate of this.terrainJobs.values()) {
          if (this.desiredTerrainTiles.has(candidate.key)) this.pendingTerrainTiles.unshift(candidate);
        }
        this.terrainJobs.clear();
      });
    } catch {
      this.terrainWorker = null;
      this.terrainWorkerFailed = true;
    }
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 0.94;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.scene.background = new THREE.Color(this.visualQaMode ? 0x7b8995 : 0x657b9a);
    this.scene.fog = new THREE.Fog(this.visualQaMode ? 0x7b8995 : 0x657b9a, 10500, 36000);

    this.hemisphereLight = new THREE.HemisphereLight(0xb7cbe8, 0x252b40, 0.92);
    this.scene.add(this.hemisphereLight);
    // The animated day clock continuously updates this light and the physical sky.
    this.sunLight = new THREE.DirectionalLight(0xffc9a8, 1.72);
    this.sunLight.position.copy(this.sunDirection).multiplyScalar(1100);
    this.sunLight.castShadow = true;
    const shadowResolution = this.highQuality ? 1024 : 512;
    this.sunLight.shadow.mapSize.set(shadowResolution, shadowResolution);
    this.sunLight.shadow.camera.left = -300;
    this.sunLight.shadow.camera.right = 300;
    this.sunLight.shadow.camera.top = 300;
    this.sunLight.shadow.camera.bottom = -300;
    this.sunLight.shadow.camera.near = 1;
    this.sunLight.shadow.camera.far = 1800;
    this.sunLight.shadow.camera.updateProjectionMatrix();
    this.sunLight.shadow.radius = 3;
    this.sunLight.shadow.bias = -0.00012;
    this.scene.add(this.sunLight);
    this.scene.add(this.sunLight.target);

    const sky = new Sky();
    sky.scale.setScalar(450000);
    sky.visible = !this.visualQaMode;
    this.skyMaterial = sky.material as THREE.ShaderMaterial;
    const skyUniforms = this.skyMaterial.uniforms;
    skyUniforms["turbidity"].value = 5.8;
    skyUniforms["rayleigh"].value = 2.7;
    skyUniforms["mieCoefficient"].value = 0.0034;
    skyUniforms["mieDirectionalG"].value = 0.84;
    skyUniforms["sunPosition"].value.copy(this.sunDirection);
    this.scene.add(sky);

    // Ray-marched cloud and low-level vapour layer. The adaptive step count is
    // lower on constrained devices to preserve frame time.
    this.cloudUniforms = {
      uTime: { value: 0 },
      uCoverage: { value: 0.22 },
      uCloudBase: { value: 1850 },
      uCloudColor: { value: new THREE.Color(0xb8c7d8) },
      uSunDirection: { value: this.sunDirection.clone() },
      uSteps: { value: this.highQuality ? 12 : 8 }
    };
    const cloudMaterial = new THREE.ShaderMaterial({
      uniforms: this.cloudUniforms,
      vertexShader: `
        varying vec3 vWorldPosition;
        void main() {
          vec4 worldPosition = modelMatrix * vec4(position, 1.0);
          vWorldPosition = worldPosition.xyz;
          gl_Position = projectionMatrix * viewMatrix * worldPosition;
        }
      `,
      fragmentShader: `
        precision highp float;
        uniform float uTime;
        uniform float uCoverage;
        uniform float uCloudBase;
        uniform vec3 uCloudColor;
        uniform vec3 uSunDirection;
        uniform float uSteps;
        varying vec3 vWorldPosition;
        float hash21(vec2 p) {
          return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
        }
        float valueNoise(vec2 p) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          return mix(mix(hash21(i), hash21(i + vec2(1.0, 0.0)), f.x),
                     mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), f.x), f.y);
        }
        float cloudFbm(vec2 p) {
          float sum = 0.0;
          float amplitude = 0.56;
          for (int i = 0; i < 2; i++) {
            sum += valueNoise(p) * amplitude;
            p *= 2.03;
            amplitude *= 0.5;
          }
          return sum;
        }
        void main() {
          vec3 ray = normalize(vWorldPosition - cameraPosition);
          float alpha = 0.0;
          vec3 accumulated = vec3(0.0);
          float rayJitter = hash21(floor(gl_FragCoord.xy * 0.5));
          for (int i = 0; i < 16; i++) {
            if (float(i) >= uSteps) break;
            float distanceAlongRay = 1100.0 + (float(i) + rayJitter) * (21000.0 / max(uSteps, 1.0));
            vec3 p = cameraPosition + ray * distanceAlongRay;
            float height = p.y - uCloudBase;
            if (height > -1400.0 && height < 2500.0) {
              vec2 flow = vec2(uTime * 0.00055, -uTime * 0.00019);
              float n = cloudFbm(p.xz * 0.00019 + flow);
              float coverageEdge = mix(0.88, 0.40, uCoverage);
              float shape = smoothstep(coverageEdge, 0.94, n);
              float vertical = smoothstep(-80.0, 380.0, height) *
                               (1.0 - smoothstep(1850.0, 2450.0, height));
              float vapour = exp(-pow((height + 1050.0) / 720.0, 2.0)) * 0.10;
              float density = max(shape * vertical, vapour * uCoverage) * 0.105;
              float forwardScatter = pow(max(dot(ray, normalize(uSunDirection)), 0.0), 3.0);
              vec3 lightColour = mix(uCloudColor * 0.62, vec3(1.0, 0.78, 0.60), forwardScatter * 0.62);
              float stepAlpha = density * (1.0 - alpha);
              accumulated += lightColour * stepAlpha;
              alpha += stepAlpha;
            }
          }
          if (alpha < 0.008) discard;
          gl_FragColor = vec4(accumulated / max(alpha, 0.001), min(alpha * 0.80, 0.66));
        }
      `,
      side: THREE.BackSide,
      transparent: true,
      depthWrite: false,
      depthTest: true,
      toneMapped: false
    });
    this.cloudLayer = new THREE.Mesh(new THREE.SphereGeometry(1, 40, 28), cloudMaterial);
    this.cloudLayer.scale.setScalar(449000);
    this.cloudLayer.renderOrder = 1;
    this.cloudLayer.frustumCulled = false;
    this.cloudLayer.visible = !this.visualQaMode;
    this.scene.add(this.cloudLayer);

    this.environmentSky = sky.clone();
    this.environmentScene.add(this.environmentSky);
    if (!this.visualQaMode) {
      this.pmremGenerator = new THREE.PMREMGenerator(this.renderer);
      this.scene.environment = this.pmremGenerator.fromScene(this.environmentScene, 0.04).texture;
    } else {
      // Geometry QA uses direct/hemisphere lighting; avoid the expensive sky PMREM bake.
      this.scene.environment = null;
    }
    this.renderer.shadowMap.needsUpdate = true;

    this.scene.add(this.terrainLayer, this.airportLayer, this.effectLayer);
    this.buildAircraft();
    this.scene.add(this.aircraft);
    this.buildExhaustEffects();

    // GPU-updated rain streaks and snow flakes are simulated around the active camera.
    const rainCount = this.highQuality ? 180 : 90;
    this.rainPositions = new Float32Array(rainCount * 2 * 3);
    this.rainSpeeds = new Float32Array(rainCount);
    const rainGeometry = new THREE.BufferGeometry();
    for (let i = 0; i < rainCount; i++) {
      const x = (this.nextParticleRandom() - 0.5) * 180;
      const y = Math.random() * 120 - 30;
      const z = (Math.random() - 0.5) * 180;
      const offset = i * 6;
      this.rainPositions[offset] = x;
      this.rainPositions[offset + 1] = y;
      this.rainPositions[offset + 2] = z;
      this.rainPositions[offset + 3] = x - 0.35;
      this.rainPositions[offset + 4] = y - 2.8;
      this.rainPositions[offset + 5] = z - 0.12;
      this.rainSpeeds[i] = 42 + Math.random() * 36;
    }
    rainGeometry.setAttribute("position", new THREE.BufferAttribute(this.rainPositions, 3));
    this.rainLines = new THREE.LineSegments(rainGeometry, new THREE.LineBasicMaterial({
      color: 0x9ecfff, transparent: true, opacity: 0.28, depthWrite: false
    }));
    this.rainLines.visible = false;
    this.weatherLayer.add(this.rainLines);

    const snowCount = this.highQuality ? 160 : 72;
    this.snowPositions = new Float32Array(snowCount * 3);
    this.snowSpeeds = new Float32Array(snowCount);
    for (let i = 0; i < snowCount; i++) {
      this.snowPositions[i * 3] = (Math.random() - 0.5) * 190;
      this.snowPositions[i * 3 + 1] = Math.random() * 130 - 25;
      this.snowPositions[i * 3 + 2] = (Math.random() - 0.5) * 190;
      this.snowSpeeds[i] = 2.4 + Math.random() * 4.8;
    }
    const snowGeometry = new THREE.BufferGeometry();
    snowGeometry.setAttribute("position", new THREE.BufferAttribute(this.snowPositions, 3));
    this.snowPoints = new THREE.Points(snowGeometry, new THREE.PointsMaterial({
      color: 0xe2f2ff, size: 1.25, transparent: true, opacity: 0.76,
      depthWrite: false, sizeAttenuation: true
    }));
    this.snowPoints.visible = false;
    this.weatherLayer.add(this.snowPoints);
    this.scene.add(this.weatherLayer);

    this.camera.position.set(0, 13, 42);
    this.camera.lookAt(0, 4, 0);
    this.bindPointer();
    this.resize();
    window.addEventListener("resize", this.resize);
  }

  private buildAircraft(): void {
    const maps = proceduralMaps();
    for (const texture of [maps.roughness, maps.normal, maps.ao]) {
      texture.wrapS = THREE.RepeatWrapping;
      texture.wrapT = THREE.RepeatWrapping;
      texture.anisotropy = Math.min(8, this.renderer.capabilities.getMaxAnisotropy());
    }
    const skin = new THREE.MeshPhysicalMaterial({
      color: 0xf2f3f1, metalness: 0.025, roughness: 0.43,
      roughnessMap: maps.roughness, normalMap: maps.normal, normalScale: new THREE.Vector2(0.008, 0.008),
      aoMap: maps.ao, aoMapIntensity: 0.07, clearcoat: 0.42, clearcoatRoughness: 0.36,
      envMapIntensity: 0.62
    });
    const white = new THREE.MeshPhysicalMaterial({
      color: 0xf7f7f5, metalness: 0.02, roughness: 0.40,
      roughnessMap: maps.roughness, normalMap: maps.normal, normalScale: new THREE.Vector2(0.006, 0.006),
      aoMap: maps.ao, aoMapIntensity: 0.06, clearcoat: 0.38, clearcoatRoughness: 0.38,
      envMapIntensity: 0.58
    });
    const darkBlue = new THREE.MeshStandardMaterial({ color: 0x123f65, roughness: 0.36, metalness: 0.28 });
    const navy = new THREE.MeshStandardMaterial({ color: 0x07345b, metalness: 0.25, roughness: 0.38 });
    const glass = new THREE.MeshPhysicalMaterial({
      color: 0x536f7c, metalness: 0.025, roughness: 0.18,
      transparent: true, opacity: 0.76, transmission: 0.0,
      reflectivity: 0.90, clearcoat: 0.86, clearcoatRoughness: 0.14,
      side: THREE.DoubleSide, depthWrite: false
    });
    const cockpitGasket = new THREE.MeshStandardMaterial({
      color: 0x080e12, roughness: 0.74, metalness: 0.02,
      side: THREE.DoubleSide
    });
    const rubber = new THREE.MeshStandardMaterial({ color: 0x101317, roughness: 0.96 });
    const metal = new THREE.MeshStandardMaterial({ color: 0x8e9aa2, metalness: 0.82, roughness: 0.24 });
    const controlSkin = new THREE.MeshPhysicalMaterial({
      color: 0xf0f1ef, roughness: 0.41, metalness: 0.025,
      roughnessMap: maps.roughness, normalMap: maps.normal,
      normalScale: new THREE.Vector2(0.006, 0.006),
      clearcoat: 0.34, clearcoatRoughness: 0.38,
      side: THREE.DoubleSide
    });
    const controlSeam = new THREE.MeshStandardMaterial({
      color: 0x879197, roughness: 0.68, metalness: 0.12
    });

    // The cockpit windshield is cut through the forward pressure shell.
    // Each of the six curved panes is fitted into this aperture below.
    const cockpitWindshieldCutout = {
      zMin: -16.76,
      zMax: -15.14,
      angleMin: 0.13,
      angleMax: 3.01
    };
    const fuselage = new THREE.Mesh(
      createFuselageGeometry(A320_FUSELAGE_STATIONS, 128, cockpitWindshieldCutout, 16),
      skin
    );
    fuselage.name = "Watertight A320neo fuselage loft";
    fuselage.castShadow = true;
    fuselage.receiveShadow = true;
    this.aircraft.add(fuselage);
    this.collisionMeshes.push(fuselage);

    // Tailcone terminates in a small, rounded APU exhaust outlet rather than
    // a needle point or an oversized flat fuselage cap.
    const apuOutletRim = new THREE.Mesh(new THREE.TorusGeometry(0.17, 0.022, 12, 64), metal);
    apuOutletRim.position.set(0, 0.055, 18.775);
    this.aircraft.add(apuOutletRim);
    const apuOutlet = new THREE.Mesh(
      new THREE.CircleGeometry(0.145, 48),
      new THREE.MeshStandardMaterial({ color: 0x13191e, metalness: 0.35, roughness: 0.7, side: THREE.DoubleSide })
    );
    apuOutlet.position.set(0, 0.055, 18.782);
    this.aircraft.add(apuOutlet);

    // A fine radome mould-line follows the elliptical shell exactly, rather
    // than using a circular torus that cuts through the nose from oblique views.
    const radomeSeamPoints: THREE.Vector3[] = [];
    for (let sample = 0; sample <= 96; sample++) {
      const angle = sample / 96 * Math.PI * 2;
      radomeSeamPoints.push(fuselageSurfacePointAt(A320_FUSELAGE_STATIONS, -17.55, angle, 1.003));
    }
    const radomeSeamCurve = new THREE.CatmullRomCurve3(radomeSeamPoints, true, "centripetal", 0.18);
    const radomeMouldLine = new THREE.Mesh(
      new THREE.TubeGeometry(radomeSeamCurve, 144, 0.006, 5, true),
      metal
    );
    radomeMouldLine.name = "Fine radome joint mould-line";
    this.aircraft.add(radomeMouldLine);

    // The radome is integrated into the continuous nose loft; no oversized
    // circular trim ring is added to the forward tip.

    // Main wings are closed cambered airfoil shells with sweep, taper and
    // dihedral. Their outer tips terminate at +/-17.9 m (35.8 m total span).
    const horizontalStabilizer = new THREE.Group();
    horizontalStabilizer.name = "Trimmable horizontal stabilizer assembly";
    horizontalStabilizer.position.set(0, 1.10, 12.20);
    for (const side of [-1, 1] as const) {
      const wing = new THREE.Mesh(createLiftingSurfaceGeometry(A320_WING_STATIONS, side, 0.115, 16, 48), skin);
      wing.name = side < 0 ? "Left tapered wing airfoil" : "Right tapered wing airfoil";
      wing.castShadow = true;
      wing.receiveShadow = true;
      this.aircraft.add(wing);
      this.collisionMeshes.push(wing);

      // Sharklet wingtip fences rise from the outer wing with a mild outward cant.
      const tipSection = surfacePointAtSpan(A320_WING_STATIONS, 17.72);
      const winglet = new THREE.Mesh(
        createVerticalFinGeometry([
          { height: 0.0, chord: 1.72, leadingZ: 0.00 },
          { height: 0.58, chord: 1.55, leadingZ: 0.18 },
          { height: 1.22, chord: 1.12, leadingZ: 0.48 },
          { height: 1.92, chord: 0.62, leadingZ: 0.86 },
          { height: 2.38, chord: 0.34, leadingZ: 1.12 }
        ], 0.10, 16, 28),
        white
      );
      winglet.name = side < 0 ? "Left integrated A320neo sharklet" : "Right integrated A320neo sharklet";
      // Root overlaps the actual swept-back wingtip; station z values are now
      // relative to the wingtip leading edge instead of the fuselage datum.
      winglet.position.set(side * 17.66, tipSection.baseY - 0.035, tipSection.leadingZ - 0.08);
      winglet.rotation.z = -side * THREE.MathUtils.degToRad(8);
      winglet.castShadow = true;
      winglet.receiveShadow = true;
      this.aircraft.add(winglet);
      this.collisionMeshes.push(winglet);

      // Five separate slat sections, modelled from the same upper-surface
      // equation as the wing. A small forward stand-off preserves the deployed
      // slat cove; at zero flap they remain visually attached to the leading edge.
      for (const [index, range] of [
        [0, [2.0, 5.0]], [1, [5.35, 8.2]], [2, [8.55, 11.35]],
        [3, [11.7, 15.3]], [4, [15.45, 17.15]]
      ] as const) {
        const centre = (range[0] + range[1]) * 0.5;
        const startFraction = 0.018;
        const base = surfacePointAtSpan(A320_WING_STATIONS, centre);
        const panel = new THREE.Group();
        panel.name = `${side < 0 ? "Left" : "Right"} leading-edge slat ${index + 1}`;
        panel.position.set(
          side * centre,
          base.baseY + airfoilUpperSurfaceOffset(startFraction, base.chord, 0.115) + 0.012,
          base.leadingZ + base.chord * startFraction - 0.065
        );
        panel.scale.x = side;
        const mesh = new THREE.Mesh(
          createLiftingSurfacePanelGeometry(A320_WING_STATIONS, range[0], range[1], startFraction, 0.19, 0.115, 0.045, 18, 30),
          controlSkin
        );
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        panel.add(mesh);
        this.aircraft.add(panel);
        this.collisionMeshes.push(mesh);
        this.aircraft.add(new THREE.Mesh(
          createWingPanelHingeSeamGeometry(A320_WING_STATIONS, side, range[0], range[1], startFraction),
          controlSeam
        ));
        this.movingSurfaces.push({ group: panel, kind: "slat", side, baseZ: panel.position.z, baseY: panel.position.y });
      }

      // Fowler flap skins are exact portions of the wing airfoil. At zero
      // deflection they sit flush; the simulated carriage translates them aft
      // before rotating them down.
      for (const [index, range] of [[0, [2.55, 7.15]], [1, [7.45, 10.75]]] as const) {
        const centre = (range[0] + range[1]) * 0.5;
        const base = surfacePointAtSpan(A320_WING_STATIONS, centre);
        const hinge = 0.69;
        const panel = new THREE.Group();
        panel.name = `${side < 0 ? "Left" : "Right"} Fowler flap ${index + 1}`;
        panel.position.set(
          side * centre,
          base.baseY + airfoilUpperSurfaceOffset(hinge, base.chord, 0.115) + 0.006,
          base.leadingZ + base.chord * hinge
        );
        panel.scale.x = side;
        const mesh = new THREE.Mesh(
          createLiftingSurfacePanelGeometry(A320_WING_STATIONS, range[0], range[1], hinge, 0.995, 0.115, 0.055, 24, 36),
          controlSkin
        );
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        panel.add(mesh);
        this.aircraft.add(panel);
        this.collisionMeshes.push(mesh);
        this.aircraft.add(new THREE.Mesh(
          createWingPanelHingeSeamGeometry(A320_WING_STATIONS, side, range[0], range[1], hinge),
          controlSeam
        ));
        this.movingSurfaces.push({ group: panel, kind: "flap", side, baseZ: panel.position.z, baseY: panel.position.y });
      }

      // Outboard aileron conforms to the wing section and remains flush when neutral.
      {
        const range: [number, number] = [11.35, 16.65];
        const centre = (range[0] + range[1]) * 0.5;
        const base = surfacePointAtSpan(A320_WING_STATIONS, centre);
        const hinge = 0.72;
        const panel = new THREE.Group();
        panel.name = `${side < 0 ? "Left" : "Right"} aileron`;
        panel.position.set(
          side * centre,
          base.baseY + airfoilUpperSurfaceOffset(hinge, base.chord, 0.115) + 0.006,
          base.leadingZ + base.chord * hinge
        );
        panel.scale.x = side;
        const mesh = new THREE.Mesh(
          createLiftingSurfacePanelGeometry(A320_WING_STATIONS, range[0], range[1], hinge, 0.995, 0.115, 0.045, 22, 32),
          controlSkin
        );
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        panel.add(mesh);
        this.aircraft.add(panel);
        this.collisionMeshes.push(mesh);
        this.aircraft.add(new THREE.Mesh(
          createWingPanelHingeSeamGeometry(A320_WING_STATIONS, side, range[0], range[1], hinge),
          controlSeam
        ));
        this.movingSurfaces.push({ group: panel, kind: "aileron", side, baseZ: panel.position.z, baseY: panel.position.y });
      }

      // Five flush, conformal spoiler panels per wing. Neutral panels match the
      // wing skin; the dark panel undersides only become visible when deployed.
      const spoilerRanges: Array<[number, number]> = [
        [3.15, 4.85], [5.0, 6.7], [6.85, 8.55], [8.7, 10.4], [10.55, 12.25]
      ];
      spoilerRanges.forEach(([from, to], index) => {
        const centre = (from + to) * 0.5;
        const base = surfacePointAtSpan(A320_WING_STATIONS, centre);
        const hinge = 0.365;
        const panel = new THREE.Group();
        panel.name = `${side < 0 ? "Left" : "Right"} spoiler ${index + 1}`;
        panel.position.set(
          side * centre,
          base.baseY + airfoilUpperSurfaceOffset(hinge, base.chord, 0.115) + 0.004,
          base.leadingZ + base.chord * hinge
        );
        panel.scale.x = side;
        const mesh = new THREE.Mesh(
          createLiftingSurfacePanelGeometry(A320_WING_STATIONS, from, to, hinge, 0.595, 0.115, 0.035, 16, 24),
          controlSkin
        );
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        panel.add(mesh);
        this.aircraft.add(panel);
        this.collisionMeshes.push(mesh);
        this.aircraft.add(new THREE.Mesh(
          createWingPanelHingeSeamGeometry(A320_WING_STATIONS, side, from, to, hinge),
          controlSeam
        ));
        this.movingSurfaces.push({ group: panel, kind: "spoiler", side, index, baseZ: panel.position.z, baseY: panel.position.y });
      });

      // Horizontal stabilizer/elevator sections.
      const tail = new THREE.Mesh(createLiftingSurfaceGeometry(A320_TAILPLANE_STATIONS, side, 0.10, 10, 36), white);
      tail.name = side < 0 ? "Left horizontal stabilizer" : "Right horizontal stabilizer";
      tail.castShadow = true;
      tail.receiveShadow = true;
      tail.position.set(0, -1.10, -12.20);
      horizontalStabilizer.add(tail);
      this.collisionMeshes.push(tail);

      const tailRange: [number, number] = [1.25, 5.75];
      const tailCentre = (tailRange[0] + tailRange[1]) * 0.5;
      const tailBase = surfacePointAtSpan(A320_TAILPLANE_STATIONS, tailCentre);
      const elevatorHinge = 0.68;
      const elevator = new THREE.Group();
      elevator.name = `${side < 0 ? "Left" : "Right"} elevator`;
      elevator.position.set(
        side * tailCentre,
        tailBase.baseY - 1.10 + airfoilUpperSurfaceOffset(elevatorHinge, tailBase.chord, 0.10) + 0.006,
        tailBase.leadingZ + tailBase.chord * elevatorHinge - 12.20
      );
      elevator.scale.x = side;
      const elevatorMesh = new THREE.Mesh(
        createLiftingSurfacePanelGeometry(A320_TAILPLANE_STATIONS, tailRange[0], tailRange[1], elevatorHinge, 0.995, 0.10, 0.035, 20, 30),
        controlSkin
      );
      elevatorMesh.castShadow = true;
      elevator.add(elevatorMesh);
      horizontalStabilizer.add(elevator);
      this.collisionMeshes.push(elevatorMesh);
      this.movingSurfaces.push({ group: elevator, kind: "elevator", side, baseZ: elevator.position.z, baseY: elevator.position.y });

      // CFM LEAP-1A: open annular nacelle with the documented 2.60 m x
      // 2.52 m front envelope. The inner barrel, fan, stators and plug remain visible.
      const engine = new THREE.Group();
      engine.name = side < 0 ? "Left CFM LEAP-1A turbofan" : "Right CFM LEAP-1A turbofan";
      engine.position.set(side * 6.55, -0.74, -0.35);
      const nacelleStations = [
        { z: -2.55, outerRadiusX: 1.30, outerRadiusY: 1.26, innerRadiusX: 1.12, innerRadiusY: 1.08 },
        { z: -2.42, outerRadiusX: 1.30, outerRadiusY: 1.26, innerRadiusX: 1.12, innerRadiusY: 1.08 },
        { z: -2.22, outerRadiusX: 1.29, outerRadiusY: 1.25, innerRadiusX: 1.11, innerRadiusY: 1.07 },
        { z: -1.90, outerRadiusX: 1.28, outerRadiusY: 1.24, innerRadiusX: 1.10, innerRadiusY: 1.06 },
        { z: -1.30, outerRadiusX: 1.28, outerRadiusY: 1.24, innerRadiusX: 1.08, innerRadiusY: 1.04 },
        { z: -0.20, outerRadiusX: 1.28, outerRadiusY: 1.24, innerRadiusX: 1.05, innerRadiusY: 1.01 },
        { z: 0.85, outerRadiusX: 1.26, outerRadiusY: 1.22, innerRadiusX: 0.98, innerRadiusY: 0.96 },
        { z: 1.65, outerRadiusX: 1.22, outerRadiusY: 1.18, innerRadiusX: 0.88, innerRadiusY: 0.86 },
        { z: 2.20, outerRadiusX: 1.16, outerRadiusY: 1.12, innerRadiusX: 0.74, innerRadiusY: 0.72 },
        { z: 2.55, outerRadiusX: 1.02, outerRadiusY: 0.99, innerRadiusX: 0.70, innerRadiusY: 0.68 }
      ];
      const nacelle = new THREE.Mesh(createAxialNacelleGeometry(nacelleStations, 96), white);
      nacelle.name = "Open 5.10 m LEAP-1A nacelle: nose cowl, fan cowl and inner barrel";
      nacelle.castShadow = true;
      nacelle.receiveShadow = true;
      engine.add(nacelle);

      const fanCavity = new THREE.MeshStandardMaterial({
        color: 0x080d12, roughness: 0.88, metalness: 0.08,
        side: THREE.DoubleSide
      });
      const fanTitanium = new THREE.MeshPhysicalMaterial({
        color: 0x8d9ba4, metalness: 0.84, roughness: 0.22,
        clearcoat: 0.74, clearcoatRoughness: 0.18,
        side: THREE.DoubleSide
      });
      const hotSectionMetal = new THREE.MeshStandardMaterial({
        color: 0x4c565e, metalness: 0.86, roughness: 0.32,
        side: THREE.DoubleSide
      });

      // Spinner lip, acoustic treatment ring and inner inlet barrel.
      const intakeLip = new THREE.Mesh(new THREE.TorusGeometry(1.235, 0.062, 20, 96), metal);
      intakeLip.position.z = -2.515;
      engine.add(intakeLip);
      const innerInlet = new THREE.Mesh(new THREE.TorusGeometry(1.105, 0.026, 12, 88), darkBlue);
      innerInlet.position.z = -2.465;
      engine.add(innerInlet);
      const acousticLip = new THREE.Mesh(new THREE.TorusGeometry(1.045, 0.018, 10, 88), fanTitanium);
      acousticLip.position.z = -2.405;
      engine.add(acousticLip);

      // Front fan: 18 broad swept blades in the LEAP-1A 78-inch fan envelope.
      const fanRotor = new THREE.Group();
      fanRotor.name = "LEAP-1A 18-blade front fan rotor";
      fanRotor.position.z = -2.18;
      // Annular backing leaves the central compressor/combustor sightline open.
      const fanDisk = new THREE.Mesh(new THREE.RingGeometry(0.91, 1.085, 96), fanCavity);
      fanDisk.rotation.y = Math.PI;
      fanDisk.position.z = 0.205;
      fanRotor.add(fanDisk);
      const spinner = new THREE.Mesh(new THREE.ConeGeometry(0.255, 0.54, 48, 2), fanTitanium);
      spinner.rotation.x = -Math.PI / 2;
      spinner.position.z = -0.075;
      spinner.castShadow = true;
      fanRotor.add(spinner);
      const fanBladeGeometry = createTurbofanFanBladeGeometry(
        0.20,
        LEAP1A_FAN_TIP_RADIUS_M,
        0.35,
        0.18,
        0.16,
        28,
        16
      );
      addRotorBladeRow(fanRotor, fanBladeGeometry, fanTitanium, 18, 0.085);
      const fanBlur = new THREE.Mesh(
        new THREE.CircleGeometry(1.045, 96),
        new THREE.MeshBasicMaterial({
          color: 0x71808a, transparent: true, opacity: 0,
          depthWrite: false, side: THREE.DoubleSide, toneMapped: false
        })
      );
      fanBlur.rotation.y = Math.PI;
      fanBlur.position.z = 0.062;
      fanBlur.renderOrder = 3;
      fanRotor.add(fanBlur);
      this.engineFanBlurDiscs.push(fanBlur);
      engine.add(fanRotor);
      this.engineFans.push(fanRotor);
      this.engineFanRpm.push(0);

      // Fixed outlet-guide vanes behind the fan and a second rotating compressor stage.
      const outletGuide = new THREE.Group();
      outletGuide.name = "LEAP-1A bypass outlet guide vanes";
      outletGuide.position.z = -1.50;
      const guideRing = new THREE.Mesh(new THREE.TorusGeometry(0.83, 0.030, 10, 80), metal);
      outletGuide.add(guideRing);
      const guideBladeGeometry = createTurbofanFanBladeGeometry(0.24, 0.82, 0.14, 0.072, 0.14, 18, 10);
      addRotorBladeRow(outletGuide, guideBladeGeometry, hotSectionMetal, 28, 0.02, 0.08);
      engine.add(outletGuide);

      // Three rotating low-pressure compressor rows behind the fan.
      const compressorRotor = new THREE.Group();
      compressorRotor.name = "LEAP-1A three-stage low-pressure compressor rotor";
      compressorRotor.position.z = -1.17;
      const compressorStages = [
        { root: 0.17, tip: 0.68, rootChord: 0.18, tipChord: 0.082, blades: 26, offset: -0.15 },
        { root: 0.16, tip: 0.61, rootChord: 0.16, tipChord: 0.074, blades: 24, offset: 0.00 },
        { root: 0.14, tip: 0.54, rootChord: 0.145, tipChord: 0.068, blades: 22, offset: 0.15 }
      ];
      for (const stage of compressorStages) {
        const stageGeometry = createTurbofanFanBladeGeometry(
          stage.root, stage.tip, stage.rootChord, stage.tipChord, 0.13, 20, 12
        );
        addRotorBladeRow(compressorRotor, stageGeometry, fanTitanium, stage.blades, stage.offset);
      }
      engine.add(compressorRotor);
      this.engineCoreFans.push(compressorRotor);

      // Ten high-pressure compressor rotor rows and nine stator rows on N2.
      const highPressureCompressor = new THREE.Group();
      highPressureCompressor.name = "LEAP-1A ten-stage high-pressure compressor rotor";
      const highPressureCompressorStators = new THREE.Group();
      highPressureCompressorStators.name = "LEAP-1A high-pressure compressor stators";
      const hpcPosition = -0.36;
      highPressureCompressor.position.z = hpcPosition;
      highPressureCompressorStators.position.z = hpcPosition;
      const hpcStageCount = 10;
      for (let stageIndex = 0; stageIndex < hpcStageCount; stageIndex++) {
        const progress = stageIndex / (hpcStageCount - 1);
        const rootRadius = THREE.MathUtils.lerp(0.17, 0.13, progress);
        const tipRadius = THREE.MathUtils.lerp(0.66, 0.49, progress);
        const rootChord = THREE.MathUtils.lerp(0.13, 0.085, progress);
        const tipChord = rootChord * 0.48;
        const axialOffset = -0.34 + stageIndex * 0.075;
        const bladeCount = 34 - stageIndex;
        const rotorGeometry = createTurbofanFanBladeGeometry(
          rootRadius, tipRadius, rootChord, tipChord, 0.14, 18, 10
        );
        addRotorBladeRow(highPressureCompressor, rotorGeometry, fanTitanium, bladeCount, axialOffset);
        if (stageIndex < hpcStageCount - 1) {
          const statorGeometry = createTurbofanFanBladeGeometry(
            rootRadius * 0.99, tipRadius * 0.985, rootChord * 0.82, tipChord * 0.86, 0.12, 16, 8
          );
          addRotorBladeRow(
            highPressureCompressorStators,
            statorGeometry,
            hotSectionMetal,
            bladeCount + 2,
            axialOffset + 0.037,
            0.10
          );
        }
      }

      // Annular combustor diffuser/liner between the compressor and HPT.
      const combustor = new THREE.Group();
      combustor.name = "LEAP-1A annular combustor";
      const combustorOuter = new THREE.Mesh(new THREE.TorusGeometry(0.52, 0.060, 14, 72), hotSectionMetal);
      combustorOuter.position.z = 0.56;
      const combustorInner = new THREE.Mesh(new THREE.TorusGeometry(0.35, 0.042, 12, 72), fanCavity);
      combustorInner.position.z = 0.57;
      combustor.add(combustorOuter, combustorInner);
      for (let port = 0; port < 12; port++) {
        const angle = port / 12 * Math.PI * 2;
        const swirler = new THREE.Mesh(new THREE.TorusGeometry(0.46, 0.010, 6, 16), metal);
        swirler.position.set(Math.cos(angle) * 0.46, Math.sin(angle) * 0.46, 0.61);
        combustor.add(swirler);
      }

      // Two high-pressure turbine rows, mechanically coupled to the HPC on N2.
      const highPressureTurbine = new THREE.Group();
      highPressureTurbine.name = "LEAP-1A two-stage high-pressure turbine rotor";
      highPressureTurbine.position.z = 1.00;
      const highPressureTurbineStators = new THREE.Group();
      highPressureTurbineStators.name = "LEAP-1A HPT nozzle guide vanes";
      for (let stageIndex = 0; stageIndex < 2; stageIndex++) {
        const rootRadius = 0.12;
        const tipRadius = 0.45 - stageIndex * 0.025;
        const chord = 0.145 - stageIndex * 0.015;
        const rotorGeometry = createTurbofanFanBladeGeometry(
          rootRadius, tipRadius, chord, chord * 0.44, 0.19, 18, 10
        );
        addRotorBladeRow(highPressureTurbine, rotorGeometry, hotSectionMetal, 36 - stageIndex * 2, stageIndex * 0.15);
        const statorGeometry = createTurbofanFanBladeGeometry(
          rootRadius, tipRadius, chord * 0.86, chord * 0.40, 0.16, 18, 10
        );
        addRotorBladeRow(
          highPressureTurbineStators,
          statorGeometry,
          metal,
          38 - stageIndex * 2,
          stageIndex * 0.15 + 0.075,
          0.08
        );
      }

      const highPressureSpool = new THREE.Group();
      highPressureSpool.name = "LEAP-1A independent N2 shaft";
      highPressureSpool.add(highPressureCompressor, highPressureTurbine);
      engine.add(
        highPressureCompressorStators,
        highPressureTurbineStators,
        combustor,
        highPressureSpool
      );
      this.engineHighPressureRotors.push(highPressureSpool);
      this.engineHighPressureRpm.push(0);

      // Thrust-reverser sleeve break lines and internal cascade/guide vanes.
      for (const z of [0.16, 0.44, 0.72]) {
        const shellSection = nacelleStations.find(station => Math.abs(station.z - z) < 0.01) ??
          nacelleStations.reduce((best, station) => Math.abs(station.z - z) < Math.abs(best.z - z) ? station : best);
        const seam = new THREE.Mesh(
          new THREE.TorusGeometry((shellSection.outerRadiusX + shellSection.outerRadiusY) * 0.5, 0.008, 6, 80),
          hotSectionMetal
        );
        seam.position.z = z;
        engine.add(seam);
      }
      const cascadeRing = new THREE.Mesh(new THREE.TorusGeometry(0.99, 0.028, 10, 72), hotSectionMetal);
      cascadeRing.position.z = 0.96;
      engine.add(cascadeRing);
      for (let vane = 0; vane < 24; vane++) {
        const angle = vane / 24 * Math.PI * 2;
        const cascade = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.36, 0.052), metal);
        cascade.position.set(Math.cos(angle) * 1.02, Math.sin(angle) * 1.02, 1.02);
        cascade.rotation.z = angle + 0.20;
        engine.add(cascade);
      }

      // Hot-section turbine wheel, primary nozzle and tapered exhaust plug.
      const turbineRotor = new THREE.Group();
      turbineRotor.name = "LEAP-1A seven-row low-pressure turbine rotor";
      turbineRotor.position.z = 1.55;
      const turbineRing = new THREE.Mesh(new THREE.TorusGeometry(0.59, 0.034, 10, 64), hotSectionMetal);
      turbineRotor.add(turbineRing);
      const turbineStages = [
        { root: 0.13, tip: 0.58, chord: 0.15, tipChord: 0.070, blades: 32, offset: -0.30 },
        { root: 0.13, tip: 0.56, chord: 0.145, tipChord: 0.067, blades: 30, offset: -0.20 },
        { root: 0.12, tip: 0.54, chord: 0.14, tipChord: 0.064, blades: 28, offset: -0.10 },
        { root: 0.12, tip: 0.51, chord: 0.135, tipChord: 0.061, blades: 26, offset: 0.00 },
        { root: 0.11, tip: 0.48, chord: 0.13, tipChord: 0.058, blades: 24, offset: 0.10 },
        { root: 0.11, tip: 0.45, chord: 0.125, tipChord: 0.055, blades: 22, offset: 0.20 },
        { root: 0.10, tip: 0.42, chord: 0.12, tipChord: 0.052, blades: 20, offset: 0.30 }
      ];
      for (const stage of turbineStages) {
        const stageGeometry = createTurbofanFanBladeGeometry(
          stage.root, stage.tip, stage.chord, stage.tipChord, 0.18, 18, 10
        );
        addRotorBladeRow(turbineRotor, stageGeometry, hotSectionMetal, stage.blades, stage.offset);
      }
      engine.add(turbineRotor);
      this.engineCoreFans.push(turbineRotor);

      const nozzleOuter = new THREE.Mesh(new THREE.TorusGeometry(0.925, 0.060, 14, 88), metal);
      nozzleOuter.position.z = 2.44;
      engine.add(nozzleOuter);
      const nozzleInner = new THREE.Mesh(new THREE.TorusGeometry(0.695, 0.035, 12, 80), hotSectionMetal);
      nozzleInner.position.z = 2.42;
      engine.add(nozzleInner);
      const coreRing = new THREE.Mesh(new THREE.TorusGeometry(0.50, 0.028, 10, 72), metal);
      coreRing.position.z = 2.20;
      engine.add(coreRing);
      const exhaustPlug = new THREE.Mesh(
        new THREE.ConeGeometry(0.39, 0.98, 48, 2),
        hotSectionMetal
      );
      exhaustPlug.rotation.x = Math.PI / 2;
      exhaustPlug.position.z = 1.93;
      exhaustPlug.castShadow = true;
      engine.add(exhaustPlug);

      // Swept pylon overlaps both nacelle crown and wing underside, without
      // projecting through the upper wing skin.
      const pylon = new THREE.Mesh(createVerticalFinGeometry([
        { height: 0.0, chord: 2.95, leadingZ: -1.55 },
        { height: 0.18, chord: 2.82, leadingZ: -1.48 },
        { height: 0.44, chord: 2.34, leadingZ: -1.10 },
        { height: 0.68, chord: 1.72, leadingZ: -0.55 }
      ], 0.16, 12, 26), white);
      pylon.name = "Swept engine-to-wing pylon fairing";
      pylon.position.set(0, 0.27, 0.08);
      pylon.castShadow = true;
      pylon.receiveShadow = true;
      engine.add(pylon);

      this.aircraft.add(engine);
      this.collisionMeshes.push(nacelle);

      // LEAP-1A has no afterburner. This restrained hot-core shader belongs
      // inside the primary nozzle, not beyond the exhaust as a flame cone.
      const coreGlow = new THREE.Mesh(new THREE.CircleGeometry(0.42, 64), new THREE.ShaderMaterial({
        uniforms: { uPower: { value: 0 } },
        vertexShader: `
          varying vec2 vUv;
          void main() {
            vUv = uv;
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          }
        `,
        fragmentShader: `
          precision highp float;
          uniform float uPower;
          varying vec2 vUv;
          void main() {
            vec2 p = vUv * 2.0 - 1.0;
            float r = length(p);
            float core = exp(-r * r * 8.0);
            float halo = exp(-r * r * 2.5);
            float alpha = clamp((core * 0.42 + halo * 0.10) * uPower, 0.0, 0.40);
            vec3 colour = mix(vec3(0.85, 0.24, 0.06), vec3(1.0, 0.69, 0.36), core);
            gl_FragColor = vec4(colour, alpha);
          }
        `,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
        toneMapped: false
      }));
      coreGlow.position.set(0, 0, 2.34);
      coreGlow.visible = false;
      engine.add(coreGlow);
      this.engineGlow.push(coreGlow);
    }
    this.aircraft.add(horizontalStabilizer);
    this.horizontalStabilizerAssembly = horizontalStabilizer;

    // Correctly scaled swept fin and its separately hinged rudder.
    const fin = new THREE.Mesh(createVerticalFinGeometry(A320_FIN_STATIONS, 0.10, 16, 24), white);
    fin.name = "Vertical stabilizer";
    fin.castShadow = true;
    fin.receiveShadow = true;
    this.aircraft.add(fin);
    this.collisionMeshes.push(fin);
    const rudderHeightStart = 2.05;
    const rudderHeightEnd = 8.54;
    const rudderCentreHeight = (rudderHeightStart + rudderHeightEnd) * 0.5;
    const rudderHingeFraction = 0.715;
    const rudderRoot = verticalSurfacePointAtHeight(A320_FIN_STATIONS, rudderCentreHeight);
    const rudder = new THREE.Group();
    rudder.name = "Swept, conformal A320neo rudder";
    rudder.position.set(
      rudderRoot.centreX ?? 0,
      rudderCentreHeight,
      rudderRoot.leadingZ + rudderRoot.chord * rudderHingeFraction
    );
    const rudderPanel = new THREE.Mesh(
      createVerticalFinPanelGeometry(
        A320_FIN_STATIONS,
        rudderHeightStart,
        rudderHeightEnd,
        rudderHingeFraction,
        0.985,
        0.10,
        0.035,
        28,
        32
      ),
      controlSkin
    );
    rudderPanel.name = "Rudder airfoil skin and tapered trailing edge";
    rudderPanel.castShadow = true;
    rudderPanel.receiveShadow = true;
    rudder.add(rudderPanel);
    this.aircraft.add(rudder);
    this.movingSurfaces.push({ group: rudder, kind: "rudder", side: 0, baseZ: rudder.position.z, baseY: rudder.position.y });
    this.collisionMeshes.push(rudderPanel);

    const rudderHingePoints: THREE.Vector3[] = [];
    for (let sample = 0; sample <= 28; sample++) {
      const height = THREE.MathUtils.lerp(rudderHeightStart, rudderHeightEnd, sample / 28);
      const section = verticalSurfacePointAtHeight(A320_FIN_STATIONS, height);
      rudderHingePoints.push(new THREE.Vector3(
        section.centreX ?? 0,
        height,
        section.leadingZ + section.chord * rudderHingeFraction
      ));
    }
    const rudderHingeCurve = new THREE.CatmullRomCurve3(rudderHingePoints);
    const rudderHingeSeam = new THREE.Mesh(
      new THREE.TubeGeometry(rudderHingeCurve, 64, 0.010, 6, false),
      controlSeam
    );
    this.aircraft.add(rudderHingeSeam);

    // A320neo main gear: two retractable legs on the published 7.59 m
    // track, each carrying a true twin-wheel axle (not tandem wheels).
    for (const side of [-1, 1]) {
      const gear = new THREE.Group();
      gear.name = side < 0 ? "Left retractable twin-wheel main gear" : "Right retractable twin-wheel main gear";
      gear.position.set(side * A320_MAIN_GEAR_TRACK_M / 2, -0.45, -A320_MAIN_GEAR_STATION_M);
      const strut = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.19, 1.75, 16), metal);
      strut.position.set(0, -0.88, 0);
      gear.add(strut);
      const torqueLink = new THREE.Mesh(new THREE.BoxGeometry(0.10, 0.68, 0.18), metal);
      torqueLink.position.set(0, -1.25, -0.05);
      gear.add(torqueLink);
      const axle = new THREE.Group();
      axle.name = "Main-gear twin tyre axle and lower oleo";
      const lowerOleo = new THREE.Mesh(new THREE.CylinderGeometry(0.085, 0.11, 0.82, 14), metal);
      lowerOleo.position.set(0, -1.46, 0);
      axle.add(lowerOleo);
      for (const wheelSide of [-1, 1]) {
        const wheel = new THREE.Mesh(
          new THREE.CylinderGeometry(A320_MAIN_TIRE_RADIUS_M, A320_MAIN_TIRE_RADIUS_M, 0.4318, 40, 1, false),
          rubber
        );
        wheel.rotation.z = Math.PI / 2;
        wheel.position.set(wheelSide * A320_MAIN_TIRE_CENTRE_SPACING_M / 2, -1.8658, 0);
        wheel.castShadow = true;
        wheel.receiveShadow = true;
        axle.add(wheel);
        this.wheelMeshes.push(wheel);
        const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.20, 0.20, 0.44, 24), metal);
        hub.rotation.z = Math.PI / 2;
        hub.position.copy(wheel.position);
        axle.add(hub);
      }
      const bogie = new THREE.Mesh(new THREE.BoxGeometry(1.08, 0.17, 0.22), metal);
      bogie.position.set(0, -1.52, 0);
      axle.add(bogie);
      gear.add(axle);
      this.aircraft.add(gear);
      gear.traverse(object => {
        const mesh = object as THREE.Mesh;
        if (mesh.isMesh) this.collisionMeshes.push(mesh);
      });
      this.mainGearAssemblies.push({ group: gear, side, axle });

      const baySurface = surfacePointAtSpan(A320_WING_STATIONS, 3.65);
      const door = new THREE.Group();
      door.name = `${side < 0 ? "Left" : "Right"} flush main-gear bay panel`;
      door.position.set(
        side * 3.65,
        baySurface.baseY + airfoilLowerSurfaceOffset(0.50, baySurface.chord, 0.115) - 0.018,
        -A320_MAIN_GEAR_STATION_M - 0.89
      );
      const panel = new THREE.Mesh(createRoundedAccessPanelGeometry(0.86, 1.78, 0.025, 0.13), white);
      panel.position.z = 0.89;
      panel.castShadow = true;
      panel.receiveShadow = true;
      door.add(panel);
      this.aircraft.add(door);
      this.mainGearDoors.push({ group: door, side });
      this.collisionMeshes.push(panel);
    }

    // The nose leg retracts forward and carries a separate twin-wheel axle.
    const noseGear = new THREE.Group();
    noseGear.name = "Steerable retractable twin-wheel nose gear";
    noseGear.position.set(0, -0.35, -A320_NOSE_GEAR_STATION_M);
    const noseStrut = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.15, 1.55, 14), metal);
    noseStrut.position.y = -0.8;
    noseGear.add(noseStrut);
    const noseAxle = new THREE.Group();
    noseAxle.name = "Nose-gear twin tyre fork and lower oleo";
    const noseLowerOleo = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.095, 0.72, 12), metal);
    noseLowerOleo.position.set(0, -1.43, 0);
    noseAxle.add(noseLowerOleo);
    const fork = new THREE.Mesh(new THREE.BoxGeometry(0.58, 0.60, 0.22), metal);
    fork.position.set(0, -1.52, 0);
    noseAxle.add(fork);
    noseGear.add(noseAxle);
    for (const wheelSide of [-1, 1]) {
      const noseWheel = new THREE.Mesh(
        new THREE.CylinderGeometry(A320_NOSE_TIRE_RADIUS_M, A320_NOSE_TIRE_RADIUS_M, 0.22352, 36),
        rubber
      );
      noseWheel.rotation.z = Math.PI / 2;
      noseWheel.position.set(wheelSide * A320_NOSE_TIRE_CENTRE_SPACING_M / 2, -2.169, 0);
      noseWheel.castShadow = true;
      noseAxle.add(noseWheel);
      this.wheelMeshes.push(noseWheel);
      const noseHub = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.13, 0.25, 20), metal);
      noseHub.rotation.z = Math.PI / 2;
      noseHub.position.copy(noseWheel.position);
      noseAxle.add(noseHub);
    }
    this.aircraft.add(noseGear);
    noseGear.traverse(object => {
      const mesh = object as THREE.Mesh;
      if (mesh.isMesh) this.collisionMeshes.push(mesh);
    });
    this.noseGearAssembly = noseGear;
    this.noseGearAxleAssembly = noseAxle;

    // Two belly doors follow the rounded fuselage underside and pivot away
    // from the nose-leg bay without a floating rectangular slab.
    for (const side of [-1, 1]) {
      const noseDoor = new THREE.Group();
      noseDoor.name = `${side < 0 ? "Left" : "Right"} flush nose-gear bay door`;
      noseDoor.position.set(side * 0.19, -1.705, -14.55);
      const panel = new THREE.Mesh(createRoundedAccessPanelGeometry(0.34, 1.35, 0.020, 0.045), white);
      panel.position.z = 0.675;
      panel.castShadow = true;
      panel.receiveShadow = true;
      noseDoor.add(panel);
      this.aircraft.add(noseDoor);
      this.noseGearDoors.push(noseDoor);
      this.collisionMeshes.push(panel);
    }

    // Passenger windows are mounted on the true circular fuselage section,
    // with their oval axes aligned vertically and longitudinally.
    const passengerWindowGeometry = new THREE.SphereGeometry(1, 24, 18);
    const passengerWindowMaterial = new THREE.MeshPhysicalMaterial({
      color: 0x142b36, metalness: 0.08, roughness: 0.12, clearcoat: 0.92,
      clearcoatRoughness: 0.12
    });
    const passengerWindows = new THREE.InstancedMesh(passengerWindowGeometry, passengerWindowMaterial, 54);
    const windowDummy = new THREE.Object3D();
    let windowIndex = 0;
    for (const side of [-1, 1]) {
      const angle = side > 0 ? 0.13 : Math.PI - 0.13;
      for (let index = 0; index < 27; index++) {
        const z = -11.9 + index * 0.80;
        if (
          Math.abs(z - A320_DOOR_REFERENCE_STATIONS.forwardOverwingExit) < 0.43 ||
          Math.abs(z - A320_DOOR_REFERENCE_STATIONS.aftOverwingExit) < 0.43
        ) continue;
        const point = fuselageSurfacePointAt(A320_FUSELAGE_STATIONS, z, angle, 1.008);
        const radiusX = Math.max(1e-6, Math.hypot(point.x, point.y));
        const section = A320_FUSELAGE_STATIONS.reduce((best, current) =>
          Math.abs(current.z - z) < Math.abs(best.z - z) ? current : best
        );
        const tangent = new THREE.Vector3(
          -Math.sin(angle) * section.radiusX,
          Math.cos(angle) * section.radiusY,
          0
        ).normalize();
        const longitudinal = new THREE.Vector3(0, 0, 1);
        const outward = tangent.clone().cross(longitudinal).normalize();
        const basis = new THREE.Matrix4().makeBasis(tangent, longitudinal, outward);
        windowDummy.position.copy(point);
        windowDummy.quaternion.setFromRotationMatrix(basis);
        windowDummy.scale.set(0.115, 0.16, 0.026);
        windowDummy.updateMatrix();
        passengerWindows.setMatrixAt(windowIndex++, windowDummy.matrix);
      }

      const doorWindowMaterial = new THREE.MeshPhysicalMaterial({
        color: 0x17303d, roughness: 0.14, metalness: 0.04,
        clearcoat: 1, clearcoatRoughness: 0.10
      });
      const doorHandleMaterial = new THREE.MeshStandardMaterial({
        color: 0x3e4a52, roughness: 0.48, metalness: 0.62
      });
      const doorPortholeGeometry = new THREE.SphereGeometry(1, 20, 16);

      const surfaceFrameAt = (z: number, angle: number): {
        point: THREE.Vector3;
        orientation: THREE.Matrix4;
      } => {
        const point = fuselageSurfacePointAt(A320_FUSELAGE_STATIONS, z, angle, 1.014);
        const section = A320_FUSELAGE_STATIONS.reduce((best, current) =>
          Math.abs(current.z - z) < Math.abs(best.z - z) ? current : best
        );
        const tangent = new THREE.Vector3(
          -Math.sin(angle) * section.radiusX,
          Math.cos(angle) * section.radiusY,
          0
        ).normalize();
        const longitudinal = new THREE.Vector3(0, 0, 1);
        const outward = new THREE.Vector3(point.x, point.y, 0).normalize();
        return {
          point,
          orientation: new THREE.Matrix4().makeBasis(tangent, longitudinal, outward)
        };
      };

      const addFuselageDoorOutline = (
        zCentre: number,
        halfLongitudinalWidth: number,
        halfVerticalAngle: number,
        label: string,
        verticalAngleOffset = 0
      ): void => {
        // On both sides positive vertical offsets move the door toward the
        // crown; negative offsets move cargo hatches toward the belly.
        const centreAngle = side > 0 ? verticalAngleOffset : Math.PI - verticalAngleOffset;
        const zMin = zCentre - halfLongitudinalWidth;
        const zMax = zCentre + halfLongitudinalWidth;
        const angleMin = centreAngle - halfVerticalAngle;
        const angleMax = centreAngle + halfVerticalAngle;
        const cornerZ = Math.min(0.12, halfLongitudinalWidth * 0.20);
        const cornerAngle = Math.min(0.055, halfVerticalAngle * 0.16);
        const shape = new THREE.Shape();
        shape.moveTo(zMin + cornerZ, angleMin);
        shape.lineTo(zMax - cornerZ, angleMin);
        shape.quadraticCurveTo(zMax, angleMin, zMax, angleMin + cornerAngle);
        shape.lineTo(zMax, angleMax - cornerAngle);
        shape.quadraticCurveTo(zMax, angleMax, zMax - cornerZ, angleMax);
        shape.lineTo(zMin + cornerZ, angleMax);
        shape.quadraticCurveTo(zMin, angleMax, zMin, angleMax - cornerAngle);
        shape.lineTo(zMin, angleMin + cornerAngle);
        shape.quadraticCurveTo(zMin, angleMin, zMin + cornerZ, angleMin);
        const perimeter = shape.getPoints(10).slice(0, -1).map(point =>
          fuselageSurfacePointAt(A320_FUSELAGE_STATIONS, point.x, point.y, 1.007)
        );
        // A line-loop is one screen pixel wide and vanishes at distance.
        // Build a thin tubular seam from explicit straight segments instead of
        // Catmull-Rom interpolation, which would bow the rectangular door rails.
        const perimeterPath = new THREE.CurvePath<THREE.Vector3>();
        for (let index = 0; index < perimeter.length; index++) {
          perimeterPath.add(new THREE.LineCurve3(
            perimeter[index],
            perimeter[(index + 1) % perimeter.length]
          ));
        }
        const outline = new THREE.Mesh(
          new THREE.TubeGeometry(perimeterPath, perimeter.length * 3, 0.009, 6, false),
          new THREE.MeshStandardMaterial({ color: 0x303b42, roughness: 0.62, metalness: 0.18 })
        );
        outline.name = `${side < 0 ? "Left" : "Right"} ${label} tall rounded-rectangle seam`;
        outline.castShadow = false;
        this.aircraft.add(outline);

        if (label.includes("passenger")) {
          // Airbus passenger doors carry a small oval viewing window and a
          // recessed external handle. Both are mounted tangent to the body.
          const portholeAngle = centreAngle + (side > 0 ? 0.29 : -0.29);
          const portholeFrame = surfaceFrameAt(zCentre, portholeAngle);
          const porthole = new THREE.Mesh(doorPortholeGeometry, doorWindowMaterial);
          porthole.name = `${label} inspection window`;
          porthole.position.copy(portholeFrame.point);
          porthole.quaternion.setFromRotationMatrix(portholeFrame.orientation);
          porthole.scale.set(0.12, 0.12, 0.026);
          this.aircraft.add(porthole);

          const handleAngle = centreAngle + (side > 0 ? -0.27 : 0.27);
          const handleFrame = surfaceFrameAt(zCentre + 0.23, handleAngle);
          const handle = new THREE.Mesh(
            new THREE.BoxGeometry(0.16, 0.055, 0.022),
            doorHandleMaterial
          );
          handle.name = `${label} recessed handle`;
          handle.position.copy(handleFrame.point);
          handle.quaternion.setFromRotationMatrix(handleFrame.orientation);
          this.aircraft.add(handle);
        }
      };

      // Airbus nose-referenced door stations (m): passenger 5.04 / 29.53;
      // overwing exits 14.43 / 15.28; cargo 8.16 / 22.69 / 26.29.
      addFuselageDoorOutline(
        A320_DOOR_REFERENCE_STATIONS.forwardPassenger,
        0.40,
        0.47,
        "forward passenger"
      );
      addFuselageDoorOutline(
        A320_DOOR_REFERENCE_STATIONS.aftPassenger,
        0.40,
        0.47,
        "aft passenger"
      );
      addFuselageDoorOutline(
        A320_DOOR_REFERENCE_STATIONS.forwardOverwingExit,
        0.42,
        0.19,
        "forward overwing exit",
        0.44
      );
      addFuselageDoorOutline(
        A320_DOOR_REFERENCE_STATIONS.aftOverwingExit,
        0.42,
        0.19,
        "aft overwing exit",
        0.44
      );

      // Cargo compartment doors appear on the starboard/right fuselage side only.
      // Convert their published vertical clear height into a half-angle around
      // the fuselage section, compensating for the lower-side (-0.36 rad) offset.
      if (side > 0) {
        const cargoVerticalOffset = -0.36;
        const cargoAngleForHeight = (height: number): number =>
          Math.asin(height / (2 * 1.975 * Math.cos(cargoVerticalOffset)));
        addFuselageDoorOutline(
          A320_DOOR_REFERENCE_STATIONS.forwardCargo,
          A320_CARGO_DOOR_DIMENSIONS.forward.width / 2,
          cargoAngleForHeight(A320_CARGO_DOOR_DIMENSIONS.forward.height),
          "forward cargo",
          cargoVerticalOffset
        );
        addFuselageDoorOutline(
          A320_DOOR_REFERENCE_STATIONS.aftCargo,
          A320_CARGO_DOOR_DIMENSIONS.aft.width / 2,
          cargoAngleForHeight(A320_CARGO_DOOR_DIMENSIONS.aft.height),
          "aft cargo",
          cargoVerticalOffset
        );
        addFuselageDoorOutline(
          A320_DOOR_REFERENCE_STATIONS.bulkCargo,
          A320_CARGO_DOOR_DIMENSIONS.bulk.width / 2,
          Math.asin(A320_CARGO_DOOR_DIMENSIONS.bulk.height / (2 * 1.975 * Math.cos(-0.33))),
          "bulk cargo",
          -0.33
        );
      }

      const staticPort = new THREE.Mesh(new THREE.CircleGeometry(0.045, 16), darkBlue);
      const staticPoint = fuselageSurfacePointAt(A320_FUSELAGE_STATIONS, -2.5, angle, 1.012);
      staticPort.position.copy(staticPoint);
      const outward = new THREE.Vector3(staticPoint.x, staticPoint.y, 0).normalize();
      staticPort.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), outward);
      this.aircraft.add(staticPort);
    }
    passengerWindows.count = windowIndex;
    passengerWindows.instanceMatrix.needsUpdate = true;
    passengerWindows.castShadow = false;
    this.aircraft.add(passengerWindows);

    // Four front windshields plus two side sliding panes, each a discrete
    // glass panel on the upper nose crown. The angles straddle the top centreline
    // (pi/2), rather than placing panes in three repeated longitudinal bands.
    const cockpitPaneProfiles = [
      { name: "right outer windscreen", zFront: -16.62, zRear: -15.58, frontAngleMin: 0.42, frontAngleMax: 0.93, rearAngleMin: 0.47, rearAngleMax: 0.97 },
      { name: "right inner windscreen", zFront: -16.72, zRear: -15.48, frontAngleMin: 1.02, frontAngleMax: 1.51, rearAngleMin: 1.04, rearAngleMax: 1.53 },
      { name: "left inner windscreen", zFront: -16.72, zRear: -15.48, frontAngleMin: 1.63, frontAngleMax: 2.12, rearAngleMin: 1.61, rearAngleMax: 2.10 },
      { name: "left outer windscreen", zFront: -16.62, zRear: -15.58, frontAngleMin: 2.20, frontAngleMax: 2.71, rearAngleMin: 2.17, rearAngleMax: 2.67 },
      { name: "right sliding window", zFront: -16.02, zRear: -15.18, frontAngleMin: 0.15, frontAngleMax: 0.37, rearAngleMin: 0.17, rearAngleMax: 0.40 },
      { name: "left sliding window", zFront: -16.02, zRear: -15.18, frontAngleMin: 2.77, frontAngleMax: 2.99, rearAngleMin: 2.74, rearAngleMax: 2.97 }
    ] as const;
    for (const profile of cockpitPaneProfiles) {
      const gasketProfile = {
        zFront: profile.zFront - 0.018,
        zRear: profile.zRear + 0.018,
        frontAngleMin: profile.frontAngleMin - 0.014,
        frontAngleMax: profile.frontAngleMax + 0.014,
        rearAngleMin: profile.rearAngleMin - 0.014,
        rearAngleMax: profile.rearAngleMax + 0.014
      };
      const glassProfile = {
        zFront: profile.zFront + 0.008,
        zRear: profile.zRear - 0.008,
        frontAngleMin: profile.frontAngleMin + 0.014,
        frontAngleMax: profile.frontAngleMax - 0.014,
        rearAngleMin: profile.rearAngleMin + 0.014,
        rearAngleMax: profile.rearAngleMax - 0.014
      };
      const gasket = new THREE.Mesh(
        createFuselagePaneGeometry(A320_FUSELAGE_STATIONS, gasketProfile, 28, 24, 1.004),
        cockpitGasket
      );
      gasket.name = `${profile.name} perimeter gasket`;
      gasket.castShadow = false;
      gasket.renderOrder = 5;
      this.aircraft.add(gasket);

      const pane = new THREE.Mesh(
        createFuselagePaneGeometry(A320_FUSELAGE_STATIONS, glassProfile, 28, 24, 1.010),
        glass
      );
      pane.name = `${profile.name} laminated blue-grey glazing`;
      pane.castShadow = false;
      pane.renderOrder = 6;
      this.aircraft.add(pane);
    }

    // Slim centre posts and inter-pane mullions follow the cockpit shell.
    const windscreenFrame = new THREE.MeshStandardMaterial({
      color: 0x17232a, metalness: 0.35, roughness: 0.42
    });
    for (const angle of [0.975, 1.575, 2.145]) {
      const points: THREE.Vector3[] = [];
      for (let sample = 0; sample <= 16; sample++) {
        const z = THREE.MathUtils.lerp(-16.69, -15.51, sample / 16);
        points.push(fuselageSurfacePointAt(A320_FUSELAGE_STATIONS, z, angle, 1.013));
      }
      const mullion = new THREE.Mesh(
        new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points), 32, 0.014, 8, false),
        windscreenFrame
      );
      mullion.name = "Cockpit windshield vertical mullion";
      mullion.castShadow = false;
      this.aircraft.add(mullion);
    }

    // Flush anti-collision lenses replace the old floating point-light beacon.
    for (const y of [1.88, -1.88]) {
      const lens = new THREE.Mesh(
        new THREE.SphereGeometry(0.11, 16, 10),
        new THREE.MeshStandardMaterial({ color: 0x3a0909, emissive: 0xff241c, emissiveIntensity: 0.05, roughness: 0.2 })
      );
      lens.scale.set(1, 0.42, 1.5);
      lens.position.set(0, y, 2.5);
      this.aircraft.add(lens);
      this.antiCollisionBeacons.push(lens);
    }

    // Passenger cabin furnishings are inside the pressure shell. Instancing
    // keeps this interior at one draw call per seat component type.
    const cabinFloor = new THREE.Mesh(new THREE.BoxGeometry(2.70, 0.12, 20.0), darkBlue);
    cabinFloor.position.set(0, -1.42, 4.5);
    this.aircraft.add(cabinFloor);
    const seatShellMaterial = new THREE.MeshStandardMaterial({ color: 0x24445d, roughness: 0.86 });
    const seatCushionMaterial = new THREE.MeshStandardMaterial({ color: 0x4a7089, roughness: 0.92 });
    const seatShell = new THREE.InstancedMesh(new THREE.BoxGeometry(0.40, 0.70, 0.48), seatShellMaterial, 156);
    const seatCushions = new THREE.InstancedMesh(new THREE.BoxGeometry(0.38, 0.11, 0.44), seatCushionMaterial, 156);
    const seatBacks = new THREE.InstancedMesh(new THREE.BoxGeometry(0.40, 0.62, 0.13), seatCushionMaterial, 156);
    const seatDummy = new THREE.Object3D();
    let seatIndex = 0;
    for (let row = 0; row < 26; row++) {
      const z = -4.4 + row * 0.74;
      for (const x of [-1.22, -0.80, -0.38, 0.38, 0.80, 1.22]) {
        seatDummy.position.set(x, -0.96, z);
        seatDummy.rotation.y = Math.PI;
        seatDummy.scale.set(1, 1, 1);
        seatDummy.updateMatrix();
        seatShell.setMatrixAt(seatIndex, seatDummy.matrix);
        seatDummy.position.set(x, -0.60, z + 0.04);
        seatDummy.updateMatrix();
        seatBacks.setMatrixAt(seatIndex, seatDummy.matrix);
        seatDummy.position.set(x, -1.29, z - 0.08);
        seatDummy.updateMatrix();
        seatCushions.setMatrixAt(seatIndex, seatDummy.matrix);
        seatIndex++;
      }
    }
    seatShell.count = seatCushions.count = seatBacks.count = seatIndex;
    seatShell.instanceMatrix.needsUpdate = seatCushions.instanceMatrix.needsUpdate = seatBacks.instanceMatrix.needsUpdate = true;
    this.aircraft.add(seatShell, seatCushions, seatBacks);

    // Two pilot seats, side consoles, and the instrument deck all fit inside
    // the 3.95 m pressure shell. The eye point is aft of the windshield and
    // forward of the main instrument panel.
    this.buildCockpit(darkBlue, navy, metal);

    // Dual retractable landing lights are mounted just aft of the nose radome.
    for (const side of [-1, 1]) {
      const lens = new THREE.Mesh(
        new THREE.SphereGeometry(0.12, 16, 12),
        new THREE.MeshStandardMaterial({ color: 0xe8f3ff, emissive: 0xcadfff, emissiveIntensity: 0.02 })
      );
      lens.scale.set(1.35, 0.75, 0.42);
      lens.position.set(side * 0.88, -0.36, -16.7);
      this.aircraft.add(lens);
      const target = new THREE.Object3D();
      target.position.set(side * 1.35, -1.25, -52);
      this.aircraft.add(target);
      const light = new THREE.SpotLight(0xddeeff, 0, 105, Math.PI / 5.5, 0.55, 1.4);
      light.position.copy(lens.position);
      light.target = target;
      this.aircraft.add(light);
      this.landingLights.push(light);
    }
    // Keep a complete triangle-mesh inventory for future broad/narrow-phase
    // collision integration, including movable panels, landing gear and cabin.
    const meshInventory = new Set(this.collisionMeshes);
    this.aircraft.traverse(object => {
      const mesh = object as THREE.Mesh;
      if (mesh.isMesh) meshInventory.add(mesh);
    });
    this.collisionMeshes.splice(0, this.collisionMeshes.length, ...meshInventory);
    this.aircraft.userData["collisionMeshes"] = this.collisionMeshes;
    this.aircraft.userData["colliderMeshCount"] = this.collisionMeshes.length;
    this.aircraft.userData["groundContactLayout"] = A320_WHEEL_CONTACTS.map(toSceneWheelContact);
  }

  private buildCockpit(dark: THREE.Material, blue: THREE.Material, metal: THREE.Material): void {
    const cockpit = new THREE.Group();
    cockpit.name = "A320neo six-display flight deck";
    const inner = new THREE.MeshStandardMaterial({ color: 0x25343e, roughness: 0.88 });
    const panelEdge = new THREE.MeshStandardMaterial({ color: 0x111d25, metalness: 0.2, roughness: 0.5 });
    const switchGreen = new THREE.MeshStandardMaterial({ color: 0x1d4b42, emissive: 0x174b2d, emissiveIntensity: 0.25 });
    const floor = new THREE.Mesh(new THREE.BoxGeometry(2.70, 0.12, 7.4), inner);
    floor.position.set(0, -1.43, -5.5);
    cockpit.add(floor);
    const leftConsole = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.32, 5.2), dark);
    leftConsole.position.set(-1.55, -0.99, -6.6);
    cockpit.add(leftConsole);
    const rightConsole = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.32, 5.2), dark);
    rightConsole.position.set(1.55, -0.99, -6.6);
    cockpit.add(rightConsole);

    // Main instrument panel with four primary flight/navigation displays and
    // the two central ECAM screens in their own column.
    const mainPanel = new THREE.Mesh(new THREE.BoxGeometry(3.0, 1.45, 0.42), panelEdge);
    mainPanel.position.set(0, 0.50, -11.03);
    mainPanel.rotation.x = -0.08;
    cockpit.add(mainPanel);
    const screens = [
      { x: -1.08, y: 0.78, kind: "PFD" },
      { x: -0.36, y: 0.78, kind: "ND" },
      { x: 0.36, y: 0.78, kind: "ND" },
      { x: 1.08, y: 0.78, kind: "PFD" },
      { x: -0.33, y: 0.08, kind: "ECAM" },
      { x: 0.33, y: 0.08, kind: "ECAM" }
    ];
    for (const p of screens) {
      const width = p.kind === "ECAM" ? 0.58 : 0.66;
      const height = p.kind === "ECAM" ? 0.52 : 0.60;
      const frame = new THREE.Mesh(new THREE.BoxGeometry(width + 0.085, height + 0.085, 0.105), dark);
      frame.position.set(p.x, p.y, -10.78);
      cockpit.add(frame);
      const canvas = document.createElement("canvas");
      canvas.width = 512;
      canvas.height = 360;
      const texture = new THREE.CanvasTexture(canvas);
      texture.colorSpace = THREE.SRGBColorSpace;
      texture.anisotropy = 2;
      const display = new THREE.Mesh(
        new THREE.PlaneGeometry(width, height),
        new THREE.MeshBasicMaterial({ map: texture, toneMapped: false })
      );
      display.position.set(p.x, p.y, -10.72);
      cockpit.add(display);
      this.screenCanvases.push({ canvas, texture, kind: p.kind });
    }

    // Glareshield/FCU with four rotary selectors and readable mode windows.
    const glare = new THREE.Mesh(new THREE.BoxGeometry(2.64, 0.26, 0.66), dark);
    glare.position.set(0, 1.30, -10.78);
    cockpit.add(glare);
    const labels = ["SPD", "HDG", "ALT", "V/S"];
    labels.forEach((label, index) => {
      const x = -0.99 + index * 0.66;
      const labelMesh = this.makeTextPlate(label, 0.47, 0.16, 0x101f28, 0xc4d1d6);
      labelMesh.position.set(x, 1.39, -10.42);
      cockpit.add(labelMesh);
      const window = new THREE.Mesh(new THREE.BoxGeometry(0.48, 0.17, 0.08), panelEdge);
      window.position.set(x, 1.20, -10.4);
      cockpit.add(window);
      const knob = new THREE.Mesh(new THREE.CylinderGeometry(0.105, 0.105, 0.12, 20), metal);
      knob.rotation.x = Math.PI / 2;
      knob.position.set(x, 1.08, -10.39);
      cockpit.add(knob);
      this.registerClickable(knob, `fcu-${label.toLowerCase()}`);
    });

    // Separate captain/first-officer seats with restrained, recognisable frames.
    for (const side of [-1, 1]) {
      const seat = new THREE.Group();
      seat.name = side < 0 ? "Captain seat" : "First officer seat";
      seat.position.set(side * 1.16, 0, -5.9);
      const pedestal = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.15, 0.92, 12), metal);
      pedestal.position.y = -1.00;
      seat.add(pedestal);
      const cushion = new THREE.Mesh(new THREE.BoxGeometry(0.78, 0.18, 0.76), blue);
      cushion.position.set(0, -0.64, 0);
      seat.add(cushion);
      const back = new THREE.Mesh(new THREE.BoxGeometry(0.78, 1.18, 0.20), blue);
      back.position.set(0, -0.04, 0.28);
      back.rotation.x = -0.12;
      seat.add(back);
      const headrest = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.30, 0.22), inner);
      headrest.position.set(0, 0.68, 0.34);
      seat.add(headrest);
      for (const armSide of [-1, 1]) {
        const arm = new THREE.Mesh(new THREE.BoxGeometry(0.10, 0.09, 0.62), metal);
        arm.position.set(armSide * 0.43, -0.32, -0.02);
        seat.add(arm);
      }
      cockpit.add(seat);

      // Airbus side-stick and pedestal-mounted rudder pedal pair.
      const stickBase = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.22, 0.16, 18), dark);
      stickBase.position.set(side * 1.48, -0.96, -7.0);
      cockpit.add(stickBase);
      const stick = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.08, 0.58, 14), metal);
      stick.position.set(side * 1.48, -0.60, -7.0);
      stick.rotation.z = -side * 0.09;
      cockpit.add(stick);
      this.cockpitSticks.push(stick);
      const stickGrip = new THREE.Mesh(new THREE.BoxGeometry(0.20, 0.15, 0.13), blue);
      stickGrip.position.set(side * 1.48, -0.30, -7.0);
      cockpit.add(stickGrip);
      this.registerClickable(stickGrip, "sidestick");
      const pedalRail = new THREE.Mesh(new THREE.BoxGeometry(0.70, 0.08, 0.25), metal);
      pedalRail.position.set(side * 0.73, -1.15, -9.65);
      cockpit.add(pedalRail);
      const pedal = new THREE.Mesh(new THREE.BoxGeometry(0.23, 0.31, 0.16), dark);
      pedal.position.set(side * 0.73, -0.96, -9.72);
      pedal.rotation.x = -0.32;
      cockpit.add(pedal);
      this.cockpitRudderPedals.push(pedal);
    }

    // Centre pedestal: two thrust levers, speed-brake/flap levers,
    // parking-brake selector and twin MCDU units.
    const centrePedestal = new THREE.Mesh(new THREE.BoxGeometry(1.48, 0.45, 3.15), blue);
    centrePedestal.position.set(0, -0.88, -5.9);
    centrePedestal.rotation.x = -0.12;
    cockpit.add(centrePedestal);
    for (const side of [-1, 1]) {
      const throttleSlot = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.03, 0.80), panelEdge);
      throttleSlot.position.set(side * 0.28, -0.63, -5.70);
      cockpit.add(throttleSlot);
      const thrustLever = new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.48, 0.16), metal);
      thrustLever.position.set(side * 0.28, -0.42, -5.70);
      thrustLever.rotation.x = -0.30;
      cockpit.add(thrustLever);
      this.cockpitThrottleLevers.push(thrustLever);
      this.registerClickable(thrustLever, "thrust");
      const mcdu = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.12, 0.86), dark);
      mcdu.position.set(side * 0.34, -0.57, -6.68);
      mcdu.rotation.x = -0.35;
      cockpit.add(mcdu);
      const mcduCanvas = document.createElement("canvas");
      mcduCanvas.width = 256;
      mcduCanvas.height = 160;
      const context = mcduCanvas.getContext("2d")!;
      context.fillStyle = "#071a20";
      context.fillRect(0, 0, 256, 160);
      context.fillStyle = "#7bd9a6";
      context.font = "15px monospace";
      context.fillText("MCDU", 12, 24);
      context.fillText("INIT   DATA", 12, 52);
      context.fillText("F-PLN  PERF", 12, 80);
      context.fillText("RAD NAV", 12, 108);
      const texture = new THREE.CanvasTexture(mcduCanvas);
      texture.colorSpace = THREE.SRGBColorSpace;
      const screen = new THREE.Mesh(new THREE.PlaneGeometry(0.52, 0.48), new THREE.MeshBasicMaterial({ map: texture }));
      screen.position.set(side * 0.34, -0.49, -6.65);
      screen.rotation.x = -0.35;
      cockpit.add(screen);
      for (let keyIndex = 0; keyIndex < 18; keyIndex++) {
        const key = new THREE.Mesh(new THREE.BoxGeometry(0.075, 0.045, 0.065), metal);
        key.position.set(side * 0.34 + ((keyIndex % 6) - 2.5) * 0.084, -0.47, -6.93 + Math.floor(keyIndex / 6) * 0.12);
        key.rotation.x = -0.35;
        cockpit.add(key);
        this.registerClickable(key, "mcdu-key");
      }
    }

    const flapHandle = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.36, 0.12), switchGreen);
    flapHandle.position.set(0.60, -0.48, -5.0);
    cockpit.add(flapHandle);
    this.cockpitFlapLever = flapHandle;
    this.registerClickable(flapHandle, "flaps");
    const speedBrake = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.38, 0.14), metal);
    speedBrake.position.set(-0.62, -0.48, -5.0);
    cockpit.add(speedBrake);
    this.cockpitSpeedBrakeLever = speedBrake;
    this.registerClickable(speedBrake, "spoilers");
    const gearHandle = new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.40, 0.12), metal);
    gearHandle.position.set(1.46, -0.52, -5.8);
    cockpit.add(gearHandle);
    this.cockpitGearLever = gearHandle;
    this.registerClickable(gearHandle, "gear");
    const parkingBrake = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.075, 0.36, 12), metal);
    parkingBrake.position.set(-1.42, -0.50, -5.8);
    cockpit.add(parkingBrake);
    this.cockpitParkingBrakeLever = parkingBrake;
    this.registerClickable(parkingBrake, "parking-brake");

    // Side-system panels and overhead panel with distinct switches and labels.
    for (const side of [-1, 1]) {
      const sidePanel = new THREE.Mesh(new THREE.BoxGeometry(0.52, 0.12, 2.8), dark);
      sidePanel.position.set(side * 1.48, -0.72, -6.4);
      sidePanel.rotation.x = -0.05;
      cockpit.add(sidePanel);
      for (let index = 0; index < 8; index++) {
        const knob = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.055, 0.08, 12), metal);
        knob.rotation.x = Math.PI / 2;
        knob.position.set(side * 1.48, -0.63, -7.48 + index * 0.30);
        cockpit.add(knob);
      }
    }
    const overhead = new THREE.Mesh(new THREE.BoxGeometry(2.0, 0.12, 2.35), dark);
    overhead.position.set(0, 1.60, -9.55);
    overhead.rotation.x = -0.48;
    cockpit.add(overhead);
    const switchNames = ["BAT", "APU", "ENG 1", "ENG 2", "BEACON", "NAV", "LAND", "ANTI-ICE", "HYD", "FUEL", "PUMP", "EXT PWR", "WIPER", "SIGNS", "VENT", "EMER"];
    switchNames.forEach((name, index) => {
      const column = index % 4;
      const row = Math.floor(index / 4);
      const x = -0.78 + column * 0.52;
      const z = -10.28 + row * 0.55;
      const sw = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.10, 0.17), index === 1 ? switchGreen : metal);
      sw.position.set(x, 1.54, z);
      sw.rotation.x = -0.48;
      cockpit.add(sw);
      this.registerClickable(sw, `switch-${name.toLowerCase().replaceAll(" ", "-")}`);
      const label = this.makeTextPlate(name, 0.54, 0.12, 0x12212b, 0xb7c8ce);
      label.position.set(x, 1.66, z + 0.11);
      label.rotation.x = -0.48;
      cockpit.add(label);
    });

    this.aircraft.add(cockpit);
  }

  private makeTextPlate(text: string, width: number, height: number, bg: number, fg: number): THREE.Mesh {
    const canvas = document.createElement("canvas");
    canvas.width = 256; canvas.height = 80;
    const ctx = canvas.getContext("2d")!;
    ctx.fillStyle = `#${bg.toString(16).padStart(6, "0")}`;
    ctx.fillRect(0, 0, 256, 80);
    ctx.fillStyle = `#${fg.toString(16).padStart(6, "0")}`;
    ctx.font = "bold 26px Arial";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(text, 128, 40);
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    return new THREE.Mesh(new THREE.PlaneGeometry(width, height), new THREE.MeshBasicMaterial({ map: texture, side: THREE.DoubleSide }));
  }

  private registerClickable(mesh: THREE.Object3D, action: string): void {
    mesh.userData.action = action;
    this.clickable.push(mesh);
  }

  private buildRunway(): void {
    const runwayLayer = new THREE.Group();
    runwayLayer.rotation.y = -THREE.MathUtils.degToRad(this.runwayHeadingDeg);

    const runwayMaps = makePbrSurfaceMaps(31);
    runwayMaps.map.repeat.set(10, 64);
    runwayMaps.roughness.repeat.set(10, 64);
    runwayMaps.normal.repeat.set(10, 64);
    const runwayMaterial = new THREE.MeshPhysicalMaterial({
      color: 0x8b969f, map: runwayMaps.map,
      roughnessMap: runwayMaps.roughness, normalMap: runwayMaps.normal,
      normalScale: new THREE.Vector2(0.28, 0.28),
      roughness: 0.94, metalness: 0.018,
      clearcoat: 0.035, clearcoatRoughness: 0.72
    });
    this.wetSurfaces.add(runwayMaterial);
    const shoulderMaterial = new THREE.MeshStandardMaterial({ color: 0x6b7070, roughness: 0.96 });
    const paint = new THREE.MeshBasicMaterial({ color: 0xe9ece8 });
    const yellow = new THREE.MeshBasicMaterial({ color: 0xf3c84c });
    const runway = new THREE.Mesh(new THREE.PlaneGeometry(62, 1800), runwayMaterial);
    runway.rotation.x = -Math.PI / 2;
    runway.position.set(0, 0.12, -520);
    runway.receiveShadow = true;
    runwayLayer.add(runway);

    for (const x of [-37, 37]) {
      const shoulder = new THREE.Mesh(new THREE.PlaneGeometry(10, 1840), shoulderMaterial);
      shoulder.rotation.x = -Math.PI / 2;
      shoulder.position.set(x, 0.07, -520);
      runwayLayer.add(shoulder);
      const edge = new THREE.Mesh(new THREE.BoxGeometry(1.2, 0.035, 1760), paint);
      edge.position.set(x * 0.82, 0.19, -520);
      runwayLayer.add(edge);
    }

    const dashGeometry = new THREE.BoxGeometry(1.5, 0.035, 28);
    const centerDashes = new THREE.InstancedMesh(dashGeometry, paint, 27);
    const instance = new THREE.Object3D();
    let dashIndex = 0;
    for (let z = -1360; z < 330; z += 65) {
      instance.position.set(0, 0.2, z);
      instance.updateMatrix();
      centerDashes.setMatrixAt(dashIndex++, instance.matrix);
    }
    centerDashes.count = dashIndex;
    centerDashes.instanceMatrix.needsUpdate = true;
    runwayLayer.add(centerDashes);

    const threshold = new THREE.Mesh(new THREE.BoxGeometry(48, 0.04, 5), paint);
    threshold.position.set(0, 0.2, -1390);
    runwayLayer.add(threshold);

    const runwayLightMaterial = new THREE.MeshStandardMaterial({
      color: 0xa8dcff, emissive: 0x71bfff, emissiveIntensity: 2.2,
      roughness: 0.24, metalness: 0.12, toneMapped: false
    });
    this.nightMaterials.push({ material: runwayLightMaterial, day: 0.18, night: 2.2 });
    const runwayLights = new THREE.InstancedMesh(new THREE.SphereGeometry(0.22, 8, 6), runwayLightMaterial, 40);
    let lightIndex = 0;
    for (const side of [-1, 1]) for (let z = -1370; z <= 310; z += 90) {
      instance.position.set(side * 34, 0.42, z);
      instance.scale.setScalar(1);
      instance.updateMatrix();
      runwayLights.setMatrixAt(lightIndex++, instance.matrix);
    }
    runwayLights.count = lightIndex;
    runwayLights.instanceMatrix.needsUpdate = true;
    runwayLayer.add(runwayLights);
    for (let x = -24; x <= 24; x += 12) {
      const bar = new THREE.Mesh(new THREE.BoxGeometry(4.8, 0.035, 1.8), paint);
      bar.position.set(x, 0.21, -1372);
      runwayLayer.add(bar);
    }

    this.airportLayer.add(runwayLayer);
  }

  private buildAirportEnvironment(): void {
    const environment = new THREE.Group();
    environment.name = "Procedural airport environment";
    environment.rotation.y = -THREE.MathUtils.degToRad(this.runwayHeadingDeg);
    this.airportLayer.add(environment);

    const apronMaps = makePbrSurfaceMaps(67);
    apronMaps.map.repeat.set(14, 18);
    apronMaps.roughness.repeat.set(14, 18);
    apronMaps.normal.repeat.set(14, 18);
    const taxiMaps = makePbrSurfaceMaps(109);
    taxiMaps.map.repeat.set(4, 34);
    taxiMaps.roughness.repeat.set(4, 34);
    taxiMaps.normal.repeat.set(4, 34);
    const apronMaterial = new THREE.MeshPhysicalMaterial({
      color: 0x9aa3a8, map: apronMaps.map, roughnessMap: apronMaps.roughness,
      normalMap: apronMaps.normal, normalScale: new THREE.Vector2(0.18, 0.18),
      roughness: 0.94, metalness: 0.008, clearcoat: 0.025, clearcoatRoughness: 0.72
    });
    this.wetSurfaces.add(apronMaterial);
    const taxiMaterial = new THREE.MeshPhysicalMaterial({
      color: 0x687985, map: taxiMaps.map, roughnessMap: taxiMaps.roughness,
      normalMap: taxiMaps.normal, normalScale: new THREE.Vector2(0.25, 0.25),
      roughness: 0.92, metalness: 0.018, clearcoat: 0.035
    });
    this.wetSurfaces.add(taxiMaterial);
    const lineMaterial = new THREE.MeshBasicMaterial({ color: 0xf1d46b });
    const whiteLine = new THREE.MeshBasicMaterial({ color: 0xe5e9e8 });
    const concrete = new THREE.MeshStandardMaterial({ color: 0xc5c5bd, roughness: 0.86 });
    const roof = new THREE.MeshStandardMaterial({ color: 0x9ca8aa, metalness: 0.22, roughness: 0.56 });
    const glass = new THREE.MeshPhysicalMaterial({ color: 0x315b70, roughness: 0.18, metalness: 0.22, clearcoat: 0.65 });
    const facadeMaps = makePbrSurfaceMaps(223);
    facadeMaps.map.repeat.set(3, 2);
    facadeMaps.roughness.repeat.set(3, 2);
    facadeMaps.normal.repeat.set(3, 2);
    const facade = new THREE.MeshStandardMaterial({
      color: 0xc5c8c8, map: facadeMaps.map, roughnessMap: facadeMaps.roughness,
      normalMap: facadeMaps.normal, normalScale: new THREE.Vector2(0.12, 0.12), roughness: 0.86
    });
    const dark = new THREE.MeshStandardMaterial({ color: 0x202c39, roughness: 0.78, metalness: 0.12 });
    const safety = new THREE.MeshStandardMaterial({ color: 0xe0a62e, roughness: 0.78 });

    const apron = new THREE.Mesh(new THREE.PlaneGeometry(360, 410), apronMaterial);
    apron.rotation.x = -Math.PI / 2;
    apron.position.set(315, 0.045, -480);
    apron.receiveShadow = true;
    environment.add(apron);

    const taxiway = new THREE.Mesh(new THREE.PlaneGeometry(34, 1700), taxiMaterial);
    taxiway.rotation.x = -Math.PI / 2;
    taxiway.position.set(-175, 0.055, -520);
    taxiway.receiveShadow = true;
    environment.add(taxiway);
    const taxiCenter = new THREE.Mesh(new THREE.BoxGeometry(0.65, 0.025, 1650), lineMaterial);
    taxiCenter.position.set(-175, 0.09, -520);
    environment.add(taxiCenter);

    for (const z of [-1110, -820, -530, -240, 50]) {
      const connector = new THREE.Mesh(new THREE.PlaneGeometry(205, 27), taxiMaterial);
      connector.rotation.x = -Math.PI / 2;
      connector.position.set(-70, 0.06, z);
      environment.add(connector);
      const connectorLine = new THREE.Mesh(new THREE.BoxGeometry(180, 0.025, 0.5), lineMaterial);
      connectorLine.position.set(-70, 0.095, z);
      environment.add(connectorLine);
    }

    // Terminal concourse: a long glazed landside building with roof plant and gate piers.
    const terminal = new THREE.Group();
    terminal.position.set(330, 0, -410);
    const terminalBody = new THREE.Mesh(new THREE.BoxGeometry(190, 19, 56), facade);
    terminalBody.position.y = 9.5;
    terminalBody.castShadow = true;
    terminalBody.receiveShadow = true;
    terminal.add(terminalBody);
    for (const z of [-28.4, 28.4]) {
      const glazing = new THREE.Mesh(new THREE.BoxGeometry(184, 10.5, 0.5), glass);
      glazing.position.set(0, 9, z);
      terminal.add(glazing);
      const canopy = new THREE.Mesh(new THREE.BoxGeometry(202, 1.4, 10), roof);
      canopy.position.set(0, 20, z > 0 ? 31 : -31);
      terminal.add(canopy);
    }
    const terminalRoof = new THREE.Mesh(new THREE.BoxGeometry(196, 2.1, 62), roof);
    terminalRoof.position.y = 20;
    terminalRoof.castShadow = true;
    terminalRoof.receiveShadow = true;
    terminal.add(terminalRoof);

    // Repeated glazed bays are instanced to keep gate detail draw-call efficient.
    const windowMaterial = new THREE.MeshStandardMaterial({
      color: 0x31566b, metalness: 0.28, roughness: 0.24,
      emissive: 0xffa66d, emissiveIntensity: 0.19, toneMapped: false
    });
    this.nightMaterials.push({ material: windowMaterial, day: 0.025, night: 0.42 });
    const terminalWindows = new THREE.InstancedMesh(new THREE.BoxGeometry(5.7, 6.7, 0.28), windowMaterial, 50);
    const bay = new THREE.Object3D();
    let bayIndex = 0;
    for (const z of [-28.75, 28.75]) for (let i = 0; i < 25; i++) {
      bay.position.set(-89 + i * 7.4, 9.1, z);
      bay.updateMatrix();
      terminalWindows.setMatrixAt(bayIndex++, bay.matrix);
    }
    terminalWindows.count = bayIndex;
    terminalWindows.instanceMatrix.needsUpdate = true;
    terminal.add(terminalWindows);

    const cyanTrim = new THREE.MeshStandardMaterial({
      color: 0x24c9e8, emissive: 0x00a4d4, emissiveIntensity: 0.8,
      metalness: 0.2, roughness: 0.26, toneMapped: false
    });
    const magentaTrim = new THREE.MeshStandardMaterial({
      color: 0xf05dbb, emissive: 0xa01872, emissiveIntensity: 0.52,
      metalness: 0.15, roughness: 0.3, toneMapped: false
    });
    this.nightMaterials.push({ material: cyanTrim, day: 0.06, night: 0.62 });
    this.nightMaterials.push({ material: magentaTrim, day: 0.035, night: 0.34 });
    for (const z of [-33, 33]) {
      const strip = new THREE.Mesh(new THREE.BoxGeometry(194, 0.12, 0.16), cyanTrim);
      strip.position.set(0, 19.0, z);
      terminal.add(strip);
    }
    const wayfinding = new THREE.Mesh(new THREE.BoxGeometry(16, 2.1, 0.22), magentaTrim);
    wayfinding.position.set(75, 16.3, 28.9);
    terminal.add(wayfinding);
    for (let i = 0; i < 7; i++) {
      const pier = new THREE.Mesh(new THREE.BoxGeometry(12, 8, 34), concrete);
      pier.position.set(-78 + i * 26, 4, 47);
      terminal.add(pier);
      const gateWindow = new THREE.Mesh(new THREE.BoxGeometry(9, 4, 0.35), glass);
      gateWindow.position.set(-78 + i * 26, 5.2, 64.2);
      terminal.add(gateWindow);
    }
    environment.add(terminal);

    // Control tower with a visible glazed cab and antenna mast.
    const tower = new THREE.Group();
    tower.position.set(160, 0, -180);
    const towerBase = new THREE.Mesh(new THREE.BoxGeometry(28, 11, 25), facade);
    towerBase.position.y = 5.5;
    towerBase.castShadow = true;
    tower.add(towerBase);
    const shaft = new THREE.Mesh(new THREE.BoxGeometry(9, 28, 9), concrete);
    shaft.position.y = 25;
    shaft.castShadow = true;
    tower.add(shaft);
    const cab = new THREE.Mesh(new THREE.BoxGeometry(17, 7, 17), glass);
    cab.position.y = 43;
    tower.add(cab);
    const cabRoof = new THREE.Mesh(new THREE.BoxGeometry(20, 1.4, 20), dark);
    cabRoof.position.y = 47.2;
    tower.add(cabRoof);
    const antenna = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.18, 10, 8), safety);
    antenna.position.y = 53;
    tower.add(antenna);
    environment.add(tower);

    // Two maintenance hangars, a cargo shed and a fire/rescue station.
    const hangarPositions = [
      { x: 340, z: -105, w: 92, d: 74, h: 23 },
      { x: 420, z: 100, w: 105, d: 84, h: 26 },
      { x: -355, z: -410, w: 82, d: 66, h: 19 }
    ];
    for (const spec of hangarPositions) {
      const building = new THREE.Group();
      building.position.set(spec.x, 0, spec.z);
      const body = new THREE.Mesh(new THREE.BoxGeometry(spec.w, spec.h, spec.d), concrete);
      body.position.y = spec.h / 2;
      body.castShadow = true;
      body.receiveShadow = true;
      building.add(body);
      const roofMesh = new THREE.Mesh(new THREE.BoxGeometry(spec.w + 4, 1.8, spec.d + 4), roof);
      roofMesh.position.y = spec.h + 0.9;
      building.add(roofMesh);
      const door = new THREE.Mesh(new THREE.BoxGeometry(spec.w * 0.55, spec.h * 0.64, 0.45), dark);
      door.position.set(0, spec.h * 0.34, spec.d / 2 + 0.24);
      building.add(door);
      environment.add(building);
    }

    const rescue = new THREE.Group();
    rescue.position.set(-285, 0, 90);
    const rescueBody = new THREE.Mesh(new THREE.BoxGeometry(64, 13, 34), safety);
    rescueBody.position.y = 6.5;
    rescueBody.castShadow = true;
    rescue.add(rescueBody);
    const rescueRoof = new THREE.Mesh(new THREE.BoxGeometry(60, 1.2, 30), roof);
    rescueRoof.position.y = 13.6;
    rescue.add(rescueRoof);
    environment.add(rescue);

    // Apron floodlight masts: practical point lights plus translucent shafts
    // provide a compact volumetric-light approximation in the blue-hour haze.
    const mastMaterial = new THREE.MeshStandardMaterial({ color: 0x4c5e6d, metalness: 0.78, roughness: 0.3 });
    const lampMaterial = new THREE.MeshStandardMaterial({
      color: 0xffe6c5, emissive: 0xffb878, emissiveIntensity: 3.2,
      toneMapped: false, roughness: 0.18
    });
    this.nightMaterials.push({ material: lampMaterial, day: 0.12, night: 2.4 });
    const shaftMaterial = new THREE.MeshBasicMaterial({
      color: 0x84cfff, transparent: true, opacity: 0.032,
      blending: THREE.AdditiveBlending, depthWrite: false,
      side: THREE.DoubleSide, toneMapped: false
    });
    for (const [x, z] of [[205, -620], [455, -240], [-260, -310]] as const) {
      const mast = new THREE.Group();
      mast.position.set(x, 0, z);
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.42, 25, 10), mastMaterial);
      pole.position.y = 12.5;
      pole.castShadow = true;
      mast.add(pole);
      const head = new THREE.Mesh(new THREE.BoxGeometry(4.2, 1.2, 1.4), lampMaterial);
      head.position.y = 25.1;
      mast.add(head);
      const beam = new THREE.Mesh(new THREE.ConeGeometry(15, 28, 28, 1, true), shaftMaterial);
      beam.position.y = 11;
      mast.add(beam);
      const practical = new THREE.PointLight(0x8bcfff, 18, 150, 2);
      this.nightLights.push({ light: practical, day: 0, night: 18 });
      practical.position.y = 23.8;
      mast.add(practical);
      environment.add(mast);
    }

    // Apron stand lines and lead-in markings.
    const standLines = new THREE.InstancedMesh(new THREE.BoxGeometry(0.55, 0.025, 94), lineMaterial, 9);
    const stopLines = new THREE.InstancedMesh(new THREE.BoxGeometry(17, 0.025, 0.55), whiteLine, 9);
    const standInstance = new THREE.Object3D();
    for (let i = 0; i < 9; i++) {
      const x = 210 + i * 26;
      standInstance.position.set(x, 0.095, -390);
      standInstance.updateMatrix();
      standLines.setMatrixAt(i, standInstance.matrix);
      standInstance.position.set(x, 0.095, -445);
      standInstance.updateMatrix();
      stopLines.setMatrixAt(i, standInstance.matrix);
    }
    standLines.instanceMatrix.needsUpdate = true;
    stopLines.instanceMatrix.needsUpdate = true;
    environment.add(standLines, stopLines);

    // A few static service vehicles make the apron read as a functioning airport.
    for (let i = 0; i < 5; i++) {
      const vehicle = new THREE.Group();
      vehicle.position.set(230 + i * 30, 0, -250 - (i % 2) * 48);
      const body = new THREE.Mesh(new THREE.BoxGeometry(12, 3.6, 5.2), i % 2 ? safety : concrete);
      body.position.y = 2.1;
      body.castShadow = true;
      vehicle.add(body);
      const cab = new THREE.Mesh(new THREE.BoxGeometry(4.5, 2.6, 4.8), glass);
      cab.position.set(-2, 4.8, 0);
      vehicle.add(cab);
      environment.add(vehicle);
    }

  }

  private buildRegionalAirportsForTile(group: THREE.Group, tileX: number, tileZ: number): void {
    const tileOriginX = tileX * WORLD_TILE_METERS;
    const tileOriginZ = tileZ * WORLD_TILE_METERS;
    const runwayLightMaterial = sharedMaterial("regional-runway-lights", () =>
      new THREE.MeshStandardMaterial({
        color: 0xa8dcff, emissive: 0x71bfff, emissiveIntensity: 0.18,
        roughness: 0.24, metalness: 0.12, toneMapped: false
      })
    );
    this.trackNightMaterial(runwayLightMaterial as THREE.MeshStandardMaterial, 0.02, 1.8);

    const asphalt = sharedMaterial("regional-runway-asphalt", () =>
      new THREE.MeshPhysicalMaterial({ color: 0x343e46, roughness: 0.92, metalness: 0.015, clearcoat: 0.08 })
    );
    const markings = sharedMaterial("regional-runway-markings", () =>
      new THREE.MeshBasicMaterial({ color: 0xe6e9e6 })
    );
    const edgeGeometry = sharedGeometry("regional-runway-edge", () => new THREE.BoxGeometry(0.9, 0.035, 1380));
    const dashGeometry = sharedGeometry("regional-runway-dash", () => new THREE.BoxGeometry(1.1, 0.03, 22));
    const apronMaterial = sharedMaterial("regional-airport-apron", () =>
      new THREE.MeshStandardMaterial({ color: 0x777f83, roughness: 0.94 })
    );
    const apronGeometry = sharedGeometry("regional-airport-apron-geometry", () => new THREE.PlaneGeometry(260, 190));
    const terminalMaterial = sharedMaterial("regional-airport-terminal", () =>
      new THREE.MeshStandardMaterial({ color: 0x9aa9b0, metalness: 0.12, roughness: 0.72 })
    );
    const terminalGeometry = sharedGeometry("regional-airport-terminal-geometry", () => new THREE.BoxGeometry(125, 12, 30));
    const hangarGeometry = sharedGeometry("regional-airport-hangar-geometry", () => new THREE.BoxGeometry(58, 17, 46));
    const lightGeometry = sharedGeometry("regional-airport-runway-light-geometry", () => new THREE.SphereGeometry(0.32, 8, 6));
    const runwayGeometry = sharedGeometry("regional-runway-geometry", () => new THREE.PlaneGeometry(54, 1420));

    for (const airport of this.worldAirports) {
      if (airport.ident === this.activeAirportIdent) continue;
      const world = worldPositionForAirport(airport);
      if (Math.floor(world.x / WORLD_TILE_METERS) !== tileX ||
          Math.floor(world.z / WORLD_TILE_METERS) !== tileZ) continue;

      const elevationM = airport.elevationFt * 0.3048;
      const runwayInfo = WORLD_RUNWAYS.find(runway => runway.airportIdent === airport.ident);
      const heading = runwayInfo?.leHeading ?? 0;
      const airportGroup = new THREE.Group();
      airportGroup.name = `Airport ${airport.ident}`;
      airportGroup.position.set(world.x - tileOriginX, elevationM, world.z - tileOriginZ);
      airportGroup.rotation.y = -THREE.MathUtils.degToRad(heading);

      const runway = new THREE.Mesh(runwayGeometry, asphalt);
      runway.rotation.x = -Math.PI / 2;
      runway.position.set(0, 0.11, -360);
      runway.receiveShadow = true;
      airportGroup.add(runway);

      for (const side of [-1, 1]) {
        const edge = new THREE.Mesh(edgeGeometry, markings);
        edge.position.set(side * 24, 0.17, -360);
        airportGroup.add(edge);
      }

      const dash = new THREE.InstancedMesh(dashGeometry, markings, 22);
      const dummy = new THREE.Object3D();
      for (let i = 0; i < 22; i++) {
        dummy.position.set(0, 0.17, -1010 + i * 60);
        dummy.updateMatrix();
        dash.setMatrixAt(i, dummy.matrix);
      }
      dash.instanceMatrix.needsUpdate = true;
      airportGroup.add(dash);

      const apron = new THREE.Mesh(apronGeometry, apronMaterial);
      apron.rotation.x = -Math.PI / 2;
      apron.position.set(175, 0.04, -350);
      airportGroup.add(apron);

      const terminal = new THREE.Mesh(terminalGeometry, terminalMaterial);
      terminal.position.set(250, 6, -320);
      airportGroup.add(terminal);
      const hangar = new THREE.Mesh(hangarGeometry, terminalMaterial);
      hangar.position.set(158, 8.5, -170);
      airportGroup.add(hangar);

      const lights = new THREE.InstancedMesh(lightGeometry, runwayLightMaterial, 28);
      let index = 0;
      for (const side of [-1, 1]) {
        for (let z = -1040; z <= 340; z += 110) {
          dummy.position.set(side * 31, 0.42, z);
          dummy.updateMatrix();
          lights.setMatrixAt(index++, dummy.matrix);
        }
      }
      lights.count = index;
      lights.instanceMatrix.needsUpdate = true;
      lights.castShadow = false;
      airportGroup.add(lights);
      group.add(airportGroup);
    }
  }

  private buildIntercityRoads(airports: Airport[]): void {
    // Break the regional highway network into tile-sized meshes so Three.js
    // can frustum-cull distant road segments independently.
    const tileLines = new Map<string, { lines: Array<{ points: THREE.Vector2[]; width: number }> }>();
    const visited = new Set<string>();
    const bucketSegment = (points: THREE.Vector2[], width: number) => {
      if (points.length < 2) return;
      let activeKey = "";
      let active: THREE.Vector2[] = [];
      const flush = () => {
        if (active.length < 2) return;
        const bucket = tileLines.get(activeKey) ?? { lines: [] };
        bucket.lines.push({ points: active, width });
        tileLines.set(activeKey, bucket);
        active = [];
      };
      for (let n = 0; n < points.length; n++) {
        const point = points[n];
        const key = `${Math.floor(point.x / WORLD_TILE_METERS)}:${Math.floor(point.y / WORLD_TILE_METERS)}`;
        if (activeKey && key !== activeKey) {
          const previous = points[n - 1];
          flush();
          activeKey = key;
          active = [previous, point];
        } else {
          activeKey = key;
          active.push(point);
        }
      }
      flush();
    };

    for (const airport of airports) {
      const start = worldPositionForAirport(airport);
      let nearest: Airport | undefined;
      let nearestDistance = Number.POSITIVE_INFINITY;
      for (const candidate of airports) {
        if (candidate.ident === airport.ident) continue;
        const end = worldPositionForAirport(candidate);
        const distance = Math.hypot(end.x - start.x, end.z - start.z);
        if (distance < nearestDistance) { nearestDistance = distance; nearest = candidate; }
      }
      if (!nearest) continue;
      const key = [airport.ident, nearest.ident].sort().join("-");
      if (visited.has(key)) continue;
      visited.add(key);
      const end = worldPositionForAirport(nearest);
      const dx = end.x - start.x, dz = end.z - start.z;
      const length = Math.max(1, Math.hypot(dx, dz));
      const ux = dx / length, uz = dz / length;
      const offset = Math.min(5600, length * 0.22);
      const roadStart = new THREE.Vector2(start.x + ux * offset, start.z + uz * offset);
      const roadEnd = new THREE.Vector2(end.x - ux * offset, end.z - uz * offset);
      const rx = roadEnd.x - roadStart.x, rz = roadEnd.y - roadStart.y;
      const roadLength = Math.max(1, Math.hypot(rx, rz));
      const bend = (deterministicNoise(start.x * 0.0001, start.z * 0.0001) - 0.5) * Math.min(18000, roadLength * 0.24);
      const px = -rz / roadLength, pz = rx / roadLength;
      const points: THREE.Vector2[] = [];
      for (let n = 0; n <= 64; n++) {
        const t = n / 64;
        const curve = Math.sin(Math.PI * t) * bend;
        points.push(new THREE.Vector2(
          lerp(roadStart.x, roadEnd.x, t) + px * curve,
          lerp(roadStart.y, roadEnd.y, t) + pz * curve
        ));
      }
      bucketSegment(points, 22);
    }

    this.highwayTileLines.clear();
    for (const [key, bucket] of tileLines) this.highwayTileLines.set(key, bucket.lines);
  }

  private addWorldTileHighways(group: THREE.Group, tileX: number, tileZ: number): void {
    const key = `${tileX}:${tileZ}`;
    const lines = this.highwayTileLines.get(key);
    if (!lines?.length) return;
    const geometry = makeRoadRibbonGeometry(
      lines,
      tileX * WORLD_TILE_METERS,
      tileZ * WORLD_TILE_METERS,
      this.worldOriginElevationM
    );
    if (!geometry) return;
    const material = sharedMaterial("world-highway-material", () =>
      new THREE.MeshStandardMaterial({ color: 0x252f36, roughness: 0.96, metalness: 0.01, side: THREE.DoubleSide })
    );
    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = `Intercity highway tile ${key}`;
    mesh.receiveShadow = false;
    mesh.castShadow = false;
    group.add(mesh);
  }

  private makeTileRandom(tileX: number, tileZ: number, salt: number): () => number {
    let seed = (Math.abs(Math.imul(tileX + 17011, 73856093) ^
      Math.imul(tileZ + 19001, 19349663) ^ Math.imul(salt + 23, 83492791)) % 2147483646) + 1;
    return () => {
      seed = (seed * 48271) % 2147483647;
      return (seed - 1) / 2147483646;
    };
  }

  private trackNightMaterial(material: THREE.MeshStandardMaterial, day: number, night: number): void {
    if (!this.nightMaterials.some(entry => entry.material === material)) {
      this.nightMaterials.push({ material, day, night });
    }
  }

  private buildWorldTileInfrastructure(
    group: THREE.Group,
    tileX: number,
    tileZ: number,
    hub: Airport,
    segments: number
  ): void {
    const tileOriginX = tileX * WORLD_TILE_METERS;
    const tileOriginZ = tileZ * WORLD_TILE_METERS;
    const tileCenterX = tileOriginX + WORLD_TILE_METERS * 0.5;
    const tileCenterZ = tileOriginZ + WORLD_TILE_METERS * 0.5;
    const hubPosition = worldPositionForAirport(hub);
    const cityDistance = Math.hypot(tileCenterX - hubPosition.x, tileCenterZ - hubPosition.z);
    if (cityDistance > 22000) return;
    const random = this.makeTileRandom(tileX, tileZ, hub.ident.charCodeAt(0) * 13);
    const spacing = cityDistance < 7000 ? 1040 : cityDistance < 16000 ? 1580 : 2250;
    const roadLines: Array<{ points: THREE.Vector2[]; width: number }> = [];
    const tileMinX = tileOriginX, tileMaxX = tileOriginX + WORLD_TILE_METERS;
    const tileMinZ = tileOriginZ, tileMaxZ = tileOriginZ + WORLD_TILE_METERS;
    const isRunwayProtectionArea = (x: number, z: number) => WORLD_AIRPORTS.some(airport => {
      const point = worldPositionForAirport(airport);
      return Math.hypot(x - point.x, z - point.z) < 4300;
    });
    const addRoadSegments = (points: THREE.Vector2[], width: number) => {
      let segment: THREE.Vector2[] = [];
      const flush = () => {
        if (segment.length >= 2) roadLines.push({ points: segment, width });
        segment = [];
      };
      for (const point of points) {
        if (isRunwayProtectionArea(point.x, point.y)) flush();
        else segment.push(point);
      }
      flush();
    };
    const firstX = Math.ceil((tileMinX - hubPosition.x) / spacing);
    const lastX = Math.floor((tileMaxX - hubPosition.x) / spacing);
    for (let roadIndex = firstX; roadIndex <= lastX; roadIndex++) {
      const roadX = hubPosition.x + roadIndex * spacing;
      const points: THREE.Vector2[] = [];
      for (let step = 0; step <= 18; step++) {
        const z = tileMinZ + (step / 18) * WORLD_TILE_METERS;
        const gentleCurve = Math.sin((z - hubPosition.z) * 0.00038 + roadIndex * 0.7) * 24;
        points.push(new THREE.Vector2(roadX + gentleCurve, z));
      }
      addRoadSegments(points, roadIndex % 4 === 0 ? 14 : 6.8);
    }
    const firstZ = Math.ceil((tileMinZ - hubPosition.z) / spacing);
    const lastZ = Math.floor((tileMaxZ - hubPosition.z) / spacing);
    for (let roadIndex = firstZ; roadIndex <= lastZ; roadIndex++) {
      const roadZ = hubPosition.z + roadIndex * spacing;
      const points: THREE.Vector2[] = [];
      for (let step = 0; step <= 18; step++) {
        const x = tileMinX + (step / 18) * WORLD_TILE_METERS;
        const gentleCurve = Math.sin((x - hubPosition.x) * 0.00034 + roadIndex * 0.8) * 21;
        points.push(new THREE.Vector2(x, roadZ + gentleCurve));
      }
      addRoadSegments(points, roadIndex % 4 === 0 ? 19 : 8.5);
    }
    const roadGeometry = makeRoadRibbonGeometry(roadLines, tileOriginX, tileOriginZ, 0);
    const roadMaterial = sharedMaterial("world-city-road", () =>
      new THREE.MeshStandardMaterial({ color: 0x303a40, roughness: 0.96, metalness: 0.008, side: THREE.DoubleSide })
    );
    if (roadGeometry) {
      const roads = new THREE.Mesh(roadGeometry, roadMaterial);
      roads.name = `Road grid · ${hub.municipality}`;
      roads.receiveShadow = false;
      roads.castShadow = false;
      group.add(roads);
    }

    const density = THREE.MathUtils.clamp(1.08 - cityDistance / 24000, 0.12, 1);
    const lodScale = segments <= 8 ? 0.10 : segments <= 12 ? 0.24 : segments <= 24 ? 0.54 : 1;
    const buildingBase = cityDistance < 8500 ? (this.highQuality ? 92 : 58) : cityDistance < 16500 ? 34 : 10;
    const buildingCount = Math.max(0, Math.round(buildingBase * density * lodScale));
    if (buildingCount > 0) {
      const windows = makeWindowTexture();
      const buildingMaterial = sharedMaterial("world-city-building-material", () =>
        new THREE.MeshStandardMaterial({
          color: 0xffffff, map: windows, emissive: 0xffffff, emissiveMap: windows,
          emissiveIntensity: 0.08, metalness: 0.08, roughness: 0.88
        })
      );
      this.trackNightMaterial(buildingMaterial, 0.025, 0.78);
      const buildings = new THREE.InstancedMesh(
        sharedGeometry("world-city-building-box", () => new THREE.BoxGeometry(1, 1, 1)),
        buildingMaterial, buildingCount
      );
      const roofMaterial = sharedMaterial("world-city-roof-material", () =>
        new THREE.MeshStandardMaterial({ color: 0x4a5962, roughness: 0.78, metalness: 0.18 })
      );
      const roofs = new THREE.InstancedMesh(
        sharedGeometry("world-city-roof-box", () => new THREE.BoxGeometry(1, 0.09, 1)),
        roofMaterial, buildingCount
      );
      const dummy = new THREE.Object3D();
      const tint = new THREE.Color();
      let placed = 0;
      for (let attempt = 0; attempt < buildingCount * 7 && placed < buildingCount; attempt++) {
        const x = tileMinX + 120 + random() * (WORLD_TILE_METERS - 240);
        const z = tileMinZ + 120 + random() * (WORLD_TILE_METERS - 240);
        if (worldWaterLevel(x, z) !== null) continue;
        const gridX = Math.abs(((x - hubPosition.x + spacing * 0.5) % spacing + spacing) % spacing - spacing * 0.5);
        const gridZ = Math.abs(((z - hubPosition.z + spacing * 0.5) % spacing + spacing) % spacing - spacing * 0.5);
        if (gridX < 54 || gridZ < 54) continue;
        let nearRunway = false;
        for (const airport of WORLD_AIRPORTS) {
          const ap = worldPositionForAirport(airport);
          if (Math.hypot(x - ap.x, z - ap.z) < 2300) { nearRunway = true; break; }
        }
        if (nearRunway) continue;
        const width = 12 + random() * 30;
        const depth = 13 + random() * 32;
        const towerChance = random();
        const height = towerChance > 0.982
          ? 42 + random() * 70
          : towerChance > 0.88
            ? 20 + random() * 28
            : 6 + random() * 15;
        const ground = worldTerrainElevation(x, z);
        dummy.position.set(x - tileOriginX, ground + height * 0.5, z - tileOriginZ);
        dummy.rotation.y = Math.floor(random() * 4) * Math.PI * 0.5;
        dummy.scale.set(width, height, depth);
        dummy.updateMatrix();
        buildings.setMatrixAt(placed, dummy.matrix);
        tint.setHSL(0.54 + random() * 0.08, 0.10 + random() * 0.13, 0.43 + random() * 0.20);
        buildings.setColorAt(placed, tint);
        dummy.position.y = ground + height + 0.06;
        dummy.scale.set(width * 1.04, 1, depth * 1.04);
        dummy.updateMatrix();
        roofs.setMatrixAt(placed, dummy.matrix);
        placed++;
      }
      buildings.count = placed;
      roofs.count = placed;
      buildings.instanceMatrix.needsUpdate = true;
      roofs.instanceMatrix.needsUpdate = true;
      if (buildings.instanceColor) buildings.instanceColor.needsUpdate = true;
      buildings.castShadow = false;
      buildings.receiveShadow = false;
      roofs.castShadow = false;
      roofs.receiveShadow = false;
      group.add(buildings, roofs);
    }

    const lampCount = cityDistance < 14500 && segments >= 16
      ? Math.min(24, Math.max(4, Math.floor(density * 22 * lodScale))) : 0;
    const lampPoleMaterial = sharedMaterial("world-lamp-pole-material", () =>
      new THREE.MeshStandardMaterial({ color: 0x3f4c53, metalness: 0.7, roughness: 0.38 })
    );
    const lampPole = new THREE.InstancedMesh(
      sharedGeometry("world-lamp-pole-geometry", () => new THREE.CylinderGeometry(0.18, 0.24, 8, 7)),
      lampPoleMaterial, Math.max(1, lampCount)
    );
    const lampMaterial = sharedMaterial("world-lamp-emissive-material", () =>
      new THREE.MeshStandardMaterial({
        color: 0xffe3b3, emissive: 0xffbf76, emissiveIntensity: 0.04,
        toneMapped: false, roughness: 0.2
      })
    );
    this.trackNightMaterial(lampMaterial, 0.005, 1.85);
    const lamps = new THREE.InstancedMesh(
      sharedGeometry("world-lamp-bulb-geometry", () => new THREE.SphereGeometry(0.52, 7, 6)),
      lampMaterial, Math.max(1, lampCount)
    );
    const dummy = new THREE.Object3D();
    for (let i = 0; i < lampCount; i++) {
      const roadX = hubPosition.x + Math.round((tileCenterX - hubPosition.x) / spacing + (random() - 0.5) * 4) * spacing;
      const roadZ = hubPosition.z + Math.round((tileCenterZ - hubPosition.z) / spacing + (random() - 0.5) * 4) * spacing;
      const x = THREE.MathUtils.clamp(roadX, tileMinX + 30, tileMaxX - 30);
      const z = THREE.MathUtils.clamp(roadZ, tileMinZ + 30, tileMaxZ - 30);
      const ground = worldTerrainElevation(x, z);
      dummy.position.set(x - tileOriginX, ground + 4, z - tileOriginZ);
      dummy.rotation.z = 0;
      dummy.updateMatrix();
      lampPole.setMatrixAt(i, dummy.matrix);
      dummy.position.y = ground + 8.25;
      dummy.updateMatrix();
      lamps.setMatrixAt(i, dummy.matrix);
    }
    lampPole.count = lampCount;
    lamps.count = lampCount;
    lampPole.instanceMatrix.needsUpdate = true;
    lamps.instanceMatrix.needsUpdate = true;
    lampPole.castShadow = false;
    lamps.castShadow = false;
    group.add(lampPole, lamps);

    const carCount = cityDistance < 12000 && segments >= 24
      ? Math.max(0, Math.round((this.highQuality ? 7 : 3) * density * lodScale)) : 0;
    if (carCount > 0) {
      const carMaterial = sharedMaterial("world-traffic-material", () =>
        new THREE.MeshStandardMaterial({
          color: 0x344958, metalness: 0.28, roughness: 0.44,
          emissive: 0x07131b, emissiveIntensity: 0.18
        })
      );
      const cars = new THREE.InstancedMesh(
        sharedGeometry("world-traffic-car-geometry", () => new THREE.BoxGeometry(2.15, 1.25, 4.5)),
        carMaterial, carCount
      );
      const vehicles: Array<{
        axis: "x" | "z"; x: number; z: number; lane: number;
        speed: number; direction: number; min: number; max: number;
      }> = [];
      const routeIsClear = (axis: "x" | "z", fixed: number): boolean => {
        for (let step = 0; step <= 18; step++) {
          const along = tileMinX + (step / 18) * WORLD_TILE_METERS;
          const across = tileMinZ + (step / 18) * WORLD_TILE_METERS;
          const x = axis === "x" ? along : fixed;
          const z = axis === "x" ? fixed : across;
          if (isRunwayProtectionArea(x, z)) return false;
        }
        return true;
      };
      for (let i = 0; i < carCount * 2 && vehicles.length < carCount; i++) {
        const axis: "x" | "z" = random() > 0.48 ? "x" : "z";
        const lane = random() > 0.5 ? 3.1 : -3.1;
        const direction = random() > 0.5 ? 1 : -1;
        const roadIndex = Math.round(
          ((axis === "x" ? tileCenterZ : tileCenterX) -
            (axis === "x" ? hubPosition.z : hubPosition.x)) / spacing
        ) + Math.floor(random() * 5 - 2);
        if (axis === "x") {
          const z = hubPosition.z + roadIndex * spacing + lane;
          if (!routeIsClear(axis, z)) continue;
          vehicles.push({
            axis, x: tileMinX + 150 + random() * (WORLD_TILE_METERS - 300),
            z, lane, speed: 7.5 + random() * 9.5, direction,
            min: tileMinX + 110, max: tileMaxX - 110
          });
        } else {
          const x = hubPosition.x + roadIndex * spacing + lane;
          if (!routeIsClear(axis, x)) continue;
          vehicles.push({
            axis, x, z: tileMinZ + 150 + random() * (WORLD_TILE_METERS - 300),
            lane, speed: 7 + random() * 8.5, direction,
            min: tileMinZ + 110, max: tileMaxZ - 110
          });
        }
      }
      cars.count = vehicles.length;
      const traffic = { mesh: cars, vehicles, tileOriginX, tileOriginZ, group };
      this.trafficRecords.push(traffic);
      group.add(cars);
      this.updateTrafficRecord(traffic, 0);
    }
  }

  private buildWorldTileVegetation(
    group: THREE.Group, tileX: number, tileZ: number, hubDistance: number, segments: number
  ): void {
    const random = this.makeTileRandom(tileX, tileZ, 991);
    const lodScale = segments <= 12 ? 0.42 : segments <= 24 ? 0.72 : 1;
    const count = Math.max(6, Math.round(
      (hubDistance < 8500 ? (this.highQuality ? 20 : 13) : hubDistance < 19000 ? 28 : 34) * lodScale
    ));
    const shrubsCount = Math.round(count * 1.2);
    const trunkMaterial = sharedMaterial("world-tree-trunk-material", () =>
      new THREE.MeshStandardMaterial({ color: 0x614832, roughness: 0.98 })
    );
    const canopyMaterial = sharedMaterial("world-tree-canopy-material", () =>
      new THREE.MeshStandardMaterial({ color: 0x3f6d49, roughness: 0.96 })
    );
    const shrubMaterial = sharedMaterial("world-shrub-material", () =>
      new THREE.MeshStandardMaterial({ color: 0x577b45, roughness: 1 })
    );
    const trunks = new THREE.InstancedMesh(
      sharedGeometry("world-tree-trunk-geometry", () => new THREE.CylinderGeometry(0.35, 0.58, 5.2, 6)),
      trunkMaterial, count
    );
    const canopies = new THREE.InstancedMesh(
      sharedGeometry("world-tree-canopy-geometry", () => new THREE.DodecahedronGeometry(1, 1)),
      canopyMaterial, count
    );
    const shrubs = new THREE.InstancedMesh(
      sharedGeometry("world-shrub-geometry", () => new THREE.IcosahedronGeometry(1, 1)),
      shrubMaterial, shrubsCount
    );
    const dummy = new THREE.Object3D();
    const tint = new THREE.Color();
    let treePlaced = 0;
    let shrubPlaced = 0;
    const tileOriginX = tileX * WORLD_TILE_METERS;
    const tileOriginZ = tileZ * WORLD_TILE_METERS;
    for (let attempt = 0; attempt < count * 8 && treePlaced < count; attempt++) {
      const x = tileOriginX + 100 + random() * (WORLD_TILE_METERS - 200);
      const z = tileOriginZ + 100 + random() * (WORLD_TILE_METERS - 200);
      if (worldWaterLevel(x, z) !== null) continue;
      const nearAirport = WORLD_AIRPORTS.some(airport => {
        const ap = worldPositionForAirport(airport);
        return Math.hypot(x - ap.x, z - ap.z) < 2800;
      });
      if (nearAirport) continue;
      const scale = 0.65 + random() * 0.9;
      const ground = worldTerrainElevation(x, z);
      dummy.position.set(x - tileOriginX, ground + 2.5 * scale, z - tileOriginZ);
      dummy.scale.setScalar(scale);
      dummy.rotation.y = random() * Math.PI * 2;
      dummy.updateMatrix();
      trunks.setMatrixAt(treePlaced, dummy.matrix);
      dummy.position.y = ground + 7.1 * scale;
      dummy.scale.set(3.7 * scale, 4.7 * scale, 3.7 * scale);
      dummy.updateMatrix();
      canopies.setMatrixAt(treePlaced, dummy.matrix);
      tint.setHSL(0.28 + random() * 0.055, 0.30 + random() * 0.2, 0.25 + random() * 0.13);
      canopies.setColorAt(treePlaced, tint);
      treePlaced++;
    }
    for (let attempt = 0; attempt < shrubsCount * 5 && shrubPlaced < shrubsCount; attempt++) {
      const x = tileOriginX + 40 + random() * (WORLD_TILE_METERS - 80);
      const z = tileOriginZ + 40 + random() * (WORLD_TILE_METERS - 80);
      if (worldWaterLevel(x, z) !== null) continue;
      const scale = 0.8 + random() * 2.0;
      const ground = worldTerrainElevation(x, z);
      dummy.position.set(x - tileOriginX, ground + 0.55 * scale, z - tileOriginZ);
      dummy.rotation.y = random() * Math.PI * 2;
      dummy.scale.set(1.5 * scale, 0.75 * scale, 1.35 * scale);
      dummy.updateMatrix();
      shrubs.setMatrixAt(shrubPlaced, dummy.matrix);
      tint.setHSL(0.25 + random() * 0.08, 0.32 + random() * 0.24, 0.26 + random() * 0.15);
      shrubs.setColorAt(shrubPlaced, tint);
      shrubPlaced++;
    }
    trunks.count = treePlaced;
    canopies.count = treePlaced;
    shrubs.count = shrubPlaced;
    for (const mesh of [trunks, canopies, shrubs]) {
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      mesh.receiveShadow = false;
      mesh.castShadow = false;
    }
    group.add(trunks, canopies, shrubs);
  }

  private updateTrafficRecord(record: {
    mesh: THREE.InstancedMesh;
    vehicles: Array<{ axis: "x" | "z"; x: number; z: number; lane: number; speed: number; direction: number; min: number; max: number }>;
    tileOriginX: number;
    tileOriginZ: number;
    group: THREE.Group;
  }, dt: number): void {
    const dummy = new THREE.Object3D();
    record.vehicles.forEach((vehicle, index) => {
      if (vehicle.axis === "x") {
        vehicle.x += vehicle.speed * vehicle.direction * dt;
        if (vehicle.x > vehicle.max) vehicle.x = vehicle.min;
        if (vehicle.x < vehicle.min) vehicle.x = vehicle.max;
      } else {
        vehicle.z += vehicle.speed * vehicle.direction * dt;
        if (vehicle.z > vehicle.max) vehicle.z = vehicle.min;
        if (vehicle.z < vehicle.min) vehicle.z = vehicle.max;
      }
      const ground = worldTerrainElevation(vehicle.x, vehicle.z);
      dummy.position.set(vehicle.x - record.tileOriginX, ground + 1.05, vehicle.z - record.tileOriginZ);
      dummy.rotation.y = vehicle.axis === "x"
        ? (vehicle.direction > 0 ? Math.PI / 2 : -Math.PI / 2)
        : (vehicle.direction > 0 ? Math.PI : 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      record.mesh.setMatrixAt(index, dummy.matrix);
    });
    record.mesh.instanceMatrix.needsUpdate = true;
  }

  private updateTraffic(dt: number, now: number): void {
    if (now - this.lastTrafficUpdateMs < 120) return;
    const step = Math.min((now - this.lastTrafficUpdateMs) / 1000, 0.30);
    this.lastTrafficUpdateMs = now;
    for (const record of this.trafficRecords) {
      const centreX = record.tileOriginX + WORLD_TILE_METERS * 0.5;
      const centreZ = record.tileOriginZ + WORLD_TILE_METERS * 0.5;
      const distance = Math.hypot(centreX - this.camera.position.x, centreZ - this.camera.position.z);
      if (distance <= 15000) this.updateTrafficRecord(record, step);
    }
  }

  private bindPointer(): void {
    const listenerOptions = { signal: this.eventAbort.signal };
    this.canvas.addEventListener("pointerdown", e => {
      this.pointerDown = true;
      this.lastPointer = { x: e.clientX, y: e.clientY };
      this.canvas.setPointerCapture(e.pointerId);
    }, listenerOptions);
    this.canvas.addEventListener("pointermove", e => {
      if (!this.pointerDown || this.cameraMode === "cockpit") return;
      const dx = e.clientX - this.lastPointer.x;
      const dy = e.clientY - this.lastPointer.y;
      this.orbitYaw -= dx * 0.004;
      this.orbitPitch = THREE.MathUtils.clamp(this.orbitPitch + dy * 0.003, -0.15, 0.85);
      this.lastPointer = { x: e.clientX, y: e.clientY };
    }, listenerOptions);
    this.canvas.addEventListener("pointerup", e => {
      this.pointerDown = false;
      const rect = this.canvas.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      this.pointer.set(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1);
      this.raycaster.setFromCamera(this.pointer, this.camera);
      const hits = this.raycaster.intersectObjects(this.clickable, true);
      const target = hits.find((h: THREE.Intersection) => h.object.userData.action)?.object;
      if (target?.userData.action && this.actionHandler) this.actionHandler(String(target.userData.action));
    }, listenerOptions);
    this.canvas.addEventListener("pointercancel", () => {
      this.pointerDown = false;
    }, listenerOptions);
  }

  onCockpitAction(handler: ActionHandler): void { this.actionHandler = handler; }

  setCamera(mode: CameraMode): void {
    if (this.cameraMode === mode) return;
    this.cameraMode = mode;
    this.camera.fov = mode === "cockpit" ? 66 : mode === "tower" ? 48 : 56;
    this.camera.updateProjectionMatrix();
  }

  private disposeGroupContents(group: THREE.Group): void {
    for (const child of [...group.children]) {
      group.remove(child);
      disposeObjectTree(child);
    }
  }

  async setOrigin(airport: Airport, nearbyAirports: Airport[] = [], runwayHeadingDeg = 0): Promise<void> {
    this.origin = airport;
    this.runwayHeadingDeg = Number.isFinite(runwayHeadingDeg) ? runwayHeadingDeg : 0;
    const worldOrigin = worldPositionForAirport(airport);
    this.worldOriginX = worldOrigin.x;
    this.worldOriginZ = worldOrigin.z;
    this.worldOriginElevationM = airport.elevationFt * 0.3048;

    this.tileGroups.clear();
    this.desiredTerrainTiles.clear();
    this.desiredTerrainLevels.clear();
    this.pendingTerrainTiles.length = 0;
    this.completedTerrainTiles.length = 0;
    this.trafficRecords.length = 0;
    this.oceanMaterials.clear();
    this.wetSurfaces.clear();
    this.nightMaterials.length = 0;
    this.nightLights.length = 0;
    this.disposeGroupContents(this.terrainLayer);
    this.disposeGroupContents(this.airportLayer);
    this.airportLayer.position.set(this.worldOriginX, 0, this.worldOriginZ);

    this.buildRunway();
    this.worldAirports = nearbyAirports.length ? [...nearbyAirports] : [...WORLD_AIRPORTS];
    if (this.visualQaMode) {
      // Aircraft QA renders the real model, runway and lighting but omits the
      // procedural terrain/traffic workload so software-WebGL captures remain deterministic.
      this.activeAirportIdent = airport.ident;
      this.highwayTileLines.clear();
      this.lastTerrainStreamMs = performance.now();
      return;
    }
    this.buildAirportEnvironment();
    this.activeAirportIdent = airport.ident;
    this.highwayTileLines.clear();
    this.buildIntercityRoads(this.worldAirports);
    this.lastTerrainStreamMs = 0;
    this.streamVisibleTerrain(true);
  }

  private terrainSegmentsForDistance(distance: number): number {
    if (this.lowPowerDevice) return distance < 8500 ? 32 : distance < 18500 ? 16 : 8;
    return distance < 9000 ? 48 : distance < 20000 ? 24 : 12;
  }

  private createWorldTile(candidate: TerrainTileCandidate, data: TerrainChunkData): THREE.Group {
    const { tileX, tileZ, segments, key } = candidate;
    const tileOriginX = tileX * WORLD_TILE_METERS;
    const tileOriginZ = tileZ * WORLD_TILE_METERS;
    const group = new THREE.Group();
    group.name = `aurelia-world-tile-${tileX}-${tileZ}`;
    group.userData["lodSegments"] = segments;
    group.position.set(tileOriginX, -this.worldOriginElevationM, tileOriginZ);

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.BufferAttribute(data.positions, 3));
    geometry.setAttribute("color", new THREE.BufferAttribute(data.colors, 3));
    geometry.setIndex(new THREE.BufferAttribute(data.indices, 1));
    geometry.computeVertexNormals();
    surfaceGeometry(geometry);

    const terrainMaterial = sharedMaterial("world-terrain-material", () =>
      new THREE.MeshStandardMaterial({
        vertexColors: true, roughness: 0.97, metalness: 0, side: THREE.DoubleSide
      })
    );
    const terrain = new THREE.Mesh(geometry, terrainMaterial);
    terrain.position.set(WORLD_TILE_METERS * 0.5, 0, WORLD_TILE_METERS * 0.5);
    terrain.name = `Terrain LOD ${segments}`;
    terrain.receiveShadow = true;
    terrain.castShadow = false;
    group.add(terrain);

    // A deep perimeter skirt hides cracks between adjacent LOD rings. The
    // shared tile boundaries remain exactly aligned in world coordinates.
    const skirt = new THREE.Mesh(
      makeTerrainSkirtGeometry(data.positions, segments, 140),
      sharedMaterial("world-terrain-skirt-material", () =>
        new THREE.MeshStandardMaterial({ color: 0x55664e, roughness: 1, side: THREE.DoubleSide })
      )
    );
    skirt.position.set(WORLD_TILE_METERS * 0.5, 0, WORLD_TILE_METERS * 0.5);
    skirt.name = "Terrain LOD seam skirt";
    skirt.castShadow = false;
    skirt.receiveShadow = false;
    group.add(skirt);

    if (data.waterIndices.length > 0) {
      const waterGeometry = new THREE.BufferGeometry();
      waterGeometry.setAttribute("position", new THREE.BufferAttribute(data.waterPositions, 3));
      waterGeometry.setIndex(new THREE.BufferAttribute(data.waterIndices, 1));
      waterGeometry.computeVertexNormals();
      const waterMaterial = sharedMaterial("world-ocean-material", () => makeOceanMaterial());
      this.oceanMaterials.add(waterMaterial as THREE.MeshPhysicalMaterial);
      const water = new THREE.Mesh(waterGeometry, waterMaterial);
      water.position.set(WORLD_TILE_METERS * 0.5, 0, WORLD_TILE_METERS * 0.5);
      water.name = "Aurelia sea, lakes and river";
      water.frustumCulled = true;
      water.receiveShadow = false;
      water.renderOrder = 2;
      group.add(water);
    }

    let nearestAirport = WORLD_AIRPORTS[0];
    let nearestDistance = Number.POSITIVE_INFINITY;
    const centerX = tileOriginX + WORLD_TILE_METERS * 0.5;
    const centerZ = tileOriginZ + WORLD_TILE_METERS * 0.5;
    for (const airport of WORLD_AIRPORTS) {
      const point = worldPositionForAirport(airport);
      const distance = Math.hypot(centerX - point.x, centerZ - point.z);
      if (distance < nearestDistance) {
        nearestAirport = airport;
        nearestDistance = distance;
      }
    }

    // Regional airports, markers and highway segments are materialised only
    // when their owning terrain cell is visible, then released with that cell.
    this.buildRegionalAirportsForTile(group, tileX, tileZ);
    this.addAirportMarkersForTile(group, tileX, tileZ);
    this.addWorldTileHighways(group, tileX, tileZ);
    this.buildWorldTileInfrastructure(group, tileX, tileZ, nearestAirport, segments);
    if (segments >= 12) this.buildWorldTileVegetation(group, tileX, tileZ, nearestDistance, segments);
    this.terrainLayer.add(group);
    this.tileGroups.set(key, group);
    return group;
  }

  private intersectTerrainAlongRay(origin: THREE.Vector3, direction: THREE.Vector3): THREE.Vector3 | null {
    if (direction.y >= -0.0005) return null;
    const clearanceAt = (distance: number): number => {
      const x = origin.x + direction.x * distance;
      const z = origin.z + direction.z * distance;
      const rayY = origin.y + direction.y * distance;
      const water = worldWaterLevel(x, z);
      const ground = water ?? worldTerrainElevation(x, z);
      return rayY - (ground - this.worldOriginElevationM);
    };

    let previousDistance = 0;
    let previousClearance = clearanceAt(0);
    if (previousClearance <= 0) {
      const water = worldWaterLevel(origin.x, origin.z);
      const elevation = (water ?? worldTerrainElevation(origin.x, origin.z)) - this.worldOriginElevationM;
      return new THREE.Vector3(origin.x, elevation, origin.z);
    }

    let distance = 100;
    for (let sample = 0; sample < 22 && distance <= this.camera.far; sample++) {
      const clearance = clearanceAt(distance);
      if (clearance <= 0 && previousClearance > 0) {
        let low = previousDistance;
        let high = distance;
        for (let refine = 0; refine < 5; refine++) {
          const middle = (low + high) * 0.5;
          if (clearanceAt(middle) > 0) low = middle;
          else high = middle;
        }
        const hitDistance = (low + high) * 0.5;
        const x = origin.x + direction.x * hitDistance;
        const z = origin.z + direction.z * hitDistance;
        const water = worldWaterLevel(x, z);
        const elevation = (water ?? worldTerrainElevation(x, z)) - this.worldOriginElevationM;
        return new THREE.Vector3(x, elevation, z);
      }
      previousDistance = distance;
      previousClearance = clearance;
      distance = Math.min(this.camera.far + 1, distance * 1.34 + 70);
    }
    return null;
  }

  private isTerrainTileOccluded(tileX: number, tileZ: number): boolean {
    // Conservative CPU terrain-horizon test. Cull a tile only when every
    // corner/centre probe is hidden behind intervening terrain.
    const x0 = tileX * WORLD_TILE_METERS;
    const z0 = tileZ * WORLD_TILE_METERS;
    const probes: Array<[number, number]> = [
      [0.08, 0.08], [0.92, 0.08], [0.08, 0.92], [0.92, 0.92], [0.5, 0.5]
    ];
    for (const [u, v] of probes) {
      const targetX = x0 + u * WORLD_TILE_METERS;
      const targetZ = z0 + v * WORLD_TILE_METERS;
      const water = worldWaterLevel(targetX, targetZ);
      const targetGround = water ?? worldTerrainElevation(targetX, targetZ);
      const targetY = targetGround - this.worldOriginElevationM + 12;
      let blocked = false;
      for (const t of [0.38, 0.66]) {
        const sampleX = lerp(this.camera.position.x, targetX, t);
        const sampleZ = lerp(this.camera.position.z, targetZ, t);
        const rayY = lerp(this.camera.position.y, targetY, t);
        const sampleWater = worldWaterLevel(sampleX, sampleZ);
        const sampleGround = (sampleWater ?? worldTerrainElevation(sampleX, sampleZ)) - this.worldOriginElevationM;
        if (sampleGround > rayY + 90) {
          blocked = true;
          break;
        }
      }
      if (!blocked) return false;
    }
    return true;
  }

  private streamVisibleTerrain(force = false): void {
    if (!this.origin || this.disposed) return;
    const now = performance.now();
    if (!force && now - this.lastTerrainStreamMs < 360) return;
    this.lastTerrainStreamMs = now;

    this.camera.updateMatrixWorld(true);
    this.terrainProjection.multiplyMatrices(this.camera.projectionMatrix, this.camera.matrixWorldInverse);
    this.terrainFrustum.setFromProjectionMatrix(this.terrainProjection);

    const screenSamples: Array<[number, number]> = [
      [-1, -1], [1, -1], [-1, 1], [1, 1], [0, 0]
    ];
    const groundPoints: THREE.Vector3[] = [];
    for (const [x, y] of screenSamples) {
      const farPoint = new THREE.Vector3(x, y, 0.999).unproject(this.camera);
      const direction = farPoint.sub(this.camera.position).normalize();
      const hit = this.intersectTerrainAlongRay(this.camera.position, direction);
      if (hit) groundPoints.push(hit);
    }

    const candidates: TerrainTileCandidate[] = [];
    if (groundPoints.length === 0) {
      const tileX = Math.floor(this.aircraft.position.x / WORLD_TILE_METERS);
      const tileZ = Math.floor(this.aircraft.position.z / WORLD_TILE_METERS);
      candidates.push({
        tileX, tileZ, key: `${tileX}:${tileZ}`, distance: 0,
        segments: this.terrainSegmentsForDistance(0)
      });
    } else {
      let minX = Number.POSITIVE_INFINITY, maxX = Number.NEGATIVE_INFINITY;
      let minZ = Number.POSITIVE_INFINITY, maxZ = Number.NEGATIVE_INFINITY;
      for (const point of groundPoints) {
        minX = Math.min(minX, point.x);
        maxX = Math.max(maxX, point.x);
        minZ = Math.min(minZ, point.z);
        maxZ = Math.max(maxZ, point.z);
      }
      const pad = WORLD_TILE_METERS * 0.14;
      minX -= pad; maxX += pad; minZ -= pad; maxZ += pad;
      const minTileX = Math.floor(minX / WORLD_TILE_METERS);
      const maxTileX = Math.floor(maxX / WORLD_TILE_METERS);
      const minTileZ = Math.floor(minZ / WORLD_TILE_METERS);
      const maxTileZ = Math.floor(maxZ / WORLD_TILE_METERS);

      for (let tileX = minTileX; tileX <= maxTileX; tileX++) {
        for (let tileZ = minTileZ; tileZ <= maxTileZ; tileZ++) {
          const x0 = tileX * WORLD_TILE_METERS;
          const z0 = tileZ * WORLD_TILE_METERS;
          const centreX = x0 + WORLD_TILE_METERS * 0.5;
          const centreZ = z0 + WORLD_TILE_METERS * 0.5;
          const distance = Math.hypot(
            centreX - this.camera.position.x,
            centreZ - this.camera.position.z,
            this.camera.position.y * 0.35
          );
          const bounds = new THREE.Box3(
            new THREE.Vector3(x0, -this.worldOriginElevationM - 25, z0),
            new THREE.Vector3(x0 + WORLD_TILE_METERS, 2600 - this.worldOriginElevationM, z0 + WORLD_TILE_METERS)
          );
          if (!this.terrainFrustum.intersectsBox(bounds)) continue;
          if (distance > 18000 && this.camera.position.y < 5500 && this.isTerrainTileOccluded(tileX, tileZ)) continue;
          candidates.push({
            tileX, tileZ, key: `${tileX}:${tileZ}`,
            distance, segments: this.terrainSegmentsForDistance(distance)
          });
        }
      }
    }

    candidates.sort((a, b) => a.distance - b.distance);
    const desiredCandidates = candidates.slice(0, this.visibleTileLimit);
    this.desiredTerrainTiles.clear();
    this.desiredTerrainLevels.clear();
    const inFlight = new Set<string>();
    for (const candidate of this.terrainJobs.values()) inFlight.add(candidate.key);
    // Rebuild the small pending list from the latest visible set. This prevents
    // repeated stream passes from accumulating duplicate chunk jobs.
    this.pendingTerrainTiles.length = 0;

    for (const candidate of desiredCandidates) {
      this.desiredTerrainTiles.add(candidate.key);
      this.desiredTerrainLevels.set(candidate.key, candidate.segments);
      const existing = this.tileGroups.get(candidate.key);
      if (existing && existing.userData["lodSegments"] !== candidate.segments) {
        this.evictWorldTile(candidate.key, existing);
      }
      const completed = this.completedTerrainTiles.some(item =>
        item.candidate.key === candidate.key && item.candidate.segments === candidate.segments
      );
      if (!this.tileGroups.has(candidate.key) && !completed && !inFlight.has(candidate.key)) {
        this.pendingTerrainTiles.push(candidate);
      }
    }

    for (const [key, group] of [...this.tileGroups]) {
      if (!this.desiredTerrainTiles.has(key)) this.evictWorldTile(key, group);
    }
  }

  private processTerrainWork(now: number): void {
    // Only attach one finished tile every ~24 ms. Geometry generation itself
    // runs in a Web Worker, keeping input and animation available during loads.
    if (this.completedTerrainTiles.length > 0 && now - this.lastTileCommitMs >= 24) {
      const completed = this.completedTerrainTiles.shift()!;
      const candidate = completed.candidate;
      if (this.desiredTerrainTiles.has(candidate.key) &&
          this.desiredTerrainLevels.get(candidate.key) === candidate.segments &&
          !this.tileGroups.has(candidate.key)) {
        this.createWorldTile(candidate, completed.data);
        this.lastTileCommitMs = now;
      }
    }

    if (this.terrainWorkerBusy) return;
    while (this.pendingTerrainTiles.length > 0) {
      const candidate = this.pendingTerrainTiles.shift()!;
      if (!this.desiredTerrainTiles.has(candidate.key) ||
          this.desiredTerrainLevels.get(candidate.key) !== candidate.segments ||
          this.tileGroups.has(candidate.key)) continue;

      if (this.terrainWorker && !this.terrainWorkerFailed) {
        const jobId = this.nextTerrainJobId++;
        this.terrainJobs.set(jobId, candidate);
        this.terrainWorkerBusy = true;
        this.terrainWorker.postMessage({
          jobId,
          tileEast: candidate.tileX * WORLD_TILE_METERS + WORLD_TILE_METERS * 0.5,
          tileSouth: candidate.tileZ * WORLD_TILE_METERS + WORLD_TILE_METERS * 0.5,
          tileMeters: WORLD_TILE_METERS,
          segments: candidate.segments
        });
      } else {
        const data = generateTerrainChunkData(
          candidate.tileX * WORLD_TILE_METERS + WORLD_TILE_METERS * 0.5,
          candidate.tileZ * WORLD_TILE_METERS + WORLD_TILE_METERS * 0.5,
          WORLD_TILE_METERS,
          candidate.segments
        );
        this.completedTerrainTiles.push({ candidate, data });
      }
      break;
    }
  }

  private evictWorldTile(key: string, group: THREE.Group): void {
    this.tileGroups.delete(key);
    const materialRefs = group.userData["nightMaterials"] as THREE.MeshStandardMaterial[] | undefined;
    if (materialRefs) {
      for (const material of materialRefs) {
        const index = this.nightMaterials.findIndex(entry => entry.material === material);
        if (index >= 0) this.nightMaterials.splice(index, 1);
      }
    }
    for (let i = this.trafficRecords.length - 1; i >= 0; i--) {
      if (this.trafficRecords[i].group === group) this.trafficRecords.splice(i, 1);
    }
    this.terrainLayer.remove(group);
    disposeObjectTree(group);
  }

  private makeAirportLabel(airport: Airport, x: number, z: number): THREE.Group {
    const group = new THREE.Group();
    group.position.set(x, 5, z);
    const beacon = new THREE.Mesh(new THREE.CylinderGeometry(0.35, 0.35, 8, 10), new THREE.MeshBasicMaterial({ color: 0x4ed7ff, transparent: true, opacity: 0.5 }));
    group.add(beacon);
    const point = new THREE.Mesh(new THREE.SphereGeometry(1.2, 12, 12), new THREE.MeshBasicMaterial({ color: 0xa8f1ff }));
    point.position.y = 4.5;
    group.add(point);
    const label = this.makeTextPlate(airport.ident, 7, 1.8, 0x061521, 0x7ee2ff);
    label.position.set(0, 7.5, 0);
    label.rotation.x = -0.25;
    group.add(label);
    return group;
  }

  private addAirportMarkersForTile(group: THREE.Group, tileX: number, tileZ: number): void {
    const tileOriginX = tileX * WORLD_TILE_METERS;
    const tileOriginZ = tileZ * WORLD_TILE_METERS;
    for (const airport of this.worldAirports) {
      if (airport.ident === this.activeAirportIdent) continue;
      const world = worldPositionForAirport(airport);
      if (Math.floor(world.x / WORLD_TILE_METERS) !== tileX ||
          Math.floor(world.z / WORLD_TILE_METERS) !== tileZ) continue;
      const marker = this.makeAirportLabel(airport, world.x - tileOriginX, world.z - tileOriginZ);
      marker.position.y = airport.elevationFt * 0.3048 + 5;
      marker.scale.setScalar(0.9);
      group.add(marker);
    }
  }

  private nextParticleRandom(): number {
    this.particleSeed = (this.particleSeed * 48271) % 2147483647;
    return (this.particleSeed - 1) / 2147483646;
  }

  private updateEnvironmentCycle(dt: number): void {
    const step = Math.max(0, Math.min(dt, 0.1));
    this.elapsedSeconds += step;
    this.weatherElapsedSeconds += step;
    // A complete 24-hour day lasts fifteen real minutes, slow enough to feel
    // cinematic but fast enough for a single session to show the transition.
    this.dayClockHours = (this.dayClockHours + step * 24 / 900) % 24;
    const phase = (this.weatherElapsedSeconds % 420) / 420;
    const rainIn = THREE.MathUtils.smoothstep(phase, 0.30, 0.38);
    const rainOut = 1 - THREE.MathUtils.smoothstep(phase, 0.57, 0.65);
    const stormIn = THREE.MathUtils.smoothstep(phase, 0.55, 0.61);
    const stormOut = 1 - THREE.MathUtils.smoothstep(phase, 0.67, 0.73);
    const snowIn = THREE.MathUtils.smoothstep(phase, 0.77, 0.83);
    const snowOut = 1 - THREE.MathUtils.smoothstep(phase, 0.93, 0.99);
    this.rainStrength = Math.max(rainIn * rainOut, stormIn * stormOut * 0.96);
    this.snowStrength = snowIn * snowOut;
    const overcast = THREE.MathUtils.smoothstep(phase, 0.18, 0.38) *
      (1 - THREE.MathUtils.smoothstep(phase, 0.89, 0.99));
    this.cloudCoverage = THREE.MathUtils.clamp(0.13 + overcast * 0.72 + this.rainStrength * 0.18 + this.snowStrength * 0.08, 0.08, 0.98);

    const solarAngle = (this.dayClockHours / 24) * Math.PI * 2 - Math.PI / 2;
    const sunElevation = Math.sin(solarAngle);
    const azimuth = this.dayClockHours / 24 * Math.PI * 2 + 0.85;
    this.sunDirection.set(
      Math.cos(azimuth) * Math.cos(solarAngle),
      sunElevation,
      Math.sin(azimuth) * Math.cos(solarAngle)
    ).normalize();
    const daylight = THREE.MathUtils.smoothstep(sunElevation, -0.16, 0.24);
    const twilight = (1 - THREE.MathUtils.smoothstep(Math.abs(sunElevation), 0.04, 0.38)) *
      (1 - daylight) * 0.8;
    this.sunLight.color.setRGB(
      0.92 + daylight * 0.08,
      0.46 + daylight * 0.40,
      0.36 + daylight * 0.48
    );
    this.sunLight.intensity = (0.025 + daylight * 1.52 + twilight * 0.34) *
      (1 - this.cloudCoverage * 0.25) * (1 - this.rainStrength * 0.22);
    this.hemisphereLight.color.setRGB(
      0.035 + daylight * 0.57,
      0.055 + daylight * 0.66,
      0.12 + daylight * 0.72
    );
    this.hemisphereLight.groundColor.setRGB(
      0.015 + daylight * 0.11,
      0.025 + daylight * 0.16,
      0.045 + daylight * 0.10
    );
    this.hemisphereLight.intensity = 0.20 + daylight * 0.72 + this.cloudCoverage * 0.16;

    this.skyMaterial.uniforms["sunPosition"].value.copy(this.sunDirection);
    this.skyMaterial.uniforms["turbidity"].value = 6.8 + this.cloudCoverage * 3.6;
    this.skyMaterial.uniforms["rayleigh"].value = 1.55 + daylight * 1.45;
    this.skyMaterial.uniforms["mieCoefficient"].value = 0.0022 + this.cloudCoverage * 0.006;
    const environmentUniforms = (this.environmentSky.material as THREE.ShaderMaterial).uniforms;
    environmentUniforms["sunPosition"].value.copy(this.sunDirection);
    environmentUniforms["turbidity"].value = this.skyMaterial.uniforms["turbidity"].value;
    environmentUniforms["rayleigh"].value = this.skyMaterial.uniforms["rayleigh"].value;
    environmentUniforms["mieCoefficient"].value = this.skyMaterial.uniforms["mieCoefficient"].value;
    if (this.pmremGenerator && this.elapsedSeconds - this.lastEnvironmentBakeSeconds >= 180) {
      const previousEnvironment = this.scene.environment;
      this.scene.environment = this.pmremGenerator.fromScene(this.environmentScene, 0.04).texture;
      previousEnvironment?.dispose();
      this.lastEnvironmentBakeSeconds = this.elapsedSeconds;
    }
    this.cloudUniforms.uTime.value = this.elapsedSeconds;
    this.cloudUniforms.uCoverage.value = this.cloudCoverage;
    this.cloudUniforms.uSunDirection.value.copy(this.sunDirection);
    this.cloudUniforms.uCloudColor.value.setRGB(
      0.20 + daylight * 0.52,
      0.25 + daylight * 0.56,
      0.37 + daylight * 0.58
    );

    const fog = this.scene.fog as THREE.Fog;
    fog.color.setRGB(
      0.018 + daylight * 0.42 + twilight * 0.16,
      0.028 + daylight * 0.51 + twilight * 0.12,
      0.065 + daylight * 0.62 + twilight * 0.10
    );
    fog.near = 5200 - this.rainStrength * 900;
    fog.far = 24500 - this.cloudCoverage * 3600 - this.rainStrength * 2400;

    const wetness = THREE.MathUtils.clamp(this.rainStrength * 0.92, 0, 0.92);
    for (const material of this.wetSurfaces) {
      material.roughness = THREE.MathUtils.lerp(0.94, 0.22, wetness);
      material.clearcoat = 0.035 + wetness * 0.82;
      material.clearcoatRoughness = 0.65 - wetness * 0.48;
      material.envMapIntensity = 1.0 + wetness * 0.65;
    }
    for (const entry of this.nightMaterials) {
      entry.material.emissiveIntensity = THREE.MathUtils.lerp(entry.day, entry.night, 1 - daylight);
    }
    for (const entry of this.nightLights) {
      entry.light.intensity = THREE.MathUtils.lerp(entry.day, entry.night, 1 - daylight);
    }
    for (const material of this.oceanMaterials) {
      const uniforms = material.userData["oceanUniforms"] as {
        uOceanTime: { value: number };
        uOceanAmplitude: { value: number };
      } | undefined;
      if (uniforms) {
        uniforms.uOceanTime.value = this.elapsedSeconds;
        uniforms.uOceanAmplitude.value = 1 + this.rainStrength * 1.55 + this.snowStrength * 0.12;
      }
    }
    this.rainLines.visible = this.rainStrength > 0.015;
    (this.rainLines.material as THREE.LineBasicMaterial).opacity = 0.34 * this.rainStrength;
    this.snowPoints.visible = this.snowStrength > 0.015;
    (this.snowPoints.material as THREE.PointsMaterial).opacity = 0.78 * this.snowStrength;
    if (this.elapsedSeconds - this.lastEnvironmentLabelSeconds >= 1.0) {
      const hours = Math.floor(this.dayClockHours);
      const minutes = Math.floor((this.dayClockHours - hours) * 60);
      const lightState = daylight > 0.55 ? "DAY" : twilight > 0.12 ? "DUSK" : "NIGHT";
      const weatherState = this.rainStrength > 0.68 ? "STORM" :
        this.rainStrength > 0.08 ? "RAIN" :
        this.snowStrength > 0.08 ? "SNOW" :
        this.cloudCoverage > 0.58 ? "OVERCAST" : "CLEAR";
      const label = document.getElementById("environment-status");
      if (label) label.textContent = `SIM ${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")} · ${lightState} / ${weatherState}`;
      this.lastEnvironmentLabelSeconds = this.elapsedSeconds;
    }
  }

  private updateWeatherParticles(dt: number): void {
    const step = Math.max(0, Math.min(dt, 0.1));
    // Precipitation stays outside the cabin rather than appearing to fall inside the cockpit.
    this.weatherLayer.visible = this.cameraMode !== "cockpit";
    this.weatherLayer.position.copy(this.camera.position);
    if (this.rainStrength > 0.005) {
      for (let i = 0; i < this.rainSpeeds.length; i++) {
        const offset = i * 6;
        let x = this.rainPositions[offset];
        let y = this.rainPositions[offset + 1] - this.rainSpeeds[i] * step;
        let z = this.rainPositions[offset + 2] + step * (8 + this.rainStrength * 6);
        if (y < -62) {
          y = 55 + Math.random() * 65;
          x = (Math.random() - 0.5) * 180;
          z = (Math.random() - 0.5) * 180;
        }
        x += step * 2.1;
        this.rainPositions[offset] = x;
        this.rainPositions[offset + 1] = y;
        this.rainPositions[offset + 2] = z;
        this.rainPositions[offset + 3] = x - 0.35;
        this.rainPositions[offset + 4] = y - 2.8;
        this.rainPositions[offset + 5] = z - 0.12;
      }
      (this.rainLines.geometry.getAttribute("position") as THREE.BufferAttribute).needsUpdate = true;
    }
    if (this.snowStrength > 0.005) {
      for (let i = 0; i < this.snowSpeeds.length; i++) {
        const offset = i * 3;
        this.snowPositions[offset] += Math.sin(this.elapsedSeconds * 0.35 + i) * step * 1.7;
        this.snowPositions[offset + 1] -= this.snowSpeeds[i] * step;
        this.snowPositions[offset + 2] += Math.cos(this.elapsedSeconds * 0.23 + i * 0.2) * step * 1.1;
        if (this.snowPositions[offset + 1] < -58) {
          this.snowPositions[offset + 1] = 58 + Math.random() * 72;
          this.snowPositions[offset] = (Math.random() - 0.5) * 190;
          this.snowPositions[offset + 2] = (Math.random() - 0.5) * 190;
        }
      }
      (this.snowPoints.geometry.getAttribute("position") as THREE.BufferAttribute).needsUpdate = true;
    }
  }

  update(state: FlightState, _dt: number, controls?: FlightControls): void {
    if (!this.origin || this.disposed) return;
    if (!this.visualQaMode) {
      this.updateEnvironmentCycle(_dt);
    } else {
      this.sunLight.color.setHex(0xffffff);
      this.sunLight.intensity = 1.12;
      this.hemisphereLight.color.setHex(0xd7e0e8);
      this.hemisphereLight.groundColor.setHex(0x434c55);
      this.hemisphereLight.intensity = 0.82;
    }
    const now = performance.now();
    const planeY = state.altitudeM - this.worldOriginElevationM - (state.onGround ? state.gearCompressionM : 0);
    const aircraftX = this.worldOriginX + state.east;
    const aircraftZ = this.worldOriginZ - state.north;

    this.aircraft.position.set(aircraftX, planeY, aircraftZ);
    this.aircraft.rotation.order = "YXZ";
    this.aircraft.rotation.y = -THREE.MathUtils.degToRad(state.headingDeg);
    this.aircraft.rotation.x = THREE.MathUtils.degToRad(state.pitchDeg);
    this.aircraft.rotation.z = -THREE.MathUtils.degToRad(state.bankDeg);

    if (controls) this.animateAircraftSystems(controls, state, _dt);

    // Spin visible gear wheels from the same per-wheel contact solution used by
    // the ground model. This is a visual average; individual wheel speeds remain
    // independently integrated in the simulation.
    if (Number.isFinite(state.wheelRotationRateRadS)) {
      const wheelDelta = THREE.MathUtils.clamp(state.wheelRotationRateRadS * _dt, -2.5, 2.5);
      for (const wheel of this.wheelMeshes) wheel.rotation.x += wheelDelta;
    }

    const n1 = THREE.MathUtils.clamp(state.engineN1 / 100, 0, 1);
    const hotCorePower = THREE.MathUtils.smoothstep(n1, 0.72, 0.98);
    for (const mesh of this.engineGlow) {
      const material = mesh.material as THREE.ShaderMaterial;
      material.uniforms["uPower"].value = hotCorePower;
      mesh.visible = hotCorePower > 0.015;
    }
    this.updateExhaustEffects(state, now);

    const heading = THREE.MathUtils.degToRad(state.headingDeg);
    const sinHeading = Math.sin(heading);
    const cosHeading = Math.cos(heading);

    if (this.cameraMode === "cockpit") {
      // Place the eye point inside the flight deck, just aft of the windscreen,
      // and derive both eye position and forward/up vectors from the aircraft pose.
      // This avoids the old world-axis offsets that put the camera outside the cabin.
      const eye = this.aircraft.localToWorld(new THREE.Vector3(0, 0.22, -8.65));
      const look = this.aircraft.localToWorld(new THREE.Vector3(0, 0.18, -38));
      const up = this.aircraft.localToWorld(new THREE.Vector3(0, 1.15, -8.65)).sub(eye).normalize();
      this.camera.position.copy(eye);
      this.camera.up.copy(up);
      this.camera.lookAt(look);
    } else if (this.cameraMode === "tower") {
      this.camera.position.set(
        aircraftX - sinHeading * 95,
        planeY + 38,
        aircraftZ + cosHeading * 95
      );
      this.camera.lookAt(this.aircraft.position);
    } else {
      const orbitHeading = heading + this.orbitYaw;
      const distance = this.visualQaMode ? 28 : 43;
      this.camera.position.set(
        aircraftX - Math.sin(orbitHeading) * Math.cos(this.orbitPitch) * distance,
        planeY + 8 + Math.sin(this.orbitPitch) * distance,
        aircraftZ + Math.cos(orbitHeading) * Math.cos(this.orbitPitch) * distance
      );
      this.camera.lookAt(aircraftX, planeY + 1.6, aircraftZ);
    }

    // Keep volumetric layers centred on the active view so long flights do not
    // leave the sky/weather bubble behind at the airport origin.
    this.cloudLayer.position.copy(this.camera.position);
    if (!this.visualQaMode) {
      this.updateWeatherParticles(_dt);
      this.updateTraffic(_dt, now);
      this.streamVisibleTerrain();
      this.processTerrainWork(now);
    }

    if (now - this.lastShadowRefreshMs >= 1200) {
      this.sunLight.target.position.copy(this.aircraft.position);
      this.sunLight.position.copy(this.aircraft.position).addScaledVector(this.sunDirection, 900);
      this.sunLight.target.updateMatrixWorld(true);
      this.sunLight.updateMatrixWorld(true);
      this.renderer.shadowMap.needsUpdate = true;
      this.lastShadowRefreshMs = now;
    }
    this.updateAdaptiveQuality(now);

    if (now - this.lastScreenUpdateMs >= 200) {
      this.updateScreens(state);
      this.lastScreenUpdateMs = now;
    }

    if (this.composer && this.motionBlurPass) {
      const blur = THREE.MathUtils.smoothstep(state.speedMps, 55, 210);
      // Temporal smear is restrained and increases only at meaningful airspeed.
      this.motionBlurPass.uniforms["damp"].value = blur * 0.44;
      this.composer.render();
    } else {
      this.renderer.render(this.scene, this.camera);
    }
  }

  private buildExhaustEffects(): void {
    const count = this.highQuality ? 220 : 132;
    const material = new THREE.ShaderMaterial({
      uniforms: { uOpacity: { value: 0 } },
      vertexShader: `
        attribute float aSize;
        attribute float aAlpha;
        varying float vAlpha;
        void main() {
          vAlpha = aAlpha;
          vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
          gl_Position = projectionMatrix * mvPosition;
          gl_PointSize = aSize * (285.0 / max(1.0, -mvPosition.z));
        }
      `,
      fragmentShader: `
        precision highp float;
        uniform float uOpacity;
        varying float vAlpha;
        void main() {
          vec2 p = gl_PointCoord * 2.0 - 1.0;
          float radius = length(p);
          float edge = 1.0 - smoothstep(0.18, 1.0, radius);
          float alpha = edge * vAlpha * uOpacity;
          if (alpha < 0.006) discard;
          vec3 vapor = mix(vec3(0.66, 0.73, 0.78), vec3(0.92, 0.95, 0.97), edge);
          gl_FragColor = vec4(vapor, alpha);
        }
      `,
      transparent: true,
      depthWrite: false,
      depthTest: true,
      blending: THREE.NormalBlending,
      toneMapped: false
    });

    for (const side of [-1, 1]) {
      const positions = new Float32Array(count * 3);
      const sizes = new Float32Array(count);
      const alphas = new Float32Array(count);
      for (let i = 0; i < count; i++) {
        sizes[i] = 1.5 + (i % 7) * 0.35;
        alphas[i] = 0;
      }
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
      geometry.setAttribute("aSize", new THREE.BufferAttribute(sizes, 1));
      geometry.setAttribute("aAlpha", new THREE.BufferAttribute(alphas, 1));
      const points = new THREE.Points(geometry, material.clone());
      points.name = side < 0 ? "Left engine exhaust vapour" : "Right engine exhaust vapour";
      points.frustumCulled = false;
      points.visible = false;
      this.effectLayer.add(points);
      this.exhaustTrails.push({ points, positions, sizes, alphas, seed: side < 0 ? 17 : 43 });
    }
  }

  private updateExhaustEffects(state: FlightState, now: number): void {
    const n1 = THREE.MathUtils.clamp(state.engineN1 / 100, 0, 1);
    const highThrust = THREE.MathUtils.smoothstep(n1, 0.70, 0.99);
    const speedFactor = THREE.MathUtils.smoothstep(state.speedMps, 24, 125);
    const humidity = THREE.MathUtils.clamp(0.28 + this.rainStrength * 0.38 + this.cloudCoverage * 0.26, 0.18, 0.82);
    const opacity = highThrust * (0.28 + speedFactor * 0.72) * humidity;

    for (const trail of this.exhaustTrails) {
      trail.points.visible = opacity > 0.035;
      const material = trail.points.material as THREE.ShaderMaterial;
      material.uniforms["uOpacity"].value = opacity * 0.82;
      if (!trail.points.visible) continue;

      const count = trail.alphas.length;
      const nozzle = this.aircraft.localToWorld(new THREE.Vector3(
        trail.seed === 17 ? -6.55 : 6.55, -0.74, 2.60
      ));
      const aftPoint = this.aircraft.localToWorld(new THREE.Vector3(
        trail.seed === 17 ? -6.55 : 6.55, -0.74, 3.60
      ));
      const aft = aftPoint.sub(nozzle).normalize();
      const lateralPoint = this.aircraft.localToWorld(new THREE.Vector3(
        (trail.seed === 17 ? -6.55 : 6.55) + 1, -0.74, 2.60
      ));
      const lateral = lateralPoint.sub(this.aircraft.localToWorld(new THREE.Vector3(
        trail.seed === 17 ? -6.55 : 6.55, -0.74, 2.60
      ))).normalize();
      const upPoint = this.aircraft.localToWorld(new THREE.Vector3(
        trail.seed === 17 ? -6.55 : 6.55, 0.26, 2.60
      ));
      const up = upPoint.sub(this.aircraft.localToWorld(new THREE.Vector3(
        trail.seed === 17 ? -6.55 : 6.55, -0.74, 2.60
      ))).normalize();

      for (let i = 0; i < count; i++) {
        const phase = (i / count + state.flightTime * (0.25 + highThrust * 0.95)) % 1;
        const wave = state.flightTime * (1.15 + highThrust * 2.2) + i * 2.399 + trail.seed;
        const spread = (0.10 + phase * (0.55 + speedFactor * 0.70)) * (0.55 + highThrust * 0.55);
        const distance = 0.65 + phase * (2.8 + highThrust * 24 + speedFactor * 6);
        const lateralDrift = Math.sin(wave) * spread;
        const verticalDrift = Math.cos(wave * 0.73) * spread * 0.72;
        const index = i * 3;
        trail.positions[index] = nozzle.x + aft.x * distance + lateral.x * lateralDrift + up.x * verticalDrift;
        trail.positions[index + 1] = nozzle.y + aft.y * distance + lateral.y * lateralDrift + up.y * verticalDrift;
        trail.positions[index + 2] = nozzle.z + aft.z * distance + lateral.z * lateralDrift + up.z * verticalDrift;
        trail.sizes[i] = (1.7 + phase * 3.8) * (0.7 + highThrust * 0.75);
        trail.alphas[i] = (1 - phase) * (0.16 + 0.50 * highThrust) * (0.55 + 0.45 * speedFactor);
      }
      const positionAttribute = trail.points.geometry.getAttribute("position") as THREE.BufferAttribute;
      const sizeAttribute = trail.points.geometry.getAttribute("aSize") as THREE.BufferAttribute;
      const alphaAttribute = trail.points.geometry.getAttribute("aAlpha") as THREE.BufferAttribute;
      positionAttribute.needsUpdate = true;
      sizeAttribute.needsUpdate = true;
      alphaAttribute.needsUpdate = true;
    }
    if (now - this.lastParticleUpdateMs > 25) this.lastParticleUpdateMs = now;
  }

  private updateAdaptiveQuality(now: number): void {
    if (this.lastFrameTimestamp > 0) {
      const frameTime = Math.min(80, Math.max(0, now - this.lastFrameTimestamp));
      this.averageFrameMs = lerp(this.averageFrameMs, frameTime, 0.08);
    }
    this.lastFrameTimestamp = now;
    if (now - this.lastQualityUpdateMs < 2400) return;
    this.lastQualityUpdateMs = now;

    let nextRatio = this.currentPixelRatio;
    if (this.averageFrameMs > 21.5) {
      nextRatio = Math.max(0.72, this.currentPixelRatio - 0.08);
      this.visibleTileLimit = Math.max(22, this.visibleTileLimit - 4);
      this.cloudUniforms.uSteps.value = Math.max(5, this.cloudUniforms.uSteps.value - 1);
    } else if (this.averageFrameMs < 14.5) {
      nextRatio = Math.min(this.maxPixelRatio, this.currentPixelRatio + 0.03);
      this.visibleTileLimit = Math.min(this.baseVisibleTileLimit, this.visibleTileLimit + 2);
      const preferredCloudSteps = this.highQuality ? 12 : 8;
      this.cloudUniforms.uSteps.value = Math.min(preferredCloudSteps, this.cloudUniforms.uSteps.value + 1);
    }
    if (Math.abs(nextRatio - this.currentPixelRatio) >= 0.02) {
      this.currentPixelRatio = nextRatio;
      this.renderer.setPixelRatio(nextRatio);
      this.composer?.setPixelRatio(nextRatio);
      this.resize();
    }
  }

  private animateAircraftSystems(controls: FlightControls, state: FlightState, dt: number): void {
    const step = Math.min(0.12, Math.max(0, dt));
    const blend = 1 - Math.exp(-step * 11);
    const gearExtension = state.gearExtension;
    const gearDoorsOpen = state.gearDoorsOpen;
    const oleoCompression = state.onGround ? state.gearCompressionM : 0;
    const flapDegrees = [0, 10, 20, 35];
    const flapExtension = [0, 0.34, 0.68, 1][controls.flaps];
    const flapAngle = THREE.MathUtils.degToRad(flapDegrees[controls.flaps]);

    for (const surface of this.movingSurfaces) {
      let targetX = 0;
      let targetY = 0;
      let targetZ = surface.baseZ;
      let targetVertical = surface.baseY;
      switch (surface.kind) {
        case "flap":
          targetX = flapAngle;
          targetZ += flapExtension * 0.42;
          break;
        case "slat":
          targetX = flapExtension > 0 ? THREE.MathUtils.degToRad(7 + flapExtension * 9) : 0;
          targetZ -= flapExtension * 0.20;
          targetVertical += flapExtension * 0.035;
          break;
        case "aileron":
          targetX = -surface.side * controls.roll * THREE.MathUtils.degToRad(18) +
            flapAngle * 0.20;
          break;
        case "spoiler":
          targetX = -controls.spoilers * THREE.MathUtils.degToRad(38);
          // Spoilers 2–5 assist roll on the down-going wing; spoiler 1 is
          // reserved for symmetric speed-brake/ground-spoiler deployment.
          if ((surface.index ?? 0) >= 1) {
            targetX -= Math.max(0, surface.side * controls.roll) * THREE.MathUtils.degToRad(28);
          }
          break;
        case "elevator":
          targetX = -controls.pitch * THREE.MathUtils.degToRad(23);
          break;
        case "rudder":
          targetY = controls.yaw * THREE.MathUtils.degToRad(24);
          break;
      }
      surface.group.rotation.x = THREE.MathUtils.lerp(surface.group.rotation.x, targetX, blend);
      surface.group.rotation.y = THREE.MathUtils.lerp(surface.group.rotation.y, targetY, blend);
      surface.group.position.z = THREE.MathUtils.lerp(surface.group.position.z, targetZ, blend);
      surface.group.position.y = THREE.MathUtils.lerp(surface.group.position.y, targetVertical, blend);
    }

    for (const gear of this.mainGearAssemblies) {
      // Main legs fold toward the fuselage centreline.
      gear.group.rotation.z = -gear.side * THREE.MathUtils.degToRad(80.5) * (1 - gearExtension);
      gear.axle.position.y = oleoCompression;
    }
    for (const door of this.mainGearDoors) {
      // Both mirrored doors hinge downward, away from the lower wing skin.
      door.group.rotation.x = THREE.MathUtils.degToRad(66) * gearDoorsOpen;
    }
    for (const door of this.noseGearDoors) {
      door.rotation.x = THREE.MathUtils.degToRad(60) * gearDoorsOpen;
    }
    if (this.noseGearAssembly) {
      // Nose leg folds forward into its fuselage bay.
      this.noseGearAssembly.rotation.x = THREE.MathUtils.degToRad(80.5) * (1 - gearExtension);
      const steering = gearExtension > 0.98
        ? controls.yaw * THREE.MathUtils.degToRad(21) * (1 - THREE.MathUtils.smoothstep(state.speedMps, 8, 28))
        : 0;
      this.noseGearAssembly.rotation.y = THREE.MathUtils.lerp(this.noseGearAssembly.rotation.y, steering, blend);
    }
    if (this.noseGearAxleAssembly) this.noseGearAxleAssembly.position.y = oleoCompression;

    const n1Percent = THREE.MathUtils.clamp(state.engineN1, 0, 100);
    // Fan, low-pressure compressor and low-pressure turbine are on the same
    // N1 spool. Their speed follows N1 in rpm, with rotor inertia after FADEC.
    for (const blurDisc of this.engineFanBlurDiscs) {
      const blurMaterial = blurDisc.material as THREE.MeshBasicMaterial;
      const blurAmount = THREE.MathUtils.smoothstep(n1Percent, 35, 88);
      blurMaterial.opacity = blurAmount * 0.34;
      blurDisc.visible = n1Percent > 32;
    }
    for (let index = 0; index < this.engineFans.length; index++) {
      const fan = this.engineFans[index];
      this.engineFanRpm[index] = advanceFanSpoolRpm(this.engineFanRpm[index], n1Percent, step, 0.42);
      const angularVelocity = this.engineFanRpm[index] * Math.PI * 2 / 60;
      fan.rotation.z += step * angularVelocity;
      const firstCoreRotor = index * 2;
      this.engineCoreFans[firstCoreRotor].rotation.z += step * angularVelocity;
      this.engineCoreFans[firstCoreRotor + 1].rotation.z += step * angularVelocity;

      const n2Percent = THREE.MathUtils.clamp(state.engineN2, 0, 100);
      this.engineHighPressureRpm[index] = advanceHighPressureSpoolRpm(
        this.engineHighPressureRpm[index], n2Percent, step, 0.24
      );
      this.engineHighPressureRotors[index].rotation.z +=
        step * this.engineHighPressureRpm[index] * Math.PI * 2 / 60;
    }
    if (this.horizontalStabilizerAssembly) {
      this.horizontalStabilizerAssembly.rotation.x = THREE.MathUtils.lerp(
        this.horizontalStabilizerAssembly.rotation.x,
        -controls.pitch * THREE.MathUtils.degToRad(2.2),
        blend * 0.35
      );
    }

    const beaconBlink = controls.beaconOn && Math.sin(state.flightTime * Math.PI * 3.6) > -0.25;
    const beaconIntensity = beaconBlink ? 1.7 : 0.025;
    for (const beacon of this.antiCollisionBeacons) {
      (beacon.material as THREE.MeshStandardMaterial).emissiveIntensity = beaconIntensity;
    }
    for (const light of this.landingLights) light.intensity = controls.landingLightsOn ? 4.2 : 0;

    for (const stick of this.cockpitSticks) {
      stick.rotation.x = THREE.MathUtils.lerp(stick.rotation.x, controls.pitch * 0.18, blend);
      stick.rotation.z = THREE.MathUtils.lerp(stick.rotation.z, -controls.roll * 0.20, blend);
    }
    for (const pedal of this.cockpitRudderPedals) {
      pedal.rotation.x = THREE.MathUtils.lerp(pedal.rotation.x, -0.32 + controls.yaw * 0.19, blend);
    }
    for (const lever of this.cockpitThrottleLevers) {
      lever.rotation.x = THREE.MathUtils.lerp(lever.rotation.x, -0.30 - controls.thrust * 0.58, blend);
    }
    if (this.cockpitFlapLever) {
      this.cockpitFlapLever.rotation.x = THREE.MathUtils.lerp(
        this.cockpitFlapLever.rotation.x, -0.24 - controls.flaps * 0.12, blend
      );
    }
    if (this.cockpitSpeedBrakeLever) {
      this.cockpitSpeedBrakeLever.rotation.x = THREE.MathUtils.lerp(
        this.cockpitSpeedBrakeLever.rotation.x, -0.22 - controls.spoilers * 0.62, blend
      );
    }
    if (this.cockpitGearLever) {
      this.cockpitGearLever.rotation.x = THREE.MathUtils.lerp(
        this.cockpitGearLever.rotation.x, controls.gearDown ? -0.18 : -0.88, blend
      );
    }
    if (this.cockpitParkingBrakeLever) {
      this.cockpitParkingBrakeLever.rotation.z = THREE.MathUtils.lerp(
        this.cockpitParkingBrakeLever.rotation.z, controls.brakes > 0.5 ? -0.45 : 0.18, blend
      );
    }
  }

  private updateScreens(state: FlightState): void {
    for (const screen of this.screenCanvases) {
      const ctx = screen.canvas.getContext("2d")!;
      const w = screen.canvas.width, h = screen.canvas.height;
      ctx.fillStyle = "#07131b";
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = "#c9d4c8";
      ctx.font = "bold 24px monospace";
      ctx.fillText(screen.kind === "ECAM" ? "ECAM  ENG" : screen.kind === "PFD" ? "PFD" : "NAV DISPLAY", 18, 30);
      if (screen.kind === "PFD") {
        // Compact attitude indicator with a pitch ladder and a bank-rotated
        // horizon, plus live airspeed/altitude readouts.
        const centreX = w * 0.50;
        const centreY = h * 0.54;
        const pitchOffset = THREE.MathUtils.clamp(state.pitchDeg * 4.2, -90, 90);
        ctx.save();
        ctx.beginPath();
        ctx.rect(74, 48, w - 148, h - 98);
        ctx.clip();
        ctx.translate(centreX, centreY + pitchOffset);
        ctx.rotate(-THREE.MathUtils.degToRad(state.bankDeg));
        ctx.fillStyle = "#1b5578";
        ctx.fillRect(-w, -h * 2, w * 2, h * 2);
        ctx.fillStyle = "#9b7947";
        ctx.fillRect(-w, 0, w * 2, h * 2);
        ctx.strokeStyle = "#f0e7bf";
        ctx.lineWidth = 4;
        ctx.beginPath(); ctx.moveTo(-w, 0); ctx.lineTo(w, 0); ctx.stroke();
        ctx.strokeStyle = "rgba(240,231,191,.72)";
        ctx.lineWidth = 2;
        for (let pitch = -30; pitch <= 30; pitch += 10) {
          if (pitch === 0) continue;
          const y = -pitch * 4.2;
          ctx.beginPath(); ctx.moveTo(-68, y); ctx.lineTo(68, y); ctx.stroke();
          ctx.font = "14px monospace";
          ctx.fillStyle = "#f0e7bf";
          ctx.fillText(String(Math.abs(pitch)), -92, y + 5);
          ctx.fillText(String(Math.abs(pitch)), 74, y + 5);
        }
        ctx.restore();
        ctx.strokeStyle = "#f4d46c";
        ctx.lineWidth = 4;
        ctx.beginPath();
        ctx.moveTo(centreX - 64, centreY); ctx.lineTo(centreX - 22, centreY);
        ctx.moveTo(centreX + 22, centreY); ctx.lineTo(centreX + 64, centreY);
        ctx.stroke();
        ctx.fillStyle = "#fff";
        ctx.font = "bold 36px monospace";
        ctx.fillText(`${Math.round(state.indicatedAirspeedKt)}`, 18, 108);
        ctx.fillText(`${Math.round(state.altitudeM * 3.28084)}`, w - 154, 108);
        ctx.font = "16px monospace";
        ctx.fillText("KTS", 20, 130);
        ctx.fillText("ALT FT", w - 154, 130);
        ctx.fillText(`HDG ${Math.round(state.headingDeg).toString().padStart(3, "0")}`, 20, h - 18);
      } else if (screen.kind === "ND") {
        const cx = w * 0.5, cy = h * 0.58, radius = Math.min(w * 0.34, h * 0.36);
        ctx.strokeStyle = "#55cde4"; ctx.lineWidth = 3;
        ctx.beginPath(); ctx.arc(cx, cy, radius, Math.PI, Math.PI * 2); ctx.stroke();
        ctx.beginPath(); ctx.arc(cx, cy, radius * 0.66, Math.PI, Math.PI * 2); ctx.stroke();
        ctx.strokeStyle = "rgba(85,205,228,.45)";
        ctx.beginPath(); ctx.moveTo(cx - radius, cy); ctx.lineTo(cx + radius, cy); ctx.stroke();
        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate(-THREE.MathUtils.degToRad(state.headingDeg));
        ctx.strokeStyle = "#d5c45c"; ctx.lineWidth = 4;
        ctx.beginPath(); ctx.moveTo(0, radius * 0.72); ctx.lineTo(0, -radius * 0.72); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(-14, -radius * 0.5); ctx.lineTo(0, -radius * 0.76); ctx.lineTo(14, -radius * 0.5); ctx.stroke();
        ctx.restore();
        ctx.fillStyle = "#fff";
        ctx.font = "bold 28px monospace";
        ctx.fillText(`${Math.round(state.headingDeg).toString().padStart(3, "0")}°`, 18, h - 20);
      } else {
        ctx.fillStyle = "#ffc45c";
        ctx.font = "28px monospace";
        ctx.fillText(`N1 ${state.engineN1.toFixed(0)}%`, 20, 100);
        ctx.fillText(`FUEL ${Math.round(state.fuelKg)} KG`, 20, 145);
        ctx.fillText(`G ${state.gLoad.toFixed(1)}`, 20, 190);
        ctx.fillText(`TYRE SLIP ${state.wheelSlipRatio.toFixed(2)}`, 20, 235);
        ctx.fillText(`SLIP ANG ${state.wheelSlipAngleDeg.toFixed(1)}°`, 20, 275);
        ctx.fillText(state.stalled ? "STALL" : "NORMAL", 20, 320);
      }
      screen.texture.needsUpdate = true;
    }
  }

  resize = (): void => {
    const width = this.canvas.clientWidth || window.innerWidth;
    const height = this.canvas.clientHeight || window.innerHeight;
    this.renderer.setSize(width, height, false);
    this.composer?.setSize(width, height);
    this.camera.aspect = width / Math.max(height, 1);
    this.camera.updateProjectionMatrix();
  };

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.eventAbort.abort();
    window.removeEventListener("resize", this.resize);
    this.disposeGroupContents(this.terrainLayer);
    this.disposeGroupContents(this.airportLayer);
    this.trafficRecords.length = 0;
    this.tileGroups.clear();
    this.desiredTerrainTiles.clear();
    this.desiredTerrainLevels.clear();
    this.pendingTerrainTiles.length = 0;
    this.completedTerrainTiles.length = 0;
    this.terrainJobs.clear();
    this.terrainWorker?.terminate();
    this.oceanMaterials.clear();
    this.disposeGroupContents(this.effectLayer);
    this.disposeGroupContents(this.aircraft);
    this.scene.environment?.dispose();
    this.pmremGenerator?.dispose();
    this.composer?.dispose();
    disposeSharedWorldAssets();
    this.renderer.dispose();
  }
}
