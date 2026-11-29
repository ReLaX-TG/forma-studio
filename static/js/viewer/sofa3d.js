// Forma One 3D viewer. One renderer, one scene and one on-demand render loop
// for the whole page life. Changing an option swaps materials or rebuilds only
// the affected parts (old geometry is disposed). Lighting comes from a CC0
// studio HDRI; the soft ground shadow is a blurred depth render from below,
// recomputed only when the sofa's shape changes.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RGBELoader } from 'three/addons/loaders/RGBELoader.js';
import { layoutFor, buildBody, buildLegs } from './models.js';
import { loadFabricSet, loadWoodSet, HDRI_URL, FABRIC_SOURCES } from './textures.js';
import { glbModelFor, glbUrl, parseGLB, makeGeometry, softenedDetail, halton } from './glb-models.js';

// Catalogue look (v12): the look approved on Forma Corner, for every product -
// light, softer fabric detail, desktop pixel ratio 2 and the supersampled
// still frame (thin welts and fine edges without a dashed look).
// ROLLBACK: ?look=v11 (or CATALOGUE_LOOK_ON = false) = the previous site look
// (exposure 1.0, environment 0.38, key 2.7, full fabric detail) for the
// procedural models; approved GLB models keep their own look.
const CATALOGUE_LOOK_ON = typeof location === 'undefined' || new URLSearchParams(location.search).get('look') !== 'v11';
const LEGACY_LOOK = { exposure: 1.0, environment: 0.38, key: 2.7, detailContrast: 1 };
const DEFAULT_LOOK = CATALOGUE_LOOK_ON
  ? { exposure: 1.1, environment: 0.55, key: 3.2, detailContrast: 0.8, desktopPixelRatio: 2, stillFrameSamples: 16 }
  : LEGACY_LOOK;
import { furnitureLayout, buildFurniture, furnitureMaterialKeys } from './furniture.js';
import { loadStoneSet, STONE_LOOK } from './finishes.js';
import { createStudio, STUDIO } from './studio.js';

// "Warm studio" surroundings (29.11.2026): sky + floor in the scene, softer
// contact shadow. ROLLBACK: ?studio=off (or STUDIO_ON = false) = the previous
// look (transparent canvas over the page's light gradient, shadow 0.5 / 0.8).
const STUDIO_ON = typeof location === 'undefined' || new URLSearchParams(location.search).get('studio') !== 'off';
const ROOM_SHADOW = [0.5, 0.8]; // "view in my room" keeps its own shadow strength

const FABRIC_LOOK = {
  linen: { roughness: 1.0, sheen: 0.12, sheenRoughness: 0.8, normalScale: 0.9 },
  velvet: { roughness: 0.82, sheen: 1.0, sheenRoughness: 0.34, normalScale: 0.35, anisotropy: 0.55, anisotropyRotation: Math.PI / 2 },
  // Wool loops: fully rough, with a soft fuzzy rim (sheen) at grazing angles.
  boucle: { roughness: 1.0, sheen: 0.55, sheenRoughness: 0.95, normalScale: 1.25 },
  // Chenille: short pile - a broad, soft sheen, less directional than velvet.
  chenille: { roughness: 0.92, sheen: 0.8, sheenRoughness: 0.55, normalScale: 0.9 },
  // Microfiber: even, fine and quiet - a little sheen, almost no relief.
  microfiber: { roughness: 0.84, sheen: 0.32, sheenRoughness: 0.6, normalScale: 0.45 },
  // Leather: grain in the normal map, satin highlights (roughness map + thin coat), no fabric sheen.
  leather: { roughness: 0.78, sheen: 0, sheenRoughness: 1, normalScale: 0.55, clearcoat: 0.22, clearcoatRoughness: 0.4 },
};

const LEG_LOOK = {
  // Oiled oak: matt with a faint sheen. Walnut stain: tone is baked into the
  // texture (textures.js stainWood), a little more sheen from the finish.
  oak: { wood: 'oak', tint: 0xffffff, roughness: 0.75, normal: 0.6, coat: 0.12 },
  walnut: { wood: 'walnut', tint: 0xffffff, roughness: 0.62, normal: 0.9, coat: 0.2 },
  'walnut-natural': { wood: 'walnut-natural', tint: 0xffffff, roughness: 0.68, normal: 0.8, coat: 0.15 },
  // Dark-toned oak (furniture, v8): a stained, lightly lacquered finish.
  dark: { wood: 'dark', tint: 0xffffff, roughness: 0.6, normal: 0.85, coat: 0.18 },
};

const BLUR_VERTEX = 'varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }';
function blurFragment(horizontal) {
  const off = horizontal ? 'vec2(h * f, 0.0)' : 'vec2(0.0, h * f)';
  return `uniform sampler2D tDiffuse; uniform float h; varying vec2 vUv;
  void main() {
    vec4 sum = vec4(0.0);
    float w[5]; w[0] = 0.1633; w[1] = 0.1531; w[2] = 0.12245; w[3] = 0.0918; w[4] = 0.051;
    sum += texture2D(tDiffuse, vUv) * w[0];
    for (int i = 1; i < 5; i++) {
      float f = float(i);
      sum += texture2D(tDiffuse, vUv + ${off}) * w[i];
      sum += texture2D(tDiffuse, vUv - ${off}) * w[i];
    }
    gl_FragColor = sum;
  }`;
}

export function isWebGLAvailable() {
  try {
    const canvas = document.createElement('canvas');
    return !!(window.WebGL2RenderingContext && canvas.getContext('webgl2'));
  } catch {
    return false;
  }
}

function disposeObject(root) {
  root.traverse((obj) => {
    if (obj.isMesh && obj.geometry) obj.geometry.dispose();
  });
}

export class SofaViewer {
  constructor(container, { reducedMotion = false, onBusy = () => {}, onError = () => {}, glbModels = true } = {}) {
    this.container = container;
    // Approved Blender models (glb-models.js); false = always the procedural models
    // (dev tools that export / compare the procedural model).
    this.useGlbModels = glbModels;
    this.glbData = new Map();       // url -> Promise<parsed GLB>
    this.glbFabrics = new Map();    // fabric kind -> material with the model's approved look
    this.activeGlb = null;
    this.reducedMotion = reducedMotion;
    this.onBusy = onBusy;
    this.onError = onError;
    this.applyVersion = 0;
    this.fabricSets = new Map(); // kind -> Promise<texture set>
    this.woodSets = new Map();
    this.fabricMaterials = new Map();
    this.legMaterials = new Map();
    this.current = null;
    this.renderScheduled = false;
    this.disposed = false;
    this.cameraTween = null;
    this.layout = null;

    this.isSmall = window.matchMedia('(max-width: 768px), (pointer: coarse)').matches;
    this.textureSize = this.isSmall ? 512 : 1024;
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
    this.basePixelRatio = Math.min(window.devicePixelRatio || 1, this.isSmall ? 1.5 : 2);
    this.renderer.setPixelRatio(this.basePixelRatio);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    // Khronos PBR Neutral keeps base colours close to the chosen swatch.
    this.renderer.toneMapping = THREE.NeutralToneMapping;
    this.renderer.toneMappingExposure = 1.0;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.domElement.className = 'viewer-canvas';
    this.renderer.domElement.setAttribute('aria-hidden', 'true');
    container.appendChild(this.renderer.domElement);
    // Supersampled still frame: a canvas that exists only while a GLB model
    // that asks for it is shown (see setGlbModel / stillFrame*).
    this.stillCanvas = null;
    this.stillTimer = 0;
    this.renderer.domElement.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      this.onError('context_lost');
    });
    this.maxAniso = this.renderer.capabilities.getMaxAnisotropy();

    this.scene = new THREE.Scene();

    // Key light only for self-shadowing between cushions, arms and back.
    const key = new THREE.DirectionalLight(0xfffaf3, 2.7);
    key.position.set(-2.0, 3.6, 2.2);
    key.castShadow = true;
    const sm = this.isSmall ? 1024 : 2048;
    key.shadow.mapSize.set(sm, sm);
    Object.assign(key.shadow.camera, { left: -1.5, right: 1.5, top: 1.3, bottom: -1.0, near: 1.0, far: 7 });
    key.shadow.bias = -0.0002;
    key.shadow.normalBias = 0.012;
    this.scene.add(key);
    this.scene.add(key.target);
    this.keyLight = key;
    this.keyBase = { position: key.position.clone(), bounds: { left: -1.5, right: 1.5, top: 1.3, bottom: -1.0 } };
    // Soft studio fill (sky/floor bounce) and a gentle rim from behind: keeps
    // the outline and the panel planes readable on graphite / midnight blue
    // without lifting the exposure of light fabrics.
    this.fillLight = new THREE.HemisphereLight(0xfbf8f4, 0xd9cfc2, 0.45);
    this.scene.add(this.fillLight);
    this.rimLight = new THREE.DirectionalLight(0xf3f1ff, 0.9);
    this.rimLight.position.set(2.6, 2.2, -3.2);
    this.scene.add(this.rimLight);

    this.sofa = new THREE.Group();
    this.body = new THREE.Group();
    this.legs = new THREE.Group();
    this.sofa.add(this.body, this.legs);
    // Placement: moves / turns / scales the sofa together with its contact
    // shadow. Identity in the configurator; used by "view in my room".
    this.placement = new THREE.Group();
    this.placement.add(this.sofa);
    this.scene.add(this.placement);
    this.mode = 'config';

    this.setupContactShadow();
    this.studio = STUDIO_ON ? createStudio() : null;
    if (this.studio) this.scene.add(this.studio.group);
    this.setShadowStrength(1);

    this.camera = new THREE.PerspectiveCamera(32, 1, 0.05, 40);
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enablePan = false;
    this.controls.enableDamping = !reducedMotion;
    this.controls.dampingFactor = 0.12;
    this.controls.rotateSpeed = 0.8;
    this.controls.zoomSpeed = 0.8;
    this.controls.minPolarAngle = 0.3;
    this.controls.maxPolarAngle = 1.48; // never below the floor
    this.controls.minDistance = 1.2;
    this.controls.maxDistance = 7;
    // One finger rotates; vertical page scrolling still works on touch screens.
    this.controls.touches = { ONE: THREE.TOUCH.ROTATE, TWO: THREE.TOUCH.DOLLY_ROTATE };
    this.renderer.domElement.style.touchAction = 'pan-y';
    this.controls.addEventListener('change', () => this.requestRender());
    // Once the user rotates or zooms, option changes and window resizes keep
    // their view; "Reset view" returns to the computed default.
    this.userMoved = false;
    this.controls.addEventListener('start', () => {
      this.userMoved = true;
      this.cameraTween = null;
      this.notifyInteraction();
    });
    this.interactionListeners = new Set();

    this.envPromise = null;
    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(container);
    this.resize();
  }

  // ---------- environment ----------
  loadEnvironment() {
    if (!this.envPromise) {
      this.envPromise = new Promise((resolve, reject) => {
        new RGBELoader().load(HDRI_URL, (hdr) => {
          if (this.disposed) { hdr.dispose(); resolve(); return; }
          const pmrem = new THREE.PMREMGenerator(this.renderer);
          this.envTexture = pmrem.fromEquirectangular(hdr).texture;
          hdr.dispose();
          pmrem.dispose();
          this.scene.environment = this.envTexture;
          this.scene.environmentIntensity = 0.38;
          // Turn the HDRI so the large softbox lights the sofa from the front-left.
          this.scene.environmentRotation.set(0, -2.2, 0);
          resolve();
        }, undefined, () => reject(new Error('environment failed to load')));
      }).catch((err) => {
        this.envPromise = null;
        throw err;
      });
    }
    return this.envPromise;
  }

  // ---------- contact shadow ----------
  setupContactShadow() {
    const W = 3.6;
    const D = 2.2;
    this.shadowSize = { W, D };
    const rtOpts = { type: THREE.HalfFloatType };

    this.shadowGroup = new THREE.Group();
    this.shadowGroup.position.y = 0.001;
    this.placement.add(this.shadowGroup);

    const planeGeo = new THREE.PlaneGeometry(W, D).rotateX(Math.PI / 2);
    this.shadowPlaneGeo = planeGeo;

    // Two layers, both rendered only when the sofa's shape changes:
    //  - "ambient": everything up to 55 cm, heavily blurred (soft shadow under the body);
    //  - "contact": only the last ~6 cm above the floor, lightly blurred, so
    //    the feet / runners visibly touch the floor.
    const makeLayer = (size, far, darkness, blurs, opacity, order) => {
      const h = Math.round(size * D / W);
      const rt = new THREE.WebGLRenderTarget(size, h, rtOpts);
      rt.texture.generateMipmaps = false;
      const blurRT = new THREE.WebGLRenderTarget(size, h, rtOpts);
      blurRT.texture.generateMipmaps = false;
      const material = new THREE.MeshBasicMaterial({ map: rt.texture, transparent: true, opacity, depthWrite: false });
      const plane = new THREE.Mesh(planeGeo, material);
      plane.renderOrder = order;
      plane.scale.y = -1; // face up
      plane.visible = false;
      plane.position.y = order * 0.0004;
      this.shadowGroup.add(plane);
      return { rt, blurRT, material, plane, far, darkness, blurs };
    };
    this.shadowLayers = [
      makeLayer(this.isSmall ? 256 : 512, 0.55, 1.0, [5, 2.5, 1], 0.5, 1),
      // Blur steps are in texels; small values keep thin legs/runners dense.
      makeLayer(this.isSmall ? 512 : 1024, 0.06, 1.8, [0.9, 0.5], 0.8, 2),
    ];

    this.blurPlane = new THREE.Mesh(planeGeo);
    this.blurPlane.visible = false;
    this.shadowGroup.add(this.blurPlane);

    this.shadowCamera = new THREE.OrthographicCamera(-W / 2, W / 2, D / 2, -D / 2, 0, 0.55);
    this.shadowCamera.rotation.x = Math.PI / 2; // looking up from the floor
    // Slightly below the floor, so the undersides of feet and runners (which
    // sit exactly at y = 0) are in front of the camera and get rendered.
    this.shadowCamera.position.y = -0.004;
    this.shadowGroup.add(this.shadowCamera);

    this.depthMaterial = new THREE.MeshDepthMaterial();
    this.depthMaterial.userData.darkness = { value: 1.0 };
    this.depthMaterial.onBeforeCompile = (shader) => {
      shader.uniforms.darkness = this.depthMaterial.userData.darkness;
      shader.fragmentShader = `uniform float darkness;\n${shader.fragmentShader.replace(
        'gl_FragColor = vec4( vec3( 1.0 - fragCoordZ ), opacity );',
        'gl_FragColor = vec4( vec3( 0.0 ), ( 1.0 - fragCoordZ ) * darkness );',
      )}`;
    };
    this.depthMaterial.depthTest = false;
    this.depthMaterial.depthWrite = false;

    this.hBlur = new THREE.ShaderMaterial({ uniforms: { tDiffuse: { value: null }, h: { value: 0 } }, vertexShader: BLUR_VERTEX, fragmentShader: blurFragment(true) });
    this.vBlur = new THREE.ShaderMaterial({ uniforms: { tDiffuse: { value: null }, h: { value: 0 } }, vertexShader: BLUR_VERTEX, fragmentShader: blurFragment(false) });
    this.hBlur.depthTest = this.vBlur.depthTest = false;
  }

  blurShadow(layer, amount) {
    const { rt, blurRT } = layer;
    this.blurPlane.visible = true;
    this.blurPlane.material = this.hBlur;
    this.hBlur.uniforms.tDiffuse.value = rt.texture;
    this.hBlur.uniforms.h.value = amount / rt.width;
    this.renderer.setRenderTarget(blurRT);
    this.renderer.render(this.blurPlane, this.shadowCamera);
    this.blurPlane.material = this.vBlur;
    this.vBlur.uniforms.tDiffuse.value = blurRT.texture;
    this.vBlur.uniforms.h.value = amount / rt.height;
    this.renderer.setRenderTarget(rt);
    this.renderer.render(this.blurPlane, this.shadowCamera);
    this.blurPlane.visible = false;
  }

  renderContactShadow() {
    // The shadow is rendered in the sofa's own frame; the placement (room
    // mode) then moves sofa and shadow together, so they always match.
    const saved = { p: this.placement.position.clone(), r: this.placement.rotation.clone(), s: this.placement.scale.clone() };
    this.placement.position.set(0, 0, 0);
    this.placement.rotation.set(0, 0, 0);
    this.placement.scale.set(1, 1, 1);
    this.placement.updateMatrixWorld(true);
    try {
      this.renderContactShadowLocal();
    } finally {
      this.placement.position.copy(saved.p);
      this.placement.rotation.copy(saved.r);
      this.placement.scale.copy(saved.s);
      this.placement.updateMatrixWorld(true);
    }
  }

  renderContactShadowLocal() {
    // The studio floor sits at the floor height: keep it out of the depth render.
    const studioVisible = this.studio ? this.studio.group.visible : false;
    if (this.studio) this.studio.group.visible = false;
    try { this.renderContactShadowLayers(); } finally { if (this.studio) this.studio.group.visible = studioVisible; }
  }

  renderContactShadowLayers() {
    const prevAlpha = this.renderer.getClearAlpha();
    const prevTarget = this.renderer.getRenderTarget();
    for (const layer of this.shadowLayers) layer.plane.visible = false;
    this.renderer.setClearAlpha(0);
    for (const layer of this.shadowLayers) {
      this.shadowCamera.far = layer.far;
      this.shadowCamera.updateProjectionMatrix();
      this.depthMaterial.userData.darkness.value = layer.darkness;
      this.scene.overrideMaterial = this.depthMaterial;
      this.renderer.setRenderTarget(layer.rt);
      this.renderer.clear();
      this.renderer.render(this.scene, this.shadowCamera);
      this.scene.overrideMaterial = null;
      for (const amount of layer.blurs) this.blurShadow(layer, amount);
    }
    this.renderer.setRenderTarget(prevTarget);
    this.renderer.setClearAlpha(prevAlpha);
    for (const layer of this.shadowLayers) layer.plane.visible = true;
  }

  // ---------- render loop ----------
  resize() {
    const w = Math.max(1, this.container.clientWidth);
    const h = Math.max(1, this.container.clientHeight);
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    if (this.mode === 'config' && this.layout && !this.userMoved && !this.cameraTween) {
      // Untouched default view: re-fit for the new window shape.
      const home = this.homeView(this.layout);
      this.controls.maxDistance = Math.max(this.controls.maxDistance, home.distance * 1.2);
      this.camera.position.copy(home.position);
      this.controls.target.copy(home.target);
      this.controls.update();
    }
    this.requestRender();
  }

  requestRender() {
    if (this.renderScheduled || this.disposed) return;
    this.renderScheduled = true;
    requestAnimationFrame((time) => {
      this.renderScheduled = false;
      if (this.disposed) return;
      let moving = false;
      if (this.cameraTween) moving = this.stepCameraTween(time) || moving;
      if (this.mode === 'config') {
        moving = this.controls.update() || moving;
      }
      this.keepCameraOutside();
      this.renderer.render(this.scene, this.camera);
      this.stillFrameAfterRender();
      if (moving) this.requestRender();
    });
  }

  // ---------- supersampled still frame (GLB models with thin welts) ----------
  stillFrameWanted() {
    const g = this.activeLook;
    return !!(this.stillCanvas && g && g.stillFrameSamples && this.mode === 'config' && !this.isSmall && !this.disposed);
  }

  /** Any new frame invalidates the still frame; a new one is made after 250 ms of rest. */
  stillFrameAfterRender() {
    if (!this.stillCanvas) return;
    this.stillCanvas.style.visibility = 'hidden';
    clearTimeout(this.stillTimer);
    if (this.stillFrameWanted()) this.stillTimer = setTimeout(() => this.renderStillFrame(), 250);
  }

  setStillFrame(on) {
    if (on && !this.stillCanvas) {
      const c = document.createElement('canvas');
      c.setAttribute('aria-hidden', 'true');
      Object.assign(c.style, { position: 'absolute', left: '0', top: '0', width: '100%', height: '100%', pointerEvents: 'none', visibility: 'hidden' });
      this.container.appendChild(c);
      this.stillCanvas = c;
    } else if (!on && this.stillCanvas) {
      clearTimeout(this.stillTimer);
      this.stillCanvas.width = 0; // frees the pixels
      this.stillCanvas.remove();
      this.stillCanvas = null;
    }
  }

  renderStillFrame() {
    if (!this.stillFrameWanted() || this.renderScheduled || this.cameraTween || this.controls.autoRotate) {
      if (this.stillFrameWanted()) this.stillTimer = setTimeout(() => this.renderStillFrame(), 250);
      return;
    }
    const r = this.renderer, cam = this.camera;
    const W = r.domElement.width, H = r.domElement.height;
    if (this.stillCanvas.width !== W || this.stillCanvas.height !== H) {
      this.stillCanvas.width = W;
      this.stillCanvas.height = H;
    }
    const g = this.stillCanvas.getContext('2d');
    g.clearRect(0, 0, W, H);
    const n = this.activeLook.stillFrameSamples;
    for (let k = 0; k < n; k++) {
      cam.setViewOffset(W, H, halton(k + 1, 2) - 0.5, halton(k + 1, 3) - 0.5, W, H); // sub-pixel jitter
      cam.updateProjectionMatrix();
      r.render(this.scene, cam);
      g.globalAlpha = 1 / (k + 1);
      g.drawImage(r.domElement, 0, 0);
    }
    g.globalAlpha = 1;
    cam.clearViewOffset();
    cam.updateProjectionMatrix();
    r.render(this.scene, cam);
    this.stillCanvas.style.visibility = 'visible';
  }

  /** The camera may come close for detail views but never enters the sofa. */
  keepCameraOutside() {
    if (!this.layout || this.mode !== 'config') return;
    const m = 0.12;
    const b = this.layout.bounds;
    const box = new THREE.Box3(
      new THREE.Vector3(b.minX - m, -1, b.minZ - m),
      new THREE.Vector3(b.maxX + m, b.top + m, b.maxZ + m),
    );
    if (!box.containsPoint(this.camera.position)) return;
    const dir = this.camera.position.clone().sub(this.controls.target).normalize();
    // Exit point of the ray (target -> camera) from the box.
    let tExit = Infinity;
    for (const axis of ['x', 'y', 'z']) {
      const d = dir[axis];
      if (Math.abs(d) < 1e-6) continue;
      const bound = d > 0 ? box.max[axis] : box.min[axis];
      tExit = Math.min(tExit, (bound - this.controls.target[axis]) / d);
    }
    if (Number.isFinite(tExit)) this.camera.position.copy(this.controls.target).addScaledVector(dir, tExit + 0.01);
  }

  // ---------- materials ----------
  configureTexture(tex, repeatX, repeatY, rotation = 0) {
    tex.repeat.set(repeatX, repeatY);
    tex.rotation = rotation;
    tex.anisotropy = Math.min(8, this.maxAniso);
    tex.needsUpdate = true;
  }

  async fabricMaterial(fabric) {
    if (this.fabricMaterials.has(fabric)) return this.fabricMaterials.get(fabric);
    const look = FABRIC_LOOK[fabric];
    if (!look) throw new Error(`Unknown fabric: ${fabric}`);
    if (!this.fabricSets.has(fabric)) {
      this.fabricSets.set(fabric, loadFabricSet(fabric, this.textureSize).catch((err) => {
        this.fabricSets.delete(fabric);
        throw err;
      }));
    }
    const set = await this.fabricSets.get(fabric);
    if (this.fabricMaterials.has(fabric)) return this.fabricMaterials.get(fabric);
    const [tw, th] = set.tileM;
    for (const t of [set.detail, set.normal, set.rough]) if (t) this.configureTexture(t, 1 / tw, 1 / th);
    const mat = new THREE.MeshPhysicalMaterial({
      // Catalogue look: the weave contrast lowered to the approved 0.8 (calm at a distance, detail up close).
      map: softenedDetail(set.detail, DEFAULT_LOOK.detailContrast),
      normalMap: set.normal,
      normalScale: new THREE.Vector2(look.normalScale, look.normalScale),
      roughnessMap: set.rough,
      roughness: look.roughness,
      metalness: 0,
      sheen: look.sheen,
      sheenRoughness: look.sheenRoughness,
      sheenColor: new THREE.Color(0xffffff),
      // Velvet: a soft, directional specular streak along the pile (anisotropy).
      anisotropy: look.anisotropy ?? 0,
      anisotropyRotation: look.anisotropyRotation ?? 0,
      clearcoat: look.clearcoat ?? 0,
      clearcoatRoughness: look.clearcoatRoughness ?? 0,
      vertexColors: true, // soft occlusion and tonal variation where parts meet
    });
    mat.name = `fabric-${fabric}`;
    this.fabricMaterials.set(fabric, mat);
    return mat;
  }

  async legMaterial(finish) {
    if (this.legMaterials.has(finish)) return this.legMaterials.get(finish);
    let mat;
    if (finish === 'metal') {
      // Satin black powder-coated steel: dark base, soft clear highlights.
      mat = new THREE.MeshPhysicalMaterial({
        color: 0x121212, metalness: 0.35, roughness: 0.42, clearcoat: 0.6, clearcoatRoughness: 0.28,
      });
    } else if (finish === 'matte-black') {
      // Matte black powder coat (Forma Armchair): no clear lacquer shine.
      mat = new THREE.MeshPhysicalMaterial({
        color: 0x151515, metalness: 0.25, roughness: 0.6, clearcoat: 0.08, clearcoatRoughness: 0.7,
      });
    } else if (finish === 'light-metal') {
      // Light matte metal (furniture): pale warm grey, softly brushed.
      mat = new THREE.MeshPhysicalMaterial({ color: 0xb9b5ad, metalness: 0.8, roughness: 0.42 });
    } else if (finish === 'brass') {
      // Brass-tone finish on steel: a real metal (reflects the studio), brushed.
      mat = new THREE.MeshPhysicalMaterial({ color: 0xc9a05a, metalness: 1, roughness: 0.3 });
    } else if (finish === 'plinth') {
      // Recessed plinth: dark, matte, meant to disappear into its own shadow.
      mat = new THREE.MeshStandardMaterial({ color: 0x2a2725, roughness: 0.85, metalness: 0 });
    } else {
      const look = LEG_LOOK[finish];
      if (!look) throw new Error(`Unknown leg finish: ${finish}`);
      if (!this.woodSets.has(look.wood)) {
        this.woodSets.set(look.wood, loadWoodSet(look.wood, this.isSmall ? 512 : 1024).catch((err) => {
          this.woodSets.delete(look.wood);
          throw err;
        }));
      }
      const set = await this.woodSets.get(look.wood);
      if (this.legMaterials.has(finish)) return this.legMaterials.get(finish);
      const [tw, th] = set.tileM;
      // Grain must run along the leg (v = height).
      const rot = set.grainVertical ? 0 : Math.PI / 2;
      const color = set.color.clone();
      const normal = set.normal.clone();
      const rough = set.rough.clone();
      for (const t of [color, normal, rough]) this.configureTexture(t, 1 / tw, 1 / th, rot);
      mat = new THREE.MeshPhysicalMaterial({
        map: color, normalMap: normal, roughnessMap: rough,
        normalScale: new THREE.Vector2(look.normal, look.normal),
        color: look.tint, roughness: look.roughness, metalness: 0,
        clearcoat: look.coat, clearcoatRoughness: 0.5, // thin oil / lacquer finish
      });
    }
    mat.name = `legs-${finish}`;
    this.legMaterials.set(finish, mat);
    return mat;
  }

  /** Stone-look finish (procedural, finishes.js); pattern laid in metres. */
  async stoneMaterial(kind) {
    const key = `stone-${kind}`;
    if (this.legMaterials.has(key)) return this.legMaterials.get(key);
    if (!this.stoneSets) this.stoneSets = new Map();
    if (!this.stoneSets.has(kind)) {
      this.stoneSets.set(kind, loadStoneSet(kind, this.isSmall ? 512 : 1024).catch((err) => {
        this.stoneSets.delete(kind);
        throw err;
      }));
    }
    const set = await this.stoneSets.get(kind);
    if (this.legMaterials.has(key)) return this.legMaterials.get(key);
    const look = STONE_LOOK[kind];
    const [tw, th] = set.tileM;
    for (const t of [set.color, set.rough, set.normal]) this.configureTexture(t, 1 / tw, 1 / th);
    const mat = new THREE.MeshPhysicalMaterial({
      map: set.color, roughnessMap: set.rough, normalMap: set.normal,
      normalScale: new THREE.Vector2(look.normal, look.normal),
      roughness: look.roughness, metalness: 0, clearcoat: look.coat, clearcoatRoughness: look.coatRough,
    });
    mat.name = key;
    this.legMaterials.set(key, mat);
    return mat;
  }

  /** Matte lacquered door fronts. */
  paintMaterial(hex) {
    const key = `paint-${hex}`;
    if (!this.legMaterials.has(key)) {
      const mat = new THREE.MeshPhysicalMaterial({ color: new THREE.Color(hex), roughness: 0.58, metalness: 0, clearcoat: 0.12, clearcoatRoughness: 0.6 });
      mat.name = key;
      this.legMaterials.set(key, mat);
    }
    return this.legMaterials.get(key);
  }

  /** Material for a furniture role key: wood:oak, stone:marble, metal:light-metal, paint:#hex, fabric:linen. */
  async finishMaterial(key, config) {
    const [kind, value] = key.split(':');
    if (kind === 'wood') return this.legMaterial(value);
    if (kind === 'metal') return this.legMaterial(value);
    if (kind === 'stone') return this.stoneMaterial(value);
    if (kind === 'paint') return this.paintMaterial(value);
    if (kind === 'fabric') {
      const mat = await this.fabricMaterial(value);
      return mat;
    }
    throw new Error(`Unknown finish: ${key}`);
  }

  /** Tables, storage, chairs and poufs (furniture.js): all parts in the body group. */
  async applyFurniture(config, version) {
    const keys = furnitureMaterialKeys(config);
    const roles = Object.keys(keys).filter((r) => r !== 'topKind');
    const [, ...mats] = await Promise.all([this.loadEnvironment(), ...roles.map((r) => this.finishMaterial(keys[r], config))]);
    if (version !== this.applyVersion || this.disposed) return false;
    const M = { topKind: keys.topKind };
    roles.forEach((r, i) => { M[r] = mats[i]; });
    if (M.fabric) {
      const hex = config.opts.color.hex;
      M.fabric.color.set(hex).multiplyScalar(2);
      M.fabric.sheenColor.copy(new THREE.Color(hex)).lerp(new THREE.Color(0xffffff), config.opts.fabric.material === 'velvet' ? 0.35 : 0.1);
    }
    const layout = furnitureLayout(config);
    const prev = this.current;
    disposeObject(this.body);
    this.body.clear();
    disposeObject(this.legs);
    this.legs.clear();
    buildFurniture(this, layout, M);
    const geometryKey = `furniture|${config.product}|${config.widthCm}|${config.depthCm}|${config.heightCm}|${JSON.stringify(Object.fromEntries(Object.entries(config.opts).map(([g, o]) => [g, o.code])))}`;
    // Framing only when the shape changed (a finish change keeps everything).
    const shapeKey = `furniture|${config.product}|${config.widthCm}|${config.depthCm}|${config.heightCm}`;
    if (!prev || prev.shapeKey !== shapeKey) this.updateFraming(layout, !prev);
    else this.layout = layout;
    this.renderContactShadow();
    this.current = { ...config, geometryKey, legKey: geometryKey, shapeKey };
    const mats2 = new Set();
    this.body.traverse((o) => { if (o.isMesh) mats2.add(o.material.name); });
    this.container.dataset.applied = [
      `product=${config.product}`, `model=${config.model}`, 'family=furniture',
      `width=${config.widthCm}`, `depth=${config.depthCm}`, `height=${config.heightCm}`,
      `bodyMeshes=${this.countMeshes(this.body)}`, `materials=${[...mats2].sort().join(',')}`,
      `supports=${config.supports.count}`,
    ].join(';');
    this.requestRender();
    return true;
  }

  /**
   * Apply a full configuration. Safe to call rapidly: only the latest call is
   * applied; results of superseded calls (e.g. a slow texture) are discarded.
   */
  async apply(config) {
    const version = ++this.applyVersion;
    this.onBusy(true);
    try {
      if (config.family === 'furniture') {
        this.setGlbModel(null);
        return await this.applyFurniture(config, version);
      }
      const glb = this.useGlbModels ? glbModelFor(config.product, config) : null;
      const [, fabricMat, legMat, glbParts] = await Promise.all([
        this.loadEnvironment(),
        this.fabricMaterial(config.fabric),
        this.legMaterial(config.legFinish),
        glb ? this.loadGlb(glbUrl(glb, config)) : null,
      ]);
      if (version !== this.applyVersion || this.disposed) return false;

      const prev = this.current;
      const geometryKey = [config.model, config.style, config.chaiseSide, config.seats, config.widthCm,
        config.depthCm, config.backDepthCm, config.bodyHeightCm, config.legHeightCm].join('|');
      const legKey = `${geometryKey}|${config.legStyle}|${config.supports}`;
      const layout = layoutFor(config);

      // The detail map averages 0.5, so the colour is doubled: the average
      // rendered albedo equals the chosen swatch colour.
      fabricMat.color.set(config.colorHex).multiplyScalar(2);
      const sheen = new THREE.Color(config.colorHex);
      fabricMat.sheenColor.copy(sheen).lerp(new THREE.Color(0xffffff), config.fabric === 'velvet' ? 0.35 : 0.1);

      let shapeChanged = false;
      const bodyKey = glb ? `${geometryKey}|glb` : geometryKey;
      if (!prev || prev.bodyKey !== bodyKey) {
        if (glb) {
          // Approved GLB upholstery instead of the procedural body (frame and
          // supports below stay procedural, so every leg option still works).
          disposeObject(this.body);
          this.body.clear();
          this.body.add(this.glbBody(glb, glbParts, config, fabricMat));
        } else {
          this.rebuildBody(layout, fabricMat);
        }
        this.updateFraming(layout, !prev);
        shapeChanged = true;
      } else if (prev.fabric !== config.fabric) {
        const mat = glb ? this.glbFabric(glb, config.fabric, fabricMat) : fabricMat;
        this.body.traverse((o) => { if (o.isMesh) o.material = mat; });
      }
      if (glb) this.glbFabric(glb, config.fabric, fabricMat); // keeps colour / sheen in step
      this.setGlbModel(glb);
      if (!prev || prev.legKey !== legKey) {
        this.rebuildLegs(layout, config.legStyle, legMat, config.supports);
        shapeChanged = true;
      } else if (prev.legFinish !== config.legFinish) {
        this.legs.traverse((o) => { if (o.isMesh) o.material = legMat; });
      }
      if (shapeChanged) this.renderContactShadow();

      this.current = { ...config, geometryKey, legKey, bodyKey };
      this.markApplied(config, fabricMat);
      this.requestRender();
      return true;
    } finally {
      if (version === this.applyVersion) this.onBusy(false);
    }
  }

  // ---------- approved GLB models (glb-models.js) ----------
  loadGlb(url) {
    if (!this.glbData.has(url)) {
      this.glbData.set(url, fetch(url)
        .then((r) => { if (!r.ok) throw new Error(`model ${r.status}`); return r.arrayBuffer(); })
        .then((buf) => parseGLB(buf).parts)
        .catch((err) => { this.glbData.delete(url); throw err; }));
    }
    return this.glbData.get(url);
  }

  /** The model's approved fabric look: same textures and colour, softer detail map, lighter baked occlusion. */
  glbFabric(glb, kind, fabricMat) {
    let mat = this.glbFabrics.get(kind);
    if (!mat) {
      mat = fabricMat.clone();
      mat.name = `${fabricMat.name}+approved`;
      // the shared fabric already carries the catalogue contrast: only the difference is applied
      mat.map = softenedDetail(fabricMat.map, glb.look.detailContrast / DEFAULT_LOOK.detailContrast);
      const ao = { value: glb.look.aoStrength };
      mat.onBeforeCompile = (sh) => {
        sh.uniforms.aoStrength = ao;
        sh.fragmentShader = `uniform float aoStrength;\n${sh.fragmentShader.replace('#include <color_fragment>',
          '#if defined( USE_COLOR )\n  diffuseColor.rgb *= mix( vec3( 1.0 ), vColor.rgb, aoStrength );\n#endif')}`;
      };
      mat.customProgramCacheKey = () => 'forma-approved-look';
      this.glbFabrics.set(kind, mat);
    }
    mat.color.copy(fabricMat.color);
    mat.sheenColor.copy(fabricMat.sheenColor);
    return mat;
  }

  glbBody(glb, parts, config, fabricMat) {
    const [tw, th] = FABRIC_SOURCES[glb.exportFabric].tileM;
    const tileMatrix = new THREE.Matrix3().setUvTransform(0, 0, 1 / tw, 1 / th, 0, 0, 0);
    const geo = makeGeometry(parts[glb.part], tileMatrix, {
      mirror: !!glb.exportChaise && (config.chaiseSide || glb.exportChaise) !== glb.exportChaise,
      dy: config.legHeightCm / 100 - glb.exportLegHeightM,
    });
    const mesh = new THREE.Mesh(geo, this.glbFabric(glb, config.fabric, fabricMat));
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.userData.formaPart = 'glb-upholstery';
    return mesh;
  }

  /** Approved look, pixel ratio and still frame while a GLB model is shown; site defaults otherwise. */
  setGlbModel(glb) {
    if (glb === this.activeGlb && this.activeLook) return;
    this.activeGlb = glb;
    // A GLB model's own approved look, otherwise the catalogue look (same values since v12).
    const look = glb ? { ...glb.look, desktopPixelRatio: glb.desktopPixelRatio, stillFrameSamples: glb.stillFrameSamples } : DEFAULT_LOOK;
    this.activeLook = look;
    if (this.mode !== 'room') this.renderer.toneMappingExposure = look.exposure;
    this.scene.environmentIntensity = look.environment;
    this.keyLight.intensity = look.key;
    const ratio = look.desktopPixelRatio && !this.isSmall ? Math.max(this.basePixelRatio, look.desktopPixelRatio) : this.basePixelRatio;
    if (ratio !== this.renderer.getPixelRatio()) {
      this.renderer.setPixelRatio(ratio);
      this.resize();
    }
    this.setStillFrame(!!(look.stillFrameSamples && !this.isSmall));
  }

  markApplied(config, fabricMat) {
    // Read-only marker of what the scene shows (used by browser checks).
    const mats = (group) => {
      const set = new Set();
      group.traverse((o) => { if (o.isMesh) set.add(o.material.name); });
      return [...set].join(',');
    };
    const shown = fabricMat.color.clone().multiplyScalar(0.5);
    this.container.dataset.applied = [
      `product=${config.product}`, `model=${config.model}`, `style=${config.style}`, `chaise=${config.chaiseSide}`,
      `seats=${config.seats}`, `width=${config.widthCm}`, `bodyMeshes=${this.countMeshes(this.body)}`,
      `bodyMaterial=${mats(this.body)}`, `color=#${shown.getHexString(THREE.SRGBColorSpace)}`,
      `legStyle=${config.legStyle}`, `legMeshes=${this.countMeshes(this.legs)}`, `legMaterial=${mats(this.legs)}`,
      `body=${this.activeGlb ? 'glb' : 'procedural'}`,
    ].join(';');
  }

  countMeshes(group) {
    let n = 0;
    group.traverse((o) => { if (o.isMesh) n += 1; });
    return n;
  }

  addPart(parent, geometry, material, x, y, z) {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.set(x, y, z);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    parent.add(mesh);
    return mesh;
  }

  /** Upholstered body of the current model (see models.js). Old geometry is disposed. */
  rebuildBody(L, mat) {
    disposeObject(this.body);
    this.body.clear();
    buildBody(this, L, mat);
  }

  /** Supports: legs, sled frames or a recessed plinth; `count` from the catalogue. */
  rebuildLegs(L, style, mat, count) {
    disposeObject(this.legs);
    this.legs.clear();
    buildLegs(this, L, style, mat, count);
  }

  // ---------- camera ----------
  /** Real bounds of the sofa (floor to top of the pillows). */
  sofaBounds(L) {
    const b = L.bounds;
    return new THREE.Box3(new THREE.Vector3(b.minX, 0, b.minZ), new THREE.Vector3(b.maxX, b.top, b.maxZ));
  }

  /**
   * Smallest camera distance (along `dir`, looking at `target`) at which all
   * corners of the sofa fit inside the frame with a margin, for the current
   * aspect ratio. Bottom margin is larger: the view controls sit there.
   */
  fitDistance(L, dir, target) {
    const box = this.sofaBounds(L);
    const forward = dir.clone().negate();
    const right = new THREE.Vector3().crossVectors(forward, new THREE.Vector3(0, 1, 0)).normalize();
    const up = new THREE.Vector3().crossVectors(right, forward).normalize();
    const tanV = Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2));
    const tanH = tanV * this.camera.aspect;
    const side = 0.84; // keep ~8% free space left and right
    const top = 0.8;
    const bottom = 0.68;
    let need = 0;
    const p = new THREE.Vector3();
    for (const x of [box.min.x, box.max.x]) for (const y of [box.min.y, box.max.y]) for (const z of [box.min.z, box.max.z]) {
      p.set(x, y, z).sub(target);
      const along = p.dot(dir);
      const px = Math.abs(p.dot(right));
      const py = p.dot(up);
      need = Math.max(need, along + px / (tanH * side));
      need = Math.max(need, along + (py >= 0 ? py / (tanV * top) : -py / (tanV * bottom)));
    }
    return need;
  }

  /** Default view: slightly turned to show depth, low enough to see legs and the back. */
  homeView(L) {
    const azimuth = 0.56; // ~32 degrees to the right of straight-on
    const elevation = 0.2; // ~11.5 degrees above the target
    const dir = new THREE.Vector3(
      Math.sin(azimuth) * Math.cos(elevation),
      Math.sin(elevation),
      Math.cos(azimuth) * Math.cos(elevation),
    );
    const b = L.bounds;
    // Aim at the middle of the footprint (a corner sofa is not centred on z = 0).
    // (A tall model may set its own aim height: Forma Armchair.)
    const target = new THREE.Vector3((b.minX + b.maxX) / 2, L.viewTargetY ?? L.backTop * 0.45, (b.minZ + b.maxZ) / 2);
    let distance = this.fitDistance(L, dir, target);
    if (this.presenting && L.turntableFit) {
      // Presentation turntable: a model whose footprint diagonal is much
      // longer than its width (the corner sofa) must fit at every angle of
      // the rotation, not only at the start. Other models are unaffected.
      for (let k = 1; k < 24; k++) {
        const a = azimuth + (k * Math.PI) / 12;
        const d = new THREE.Vector3(Math.sin(a) * Math.cos(elevation), Math.sin(elevation), Math.cos(a) * Math.cos(elevation));
        distance = Math.max(distance, this.fitDistance(L, d, target));
      }
    }
    return { position: dir.multiplyScalar(distance).add(target), target, distance };
  }

  updateFraming(L, initial) {
    this.layout = L;
    if (this.studio) this.studio.fit(L.bounds);
    // The key light's shadow box follows the size of the model.
    const b = L.bounds;
    // (A tall shelving unit needs the shadow box to reach its top as well.)
    const f = Math.max(1, Math.max(b.maxX - b.minX, b.maxZ - b.minZ) / 2.3, b.top / 1.2);
    this.keyBase.bounds = { left: -1.5 * f, right: 1.5 * f, top: 1.3 * f, bottom: -1.0 * f };
    this.placeKeyLight();
    if (this.mode === 'room') return; // the room camera is set by the user
    const home = this.homeView(L);
    this.controls.maxDistance = Math.max(7, home.distance * 1.8);
    // Small pieces (armchair, ottoman) may come closer than a sofa.
    this.controls.minDistance = Math.min(1.2, home.distance * 0.45);
    if (initial || !this.userMoved) {
      this.camera.position.copy(home.position);
      this.controls.target.copy(home.target);
    } else {
      // Keep the user's angle and zoom; only step back as far as needed for
      // the new size to fit (e.g. 2-seat -> 3-seat).
      const offset = this.camera.position.clone().sub(this.controls.target);
      const dir = offset.clone().normalize();
      const need = this.fitDistance(L, dir, this.controls.target);
      if (offset.length() < need && offset.length() >= home.distance * 0.85) {
        this.camera.position.copy(this.controls.target).addScaledVector(dir, need);
      }
    }
    this.controls.update();
    this.keepCameraOutside();
  }

  stepCameraTween(time) {
    const tw = this.cameraTween;
    if (tw.start === null) tw.start = time;
    const t = Math.min(1, (time - tw.start) / tw.duration);
    const e = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
    this.camera.position.lerpVectors(tw.fromPos, tw.toPos, e);
    this.controls.target.lerpVectors(tw.fromTarget, tw.toTarget, e);
    if (t >= 1) { this.cameraTween = null; return false; }
    return true;
  }

  resetView() {
    if (!this.layout) return;
    this.userMoved = false;
    const home = this.homeView(this.layout);
    if (this.reducedMotion) {
      this.camera.position.copy(home.position);
      this.controls.target.copy(home.target);
      this.controls.update();
    } else {
      this.cameraTween = {
        start: null, duration: 650,
        fromPos: this.camera.position.clone(), toPos: home.position,
        fromTarget: this.controls.target.clone(), toTarget: home.target,
      };
    }
    this.requestRender();
  }

  /** Render one frame at a fixed size and return it as a data URL (dev tooling). */
  snapshot(width, height, { background = null, type = 'image/png', quality = 0.9 } = {}) {
    const prevSize = new THREE.Vector2();
    this.renderer.getSize(prevSize);
    const prevRatio = this.renderer.getPixelRatio();
    const prevBg = this.scene.background;
    this.renderer.setPixelRatio(1);
    this.renderer.setSize(width, height, false);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    if (background) this.scene.background = new THREE.Color(background);
    this.renderer.render(this.scene, this.camera);
    const url = this.renderer.domElement.toDataURL(type, quality);
    this.scene.background = prevBg;
    this.renderer.setPixelRatio(prevRatio);
    this.renderer.setSize(prevSize.x, prevSize.y, false);
    this.camera.aspect = prevSize.x / prevSize.y;
    this.camera.updateProjectionMatrix();
    this.requestRender();
    return url;
  }

  /** Exact camera placement (used by the ?view= test switch for comparable screenshots). */
  setView(position, target) {
    this.cameraTween = null;
    this.userMoved = true;
    this.camera.position.set(...position);
    this.controls.target.set(...target);
    this.controls.minDistance = Math.min(this.controls.minDistance, this.camera.position.distanceTo(this.controls.target));
    this.controls.update();
    this.requestRender();
  }

  // ---------- room mode ("view in my room") ----------
  /**
   * Move the same renderer into the room stage (over the photo) and switch to
   * a fixed "photo" camera. The configurator view is restored by exitRoom().
   */
  enterRoom(container) {
    if (this.mode === 'room') return;
    this.cameraTween = null;
    this.setAutoRotate(false);
    this.roomSaved = {
      container: this.container,
      camera: this.getCameraState(),
      fov: this.camera.fov,
      exposure: this.renderer.toneMappingExposure,
    };
    this.mode = 'room';
    if (this.studio) this.studio.group.visible = false; // the user's photo shows through
    this.controls.enabled = false;
    this.resizeObserver.unobserve(this.container);
    this.container = container;
    container.appendChild(this.renderer.domElement);
    this.resizeObserver.observe(container);
    this.renderer.domElement.style.touchAction = 'none';
    this.room = {
      x: 0, z: -4, yawDeg: -25, scale: 1,
      pitchDeg: 12, fovDeg: 50, height: 1.3, brightness: 1, shadow: 1,
    };
    this.applyRoom();
    this.resize();
  }

  exitRoom() {
    if (this.mode !== 'room') return;
    const s = this.roomSaved;
    this.mode = 'config';
    if (this.studio) this.studio.group.visible = true;
    this.resizeObserver.unobserve(this.container);
    this.container = s.container;
    this.container.appendChild(this.renderer.domElement);
    this.resizeObserver.observe(this.container);
    this.renderer.domElement.style.touchAction = 'pan-y';
    this.controls.enabled = true;
    this.placement.position.set(0, 0, 0);
    this.placement.rotation.set(0, 0, 0);
    this.placement.scale.set(1, 1, 1);
    this.placeKeyLight();
    this.setShadowStrength(1);
    this.renderer.toneMappingExposure = s.exposure;
    this.camera.fov = s.fov;
    this.camera.rotation.order = 'XYZ';
    this.resize();
    this.setCameraState(s.camera);
    this.roomSaved = null;
  }

  /** Update room parameters (any subset): x, z, yawDeg, scale, pitchDeg, fovDeg, brightness, shadow. */
  setRoom(params) {
    if (this.mode !== 'room') return;
    Object.assign(this.room, params);
    this.applyRoom();
  }

  getRoom() {
    return this.room ? { ...this.room } : null;
  }

  applyRoom() {
    const r = this.room;
    this.camera.fov = r.fovDeg;
    this.camera.position.set(0, r.height, 0);
    this.camera.rotation.set(-THREE.MathUtils.degToRad(r.pitchDeg), 0, 0, 'YXZ');
    this.camera.updateProjectionMatrix();
    this.camera.updateMatrixWorld(true); // raycasts (tap to place) need the new pose right away
    this.placement.position.set(r.x, 0, r.z);
    this.placement.rotation.set(0, THREE.MathUtils.degToRad(r.yawDeg), 0);
    this.placement.scale.setScalar(r.scale); // visual only: no effect on catalogue dimensions or price
    this.placeKeyLight();
    this.renderer.toneMappingExposure = r.brightness;
    this.setShadowStrength(r.shadow);
    this.requestRender();
  }

  /** The key light (and its shadow box) follows the sofa, keeping its direction. */
  placeKeyLight() {
    const key = this.keyLight;
    const s = this.placement.scale.x;
    key.position.copy(this.keyBase.position).multiplyScalar(s).add(this.placement.position);
    key.target.position.copy(this.placement.position);
    key.target.updateMatrixWorld();
    const b = this.keyBase.bounds;
    const f = this.mode === 'room' ? s * 1.3 : 1; // a little extra room for the turned sofa
    Object.assign(key.shadow.camera, { left: b.left * f, right: b.right * f, top: b.top * f, bottom: b.bottom * f, far: 7 * Math.max(1, s) });
    key.shadow.camera.updateProjectionMatrix();
  }

  setShadowStrength(k) {
    const base = this.mode === 'room' || !this.studio ? ROOM_SHADOW : STUDIO.shadow;
    this.shadowLayers.forEach((layer, i) => { layer.material.opacity = base[i] * k; });
  }

  /** Point on the floor (y = 0) under normalised screen coords, or null above the horizon. */
  roomFloorPoint(ndcX, ndcY) {
    this.camera.updateMatrixWorld(true);
    const ray = new THREE.Raycaster();
    ray.setFromCamera(new THREE.Vector2(ndcX, ndcY), this.camera);
    const hit = new THREE.Vector3();
    const ok = ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), 0), hit);
    if (!ok || hit.distanceTo(this.camera.position) > 40) return null;
    return hit;
  }

  roomHitsSofa(ndcX, ndcY) {
    this.camera.updateMatrixWorld(true);
    this.placement.updateMatrixWorld(true);
    const ray = new THREE.Raycaster();
    ray.setFromCamera(new THREE.Vector2(ndcX, ndcY), this.camera);
    return ray.intersectObject(this.sofa, true).length > 0;
  }

  // ---------- presentation helpers ----------
  /** Called on any manual camera interaction (drag, wheel, pinch, buttons). */
  onInteraction(fn) {
    this.interactionListeners.add(fn);
    return () => this.interactionListeners.delete(fn);
  }

  notifyInteraction() {
    for (const fn of this.interactionListeners) fn();
  }

  getCameraState() {
    return {
      position: this.camera.position.clone(),
      target: this.controls.target.clone(),
      userMoved: this.userMoved,
    };
  }

  setCameraState(s) {
    this.cameraTween = null;
    this.camera.position.copy(s.position);
    this.controls.target.copy(s.target);
    this.userMoved = s.userMoved;
    this.controls.update();
    this.requestRender();
  }

  /** Presentation mode on / off (see homeView: turntable framing). */
  setPresenting(on) {
    this.presenting = !!on;
  }

  /** Jump (no animation) to the default view of the current model. */
  showHome() {
    if (!this.layout) return;
    this.cameraTween = null;
    this.userMoved = false;
    const home = this.homeView(this.layout);
    // The framed distance must never be cut by the zoom limit.
    this.controls.maxDistance = Math.max(this.controls.maxDistance, home.distance * 1.2);
    this.camera.position.copy(home.position);
    this.controls.target.copy(home.target);
    this.controls.update();
    this.requestRender();
  }

  /**
   * Slow turntable rotation. It runs only while enabled (the on-demand loop
   * keeps going because controls.update() reports movement), so there is no
   * extra render loop; disabling it lets the loop go idle again.
   */
  setAutoRotate(on, speed = 0.7) {
    this.controls.autoRotate = !!on;
    this.controls.autoRotateSpeed = speed;
    if (on) this.cameraTween = null;
    this.requestRender();
  }

  orbit(deltaAzimuth) {
    this.userMoved = true;
    this.cameraTween = null;
    this.notifyInteraction();
    const offset = this.camera.position.clone().sub(this.controls.target);
    offset.applyAxisAngle(new THREE.Vector3(0, 1, 0), deltaAzimuth);
    this.camera.position.copy(this.controls.target).add(offset);
    this.controls.update();
    this.requestRender();
  }

  zoom(factor) {
    this.userMoved = true;
    this.cameraTween = null;
    this.notifyInteraction();
    const offset = this.camera.position.clone().sub(this.controls.target);
    const dist = THREE.MathUtils.clamp(offset.length() * factor, this.controls.minDistance, this.controls.maxDistance);
    offset.setLength(dist);
    this.camera.position.copy(this.controls.target).add(offset);
    this.controls.update();
    this.requestRender();
  }

  dispose() {
    this.disposed = true;
    this.setStillFrame(false);
    for (const mat of this.glbFabrics.values()) { if (mat.map) mat.map.dispose(); mat.dispose(); }
    this.resizeObserver.disconnect();
    this.controls.dispose();
    disposeObject(this.sofa);
    for (const mat of [...this.fabricMaterials.values(), ...this.legMaterials.values()]) {
      for (const key of ['map', 'normalMap', 'roughnessMap']) mat[key]?.dispose();
      mat.dispose();
    }
    for (const p of [...this.fabricSets.values(), ...this.woodSets.values(), ...(this.stoneSets ? this.stoneSets.values() : [])]) {
      p.then((set) => Object.values(set).forEach((t) => t?.isTexture && t.dispose())).catch(() => {});
    }
    for (const layer of this.shadowLayers) {
      layer.rt.dispose();
      layer.blurRT.dispose();
      layer.material.dispose();
    }
    this.shadowPlaneGeo.dispose();
    this.depthMaterial.dispose();
    this.hBlur.dispose();
    this.studio?.dispose();
    this.vBlur.dispose();
    this.envTexture?.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}
