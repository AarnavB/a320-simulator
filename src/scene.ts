import * as THREE from "three";
import { Sky } from "three/addons/objects/Sky.js";
import { Reflector } from "three/addons/objects/Reflector.js";
import type { Airport } from "./airports";
import type { FlightState } from "./simulation";

export type CameraMode = "chase" | "cockpit" | "tower";

type ActionHandler = (action: string) => void;

const TILE_ZOOM = 9;
const TILE_SIZE = 256;
const WORLD_METERS = 40075016.68557849;

function mercatorTile(lat: number, lon: number, zoom: number): { x: number; y: number; fx: number; fy: number } {
  const n = 2 ** zoom;
  const clampedLat = THREE.MathUtils.clamp(lat, -85.05112878, 85.05112878);
  const xFloat = (lon + 180) / 360 * n;
  const latRad = clampedLat * Math.PI / 180;
  const yFloat = (1 - Math.asinh(Math.tan(latRad)) / Math.PI) / 2 * n;
  return { x: Math.floor(xFloat), y: Math.floor(yFloat), fx: xFloat, fy: yFloat };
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

export class A320Scene {
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(65, 1, 0.1, 1_000_000);
  readonly renderer: THREE.WebGLRenderer;
  readonly aircraft = new THREE.Group();
  readonly airportLayer = new THREE.Group();
  readonly terrainLayer = new THREE.Group();
  readonly effectLayer = new THREE.Group();
  private readonly raycaster = new THREE.Raycaster();
  private readonly pointer = new THREE.Vector2();
  private readonly clickable: THREE.Object3D[] = [];
  private readonly screenCanvases: Array<{ canvas: HTMLCanvasElement; texture: THREE.CanvasTexture; kind: string }> = [];
  private readonly engineGlow: THREE.Mesh[] = [];
  private readonly smoke: THREE.Points;
  private smokePositions: Float32Array;
  private actionHandler?: ActionHandler;
  private origin?: Airport;
  private cameraMode: CameraMode = "chase";
  private orbitYaw = 0;
  private orbitPitch = 0.17;
  private pointerDown = false;
  private lastPointer = { x: 0, y: 0 };
  private tileWidthM = 40000;
  private runwayHeadingDeg = 0;
  private worldTileCenter?: { x: number; y: number; fx: number; fy: number };
  private streamedTileX = 0;
  private streamedTileY = 0;
  private nearbyAirports: Airport[] = [];
  private lastRecenter = new THREE.Vector2(0, 0);
  private disposed = false;

  constructor(private readonly canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false, powerPreference: "high-performance" });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.12;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.scene.background = new THREE.Color(0x92b6ce);
    this.scene.fog = new THREE.FogExp2(0xa7c4d5, 0.0000068);

    const hemi = new THREE.HemisphereLight(0xdbeeff, 0x455048, 1.75);
    this.scene.add(hemi);
    const sun = new THREE.DirectionalLight(0xffefda, 3.0);
    sun.position.set(-180, 320, 100);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.camera.left = -500;
    sun.shadow.camera.right = 500;
    sun.shadow.camera.top = 500;
    sun.shadow.camera.bottom = -500;
    sun.shadow.bias = -0.00015;
    this.scene.add(sun);
    this.scene.add(sun.target);

    const sky = new Sky();
    sky.scale.setScalar(450000);
    const skyUniforms = (sky.material as THREE.ShaderMaterial).uniforms;
    skyUniforms["turbidity"].value = 7.5;
    skyUniforms["rayleigh"].value = 2.2;
    skyUniforms["mieCoefficient"].value = 0.0045;
    skyUniforms["mieDirectionalG"].value = 0.82;
    const sunPosition = new THREE.Vector3().setFromSphericalCoords(1, THREE.MathUtils.degToRad(78), THREE.MathUtils.degToRad(205));
    skyUniforms["sunPosition"].value.copy(sunPosition);
    this.scene.add(sky);
    const environmentScene = new THREE.Scene();
    environmentScene.add(sky.clone());
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = pmrem.fromScene(environmentScene, 0.04).texture;
    pmrem.dispose();

    this.scene.add(this.terrainLayer, this.airportLayer, this.effectLayer);
    this.buildAircraft();
    this.scene.add(this.aircraft);
    this.buildRunway();
    this.smokePositions = new Float32Array(90 * 3);
    const smokeGeometry = new THREE.BufferGeometry();
    smokeGeometry.setAttribute("position", new THREE.BufferAttribute(this.smokePositions, 3));
    this.smoke = new THREE.Points(smokeGeometry, new THREE.PointsMaterial({
      color: 0x9aa5a8, size: 1.25, transparent: true, opacity: 0.23,
      depthWrite: false, blending: THREE.AdditiveBlending
    }));
    this.effectLayer.add(this.smoke);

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

    const fuselage = new THREE.Mesh(new THREE.CylinderGeometry(2.05, 2.05, 27, 32, 1, false), skin);
    fuselage.rotation.x = Math.PI / 2;
    fuselage.position.z = 0.5;
    fuselage.castShadow = true;
    fuselage.receiveShadow = true;
    this.aircraft.add(fuselage);
    const nose = new THREE.Mesh(new THREE.ConeGeometry(2.03, 8.4, 32, 1), skin);
    nose.rotation.x = -Math.PI / 2;
    nose.position.z = -17.2;
    nose.castShadow = true;
    this.aircraft.add(nose);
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
      const intake = new THREE.Mesh(new THREE.TorusGeometry(1.45, 0.12, 12, 32), metal);
      intake.position.z = -3.78;
      engine.add(intake);
      const fan = new THREE.Mesh(new THREE.CircleGeometry(1.28, 32), dark);
      fan.position.z = -3.81;
      engine.add(fan);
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

    for (const side of [-1, 1]) {
      const mainGear = new THREE.Group();
      mainGear.position.set(side * 5.5, -2.2, 4.6);
      const strut = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.22, 3.8, 12), metal);
      strut.position.y = -1.5;
      mainGear.add(strut);
      for (let i = 0; i < 2; i++) {
        const wheel = new THREE.Mesh(new THREE.CylinderGeometry(0.52, 0.52, 0.34, 24), rubber);
        wheel.rotation.z = Math.PI / 2;
        wheel.position.set(side * 0.34, -3.25, (i - 0.5) * 1.1);
        mainGear.add(wheel);
      }
      this.aircraft.add(mainGear);
    }
    const noseGear = new THREE.Group();
    noseGear.position.set(0, -1.5, -12.2);
    const noseStrut = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.18, 2.3, 12), metal);
    noseStrut.position.y = -1.1;
    noseGear.add(noseStrut);
    const noseWheel = new THREE.Mesh(new THREE.CylinderGeometry(0.4, 0.4, 0.28, 24), rubber);
    noseWheel.rotation.z = Math.PI / 2;
    noseWheel.position.y = -2.0;
    noseGear.add(noseWheel);
    this.aircraft.add(noseGear);

    // Flight-deck windshield frames and glazing.
    for (const side of [-1, 1]) {
      const window = new THREE.Mesh(new THREE.BoxGeometry(1.6, 1.15, 0.12), glass);
      window.position.set(side * 0.88, 1.25, -12.3);
      window.rotation.x = -0.16;
      window.rotation.y = side * 0.12;
      this.aircraft.add(window);
      const frame = new THREE.Mesh(new THREE.BoxGeometry(1.72, 1.28, 0.15), dark);
      frame.position.copy(window.position);
      frame.position.z += 0.045;
      frame.rotation.copy(window.rotation);
      this.aircraft.add(frame);
    }
    const cockpitRoof = new THREE.Mesh(new THREE.BoxGeometry(3.8, 0.24, 3.0), white);
    cockpitRoof.position.set(0, 2.15, -11.1);
    this.aircraft.add(cockpitRoof);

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
    const ground = new THREE.Mesh(
      new THREE.PlaneGeometry(260, 1800),
      new THREE.MeshStandardMaterial({ color: 0x353b3f, roughness: 0.88, metalness: 0.04 })
    );
    ground.rotation.x = -Math.PI / 2;
    ground.position.set(0, 0.15, -520);
    ground.receiveShadow = true;
    runwayLayer.add(ground);
    const stripeMaterial = new THREE.MeshBasicMaterial({ color: 0xe7e9e3 });
    for (const x of [-105, 105]) {
      const edge = new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.06, 1750), stripeMaterial);
      edge.position.set(x, 0.2, -520);
      runwayLayer.add(edge);
    }
    for (let z = -1300; z < 200; z += 70) {
      const center = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.06, 34), stripeMaterial);
      center.position.set(0, 0.22, z);
      runwayLayer.add(center);
    }
    const reflect = new Reflector(new THREE.PlaneGeometry(250, 900), {
      clipBias: 0.002, textureWidth: 512, textureHeight: 512, color: 0x58636a
    });
    reflect.rotation.x = -Math.PI / 2;
    reflect.position.set(0, 0.11, -520);
    const reflectorMaterial = reflect.material as THREE.MeshBasicMaterial;
    reflectorMaterial.transparent = true;
    reflectorMaterial.opacity = 0.16;
    runwayLayer.add(reflect);
    const threshold = new THREE.Mesh(new THREE.BoxGeometry(100, 0.08, 4), stripeMaterial);
    threshold.position.set(0, 0.24, -1200);
    runwayLayer.add(threshold);
    this.airportLayer.add(runwayLayer);
  }

  private bindPointer(): void {
    this.canvas.addEventListener("pointerdown", e => {
      this.pointerDown = true;
      this.lastPointer = { x: e.clientX, y: e.clientY };
      this.canvas.setPointerCapture(e.pointerId);
    });
    this.canvas.addEventListener("pointermove", e => {
      if (!this.pointerDown || this.cameraMode === "cockpit") return;
      const dx = e.clientX - this.lastPointer.x;
      const dy = e.clientY - this.lastPointer.y;
      this.orbitYaw -= dx * 0.004;
      this.orbitPitch = THREE.MathUtils.clamp(this.orbitPitch + dy * 0.003, -0.15, 0.85);
      this.lastPointer = { x: e.clientX, y: e.clientY };
    });
    this.canvas.addEventListener("pointerup", e => {
      this.pointerDown = false;
      const rect = this.canvas.getBoundingClientRect();
      this.pointer.set(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1);
      this.raycaster.setFromCamera(this.pointer, this.camera);
      const hits = this.raycaster.intersectObjects(this.clickable, true);
      const target = hits.find((h: THREE.Intersection) => h.object.userData.action)?.object;
      if (target?.userData.action && this.actionHandler) this.actionHandler(String(target.userData.action));
    });
  }

  onCockpitAction(handler: ActionHandler): void { this.actionHandler = handler; }

  setCamera(mode: CameraMode): void { this.cameraMode = mode; }

  async setOrigin(airport: Airport, nearbyAirports: Airport[] = [], runwayHeadingDeg = 0): Promise<void> {
    this.origin = airport;
    this.runwayHeadingDeg = runwayHeadingDeg;
    this.terrainLayer.clear();
    this.airportLayer.clear();
    this.buildRunway();
    this.airportLayer.add(this.makeAirportLabel(airport, 0, 0));
    const zoom = TILE_ZOOM;
    const center = mercatorTile(airport.latitude, airport.longitude, zoom);
    this.worldTileCenter = center;
    this.streamedTileX = center.x;
    this.streamedTileY = center.y;
    this.nearbyAirports = nearbyAirports;
    const cosLat = Math.cos(airport.latitude * Math.PI / 180);
    this.tileWidthM = WORLD_METERS * cosLat / (2 ** zoom);
    this.lastRecenter.set(0, 0);
    const jobs = this.streamTileWindow(center.x, center.y);
    this.addAirportMarkers(nearbyAirports, airport);
    await Promise.allSettled(jobs);
  }

  private streamTileWindow(centerX: number, centerY: number): Promise<void>[] {
    if (!this.origin || !this.worldTileCenter) return [];
    this.terrainLayer.clear();
    const jobs: Promise<void>[] = [];
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
      jobs.push(this.loadTerrainTile(centerX + dx, centerY + dy, this.worldTileCenter, this.origin.latitude, TILE_ZOOM));
    }
    return jobs;
  }

  private async loadTerrainTile(tileX: number, tileY: number, center: { x: number; y: number; fx: number; fy: number }, lat: number, zoom: number): Promise<void> {
    const tileMeters = this.tileWidthM;
    const east = ((tileX + 0.5) - center.fx) * tileMeters;
    const south = ((tileY + 0.5) - center.fy) * tileMeters;
    const group = new THREE.Group();
    group.position.set(east, -((this.origin?.elevationFt ?? 0) * 0.3048), south);
    this.terrainLayer.add(group);
    const geometry = new THREE.PlaneGeometry(tileMeters, tileMeters, 64, 64);
    geometry.rotateX(-Math.PI / 2);
    try {
      const demUrl = `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${zoom}/${tileX}/${tileY}.png`;
      const mapUrl = `https://tile.openstreetmap.org/${zoom}/${tileX}/${tileY}.png`;
      const [demImage, mapTexture] = await Promise.all([this.loadImage(demUrl), this.loadTexture(mapUrl)]);
      const demCanvas = document.createElement("canvas");
      demCanvas.width = demCanvas.height = TILE_SIZE;
      const ctx = demCanvas.getContext("2d", { willReadFrequently: true })!;
      ctx.drawImage(demImage, 0, 0, TILE_SIZE, TILE_SIZE);
      const pixels = ctx.getImageData(0, 0, TILE_SIZE, TILE_SIZE).data;
      const pos = geometry.getAttribute("position") as THREE.BufferAttribute;
      const uv = geometry.getAttribute("uv") as THREE.BufferAttribute;
      for (let i = 0; i < pos.count; i++) {
        const u = uv.getX(i);
        const v = uv.getY(i);
        const px = THREE.MathUtils.clamp(Math.round(u * 255), 0, 255);
        const py = THREE.MathUtils.clamp(Math.round((1 - v) * 255), 0, 255);
        const idx = (py * TILE_SIZE + px) * 4;
        const heightM = (pixels[idx] * 256 + pixels[idx + 1] + pixels[idx + 2] / 256) - 32768;
        pos.setY(i, heightM);
      }
      pos.needsUpdate = true;
      geometry.computeVertexNormals();
      surfaceGeometry(geometry);
      mapTexture.colorSpace = THREE.SRGBColorSpace;
      mapTexture.anisotropy = Math.min(8, this.renderer.capabilities.getMaxAnisotropy());
      const material = new THREE.MeshStandardMaterial({ map: mapTexture, roughness: 0.96, metalness: 0, side: THREE.DoubleSide });
      const mesh = new THREE.Mesh(geometry, material);
      mesh.receiveShadow = true;
      mesh.castShadow = false;
      group.add(mesh);
    } catch (error) {
      console.warn("Terrain tile unavailable", tileX, tileY, error);
      const fallback = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ color: 0x5c6f5a, roughness: 1 }));
      fallback.receiveShadow = true;
      group.add(fallback);
    }
  }

  private loadImage(url: string): Promise<HTMLImageElement> {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.crossOrigin = "anonymous";
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error(`Image load failed: ${url}`));
      img.src = url;
    });
  }

  private loadTexture(url: string): Promise<THREE.Texture> {
    return new Promise((resolve, reject) => {
      new THREE.TextureLoader().load(url, resolve, undefined, reject);
    });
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
    const cosLat = Math.cos(origin.latitude * Math.PI / 180);
    for (const airport of airports) {
      if (airport.ident === origin.ident) continue;
      const east = (airport.longitude - origin.longitude) * 111320 * cosLat;
      const north = (airport.latitude - origin.latitude) * 110540;
      if (Math.abs(east) > this.tileWidthM * 1.4 || Math.abs(north) > this.tileWidthM * 1.4) continue;
      const marker = this.makeAirportLabel(airport, east, -north);
      marker.scale.setScalar(0.85);
      this.airportLayer.add(marker);
    }
  }

  update(state: FlightState, dt: number): void {
    if (!this.origin) return;
    const planeY = state.altitudeM - this.origin.elevationFt * 0.3048;
    this.aircraft.position.set(state.east, planeY, -state.north);
    this.aircraft.rotation.order = "YXZ";
    this.aircraft.rotation.y = -THREE.MathUtils.degToRad(state.headingDeg);
    this.aircraft.rotation.x = THREE.MathUtils.degToRad(state.pitchDeg);
    this.aircraft.rotation.z = -THREE.MathUtils.degToRad(state.bankDeg);
    const throttleGlow = THREE.MathUtils.clamp(state.engineN1 / 100, 0, 1);
    this.engineGlow.forEach(m => {
      (m.material as THREE.MeshBasicMaterial).opacity = throttleGlow * 0.16;
      m.scale.setScalar(0.55 + throttleGlow * 0.7);
    });
    const positions = this.smoke.geometry.getAttribute("position") as THREE.BufferAttribute;
    for (let i = 0; i < positions.count; i++) {
      const a = i * 3;
      this.smokePositions[a] = state.east + (Math.random() - 0.5) * 2;
      this.smokePositions[a + 1] = planeY - 1.5 + Math.random() * 1.2;
      this.smokePositions[a + 2] = -state.north + 7 + Math.random() * (1 + state.engineN1 / 15);
    }
    positions.needsUpdate = true;

    if (this.cameraMode === "cockpit") {
      const offset = new THREE.Vector3(-0.7, 3.05, -4.5).applyAxisAngle(new THREE.Vector3(0, 1, 0), -THREE.MathUtils.degToRad(state.headingDeg));
      this.camera.position.copy(this.aircraft.position).add(offset);
      const look = new THREE.Vector3(0, 2.65, -17).applyAxisAngle(new THREE.Vector3(0, 1, 0), -THREE.MathUtils.degToRad(state.headingDeg));
      this.camera.lookAt(this.aircraft.position.clone().add(look));
      this.camera.fov = 72;
    } else if (this.cameraMode === "tower") {
      const heading = THREE.MathUtils.degToRad(state.headingDeg);
      this.camera.position.set(state.east - Math.sin(heading) * 95, planeY + 38, -state.north + Math.cos(heading) * 95);
      this.camera.lookAt(this.aircraft.position);
      this.camera.fov = 48;
    } else {
      const heading = THREE.MathUtils.degToRad(state.headingDeg) + this.orbitYaw;
      const distance = 43;
      this.camera.position.set(
        state.east - Math.sin(heading) * Math.cos(this.orbitPitch) * distance,
        planeY + 8 + Math.sin(this.orbitPitch) * distance,
        -state.north + Math.cos(heading) * Math.cos(this.orbitPitch) * distance
      );
      this.camera.lookAt(state.east, planeY + 1.6, -state.north);
      this.camera.fov = 63;
    }
    this.camera.updateProjectionMatrix();
    this.updateScreens(state);
    this.renderer.render(this.scene, this.camera);
    const originCos = Math.cos(this.origin.latitude * Math.PI / 180);
    const currentLat = this.origin.latitude + state.north / 110540;
    const currentLon = this.origin.longitude + state.east / (111320 * Math.max(0.08, originCos));
    const currentTile = mercatorTile(currentLat, currentLon, TILE_ZOOM);
    if (Math.abs(currentTile.x - this.streamedTileX) >= 1 || Math.abs(currentTile.y - this.streamedTileY) >= 1) {
      this.streamedTileX = currentTile.x;
      this.streamedTileY = currentTile.y;
      void Promise.allSettled(this.streamTileWindow(this.streamedTileX, this.streamedTileY));
      this.lastRecenter.set(state.east, -state.north);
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
        ctx.strokeStyle = "#53bfe8"; ctx.lineWidth = 3;
        ctx.beginPath(); ctx.moveTo(20, h * 0.53); ctx.lineTo(w - 20, h * 0.53); ctx.stroke();
        ctx.fillStyle = "#1b5578"; ctx.fillRect(12, 60, w - 24, h * 0.42);
        ctx.fillStyle = "#9b7947"; ctx.fillRect(12, h * 0.53, w - 24, h * 0.4);
        ctx.strokeStyle = "#f0e7bf"; ctx.beginPath(); ctx.moveTo(30, h * 0.53); ctx.lineTo(w - 30, h * 0.53); ctx.stroke();
        ctx.fillStyle = "#fff";
        ctx.font = "bold 44px monospace";
        ctx.fillText(`${Math.round(state.speedMps * 1.94384)}`, 24, 110);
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
        ctx.fillText(state.stalled ? "STALL" : "NORMAL", 20, 245);
      }
      screen.texture.needsUpdate = true;
    }
  }

  resize = (): void => {
    const width = this.canvas.clientWidth || window.innerWidth;
    const height = this.canvas.clientHeight || window.innerHeight;
    this.renderer.setSize(width, height, false);
    this.camera.aspect = width / Math.max(height, 1);
    this.camera.updateProjectionMatrix();
  };

  dispose(): void {
    this.disposed = true;
    window.removeEventListener("resize", this.resize);
    this.renderer.dispose();
  }
}
