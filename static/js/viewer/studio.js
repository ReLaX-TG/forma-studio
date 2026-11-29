// "Warm studio" surroundings of the 3D viewer (29.11.2026).
// Light and texture-free: a direction-only sky (always behind everything, so
// no scene edge can ever show, at any angle or zoom) and one large floor plane
// whose colour fades from a light warm grey-beige under the product to the
// darker warm taupe of the sky at the horizon - no hard horizon line.
// Both are unlit (they do not change the product lighting, which stays the
// neutral HDRI + key/fill/rim of the viewer) and not tone-mapped, so the
// colours below are exactly what is shown (up to a tiny dither against banding).
import * as THREE from 'three';

export const STUDIO = {
  skyTop: '#4f4540',      // darker at the top of the view
  skyMid: '#6c6159',
  horizon: '#8d8277',     // where floor and sky meet: identical colour on both
  floorFar: '#8d8277',
  floorNear: '#c9c0b4',   // light warm grey-beige under the product
  // light pool on the floor, in units of the product's footprint radius
  poolInner: 1.15,        // fully light up to here (+ poolPad metres)
  poolPad: 0.35,
  fadeMetres: 4.2,        // ... then a long, smooth fade to floorFar
  towardCamera: 0.65,     // 0 = round pool, 1 = endless towards the viewer
  shadow: [0.36, 0.55],   // contact shadow (soft / tight layer) in the studio; was 0.5 / 0.8
};

const DITHER = /* glsl */`
  float ditherNoise(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453) - 0.5; }
`;

function color(hex) { return new THREE.Color(hex); } // sRGB hex -> linear working colour

export function createStudio(look = STUDIO) {
  const group = new THREE.Group();
  group.name = 'studio';

  // ---- sky: direction-only gradient, drawn first and at the far plane ----
  const skyMat = new THREE.ShaderMaterial({
    uniforms: {
      top: { value: color(look.skyTop) },
      mid: { value: color(look.skyMid) },
      horizon: { value: color(look.horizon) },
    },
    vertexShader: /* glsl */`
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        vec4 p = projectionMatrix * vec4(mat3(viewMatrix) * position, 1.0);
        gl_Position = p.xyww; // depth = far plane: behind every object
      }`,
    fragmentShader: /* glsl */`
      uniform vec3 top; uniform vec3 mid; uniform vec3 horizon;
      varying vec3 vDir;
      ${DITHER}
      void main() {
        float h = normalize(vDir).y;
        vec3 c = mix(horizon, mid, smoothstep(0.0, 0.12, h));
        c = mix(c, top, smoothstep(0.08, 0.55, h));
        c += ditherNoise(gl_FragCoord.xy) / 255.0;
        gl_FragColor = vec4(c, 1.0);
        #include <colorspace_fragment>
      }`,
    side: THREE.BackSide,
    depthWrite: false,
    depthTest: false,
    toneMapped: false,
    fog: false,
  });
  const sky = new THREE.Mesh(new THREE.SphereGeometry(1, 48, 24), skyMat);
  sky.frustumCulled = false;
  sky.renderOrder = -1000;

  // ---- floor: one plane, colour by distance from the product ----
  const floorMat = new THREE.ShaderMaterial({
    uniforms: {
      near: { value: color(look.floorNear) },
      far: { value: color(look.floorFar) },
      center: { value: new THREE.Vector2(0, 0) },
      r0: { value: 2 },
      r1: { value: 6 },
      camXZ: { value: new THREE.Vector2(0, 5) },
      toward: { value: look.towardCamera },
    },
    vertexShader: /* glsl */`
      varying vec2 vXZ;
      void main() {
        vec4 w = modelMatrix * vec4(position, 1.0);
        vXZ = w.xz;
        gl_Position = projectionMatrix * viewMatrix * w;
      }`,
    fragmentShader: /* glsl */`
      uniform vec3 near; uniform vec3 far; uniform vec2 center; uniform float r0; uniform float r1;
      uniform vec2 camXZ; uniform float toward;
      varying vec2 vXZ;
      ${DITHER}
      void main() {
        // The light comes from the front: the pool reaches further towards the
        // viewer, so the floor in front of the product stays light at any angle.
        vec2 off = vXZ - center;
        vec2 toCam = camXZ - center;
        float front = length(toCam) > 1e-4 && length(off) > 1e-4 ? max(0.0, dot(normalize(off), normalize(toCam))) : 0.0;
        float d = length(off) * (1.0 - toward * front);
        float t = smoothstep(r0, r1, d);
        vec3 c = mix(near, far, t * t * (3.0 - 2.0 * t)); // extra-soft S-curve
        c += ditherNoise(gl_FragCoord.xy) / 255.0;
        gl_FragColor = vec4(c, 1.0);
        #include <colorspace_fragment>
      }`,
    toneMapped: false,
    fog: false,
  });
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(400, 400).rotateX(-Math.PI / 2), floorMat);
  floor.position.y = -0.0006; // just under the contact-shadow planes (y >= 0.001)
  floor.renderOrder = -900;
  floor.receiveShadow = false; // no second (key-light) shadow on the floor
  floor.castShadow = false;
  floor.frustumCulled = false;
  floor.onBeforeRender = (renderer, scene, camera) => {
    floorMat.uniforms.camXZ.value.set(camera.position.x, camera.position.z);
  };

  group.add(sky, floor);

  /** Fit the light pool to the product (layout bounds, metres). */
  function fit(bounds) {
    const cx = (bounds.minX + bounds.maxX) / 2;
    const cz = (bounds.minZ + bounds.maxZ) / 2;
    const radius = Math.hypot(bounds.maxX - bounds.minX, bounds.maxZ - bounds.minZ) / 2;
    floorMat.uniforms.center.value.set(cx, cz);
    floorMat.uniforms.r0.value = radius * look.poolInner + look.poolPad;
    floorMat.uniforms.r1.value = floorMat.uniforms.r0.value + look.fadeMetres + radius * 0.6;
    floor.position.x = cx;
    floor.position.z = cz;
  }

  function dispose() {
    sky.geometry.dispose();
    skyMat.dispose();
    floor.geometry.dispose();
    floorMat.dispose();
  }

  return { group, sky, floor, fit, dispose, look };
}
