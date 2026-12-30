import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";

export type Particle = {
  crc: number; version: number; text: string; editable: boolean;
  colors: { field: string; rgb: number[] }[];
  emitters: string[]; renderers: string[]; children: string[];
  speed: number | null; radius: number | null; lifetime: number | null;
  count: number | null; rate: number | null; rotation: number | null; spread: number | null;
};

const clamp = THREE.MathUtils.clamp;

// A deterministic preview of the decoded emission parameters, independent of
// the game clock. Resetting time produces the same burst and camera framing.
export function makeScene(host: HTMLElement, effect: Particle) {
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(43, 1, .05, 100);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enablePan = false;
  controls.minDistance = 1.8;
  controls.maxDistance = 32;
  camera.position.set(4, 3.2, 7);
  controls.update();
  controls.saveState();
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.75));
  host.appendChild(renderer.domElement);
  const grid = new THREE.GridHelper(16, 32, 0x536178, 0x353c49);
  grid.position.y = -1.55;
  grid.material.transparent = true;
  grid.material.opacity = .42;
  scene.add(grid);

  const instant = effect.emitters.some((s) => /Instant/i.test(s));
  const trail = effect.renderers.some((s) => /Trail|Rope|Beam/i.test(s));
  const duration = clamp(effect.lifetime ?? 1.8, .15, 8);
  const rate = clamp(effect.rate ?? 95, 1, 1500);
  const count = clamp(Math.ceil(instant ? effect.count || 90 : rate * duration), 1, 2600);
  const steps = trail ? 14 : 1;
  const speed = clamp((effect.speed ?? 105) / 100, -4, 4);
  const radius = clamp(Math.sqrt(Math.max(0, effect.radius ?? 12)) * .042, .04, 1.05);
  const spin = THREE.MathUtils.degToRad(clamp(effect.rotation ?? 32, -540, 540));
  const spread = clamp((effect.spread ?? 45) / 100, .02, 2.8);
  const ring = /CreateWithinSphere|RingWave|PositionAlongRing|RenderRopes|RingRadius/i.test(effect.text);
  const geometry = new THREE.BufferGeometry();
  const positions = new THREE.BufferAttribute(new Float32Array(count * steps * 3), 3).setUsage(THREE.DynamicDrawUsage);
  const shades = new THREE.BufferAttribute(new Float32Array(count * steps * 3), 3).setUsage(THREE.DynamicDrawUsage);
  const sizes = new THREE.BufferAttribute(new Float32Array(count * steps), 1).setUsage(THREE.DynamicDrawUsage);
  geometry.setAttribute("position", positions);
  geometry.setAttribute("shade", shades);
  geometry.setAttribute("size", sizes);
  const material = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    uniforms: { scale: { value: 1 } },
    vertexShader: GLSL1,
    fragmentShader: GLSL2,
  });
  const points = new THREE.Points(geometry, material);
  points.frustumCulled = false;
  scene.add(points);

  let running = false, paused = false, elapsed = 0, last = 0, frame = 0;
  let palette = [new THREE.Color(0xe4eeff)];
  const mixed = new THREE.Color();
  const seeds = Array.from({ length: count }, (_, i) => ({
    phase: instant ? 0 : i / count, angle: i * 2.39996323,
    lift: Math.sin(i * 35.19), drift: .55 + .45 * Math.sin(i * 17.1),
  }));

  function draw() {
    if (!running) return;
    seeds.forEach(({ phase, angle, lift, drift }, i) => {
      const age = (elapsed / duration - phase) % 1;
      for (let j = 0; j < steps; j++) {
        const index = i * steps + j;
        const t = age - j * .009;
        if (t < 0) { sizes.setX(index, 0); continue; }
        const time = t * duration;
        const theta = angle + spin * time + drift * t;
        const distance = spread * drift + speed * time * (.2 + .75 * drift);
        const y = ring ? lift * (.07 + .32 * t) : (t - .32) * 2.2 + lift * time * .75;
        positions.setXYZ(index, Math.cos(theta) * distance, y, Math.sin(theta) * distance);
        const tail = 1 - j / steps;
        const fade = Math.min(1, (1 - t) * 3) * tail;
        sizes.setX(index, radius * (1 + drift) * fade);
        const first = i % palette.length;
        mixed.copy(palette[first]).lerp(palette[(first + 1) % palette.length], t).multiplyScalar(fade);
        shades.setXYZ(index, mixed.r, mixed.g, mixed.b);
      }
    });
    positions.needsUpdate = shades.needsUpdate = sizes.needsUpdate = true;
    renderer.render(scene, camera);
  }

  function tick(now: number) {
    if (!running || paused || document.hidden) return;
    if (last) elapsed += Math.min((now - last) / 1000, .08);
    last = now;
    draw();
    frame = requestAnimationFrame(tick);
  }
  function schedule() {
    cancelAnimationFrame(frame);
    last = 0;
    if (running && !document.hidden) {
      if (paused) draw();
      else frame = requestAnimationFrame(tick);
    }
  }
  function resize() {
    const { clientWidth: w, clientHeight: h } = host;
    if (!w || !h) return;
    renderer.setSize(w, h);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    material.uniforms.scale.value = h * renderer.getPixelRatio() * 1.4;
    if (running) draw();
  }
  const observer = new ResizeObserver(resize);
  observer.observe(host);
  resize();
  controls.addEventListener("change", draw);
  document.addEventListener("visibilitychange", schedule);
  return {
    update(active: boolean, stopped: boolean, colors: string[]) {
      running = active;
      paused = stopped;
      if (colors.length) palette = colors.map((hex) => new THREE.Color(hex));
      schedule();
    },
    restart() { elapsed = 0; schedule(); },
    reset() { controls.reset(); },
    dispose() {
      cancelAnimationFrame(frame);
      document.removeEventListener("visibilitychange", schedule);
      observer.disconnect();
      controls.dispose();
      geometry.dispose();
      material.dispose();
      grid.dispose();
      renderer.dispose();
      renderer.domElement.remove();
    },
  };
}

const GLSL1 = `
  attribute float size;
  attribute vec3 shade;
  uniform float scale;
  varying vec3 tint;
  void main() {
    vec4 p = modelViewMatrix * vec4(position,1.);
    gl_Position = projectionMatrix * p;
    gl_PointSize = min(180., size * scale / max(.05,-p.z));
    tint = size > 0. ? shade : vec3(0.);
  }`;
const GLSL2 = `
  varying vec3 tint;
  void main() {
    vec2 uv = gl_PointCoord * 2. - 1.;
    float d = dot(uv, uv);
    if (d >= 1.) discard;
    float glow = (exp(-5. * d) + .62 * exp(-48. * d)) * (1. - d);
    gl_FragColor = vec4(tint, glow);
    #include <colorspace_fragment>
  }`;
