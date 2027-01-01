import * as THREE from "three";
import { Sky } from "three/addons/objects/Sky.js";
import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { RenderPass } from "three/addons/postprocessing/RenderPass.js";
import { ShaderPass } from "three/addons/postprocessing/ShaderPass.js";
import { UnrealBloomPass } from "three/addons/postprocessing/UnrealBloomPass.js";
import { OutputPass } from "three/addons/postprocessing/OutputPass.js";
import { SSRPass } from "three/addons/postprocessing/SSRPass.js";
import { WORLD_AIRPORTS, WORLD_RUNWAYS, type Airport } from "./airports";
import type { FlightState } from "./simulation";

export type CameraMode = "chase" | "cockpit" | "tower";

type ActionHandler = (action: string) => void;

const WORLD_TILE_METERS = 6000;
const TERRAIN_SEGMENTS = 64;
const WORLD_ANCHOR_LAT = 13.1986;
const WORLD_ANCHOR_LON = 77.7066;
const WORLD_COS_LAT = Math.cos(WORLD_ANCHOR_LAT * Math.PI / 180);
const MAX_VISIBLE_WORLD_TILES = 220;
const WATER_BODIES = [
  { x: -42000, z: -52000, rx: 5200, rz: 7100, level: 746 },
  { x: 36500, z: 42500, rx: 8400, rz: 5100, level: 708 },
  { x: 96000, z: -78000, rx: 6200, rz: 4300, level: 660 },
  { x: -86000, z: 105000, rx: 9400, rz: 6400, level: 724 },
  { x: 70000, z: 122000, rx: 4300, rz: 7600, level: 690 }
] as const;

function worldPositionForAirport(airport: Airport): { x: number; z: number } {
  return {
    x: (airport.longitude - WORLD_ANCHOR_LON) * 111320 * WORLD_COS_LAT,
    z: (WORLD_ANCHOR_LAT - airport.latitude) * 110540
  };
}

function worldWaterLevel(x: number, z: number): number | null {
  const westCoast = -178000 + Math.sin(z * 0.000022) * 8500 + Math.sin(z * 0.000071) * 2200;
  const eastCoast = 178000 + Math.sin(z * 0.000017 + 1.3) * 11000;
  if (x < westCoast || x > eastCoast) return 0;

  for (const lake of WATER_BODIES) {
    const nx = (x - lake.x) / lake.rx;
    const nz = (z - lake.z) / lake.rz;
    const edgeNoise = 1 + (deterministicNoise(x * 0.006, z * 0.006) - 0.5) * 0.11;
    if (nx * nx + nz * nz < edgeNoise) return lake.level;
  }

  if (z > -190000 && z < 190000) {
    const riverX = -47500 + Math.sin(z * 0.000019) * 17000 + Math.sin(z * 0.000052) * 3600;
    const riverWidth = 180 + (Math.sin(z * 0.00013) + 1) * 70;
    if (Math.abs(x - riverX) < riverWidth) return 660 + (z + 190000) * 0.00019;
  }
  return null;
}

function worldTerrainElevation(x: number, z: number): number {
  const broad =
    Math.sin(x * 0.000026) * 48 +
    Math.cos(z * 0.000031) * 42 +
    Math.sin((x + z) * 0.000018) * 28;
  const ridges = (ridgedMultifractal(x * 0.000052 + 13.7, z * 0.000052 - 8.2) - 0.42) * 210;
  const secondary = (ridgedMultifractal(x * 0.00016 - 5.1, z * 0.00016 + 17.4) - 0.40) * 48;
  const spine = Math.exp(-Math.pow((x + 52000) / 24500, 2)) *
    (ridgedMultifractal(x * 0.00011 + 9.1, z * 0.000085 - 2.4) - 0.28) * 350;
  let elevation = 850 + broad + ridges + secondary + spine;

  const westCoast = -178000 + Math.sin(z * 0.000022) * 8500 + Math.sin(z * 0.000071) * 2200;
  const eastCoast = 178000 + Math.sin(z * 0.000017 + 1.3) * 11000;
  if (x < westCoast + 11000) {
    const blend = THREE.MathUtils.smoothstep(x, westCoast - 7500, westCoast + 11000);
    elevation = THREE.MathUtils.lerp(0, elevation, blend);
  } else if (x > eastCoast - 9000) {
    const blend = 1 - THREE.MathUtils.smoothstep(x, eastCoast - 9000, eastCoast + 8000);
    elevation = THREE.MathUtils.lerp(0, elevation, blend);
  }

  // Airfield aprons sit on a broad flattened plateau at their published
  // procedural elevation; the surrounding terrain blends back in smoothly.
  for (const airport of WORLD_AIRPORTS) {
    const airportPosition = worldPositionForAirport(airport);
    const distance = Math.hypot(x - airportPosition.x, z - airportPosition.z);
    const blend = 1 - THREE.MathUtils.smoothstep(distance, 1250, 5200);
    if (blend > 0) elevation = THREE.MathUtils.lerp(elevation, airport.elevationFt * 0.3048, blend);
  }

  const waterLevel = worldWaterLevel(x, z);
  if (waterLevel !== null) elevation = waterLevel - 5.5;
  return elevation;
}

function disposeObjectTree(root: THREE.Object3D): void {
  const geometries = new Set<THREE.BufferGeometry>();
  const materials = new Set<THREE.Material>();
  const textures = new Set<THREE.Texture>();

  root.traverse(object => {
    const mesh = object as THREE.Mesh;
    if (mesh.geometry) geometries.add(mesh.geometry);
    const list = Array.isArray(mesh.material) ? mesh.material : mesh.material ? [mesh.material] : [];
    for (const material of list) {
      materials.add(material);
      const values = Object.values(material) as unknown[];
      for (const value of values) {
        if (value instanceof THREE.Texture) textures.add(value);
      }
    }
  });

  textures.forEach(texture => texture.dispose());
  materials.forEach(material => material.dispose());
  geometries.forEach(geometry => geometry.dispose());
}

function deterministicNoise(x: number, z: number): number {
  const value = Math.sin(x * 127.1 + z * 311.7) * 43758.5453123;
  return value - Math.floor(value);
}

function smoothNoise(x: number, z: number): number {
  const ix = Math.floor(x), iz = Math.floor(z);
  const fx = x - ix, fz = z - iz;
  const sx = fx * fx * (3 - 2 * fx);
  const sz = fz * fz * (3 - 2 * fz);
  const a = deterministicNoise(ix, iz);
  const b = deterministicNoise(ix + 1, iz);
  const c = deterministicNoise(ix, iz + 1);
  const d = deterministicNoise(ix + 1, iz + 1);
  return THREE.MathUtils.lerp(THREE.MathUtils.lerp(a, b, sx), THREE.MathUtils.lerp(c, d, sx), sz);
}

function ridgedMultifractal(x: number, z: number): number {
  let sum = 0;
  let amplitude = 0.58;
  let frequency = 1;
  let weight = 1;
  let normaliser = 0;
  for (let octave = 0; octave < 6; octave++) {
    const signal = 1 - Math.abs(smoothNoise(x * frequency, z * frequency) * 2 - 1);
    const ridge = signal * signal * weight;
    sum += ridge * amplitude;
    normaliser += amplitude;
    weight = THREE.MathUtils.clamp(ridge * 2.05, 0, 1);
    frequency *= 2.03;
    amplitude *= 0.52;
  }
  return normaliser > 0 ? sum / normaliser : 0;
}

function makeWorldWaterGeometry(
  terrain: THREE.BufferGeometry,
  tileEast: number,
  tileSouth: number
): THREE.BufferGeometry | null {
  const terrainPositions = terrain.getAttribute("position") as THREE.BufferAttribute;
  const terrainIndex = terrain.getIndex();
  if (!terrainIndex) return null;
  const waterLevels = new Float32Array(terrainPositions.count);
  const isWater = new Uint8Array(terrainPositions.count);
  const positions = new Float32Array(terrainPositions.count * 3);
  const uv = terrain.getAttribute("uv") as THREE.BufferAttribute;
  const uvs = new Float32Array(terrainPositions.count * 2);
  for (let i = 0; i < terrainPositions.count; i++) {
    const x = tileEast + terrainPositions.getX(i);
    const z = tileSouth + terrainPositions.getZ(i);
    const level = worldWaterLevel(x, z);
    if (level !== null) {
      isWater[i] = 1;
      waterLevels[i] = level;
    }
    positions[i * 3] = terrainPositions.getX(i);
    positions[i * 3 + 1] = level ?? 0;
    positions[i * 3 + 2] = terrainPositions.getZ(i);
    uvs[i * 2] = uv.getX(i);
    uvs[i * 2 + 1] = uv.getY(i);
  }
  const indices: number[] = [];
  const source = terrainIndex.array;
  for (let i = 0; i < source.length; i += 3) {
    const a = source[i], b = source[i + 1], c = source[i + 2];
    if (!isWater[a] || !isWater[b] || !isWater[c]) continue;
    const minLevel = Math.min(waterLevels[a], waterLevels[b], waterLevels[c]);
    const maxLevel = Math.max(waterLevels[a], waterLevels[b], waterLevels[c]);
    if (maxLevel - minLevel > 8) continue;
    indices.push(a, b, c);
  }
  if (indices.length < 3) return null;
  const water = new THREE.BufferGeometry();
  water.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  water.setAttribute("uv", new THREE.BufferAttribute(uvs, 2));
  water.setIndex(indices);
  water.computeVertexNormals();
  return water;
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
        positions.push(x - originX, worldTerrainElevation(x, z) - verticalOffset + 0.35, z - originZ);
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

function makeProceduralTerrainGeometry(
  tileMeters: number,
  tileEast: number,
  tileSouth: number
): THREE.BufferGeometry {
  const geometry = new THREE.PlaneGeometry(tileMeters, tileMeters, TERRAIN_SEGMENTS, TERRAIN_SEGMENTS);
  geometry.rotateX(-Math.PI / 2);
  const positions = geometry.getAttribute("position") as THREE.BufferAttribute;
  const colors = new Float32Array(positions.count * 3);
  for (let i = 0; i < positions.count; i++) {
    const east = tileEast + positions.getX(i);
    const south = tileSouth + positions.getZ(i);
    const elevation = worldTerrainElevation(east, south);
    positions.setY(i, elevation);
    const wet = worldWaterLevel(east, south) !== null;
    const slopeNoise = deterministicNoise(east * 0.002, south * 0.002);
    const altitude = THREE.MathUtils.clamp((elevation - 650) / 700, 0, 1);
    const rock = THREE.MathUtils.smoothstep(altitude + slopeNoise * 0.12, 0.54, 0.92);
    const lowland = THREE.MathUtils.lerp(0.13, 0.23, slopeNoise);
    colors[i * 3] = wet ? 0.13 : THREE.MathUtils.lerp(lowland, 0.31, rock);
    colors[i * 3 + 1] = wet ? 0.24 : THREE.MathUtils.lerp(0.24 + slopeNoise * 0.04, 0.29, rock);
    colors[i * 3 + 2] = wet ? 0.22 : THREE.MathUtils.lerp(0.11, 0.24, rock);
  }
  positions.needsUpdate = true;
  geometry.setAttribute("color", new THREE.BufferAttribute(colors, 3));
  geometry.computeVertexNormals();
  surfaceGeometry(geometry);
  return geometry;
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
    image.data[i] = 88 + n1 * 28;
    image.data[i + 1] = 88 + n2 * 22;
    image.data[i + 2] = 88 + n3 * 18;
    image.data[i + 3] = 255;
    normal.data[i] = 128 + (noise(x + 1, y) - noise(x - 1, y)) * 34;
    normal.data[i + 1] = 128 + (noise(x, y + 1) - noise(x, y - 1)) * 34;
    normal.data[i + 2] = 245;
    normal.data[i + 3] = 255;
    const shade = 165 + n1 * 75 - n3 * 38;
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

export class A320Scene {
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(56, 1, 0.1, 52000);
  readonly renderer: THREE.WebGLRenderer;
  private readonly composer: EffectComposer;
  private readonly bloomPass: UnrealBloomPass;
  private readonly motionBlurPass: ShaderPass;
  private readonly godRayPass: ShaderPass;
  private readonly anamorphicPass: ShaderPass;
  private readonly ssrPass?: SSRPass;
  private readonly highQuality: boolean;
  private readonly hemisphereLight: THREE.HemisphereLight;
  private readonly sunLight: THREE.DirectionalLight;
  private readonly sunDirection = new THREE.Vector3(-0.88, 0.24, 0.40).normalize();
  private readonly skyMaterial: THREE.ShaderMaterial;
  private readonly environmentSky: Sky;
  private readonly environmentScene = new THREE.Scene();
  private readonly pmremGenerator: THREE.PMREMGenerator;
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
  private readonly wheelMeshes: THREE.Mesh[] = [];
  private readonly smoke: THREE.Points;
  private smokePositions: Float32Array;
  private actionHandler?: ActionHandler;
  private origin?: Airport;
  private worldOriginX = 0;
  private worldOriginZ = 0;
  private worldOriginElevationM = 0;
  private cameraMode: CameraMode = "chase";
  private orbitYaw = 0;
  private orbitPitch = 0.17;
  private pointerDown = false;
  private lastPointer = { x: 0, y: 0 };
  private runwayHeadingDeg = 0;
  private lastTerrainStreamMs = 0;
  private readonly terrainFrustum = new THREE.Frustum();
  private readonly terrainProjection = new THREE.Matrix4();
  private readonly tileGroups = new Map<string, THREE.Group>();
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
    const lowPowerDevice =
      window.matchMedia("(max-width: 760px)").matches ||
      (navigator.hardwareConcurrency > 0 && navigator.hardwareConcurrency <= 4);
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: !lowPowerDevice,
      alpha: false,
      powerPreference: "high-performance"
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, lowPowerDevice ? 1 : 1.25));
    this.highQuality = !lowPowerDevice && navigator.hardwareConcurrency >= 8 && window.matchMedia("(min-width: 1280px)").matches;
    this.renderer.shadowMap.enabled = !lowPowerDevice;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 0.82;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.scene.background = new THREE.Color(0x657b9a);
    this.scene.fog = new THREE.Fog(0x657b9a, 7200, 26000);

    this.hemisphereLight = new THREE.HemisphereLight(0xb7cbe8, 0x252b40, 0.92);
    this.scene.add(this.hemisphereLight);
    // The animated day clock continuously updates this light and the physical sky.
    this.sunLight = new THREE.DirectionalLight(0xffc9a8, 1.72);
    this.sunLight.position.copy(this.sunDirection).multiplyScalar(1100);
    this.sunLight.castShadow = !lowPowerDevice;
    this.sunLight.shadow.mapSize.set(this.highQuality ? 2048 : 1024, this.highQuality ? 2048 : 1024);
    this.sunLight.shadow.camera.left = -500;
    this.sunLight.shadow.camera.right = 500;
    this.sunLight.shadow.camera.top = 500;
    this.sunLight.shadow.camera.bottom = -500;
    this.sunLight.shadow.radius = 4;
    this.sunLight.shadow.bias = -0.00012;
    this.scene.add(this.sunLight);
    this.scene.add(this.sunLight.target);

    const sky = new Sky();
    sky.scale.setScalar(450000);
    this.skyMaterial = sky.material as THREE.ShaderMaterial;
    const skyUniforms = this.skyMaterial.uniforms;
    skyUniforms["turbidity"].value = 8.2;
    skyUniforms["rayleigh"].value = 2.7;
    skyUniforms["mieCoefficient"].value = 0.006;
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
      uSteps: { value: this.highQuality ? 24 : 11 }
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
          for (int i = 0; i < 4; i++) {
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
          for (int i = 0; i < 24; i++) {
            if (float(i) >= uSteps) break;
            float distanceAlongRay = 900.0 + float(i) * (39000.0 / max(uSteps, 1.0));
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
    this.scene.add(this.cloudLayer);

    this.environmentSky = sky.clone();
    this.environmentScene.add(this.environmentSky);
    this.pmremGenerator = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = this.pmremGenerator.fromScene(this.environmentScene, 0.04).texture;

    this.scene.add(this.terrainLayer, this.airportLayer, this.effectLayer);
    this.buildAircraft();
    this.scene.add(this.aircraft);

    // SSR is a screen-space ray march, enabled only on capable desktops.
    // PMREM environment reflections remain the fallback for off-screen rays.
    const renderWidth = this.canvas.clientWidth || window.innerWidth;
    const renderHeight = this.canvas.clientHeight || window.innerHeight;
    this.composer = new EffectComposer(this.renderer);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    if (this.highQuality) {
      const ssr = new SSRPass({
        renderer: this.renderer, scene: this.scene, camera: this.camera,
        width: renderWidth, height: renderHeight, selects: null, groundReflector: null
      });
      ssr.blur = true;
      ssr.bouncing = false;
      ssr.distanceAttenuation = true;
      ssr.fresnel = true;
      ssr.opacity = 0.22;
      this.ssrPass = ssr;
      this.composer.addPass(ssr);
    }
    this.motionBlurPass = new ShaderPass({
      uniforms: {
        tDiffuse: { value: null },
        uDirection: { value: new THREE.Vector2() },
        uStrength: { value: 0 }
      },
      vertexShader: `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        uniform sampler2D tDiffuse;
        uniform vec2 uDirection;
        uniform float uStrength;
        varying vec2 vUv;
        void main() {
          vec2 blurVector = uDirection * uStrength;
          vec4 color = texture2D(tDiffuse, vUv) * 0.28;
          color += texture2D(tDiffuse, vUv - blurVector * 0.5) * 0.24;
          color += texture2D(tDiffuse, vUv + blurVector * 0.5) * 0.24;
          color += texture2D(tDiffuse, vUv - blurVector) * 0.12;
          color += texture2D(tDiffuse, vUv + blurVector) * 0.12;
          gl_FragColor = color;
        }
      `
    });
    this.composer.addPass(this.motionBlurPass);
    this.godRayPass = new ShaderPass({
      uniforms: {
        tDiffuse: { value: null },
        uSunScreen: { value: new THREE.Vector2(0.5, 0.5) },
        uStrength: { value: 0 }
      },
      vertexShader: `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        uniform sampler2D tDiffuse;
        uniform vec2 uSunScreen;
        uniform float uStrength;
        varying vec2 vUv;
        void main() {
          vec4 base = texture2D(tDiffuse, vUv);
          vec2 delta = (vUv - uSunScreen) * 0.055;
          vec2 sampleUv = vUv;
          float decay = 1.0;
          float rays = 0.0;
          for (int i = 0; i < 14; i++) {
            sampleUv -= delta;
            vec3 sampleColor = texture2D(tDiffuse, sampleUv).rgb;
            float luminance = dot(sampleColor, vec3(0.2126, 0.7152, 0.0722));
            rays += max(luminance - 0.68, 0.0) * decay;
            decay *= 0.91;
          }
          base.rgb += vec3(1.0, 0.63, 0.38) * rays * uStrength * 0.009;
          gl_FragColor = base;
        }
      `
    });
    this.composer.addPass(this.godRayPass);
    this.anamorphicPass = new ShaderPass({
      uniforms: { tDiffuse: { value: null }, uStrength: { value: 0 }, uAspect: { value: renderWidth / Math.max(renderHeight, 1) } },
      vertexShader: `
        varying vec2 vUv;
        void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }
      `,
      fragmentShader: `
        uniform sampler2D tDiffuse;
        uniform float uStrength;
        uniform float uAspect;
        varying vec2 vUv;
        void main() {
          vec2 centred = (vUv - 0.5) * 2.0;
          vec2 lensUv = 0.5 + centred * (1.0 + 0.010 * dot(centred, centred));
          lensUv = clamp(lensUv, vec2(0.001), vec2(0.999));
          float chroma = 0.00065 * uStrength;
          vec3 colour;
          colour.r = texture2D(tDiffuse, lensUv + vec2(chroma, 0.0)).r;
          colour.g = texture2D(tDiffuse, lensUv).g;
          colour.b = texture2D(tDiffuse, lensUv - vec2(chroma, 0.0)).b;
          float flare = 0.0;
          for (int i = -5; i <= 5; i++) {
            vec2 sampleUv = lensUv + vec2(float(i) * 0.0038 * (1.0 / max(uAspect, 0.35)), 0.0);
            vec3 sampleColour = texture2D(tDiffuse, clamp(sampleUv, vec2(0.001), vec2(0.999))).rgb;
            float luma = dot(sampleColour, vec3(0.2126, 0.7152, 0.0722));
            flare += max(luma - 0.86, 0.0) * (1.0 - abs(float(i)) / 7.0);
          }
          colour += vec3(0.22, 0.52, 0.76) * flare * uStrength * 0.0012;
          colour += vec3(1.0, 0.48, 0.25) * flare * uStrength * 0.00055;
          float vignette = smoothstep(1.34, 0.34, length(centred));
          colour *= mix(0.84, 1.0, vignette);
          gl_FragColor = vec4(colour, 1.0);
        }
      `
    });
    this.composer.addPass(this.anamorphicPass);
    this.bloomPass = new UnrealBloomPass(new THREE.Vector2(renderWidth, renderHeight), this.highQuality ? 0.16 : 0.11, 0.34, 0.92);
    this.composer.addPass(this.bloomPass);
    this.composer.addPass(new OutputPass());
    this.smokePositions = new Float32Array(48 * 3);
    const smokeGeometry = new THREE.BufferGeometry();
    smokeGeometry.setAttribute("position", new THREE.BufferAttribute(this.smokePositions, 3));
    this.smoke = new THREE.Points(smokeGeometry, new THREE.PointsMaterial({
      color: 0x9aa5a8, size: 0.9, transparent: true, opacity: 0.18,
      depthWrite: false, blending: THREE.AdditiveBlending
    }));
    this.smoke.visible = false;
    this.effectLayer.add(this.smoke);

    // GPU-updated rain streaks and snow flakes are simulated around the active camera.
    const rainCount = this.highQuality ? 720 : 280;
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

    const snowCount = this.highQuality ? 520 : 180;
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
    const skin = new THREE.MeshPhysicalMaterial({
      color: 0xe8edf0, metalness: 0.38, roughness: 0.31,
      roughnessMap: maps.roughness, normalMap: maps.normal, normalScale: new THREE.Vector2(0.18, 0.18),
      aoMap: maps.ao, aoMapIntensity: 0.38, clearcoat: 0.78, clearcoatRoughness: 0.22,
      sheen: 0.08, sheenRoughness: 0.65
    });
    const dark = new THREE.MeshStandardMaterial({ color: 0x17232d, metalness: 0.5, roughness: 0.3 });
    const glass = new THREE.MeshPhysicalMaterial({ color: 0x112a3a, metalness: 0.18, roughness: 0.08, transmission: 0.2, transparent: true, opacity: 0.92, clearcoat: 1 });
    const blue = new THREE.MeshStandardMaterial({ color: 0x174d7a, metalness: 0.5, roughness: 0.28 });
    const rubber = new THREE.MeshStandardMaterial({ color: 0x101317, roughness: 0.94 });
    const metal = new THREE.MeshStandardMaterial({ color: 0x8e9aa2, metalness: 0.82, roughness: 0.23 });
    const white = new THREE.MeshStandardMaterial({ color: 0xf2f4f5, roughness: 0.36, metalness: 0.16 });

    const fuselage = new THREE.Mesh(new THREE.CylinderGeometry(2.05, 2.05, 27, 48, 1, false), skin);
    fuselage.rotation.x = Math.PI / 2;
    fuselage.position.z = 0.5;
    fuselage.castShadow = true;
    fuselage.receiveShadow = true;
    this.aircraft.add(fuselage);

    // Rounded multi-station radome instead of the previous sharp cone. LatheGeometry
    // produces a smooth ogive with a blunt nose tip and a flush fuselage shoulder.
    const noseProfile = [
      new THREE.Vector2(1.95, 0), new THREE.Vector2(1.92, 0.8),
      new THREE.Vector2(1.78, 1.8), new THREE.Vector2(1.48, 3.0),
      new THREE.Vector2(1.05, 4.2), new THREE.Vector2(0.62, 5.15),
      new THREE.Vector2(0.34, 5.85), new THREE.Vector2(0.28, 6.1)
    ];
    const nose = new THREE.Mesh(new THREE.LatheGeometry(noseProfile, 48), skin);
    nose.rotation.x = -Math.PI / 2;
    nose.position.z = -13.0;
    nose.castShadow = true;
    nose.receiveShadow = true;
    this.aircraft.add(nose);
    // A small spherical radome cap closes the Lathe profile with a visibly
    // rounded end rather than converging to a needle-like point.
    const radomeCap = new THREE.Mesh(new THREE.SphereGeometry(0.28, 32, 20), skin);
    radomeCap.position.set(0, 0, -19.02);
    radomeCap.castShadow = true;
    this.aircraft.add(radomeCap);
    const tailCone = new THREE.Mesh(new THREE.ConeGeometry(2.0, 5.6, 32, 1), skin);
    tailCone.rotation.x = Math.PI / 2;
    tailCone.position.z = 16.8;
    tailCone.castShadow = true;
    this.aircraft.add(tailCone);

    const wingShape = new THREE.Shape();
    wingShape.moveTo(-2.1, -3.8);
    wingShape.lineTo(-18.0, 5.5);
    wingShape.lineTo(-17.1, 7.6);
    wingShape.lineTo(-2.5, 4.9);
    wingShape.lineTo(2.5, 4.9);
    wingShape.lineTo(17.1, 7.6);
    wingShape.lineTo(18.0, 5.5);
    wingShape.lineTo(2.1, -3.8);
    wingShape.closePath();
    const wing = new THREE.Mesh(new THREE.ExtrudeGeometry(wingShape, { depth: 0.62, bevelEnabled: true, bevelSegments: 2, steps: 1, bevelSize: 0.12, bevelThickness: 0.1 }), skin);
    wing.rotation.x = Math.PI / 2;
    wing.position.y = -0.1;
    wing.castShadow = true;
    wing.receiveShadow = true;
    this.aircraft.add(wing);

    const tailShape = new THREE.Shape();
    tailShape.moveTo(-1.2, 13);
    tailShape.lineTo(-7.2, 19);
    tailShape.lineTo(-6.5, 20.4);
    tailShape.lineTo(6.5, 20.4);
    tailShape.lineTo(7.2, 19);
    tailShape.lineTo(1.2, 13);
    tailShape.closePath();
    const horizontalTail = new THREE.Mesh(new THREE.ExtrudeGeometry(tailShape, { depth: 0.35, bevelEnabled: true, bevelSize: 0.06, bevelThickness: 0.06, bevelSegments: 2 }), white);
    horizontalTail.rotation.x = Math.PI / 2;
    horizontalTail.position.y = 1.2;
    horizontalTail.castShadow = true;
    this.aircraft.add(horizontalTail);

    const finShape = new THREE.Shape();
    finShape.moveTo(-0.6, 12);
    finShape.lineTo(-0.5, 19);
    finShape.lineTo(-4.0, 22.6);
    finShape.lineTo(-3.3, 23.2);
    finShape.lineTo(1.0, 21.5);
    finShape.lineTo(1.2, 12);
    finShape.closePath();
    const fin = new THREE.Mesh(new THREE.ExtrudeGeometry(finShape, { depth: 0.65, bevelEnabled: true, bevelSize: 0.08, bevelThickness: 0.08, bevelSegments: 2 }), blue);
    fin.position.z = 0.5;
    fin.castShadow = true;
    this.aircraft.add(fin);

    for (const side of [-1, 1]) {
      const engine = new THREE.Group();
      engine.position.set(side * 6.0, -1.6, 2.0);
      const nacelle = new THREE.Mesh(new THREE.CylinderGeometry(1.45, 1.62, 7.6, 32, 1), white);
      nacelle.rotation.x = Math.PI / 2;
      nacelle.castShadow = true;
      engine.add(nacelle);
      // Machined intake lip and pylon harden the nacelle silhouette.
      const pylon = new THREE.Mesh(new THREE.BoxGeometry(1.18, 1.7, 4.9), white);
      pylon.position.set(0, 1.32, -0.05);
      pylon.castShadow = true;
      pylon.receiveShadow = true;
      engine.add(pylon);
      const intake = new THREE.Mesh(new THREE.TorusGeometry(1.45, 0.12, 16, 48), metal);
      intake.position.z = -3.78;
      engine.add(intake);
      const intakeInner = new THREE.Mesh(new THREE.TorusGeometry(1.30, 0.035, 8, 40), dark);
      intakeInner.position.z = -3.84;
      engine.add(intakeInner);
      const nacelleBand = new THREE.Mesh(new THREE.TorusGeometry(1.5, 0.035, 8, 40), metal);
      nacelleBand.position.z = 3.2;
      engine.add(nacelleBand);
      const fan = new THREE.Mesh(new THREE.CircleGeometry(1.28, 40), dark);
      fan.position.z = -3.81;
      engine.add(fan);
      const spinner = new THREE.Mesh(new THREE.ConeGeometry(0.34, 0.88, 24), metal);
      spinner.rotation.x = -Math.PI / 2;
      spinner.position.set(0, 0, -3.88);
      engine.add(spinner);
      for (let i = 0; i < 12; i++) {
        const blade = new THREE.Mesh(new THREE.BoxGeometry(0.09, 1.15, 0.08), metal);
        blade.position.set(Math.cos(i * Math.PI / 6) * 0.56, Math.sin(i * Math.PI / 6) * 0.56, -3.72);
        blade.rotation.z = i * Math.PI / 6;
        engine.add(blade);
      }
      const exhaust = new THREE.Mesh(new THREE.CylinderGeometry(0.95, 1.12, 1.0, 24), dark);
      exhaust.rotation.x = Math.PI / 2;
      exhaust.position.z = 4.25;
      engine.add(exhaust);
      this.aircraft.add(engine);
      const glow = new THREE.Mesh(new THREE.ConeGeometry(0.72, 7, 16, 1, true), new THREE.MeshBasicMaterial({
        color: 0xffa05d, transparent: true, opacity: 0.0, blending: THREE.AdditiveBlending, depthWrite: false
      }));
      glow.rotation.x = -Math.PI / 2;
      glow.position.set(side * 6.0, -1.6, 7.9);
      this.aircraft.add(glow);
      this.engineGlow.push(glow);
    }

    // Gear geometry is built around the same 2.9 m aircraft-origin runway height
    // used by the flight model. Main bogies have paired wheels; the nose gear is
    // shorter and includes a steerable fork.
    for (const side of [-1, 1]) {
      const mainGear = new THREE.Group();
      mainGear.position.set(side * 5.5, -0.45, 4.6);
      const strut = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.22, 1.8, 12), metal);
      strut.position.y = -0.9;
      mainGear.add(strut);
      for (let i = 0; i < 2; i++) {
        const wheel = new THREE.Mesh(new THREE.CylinderGeometry(0.52, 0.52, 0.34, 28), rubber);
        wheel.rotation.z = Math.PI / 2;
        wheel.position.set(side * 0.34, -1.95, (i - 0.5) * 1.1);
        mainGear.add(wheel);
        this.wheelMeshes.push(wheel);
      }
      this.aircraft.add(mainGear);
    }
    const noseGear = new THREE.Group();
    noseGear.position.set(0, -0.35, -12.2);
    const noseStrut = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.18, 1.5, 12), metal);
    noseStrut.position.y = -0.9;
    noseGear.add(noseStrut);
    const noseWheel = new THREE.Mesh(new THREE.CylinderGeometry(0.4, 0.4, 0.28, 28), rubber);
    noseWheel.rotation.z = Math.PI / 2;
    noseWheel.position.y = -2.1;
    noseGear.add(noseWheel);
    this.wheelMeshes.push(noseWheel);
    this.aircraft.add(noseGear);

    // Flight-deck windshield panes with narrow structural mullions. The previous
    // full-size opaque frame boxes sat in front of the glass and blocked the view.
    for (const side of [-1, 1]) {
      const window = new THREE.Mesh(new THREE.BoxGeometry(1.6, 1.15, 0.055), glass);
      window.position.set(side * 0.88, 1.25, -12.3);
      window.rotation.x = -0.16;
      window.rotation.y = side * 0.12;
      this.aircraft.add(window);
    }
    const windscreenFrame = new THREE.Group();
    const mullionMaterial = new THREE.MeshStandardMaterial({ color: 0x26343c, metalness: 0.42, roughness: 0.32 });
    const post = new THREE.Mesh(new THREE.BoxGeometry(0.13, 1.3, 0.12), mullionMaterial);
    post.position.set(0, 1.25, -12.22);
    windscreenFrame.add(post);
    for (const side of [-1, 1]) {
      const pillar = new THREE.Mesh(new THREE.BoxGeometry(0.12, 1.3, 0.12), mullionMaterial);
      pillar.position.set(side * 1.72, 1.25, -12.22);
      windscreenFrame.add(pillar);
    }
    const lowerRail = new THREE.Mesh(new THREE.BoxGeometry(3.5, 0.12, 0.13), mullionMaterial);
    lowerRail.position.set(0, 0.62, -12.22);
    windscreenFrame.add(lowerRail);
    const upperRail = new THREE.Mesh(new THREE.BoxGeometry(3.5, 0.1, 0.13), mullionMaterial);
    upperRail.position.set(0, 1.91, -12.22);
    windscreenFrame.add(upperRail);
    this.aircraft.add(windscreenFrame);
    const cockpitRoof = new THREE.Mesh(new THREE.BoxGeometry(3.8, 0.24, 2.1), white);
    cockpitRoof.position.set(0, 2.15, -10.8);
    this.aircraft.add(cockpitRoof);

    // Airline-style fictional livery: sweeping navy/cyan fuselage stripes and
    // readable registration panels. All marks are procedural, with no brand assets.
    const navy = new THREE.MeshStandardMaterial({ color: 0x07345b, metalness: 0.32, roughness: 0.38 });
    const cyan = new THREE.MeshStandardMaterial({ color: 0x00a6c8, metalness: 0.24, roughness: 0.34 });
    for (const side of [-1, 1]) {
      const sign = side;
      const stripePath = new THREE.CatmullRomCurve3([
        new THREE.Vector3(sign * 1.78, 0.98, -10.5),
        new THREE.Vector3(sign * 1.96, 0.62, -5),
        new THREE.Vector3(sign * 2.02, 0.35, 2),
        new THREE.Vector3(sign * 1.93, 0.68, 10.5),
        new THREE.Vector3(sign * 1.58, 1.22, 14.0)
      ]);
      const accentPath = new THREE.CatmullRomCurve3([
        new THREE.Vector3(sign * 1.83, 0.82, -9.5),
        new THREE.Vector3(sign * 2.00, 0.48, -2),
        new THREE.Vector3(sign * 2.03, 0.42, 7),
        new THREE.Vector3(sign * 1.72, 1.08, 13.5)
      ]);
      const stripe = new THREE.Mesh(new THREE.TubeGeometry(stripePath, 48, 0.095, 8, false), navy);
      const accent = new THREE.Mesh(new THREE.TubeGeometry(accentPath, 48, 0.045, 8, false), cyan);
      this.aircraft.add(stripe, accent);
      const registration = this.makeTextPlate("AERO 320", 3.5, 0.72, 0x07345b, 0xf2f7fa);
      registration.position.set(sign * 2.0, 0.0, 7.0);
      registration.rotation.y = sign * Math.PI / 2;
      this.aircraft.add(registration);
    }

    // Four subtly tapered flap-track fairings break up the otherwise flat
    // wing underside and give the aircraft a more convincing machined profile.
    for (const side of [-1, 1]) {
      for (const [x, z] of [[9.6, 3.3], [13.4, 4.6]] as const) {
        const fairing = new THREE.Mesh(new THREE.CapsuleGeometry(0.19, 3.2, 4, 10), white);
        fairing.rotation.x = Math.PI / 2;
        fairing.position.set(side * x, -0.44, z);
        fairing.castShadow = true;
        fairing.receiveShadow = true;
        this.aircraft.add(fairing);
      }
    }

    this.buildCockpit(dark, blue, metal);
    const beacon = new THREE.PointLight(0xff382b, 2.0, 9);
    beacon.position.set(0, 2.3, 1);
    this.aircraft.add(beacon);
  }

  private buildCockpit(dark: THREE.Material, blue: THREE.Material, metal: THREE.Material): void {
    const cockpit = new THREE.Group();
    cockpit.name = "Detailed flight deck";
    const floor = new THREE.Mesh(new THREE.BoxGeometry(5.5, 0.18, 8.4), dark);
    floor.position.set(0, -0.3, -6.1);
    cockpit.add(floor);

    const panel = new THREE.Mesh(new THREE.BoxGeometry(5.8, 0.42, 0.7), dark);
    panel.position.set(0, 2.35, -7.0);
    panel.rotation.x = -0.11;
    cockpit.add(panel);

    const screenPositions = [
      { x: -1.78, y: 1.62, z: -6.65, kind: "PFD" },
      { x: -0.55, y: 1.62, z: -6.65, kind: "ND" },
      { x: 0.72, y: 1.62, z: -6.65, kind: "PFD" },
      { x: 1.95, y: 1.62, z: -6.65, kind: "ND" },
      { x: 0.0, y: 0.66, z: -6.62, kind: "ECAM" }
    ];
    for (const p of screenPositions) {
      const screen = new THREE.Mesh(new THREE.BoxGeometry(1.06, 0.78, 0.12), new THREE.MeshStandardMaterial({ color: 0x020609, emissive: 0x03121b, emissiveIntensity: 0.2, metalness: 0.5, roughness: 0.22 }));
      screen.position.set(p.x, p.y, p.z);
      cockpit.add(screen);
      const canvas = document.createElement("canvas");
      canvas.width = 512;
      canvas.height = 360;
      const texture = new THREE.CanvasTexture(canvas);
      texture.colorSpace = THREE.SRGBColorSpace;
      const display = new THREE.Mesh(new THREE.PlaneGeometry(0.94, 0.66), new THREE.MeshBasicMaterial({ map: texture }));
      display.position.set(p.x, p.y, p.z + 0.068);
      cockpit.add(display);
      this.screenCanvases.push({ canvas, texture, kind: p.kind });
    }

    // FCU / glareshield: speed, heading, altitude and vertical-speed windows.
    const fcu = new THREE.Mesh(new THREE.BoxGeometry(4.6, 0.32, 0.48), dark);
    fcu.position.set(0, 2.7, -7.0);
    cockpit.add(fcu);
    const fcuLabels = ["SPD", "HDG", "ALT", "V/S"];
    fcuLabels.forEach((label, i) => {
      const x = -1.7 + i * 1.12;
      const labelMesh = this.makeTextPlate(label, 0.78, 0.2, 0x101f28, 0xc4d1d6);
      labelMesh.position.set(x, 2.82, -6.73);
      cockpit.add(labelMesh);
      const knob = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.16, 0.14, 20), metal);
      knob.rotation.x = Math.PI / 2;
      knob.position.set(x, 2.54, -6.74);
      cockpit.add(knob);
      this.registerClickable(knob, `fcu-${label.toLowerCase()}`);
    });

    // Pedestal and twin thrust levers.
    const pedestal = new THREE.Mesh(new THREE.BoxGeometry(1.8, 0.55, 3.0), blue);
    pedestal.position.set(0, 0.18, -3.9);
    pedestal.rotation.x = -0.14;
    cockpit.add(pedestal);
    for (const side of [-1, 1]) {
      const lever = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.5, 0.34), metal);
      lever.position.set(side * 0.32, 0.55, -3.4);
      lever.rotation.x = -0.4;
      cockpit.add(lever);
      this.registerClickable(lever, "thrust");
    }
    const sidestickBase = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.28, 0.28, 16), dark);
    sidestickBase.position.set(-2.05, 0.24, -4.3);
    cockpit.add(sidestickBase);
    const sidestick = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.09, 0.74, 12), metal);
    sidestick.position.set(-2.05, 0.72, -4.3);
    sidestick.rotation.z = 0.1;
    cockpit.add(sidestick);
    this.registerClickable(sidestick, "sidestick");

    // Pedestal levers and gear handle, each with a command hit target.
    const gearHandle = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.62, 0.18), metal);
    gearHandle.position.set(1.0, 0.52, -4.6);
    gearHandle.rotation.x = -0.24;
    cockpit.add(gearHandle);
    this.registerClickable(gearHandle, "gear");
    const flapHandle = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.42, 0.16), blue);
    flapHandle.position.set(0.62, 0.48, -4.8);
    flapHandle.rotation.x = -0.25;
    cockpit.add(flapHandle);
    this.registerClickable(flapHandle, "flaps");
    const spoilerHandle = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.42, 0.16), metal);
    spoilerHandle.position.set(-0.62, 0.48, -4.8);
    spoilerHandle.rotation.x = -0.25;
    cockpit.add(spoilerHandle);
    this.registerClickable(spoilerHandle, "spoilers");

    // MCDU keypad and radio management panel on the center pedestal.
    const mcdu = new THREE.Mesh(new THREE.BoxGeometry(1.05, 0.13, 1.32), dark);
    mcdu.position.set(0.0, 0.62, -4.0);
    mcdu.rotation.x = -0.56;
    cockpit.add(mcdu);
    const mcduScreenCanvas = document.createElement("canvas");
    mcduScreenCanvas.width = 256; mcduScreenCanvas.height = 128;
    const mcduCtx = mcduScreenCanvas.getContext("2d")!;
    mcduCtx.fillStyle = "#081d22"; mcduCtx.fillRect(0, 0, 256, 128);
    mcduCtx.fillStyle = "#80d9a2"; mcduCtx.font = "16px monospace";
    mcduCtx.fillText("MCDU INIT", 12, 28);
    mcduCtx.fillText("F-PLN  RAD NAV", 12, 58);
    mcduCtx.fillText("PERF  DATA", 12, 88);
    const mcduTexture = new THREE.CanvasTexture(mcduScreenCanvas);
    mcduTexture.colorSpace = THREE.SRGBColorSpace;
    const mcduScreen = new THREE.Mesh(new THREE.PlaneGeometry(0.88, 0.44), new THREE.MeshBasicMaterial({ map: mcduTexture }));
    mcduScreen.position.set(0, 0.715, -3.72);
    mcduScreen.rotation.x = -0.56;
    cockpit.add(mcduScreen);
    for (let i = 0; i < 15; i++) {
      const key = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.07, 0.11), metal);
      key.position.set(-0.39 + (i % 5) * 0.19, 0.68, -4.24 + Math.floor(i / 5) * 0.18);
      key.rotation.x = -0.56;
      cockpit.add(key);
      this.registerClickable(key, "mcdu-key");
    }
    const radioPanel = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.13, 0.54), dark);
    radioPanel.position.set(0, 0.48, -2.95);
    radioPanel.rotation.x = -0.4;
    cockpit.add(radioPanel);
    for (let i = 0; i < 6; i++) {
      const key = new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.08, 0.1), metal);
      key.position.set(-0.32 + (i % 3) * 0.32, 0.57, -3.1 + Math.floor(i / 3) * 0.2);
      key.rotation.x = -0.4;
      cockpit.add(key);
      this.registerClickable(key, "radio-key");
    }

    // Overhead panel with labelled banks of switches.
    const overhead = new THREE.Mesh(new THREE.BoxGeometry(4.9, 0.16, 2.2), dark);
    overhead.position.set(0, 4.15, -5.45);
    overhead.rotation.x = -0.46;
    cockpit.add(overhead);
    const switchNames = ["BAT", "APU", "ENG 1", "ENG 2", "BEACON", "NAV", "LAND", "ANTI-ICE", "HYD", "FUEL", "PUMP", "EXT PWR"];
    switchNames.forEach((name, i) => {
      const col = i % 4;
      const row = Math.floor(i / 4);
      const x = -1.7 + col * 1.12;
      const z = -6.05 + row * 0.64;
      const sw = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.13, 0.25), i === 1 ? blue : metal);
      sw.position.set(x, 4.02, z);
      sw.rotation.x = -0.46;
      cockpit.add(sw);
      this.registerClickable(sw, `switch-${name.toLowerCase().replaceAll(" ", "-")}`);
      const label = this.makeTextPlate(name, 0.72, 0.18, 0x12212b, 0xb7c8ce);
      label.position.set(x, 4.12, z + 0.17);
      label.rotation.x = -0.46;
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
    const runway = new THREE.Mesh(new THREE.PlaneGeometry(240, 1800), runwayMaterial);
    runway.rotation.x = -Math.PI / 2;
    runway.position.set(0, 0.12, -520);
    runway.receiveShadow = true;
    runwayLayer.add(runway);

    for (const x of [-128, 128]) {
      const shoulder = new THREE.Mesh(new THREE.PlaneGeometry(16, 1840), shoulderMaterial);
      shoulder.rotation.x = -Math.PI / 2;
      shoulder.position.set(x, 0.07, -520);
      runwayLayer.add(shoulder);
      const edge = new THREE.Mesh(new THREE.BoxGeometry(1.2, 0.035, 1760), paint);
      edge.position.set(x * 0.94, 0.19, -520);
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

    const threshold = new THREE.Mesh(new THREE.BoxGeometry(105, 0.04, 5), paint);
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
      instance.position.set(side * 125, 0.42, z);
      instance.scale.setScalar(1);
      instance.updateMatrix();
      runwayLights.setMatrixAt(lightIndex++, instance.matrix);
    }
    runwayLights.count = lightIndex;
    runwayLights.instanceMatrix.needsUpdate = true;
    runwayLayer.add(runwayLights);
    for (let x = -42; x <= 42; x += 14) {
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

  private buildRegionalAirports(airports: Airport[], active: Airport): void {
    const runwayLightMaterial = new THREE.MeshStandardMaterial({
      color: 0xa8dcff, emissive: 0x71bfff, emissiveIntensity: 0.18,
      roughness: 0.24, metalness: 0.12, toneMapped: false
    });
    this.nightMaterials.push({ material: runwayLightMaterial, day: 0.02, night: 1.8 });

    for (const airport of airports) {
      if (airport.ident === active.ident) continue;
      const world = worldPositionForAirport(airport);
      const localX = world.x - this.worldOriginX;
      const localZ = world.z - this.worldOriginZ;
      const localY = airport.elevationFt * 0.3048 - this.worldOriginElevationM;
      const runwayInfo = WORLD_RUNWAYS.find(runway => runway.airportIdent === airport.ident);
      const heading = runwayInfo?.leHeading ?? 0;
      const airportGroup = new THREE.Group();
      airportGroup.name = `Airport ${airport.ident}`;
      airportGroup.position.set(localX, localY, localZ);
      airportGroup.rotation.y = -THREE.MathUtils.degToRad(heading);

      const asphalt = new THREE.MeshPhysicalMaterial({
        color: 0x343e46, roughness: 0.92, metalness: 0.015, clearcoat: 0.08
      });
      const runway = new THREE.Mesh(new THREE.PlaneGeometry(82, 1420), asphalt);
      runway.rotation.x = -Math.PI / 2;
      runway.position.set(0, 0.11, -360);
      runway.receiveShadow = true;
      airportGroup.add(runway);

      const markings = new THREE.MeshBasicMaterial({ color: 0xe6e9e6 });
      const edgeGeometry = new THREE.BoxGeometry(0.9, 0.035, 1380);
      for (const side of [-1, 1]) {
        const edge = new THREE.Mesh(edgeGeometry, markings);
        edge.position.set(side * 37, 0.17, -360);
        airportGroup.add(edge);
      }
      const dash = new THREE.InstancedMesh(
        new THREE.BoxGeometry(1.1, 0.03, 22), markings, 22
      );
      const dummy = new THREE.Object3D();
      for (let i = 0; i < 22; i++) {
        dummy.position.set(0, 0.17, -1010 + i * 60);
        dummy.updateMatrix();
        dash.setMatrixAt(i, dummy.matrix);
      }
      dash.instanceMatrix.needsUpdate = true;
      airportGroup.add(dash);

      const apronMaterial = new THREE.MeshStandardMaterial({ color: 0x777f83, roughness: 0.94 });
      const apron = new THREE.Mesh(new THREE.PlaneGeometry(260, 190), apronMaterial);
      apron.rotation.x = -Math.PI / 2;
      apron.position.set(175, 0.04, -350);
      apron.receiveShadow = true;
      airportGroup.add(apron);

      const terminalMaterial = new THREE.MeshStandardMaterial({
        color: 0x9aa9b0, metalness: 0.12, roughness: 0.72
      });
      const terminal = new THREE.Mesh(new THREE.BoxGeometry(125, 12, 30), terminalMaterial);
      terminal.position.set(250, 6, -320);
      terminal.castShadow = true;
      terminal.receiveShadow = true;
      airportGroup.add(terminal);
      const hangar = new THREE.Mesh(new THREE.BoxGeometry(58, 17, 46), terminalMaterial);
      hangar.position.set(158, 8.5, -170);
      hangar.castShadow = true;
      airportGroup.add(hangar);

      const lights = new THREE.InstancedMesh(
        new THREE.SphereGeometry(0.32, 8, 6), runwayLightMaterial, 28
      );
      let index = 0;
      for (const side of [-1, 1]) {
        for (let z = -1040; z <= 340; z += 110) {
          dummy.position.set(side * 49, 0.42, z);
          dummy.updateMatrix();
          lights.setMatrixAt(index++, dummy.matrix);
        }
      }
      lights.count = index;
      lights.instanceMatrix.needsUpdate = true;
      airportGroup.add(lights);
      this.airportLayer.add(airportGroup);
    }
  }

  private buildIntercityRoads(airports: Airport[]): void {
    const links: Array<{ points: THREE.Vector2[]; width: number }> = [];
    const visited = new Set<string>();
    for (const airport of airports) {
      const start = worldPositionForAirport(airport);
      let nearest: Airport | undefined;
      let nearestDistance = Number.POSITIVE_INFINITY;
      for (const candidate of airports) {
        if (candidate.ident === airport.ident) continue;
        const end = worldPositionForAirport(candidate);
        const distance = Math.hypot(end.x - start.x, end.z - start.z);
        if (distance < nearestDistance) {
          nearestDistance = distance;
          nearest = candidate;
        }
      }
      if (!nearest) continue;
      const key = [airport.ident, nearest.ident].sort().join("-");
      if (visited.has(key)) continue;
      visited.add(key);
      const end = worldPositionForAirport(nearest);
      const dx = end.x - start.x;
      const dz = end.z - start.z;
      const centreDistance = Math.max(1, Math.hypot(dx, dz));
      const directionX = dx / centreDistance;
      const directionZ = dz / centreDistance;
      // Highways terminate at city access rings, not at runway centres.
      const accessOffset = Math.min(5600, centreDistance * 0.22);
      const roadStart = new THREE.Vector2(start.x + directionX * accessOffset, start.z + directionZ * accessOffset);
      const roadEnd = new THREE.Vector2(end.x - directionX * accessOffset, end.z - directionZ * accessOffset);
      const roadDx = roadEnd.x - roadStart.x;
      const roadDz = roadEnd.y - roadStart.y;
      const length = Math.max(1, Math.hypot(roadDx, roadDz));
      const bend = (deterministicNoise(start.x * 0.0001, start.z * 0.0001) - 0.5) * Math.min(18000, length * 0.24);
      const perpendicularX = -roadDz / length;
      const perpendicularZ = roadDx / length;
      const points: THREE.Vector2[] = [];
      for (let i = 0; i <= 64; i++) {
        const t = i / 64;
        const curve = Math.sin(Math.PI * t) * bend;
        points.push(new THREE.Vector2(
          THREE.MathUtils.lerp(roadStart.x, roadEnd.x, t) + perpendicularX * curve,
          THREE.MathUtils.lerp(roadStart.y, roadEnd.y, t) + perpendicularZ * curve
        ));
      }
      links.push({ points, width: 22 });
    }
    const geometry = makeRoadRibbonGeometry(
      links, this.worldOriginX, this.worldOriginZ, this.worldOriginElevationM
    );
    if (!geometry) return;
    const material = new THREE.MeshStandardMaterial({
      color: 0x252f36, roughness: 0.96, metalness: 0.01, side: THREE.DoubleSide
    });
    const highways = new THREE.Mesh(geometry, material);
    highways.name = "Aurelia intercity highway network";
    highways.receiveShadow = true;
    this.airportLayer.add(highways);
  }

  private makeTileRandom(tileX: number, tileZ: number, salt: number): () => number {
    let seed = (Math.abs(Math.imul(tileX + 17011, 73856093) ^
      Math.imul(tileZ + 19001, 19349663) ^ Math.imul(salt + 23, 83492791)) % 2147483646) + 1;
    return () => {
      seed = (seed * 48271) % 2147483647;
      return (seed - 1) / 2147483646;
    };
  }

  private buildWorldTileInfrastructure(
    group: THREE.Group,
    tileX: number,
    tileZ: number,
    hub: Airport
  ): void {
    const tileOriginX = tileX * WORLD_TILE_METERS;
    const tileOriginZ = tileZ * WORLD_TILE_METERS;
    const tileCenterX = tileOriginX + WORLD_TILE_METERS * 0.5;
    const tileCenterZ = tileOriginZ + WORLD_TILE_METERS * 0.5;
    const hubPosition = worldPositionForAirport(hub);
    const cityDistance = Math.hypot(tileCenterX - hubPosition.x, tileCenterZ - hubPosition.z);
    group.userData["nightMaterials"] = [] as THREE.MeshStandardMaterial[];
    const tileNightMaterials = group.userData["nightMaterials"] as THREE.MeshStandardMaterial[];
    if (cityDistance > 28500) return;
    const random = this.makeTileRandom(tileX, tileZ, hub.ident.charCodeAt(0) * 13);
    const spacing = cityDistance < 9000 ? 560 : cityDistance < 17500 ? 840 : 1220;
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
        const gentleCurve = Math.sin((z - hubPosition.z) * 0.00055 + roadIndex * 0.7) * 7.5;
        points.push(new THREE.Vector2(roadX + gentleCurve, z));
      }
      addRoadSegments(points, roadIndex % 4 === 0 ? 19 : 8.5);
    }
    const firstZ = Math.ceil((tileMinZ - hubPosition.z) / spacing);
    const lastZ = Math.floor((tileMaxZ - hubPosition.z) / spacing);
    for (let roadIndex = firstZ; roadIndex <= lastZ; roadIndex++) {
      const roadZ = hubPosition.z + roadIndex * spacing;
      const points: THREE.Vector2[] = [];
      for (let step = 0; step <= 18; step++) {
        const x = tileMinX + (step / 18) * WORLD_TILE_METERS;
        const gentleCurve = Math.sin((x - hubPosition.x) * 0.00051 + roadIndex * 0.8) * 6.5;
        points.push(new THREE.Vector2(x, roadZ + gentleCurve));
      }
      addRoadSegments(points, roadIndex % 4 === 0 ? 19 : 8.5);
    }
    const roadGeometry = makeRoadRibbonGeometry(roadLines, tileOriginX, tileOriginZ, 0);
    const roadMaterial = new THREE.MeshStandardMaterial({
      color: 0x303a40, roughness: 0.96, metalness: 0.008, side: THREE.DoubleSide
    });
    if (roadGeometry) {
      const roads = new THREE.Mesh(roadGeometry, roadMaterial);
      roads.name = `Road grid · ${hub.municipality}`;
      roads.receiveShadow = true;
      group.add(roads);
    } else {
      roadMaterial.dispose();
    }

    const density = THREE.MathUtils.clamp(1.08 - cityDistance / 31000, 0.16, 1);
    const buildingCount = Math.max(0, Math.round((this.highQuality ? 104 : 62) * density));
    if (buildingCount > 0) {
      const size = 96;
      const windowCanvas = document.createElement("canvas");
      windowCanvas.width = size;
      windowCanvas.height = size;
      const ctx = windowCanvas.getContext("2d")!;
      ctx.fillStyle = "#172431";
      ctx.fillRect(0, 0, size, size);
      for (let y = 6; y < size - 4; y += 11) {
        for (let x = 6; x < size - 4; x += 10) {
          const lit = random() > 0.58;
          ctx.fillStyle = lit ? (random() > 0.65 ? "#c3a574" : "#88adba") : "#07121c";
          ctx.fillRect(x, y, 5, 6);
        }
      }
      const windows = new THREE.CanvasTexture(windowCanvas);
      windows.colorSpace = THREE.SRGBColorSpace;
      windows.magFilter = THREE.LinearFilter;
      const buildingMaterial = new THREE.MeshStandardMaterial({
        color: 0xffffff, map: windows, emissive: 0xffffff, emissiveMap: windows,
        emissiveIntensity: 0.08, metalness: 0.08, roughness: 0.88
      });
      this.nightMaterials.push({ material: buildingMaterial, day: 0.025, night: 0.78 });
      tileNightMaterials.push(buildingMaterial);
      const buildings = new THREE.InstancedMesh(
        new THREE.BoxGeometry(1, 1, 1), buildingMaterial, buildingCount
      );
      const roofMaterial = new THREE.MeshStandardMaterial({
        color: 0x4a5962, roughness: 0.78, metalness: 0.18
      });
      const roofs = new THREE.InstancedMesh(
        new THREE.BoxGeometry(1, 0.09, 1), roofMaterial, buildingCount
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
      buildings.castShadow = true;
      buildings.receiveShadow = true;
      group.add(buildings, roofs);
    }

    const lampCount = Math.min(46, Math.max(8, Math.floor(density * 36)));
    const lampPole = new THREE.InstancedMesh(
      new THREE.CylinderGeometry(0.18, 0.24, 8, 7),
      new THREE.MeshStandardMaterial({ color: 0x3f4c53, metalness: 0.7, roughness: 0.38 }),
      lampCount
    );
    const lampMaterial = new THREE.MeshStandardMaterial({
      color: 0xffe3b3, emissive: 0xffbf76, emissiveIntensity: 0.04,
      toneMapped: false, roughness: 0.2
    });
    this.nightMaterials.push({ material: lampMaterial, day: 0.005, night: 1.85 });
    tileNightMaterials.push(lampMaterial);
    const lamps = new THREE.InstancedMesh(new THREE.SphereGeometry(0.52, 7, 6), lampMaterial, lampCount);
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
    lampPole.instanceMatrix.needsUpdate = true;
    lamps.instanceMatrix.needsUpdate = true;
    group.add(lampPole, lamps);

    const carCount = Math.max(0, Math.round((this.highQuality ? 15 : 8) * density));
    if (carCount > 0) {
      const carMaterial = new THREE.MeshStandardMaterial({
        color: 0x344958, metalness: 0.28, roughness: 0.44,
        emissive: 0x07131b, emissiveIntensity: 0.18
      });
      const cars = new THREE.InstancedMesh(
        new THREE.BoxGeometry(2.15, 1.25, 4.5), carMaterial, carCount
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

  private buildWorldTileVegetation(group: THREE.Group, tileX: number, tileZ: number, hubDistance: number): void {
    const random = this.makeTileRandom(tileX, tileZ, 991);
    const count = this.highQuality ? (hubDistance < 17000 ? 24 : 72) : (hubDistance < 17000 ? 12 : 38);
    const shrubsCount = Math.round(count * 2.5);
    const trunkMaterial = new THREE.MeshStandardMaterial({ color: 0x614832, roughness: 0.98 });
    const canopyMaterial = new THREE.MeshStandardMaterial({ color: 0x3f6d49, roughness: 0.96 });
    const shrubMaterial = new THREE.MeshStandardMaterial({ color: 0x577b45, roughness: 1 });
    const trunks = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.35, 0.58, 5.2, 6), trunkMaterial, count);
    const canopies = new THREE.InstancedMesh(new THREE.DodecahedronGeometry(1, 1), canopyMaterial, count);
    const shrubs = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 1), shrubMaterial, shrubsCount);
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
      mesh.receiveShadow = true;
    }
    trunks.castShadow = true;
    canopies.castShadow = true;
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

  private updateTraffic(dt: number): void {
    for (const record of this.trafficRecords) this.updateTrafficRecord(record, dt);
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
    this.trafficRecords.length = 0;
    this.oceanMaterials.clear();
    this.wetSurfaces.clear();
    this.nightMaterials.length = 0;
    this.nightLights.length = 0;
    this.disposeGroupContents(this.terrainLayer);
    this.disposeGroupContents(this.airportLayer);
    this.airportLayer.position.set(this.worldOriginX, 0, this.worldOriginZ);

    this.buildRunway();
    this.buildAirportEnvironment();
    const worldAirports = nearbyAirports.length ? nearbyAirports : WORLD_AIRPORTS;
    this.buildRegionalAirports(worldAirports, airport);
    this.buildIntercityRoads(worldAirports);
    this.addAirportMarkers(worldAirports, airport);
    this.lastTerrainStreamMs = 0;
    this.streamVisibleTerrain(true);
  }

  private createWorldTile(tileX: number, tileZ: number): THREE.Group {
    const tileOriginX = tileX * WORLD_TILE_METERS;
    const tileOriginZ = tileZ * WORLD_TILE_METERS;
    const group = new THREE.Group();
    group.name = `aurelia-world-tile-${tileX}-${tileZ}`;
    group.position.set(tileOriginX, -this.worldOriginElevationM, tileOriginZ);

    const geometry = makeProceduralTerrainGeometry(WORLD_TILE_METERS, tileOriginX, tileOriginZ);
    const terrainMaterial = new THREE.MeshStandardMaterial({
      vertexColors: true, roughness: 0.97, metalness: 0,
      side: THREE.DoubleSide
    });
    const terrain = new THREE.Mesh(geometry, terrainMaterial);
    terrain.name = "Procedural ridged terrain";
    terrain.receiveShadow = true;
    terrain.castShadow = false;
    group.add(terrain);

    const waterGeometry = makeWorldWaterGeometry(geometry, tileOriginX, tileOriginZ);
    if (waterGeometry) {
      const waterMaterial = makeOceanMaterial();
      this.oceanMaterials.add(waterMaterial);
      const water = new THREE.Mesh(waterGeometry, waterMaterial);
      water.name = "Aurelia sea, lakes and river";
      water.frustumCulled = true;
      water.receiveShadow = true;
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
    this.buildWorldTileInfrastructure(group, tileX, tileZ, nearestAirport);
    this.buildWorldTileVegetation(group, tileX, tileZ, nearestDistance);
    this.terrainLayer.add(group);
    this.tileGroups.set(`${tileX}:${tileZ}`, group);
    return group;
  }

  private streamVisibleTerrain(force = false): void {
    if (!this.origin || this.disposed) return;
    const now = performance.now();
    if (!force && now - this.lastTerrainStreamMs < 320) return;
    this.lastTerrainStreamMs = now;

    this.camera.updateMatrixWorld(true);
    this.terrainProjection.multiplyMatrices(this.camera.projectionMatrix, this.camera.matrixWorldInverse);
    this.terrainFrustum.setFromProjectionMatrix(this.terrainProjection);

    const groundPoints: THREE.Vector3[] = [];
    const cornerValues: Array<[number, number]> = [
      [-1, -1], [1, -1], [-1, 1], [1, 1],
      [0, -1], [0, 0]
    ];
    for (const [x, y] of cornerValues) {
      const farPoint = new THREE.Vector3(x, y, 0.999).unproject(this.camera);
      const direction = farPoint.sub(this.camera.position).normalize();
      if (direction.y >= -0.002) continue;
      const distance = -this.camera.position.y / direction.y;
      if (distance <= 0 || distance > this.camera.far) continue;
      groundPoints.push(this.camera.position.clone().addScaledVector(direction, distance));
    }

    if (groundPoints.length === 0) {
      // If the cockpit is aimed above the horizon there is no ground in that
      // view. Keep only the aircraft's current ground tile rather than loading
      // a fictitious rectangular map behind the sky.
      const tx = Math.floor(this.aircraft.position.x / WORLD_TILE_METERS);
      const tz = Math.floor(this.aircraft.position.z / WORLD_TILE_METERS);
      const key = `${tx}:${tz}`;
      if (!this.tileGroups.has(key)) this.createWorldTile(tx, tz);
      for (const [existingKey, group] of this.tileGroups) {
        if (existingKey === key) continue;
        this.evictWorldTile(existingKey, group);
      }
      return;
    }

    let minX = Number.POSITIVE_INFINITY, maxX = Number.NEGATIVE_INFINITY;
    let minZ = Number.POSITIVE_INFINITY, maxZ = Number.NEGATIVE_INFINITY;
    for (const point of groundPoints) {
      minX = Math.min(minX, point.x);
      maxX = Math.max(maxX, point.x);
      minZ = Math.min(minZ, point.z);
      maxZ = Math.max(maxZ, point.z);
    }
    const pad = WORLD_TILE_METERS * 0.65;
    minX -= pad; maxX += pad; minZ -= pad; maxZ += pad;
    let minTileX = Math.floor(minX / WORLD_TILE_METERS);
    let maxTileX = Math.floor(maxX / WORLD_TILE_METERS);
    let minTileZ = Math.floor(minZ / WORLD_TILE_METERS);
    let maxTileZ = Math.floor(maxZ / WORLD_TILE_METERS);

    const candidates: Array<{ x: number; z: number; key: string; distance: number }> = [];
    for (let tileX = minTileX; tileX <= maxTileX; tileX++) {
      for (let tileZ = minTileZ; tileZ <= maxTileZ; tileZ++) {
        const x0 = tileX * WORLD_TILE_METERS;
        const z0 = tileZ * WORLD_TILE_METERS;
        const bounds = new THREE.Box3(
          new THREE.Vector3(x0, -this.worldOriginElevationM - 15, z0),
          new THREE.Vector3(
            x0 + WORLD_TILE_METERS,
            2450 - this.worldOriginElevationM,
            z0 + WORLD_TILE_METERS
          )
        );
        if (!this.terrainFrustum.intersectsBox(bounds)) continue;
        const key = `${tileX}:${tileZ}`;
        candidates.push({
          x: tileX, z: tileZ, key,
          distance: Math.hypot(
            x0 + WORLD_TILE_METERS * 0.5 - this.camera.position.x,
            z0 + WORLD_TILE_METERS * 0.5 - this.camera.position.z
          )
        });
      }
    }

    // Protect frame time when the aircraft is very high and the visible
    // perspective footprint becomes broad. The nearest visible cells win.
    candidates.sort((a, b) => a.distance - b.distance);
    const desired = new Set<string>();
    for (const candidate of candidates.slice(0, MAX_VISIBLE_WORLD_TILES)) {
      desired.add(candidate.key);
      if (!this.tileGroups.has(candidate.key)) this.createWorldTile(candidate.x, candidate.z);
    }
    for (const [key, group] of [...this.tileGroups]) {
      if (!desired.has(key)) this.evictWorldTile(key, group);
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
    group.traverse(object => {
      const mesh = object as THREE.Mesh;
      const materials = Array.isArray(mesh.material) ? mesh.material : mesh.material ? [mesh.material] : [];
      for (const material of materials) this.oceanMaterials.delete(material as THREE.MeshPhysicalMaterial);
    });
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

  private addAirportMarkers(airports: Airport[], origin: Airport): void {
    for (const airport of airports) {
      if (airport.ident === origin.ident) continue;
      const world = worldPositionForAirport(airport);
      const localX = world.x - this.worldOriginX;
      const localZ = world.z - this.worldOriginZ;
      const marker = this.makeAirportLabel(airport, localX, localZ);
      marker.position.y = airport.elevationFt * 0.3048 - this.worldOriginElevationM + 5;
      marker.scale.setScalar(0.9);
      this.airportLayer.add(marker);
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
    this.sunLight.position.copy(this.sunDirection).multiplyScalar(1100);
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
    if (this.elapsedSeconds - this.lastEnvironmentBakeSeconds >= 75) {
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
    this.bloomPass.strength = 0.085 + (1 - daylight) * 0.025 + Math.max(this.rainStrength, this.snowStrength) * 0.012;
    this.godRayPass.uniforms["uStrength"].value = daylight * (1 - this.cloudCoverage) * 0.62;
    this.anamorphicPass.uniforms["uStrength"].value = daylight * (1 - this.cloudCoverage) * 0.62;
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

  update(state: FlightState, _dt: number): void {
    if (!this.origin || this.disposed) return;
    this.updateEnvironmentCycle(_dt);
    const now = performance.now();
    const planeY = state.altitudeM - this.worldOriginElevationM;
    const aircraftX = this.worldOriginX + state.east;
    const aircraftZ = this.worldOriginZ - state.north;

    this.aircraft.position.set(aircraftX, planeY, aircraftZ);
    this.aircraft.rotation.order = "YXZ";
    this.aircraft.rotation.y = -THREE.MathUtils.degToRad(state.headingDeg);
    this.aircraft.rotation.x = THREE.MathUtils.degToRad(state.pitchDeg);
    this.aircraft.rotation.z = -THREE.MathUtils.degToRad(state.bankDeg);

    // Spin visible gear wheels from the same per-wheel contact solution used by
    // the ground model. This is a visual average; individual wheel speeds remain
    // independently integrated in the simulation.
    if (Number.isFinite(state.wheelRotationRateRadS)) {
      const wheelDelta = THREE.MathUtils.clamp(state.wheelRotationRateRadS * _dt, -2.5, 2.5);
      for (const wheel of this.wheelMeshes) wheel.rotation.x += wheelDelta;
    }

    const throttleGlow = THREE.MathUtils.clamp(state.engineN1 / 100, 0, 1);
    this.engineGlow.forEach(mesh => {
      (mesh.material as THREE.MeshBasicMaterial).opacity = throttleGlow * 0.12;
      mesh.scale.setScalar(0.55 + throttleGlow * 0.6);
    });

    // Exhaust particles are disabled at idle and updated at 12.5 Hz, not every render.
    this.smoke.visible = state.engineN1 > 58;
    if (this.smoke.visible && now - this.lastParticleUpdateMs >= 80) {
      const positions = this.smoke.geometry.getAttribute("position") as THREE.BufferAttribute;
      for (let i = 0; i < positions.count; i++) {
        const offset = i * 3;
        const drift = (i % 7) * 0.14;
        this.smokePositions[offset] = aircraftX + Math.sin(now * 0.0007 + i) * drift;
        this.smokePositions[offset + 1] = planeY - 1.5 + (i % 5) * 0.22;
        this.smokePositions[offset + 2] = aircraftZ + 7 + (i / positions.count) * (1 + state.engineN1 / 20);
      }
      positions.needsUpdate = true;
      this.lastParticleUpdateMs = now;
    }

    const heading = THREE.MathUtils.degToRad(state.headingDeg);
    const sinHeading = Math.sin(heading);
    const cosHeading = Math.cos(heading);

    if (this.cameraMode === "cockpit") {
      // Place the eye point inside the flight deck, just aft of the windscreen,
      // and derive both eye position and forward/up vectors from the aircraft pose.
      // This avoids the old world-axis offsets that put the camera outside the cabin.
      const eye = this.aircraft.localToWorld(new THREE.Vector3(0, 1.52, -9.55));
      const look = this.aircraft.localToWorld(new THREE.Vector3(0, 1.48, -42));
      const up = this.aircraft.localToWorld(new THREE.Vector3(0, 2.52, -9.55)).sub(eye).normalize();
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
      const distance = 43;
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
    this.updateWeatherParticles(_dt);
    const sunScreenPosition = this.camera.position.clone()
      .addScaledVector(this.sunDirection, 12000)
      .project(this.camera);
    this.godRayPass.uniforms["uSunScreen"].value.set(
      sunScreenPosition.x * 0.5 + 0.5,
      sunScreenPosition.y * 0.5 + 0.5
    );
    const sunVisible = sunScreenPosition.z > -1 && sunScreenPosition.z < 1 &&
      Math.abs(sunScreenPosition.x) < 1.25 && Math.abs(sunScreenPosition.y) < 1.25;
    if (!sunVisible) this.godRayPass.uniforms["uStrength"].value = 0;

    this.updateTraffic(_dt);
    this.streamVisibleTerrain();

    if (now - this.lastScreenUpdateMs >= 200) {
      this.updateScreens(state);
      this.lastScreenUpdateMs = now;
    }

    // Subtle camera-motion blur follows travel projected into the view plane.
    // It is a screen-space approximation rather than a full velocity buffer.
    const cameraTravel = this.hasPreviousCamera ? this.camera.position.distanceTo(this.previousCameraPosition) : 0;
    const cameraTurn = this.hasPreviousCamera
      ? 2 * Math.acos(THREE.MathUtils.clamp(Math.abs(this.camera.quaternion.dot(this.previousCameraQuaternion)), 0, 1))
      : 0;
    const right = new THREE.Vector3(1, 0, 0).applyQuaternion(this.camera.quaternion);
    const up = new THREE.Vector3(0, 1, 0).applyQuaternion(this.camera.quaternion);
    const movement = this.camera.position.clone().sub(this.previousCameraPosition);
    const blurDirection = new THREE.Vector2(movement.dot(right), -movement.dot(up));
    if (blurDirection.lengthSq() > 1e-8) blurDirection.normalize();
    this.motionBlurPass.uniforms["uDirection"].value.copy(blurDirection);
    this.motionBlurPass.uniforms["uStrength"].value = THREE.MathUtils.clamp(
      cameraTravel * 0.00105 + cameraTurn * 0.038, 0, 0.018
    );
    this.previousCameraPosition.copy(this.camera.position);
    this.previousCameraQuaternion.copy(this.camera.quaternion);
    this.hasPreviousCamera = true;
    this.composer.render(_dt);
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
        ctx.strokeStyle = "#53bfe8"; ctx.lineWidth = 3;
        ctx.beginPath(); ctx.moveTo(20, h * 0.53); ctx.lineTo(w - 20, h * 0.53); ctx.stroke();
        ctx.fillStyle = "#1b5578"; ctx.fillRect(12, 60, w - 24, h * 0.42);
        ctx.fillStyle = "#9b7947"; ctx.fillRect(12, h * 0.53, w - 24, h * 0.4);
        ctx.strokeStyle = "#f0e7bf"; ctx.beginPath(); ctx.moveTo(30, h * 0.53); ctx.lineTo(w - 30, h * 0.53); ctx.stroke();
        ctx.fillStyle = "#fff";
        ctx.font = "bold 44px monospace";
        ctx.fillText(`${Math.round(state.indicatedAirspeedKt)}`, 24, 110);
        ctx.fillText(`${Math.round(state.altitudeM * 3.28084)}`, w - 150, 110);
        ctx.font = "20px monospace";
        ctx.fillText("SPD  ALT", 24, 135);
        ctx.fillText(`HDG ${Math.round(state.headingDeg).toString().padStart(3, "0")}`, 24, h - 20);
      } else if (screen.kind === "ND") {
        ctx.strokeStyle = "#55cde4"; ctx.lineWidth = 3;
        ctx.beginPath(); ctx.arc(w / 2, h / 2 + 45, 120, Math.PI, Math.PI * 2); ctx.stroke();
        ctx.strokeStyle = "#d5c45c"; ctx.beginPath(); ctx.moveTo(w / 2, h / 2 + 45); ctx.lineTo(w / 2, 80); ctx.stroke();
        ctx.fillStyle = "#fff";
        ctx.font = "30px monospace";
        ctx.fillText(`${Math.round(state.headingDeg)}°`, 20, h - 26);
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
    this.composer.setSize(width, height);
    this.anamorphicPass.uniforms["uAspect"].value = width / Math.max(height, 1);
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
    this.oceanMaterials.clear();
    this.disposeGroupContents(this.effectLayer);
    this.disposeGroupContents(this.aircraft);
    this.scene.environment?.dispose();
    this.pmremGenerator.dispose();
    this.ssrPass?.dispose();
    this.composer.dispose();
    this.renderer.dispose();
  }
}
