// Hero scene: the voice room's orb, "speaking" in syllable-like bursts, with the app's coloured
// cards (a correction, a drill, a news prompt...) floating around it. Mouse or touch tilts the
// camera. Renders one still frame under prefers-reduced-motion and stops when off screen.
import {
  WebGLRenderer, Scene, PerspectiveCamera, IcosahedronGeometry, ShaderMaterial, Mesh, Color,
  PlaneGeometry, MeshBasicMaterial, CanvasTexture, SRGBColorSpace, Group, Vector2, MathUtils,
} from "three";

const host = document.getElementById("stage");
const still = matchMedia("(prefers-reduced-motion: reduce)").matches;

const CARDS = [
  { bg: "#bdedea", label: "Tú dijiste", text: "I work here since 2021", pos: [-2.0, 1.55, 0.3], rot: -0.12 },
  { bg: "#f47b6b", label: "Mejor así", text: "I've worked here since 2021", pos: [-2.35, 0.05, 0.6], rot: 0.07 },
  { bg: "#ffffff", label: "Historia", text: "4 · 3 · 2 minutos", pos: [-1.5, -1.5, 0.4], rot: 0.1 },
  { bg: "#f7c84b", label: "Estructura", text: "for vs since", pos: [2.0, 1.6, 0.2], rot: 0.12 },
  { bg: "#706dff", label: "Noticia del día", text: "What do you think about it?", pos: [2.35, 0.05, 0.5], rot: -0.08, ink: "#fff" },
  { bg: "#bdedea", label: "Situación de trabajo", text: "Explain the outage to your manager", pos: [1.6, -1.5, 0.3], rot: -0.05 },
];

function cardTexture({ bg, label, text, ink = "#1c1c1c" }) {
  const W = 1024, H = 420, r = 72;
  const c = document.createElement("canvas");
  c.width = W; c.height = H;
  const g = c.getContext("2d");
  g.fillStyle = bg;
  g.beginPath(); g.roundRect(0, 0, W, H, r); g.fill();
  g.fillStyle = ink;
  g.globalAlpha = 0.7;
  g.font = '600 40px "JetBrains Mono", ui-monospace, monospace';
  g.fillText(label.toUpperCase(), 64, 100);
  g.globalAlpha = 1;
  let size = 120;
  g.font = `800 ${size}px "Barlow Condensed", "Arial Narrow", sans-serif`;
  const words = text.toUpperCase().split(" ");
  const lines = [];
  const fit = () => {
    lines.length = 0;
    let line = "";
    for (const w of words) {
      const t = line ? line + " " + w : w;
      if (g.measureText(t).width > W - 128 && line) { lines.push(line); line = w; } else line = t;
    }
    lines.push(line);
  };
  fit();
  while (lines.length > 2 && size > 70) { size -= 8; g.font = `800 ${size}px "Barlow Condensed", "Arial Narrow", sans-serif`; fit(); }
  const top = lines.length > 1 ? 210 : 270;
  lines.forEach((l, i) => g.fillText(l, 64, top + i * size * 0.95));
  // round arrow button, bottom right
  g.fillStyle = ink === "#fff" ? "#fff" : "#1c1c1c";
  g.beginPath(); g.arc(W - 96, H - 96, 44, 0, Math.PI * 2); g.fill();
  g.strokeStyle = bg; g.lineWidth = 9; g.lineCap = "round";
  g.beginPath(); g.moveTo(W - 116, H - 96); g.lineTo(W - 76, H - 96); g.moveTo(W - 92, H - 112); g.lineTo(W - 76, H - 96); g.lineTo(W - 92, H - 80); g.stroke();
  const t = new CanvasTexture(c);
  t.colorSpace = SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

const orbVertex = /* glsl */ `
  uniform float uTime; uniform float uLevel;
  varying vec3 vN; varying vec3 vView; varying float vD;
  // 3D value noise, cheap and smooth enough for a blob
  float h(vec3 p){ return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453); }
  float n(vec3 p){
    vec3 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f);
    return mix(mix(mix(h(i), h(i+vec3(1,0,0)), f.x), mix(h(i+vec3(0,1,0)), h(i+vec3(1,1,0)), f.x), f.y),
               mix(mix(h(i+vec3(0,0,1)), h(i+vec3(1,0,1)), f.x), mix(h(i+vec3(0,1,1)), h(i+vec3(1,1,1)), f.x), f.y), f.z);
  }
  void main(){
    vec3 p = position;
    float d = n(p * 1.6 + uTime * 0.35) * 0.55 + n(p * 3.4 - uTime * 0.6) * 0.3;
    d = d * (0.12 + uLevel * 0.32);
    vD = d;
    vec3 q = p + normal * d;
    vec4 mv = modelViewMatrix * vec4(q, 1.0);
    vN = normalize(normalMatrix * normal);
    vView = normalize(-mv.xyz);
    gl_Position = projectionMatrix * mv;
  }`;
const orbFragment = /* glsl */ `
  uniform vec3 uA; uniform vec3 uB; uniform vec3 uRim; uniform float uLevel;
  varying vec3 vN; varying vec3 vView; varying float vD;
  void main(){
    float fr = pow(1.0 - max(dot(vN, vView), 0.0), 2.4);
    float up = smoothstep(-0.6, 0.9, vN.y + vD * 1.5);
    vec3 c = mix(uA * 0.7, uB, up * 0.85);
    float spec = pow(max(dot(vN, normalize(vec3(-0.4, 0.8, 0.6))), 0.0), 18.0);
    c += spec * 0.35;
    c = mix(c, uRim, fr * (0.55 + uLevel * 0.35));
    gl_FragColor = vec4(c, 1.0);
  }`;

function start() {
  let renderer;
  try {
    renderer = new WebGLRenderer({ antialias: true, alpha: true, powerPreference: "low-power" });
  } catch {
    host.classList.add("no-gl");
    return;
  }
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  host.appendChild(renderer.domElement);

  const scene = new Scene();
  const camera = new PerspectiveCamera(38, 1, 0.1, 50);
  camera.position.set(0, 0, 8.4);

  const orbMat = new ShaderMaterial({
    vertexShader: orbVertex,
    fragmentShader: orbFragment,
    uniforms: {
      uTime: { value: 0 }, uLevel: { value: 0 },
      uA: { value: new Color("#706dff") }, uB: { value: new Color("#bdedea") }, uRim: { value: new Color("#f47b6b") },
    },
  });
  const orb = new Mesh(new IcosahedronGeometry(1.15, 40), orbMat);
  scene.add(orb);

  const world = new Group();
  scene.add(world);
  world.add(orb);
  scene.remove(orb);
  const deck = new Group();
  world.add(deck);
  const plane = new PlaneGeometry(1.95, 0.8);
  const cards = CARDS.map((d, i) => {
    // Cards always draw over the orb, so a card passing through it never shreds its text.
    const m = new Mesh(plane, new MeshBasicMaterial({ map: cardTexture(d), transparent: true, depthTest: false, depthWrite: false }));
    m.renderOrder = 1 + i;
    m.position.set(...d.pos);
    m.rotation.z = d.rot;
    m.rotation.y = -d.pos[0] * 0.06;
    m.userData = { base: [...d.pos], src: d.pos, phase: i * 1.7 };
    deck.add(m);
    return m;
  });

  const pointer = new Vector2();
  const look = new Vector2();
  addEventListener("pointermove", (e) => {
    pointer.set(e.clientX / innerWidth - 0.5, e.clientY / innerHeight - 0.5);
  }, { passive: true });

  let narrow = false, baseZ = 10;
  function resize() {
    const w = host.clientWidth, h = host.clientHeight;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    const a = w / h;
    narrow = a < 1.2;
    const tan = Math.tan(MathUtils.degToRad(camera.fov / 2));
    if (narrow) {
      // Phone / portrait: everything centred, cards pulled in over the orb's edges.
      world.position.set(0, 0, 0);
      world.scale.setScalar(1);
      for (const c of cards) { const [x, y, z] = c.userData.src; c.userData.base = [x * 0.6, y * 1.12, z]; }
      camera.position.z = Math.max(7, 2.95 / (a * tan));
    } else {
      // Wide: the scene sits on the right half, leaving the left for the title.
      for (const c of cards) c.userData.base = [...c.userData.src];
      world.scale.setScalar(0.85);
      camera.position.z = 10;
      const halfW = tan * 10 * a;
      world.position.set(halfW - 0.85 * 4.1, 0, 0);
    }
    baseZ = camera.position.z;
    camera.updateProjectionMatrix();
  }
  const ro = new ResizeObserver(resize);
  ro.observe(host);
  resize();

  // A talking envelope: bursts of "syllables" with short pauses, like the partner speaking.
  const level = (t) => {
    const phrase = Math.max(0, Math.sin(t * 0.55)) ** 0.6;
    const syll = 0.5 + 0.5 * Math.sin(t * 9.3) * Math.sin(t * 3.7 + 1.3);
    return phrase * (0.35 + 0.65 * syll);
  };

  let visible = true;
  new IntersectionObserver(([e]) => { visible = e.isIntersecting; if (visible && !still) loop(); }).observe(host);

  let lvl = 0, raf = 0;
  const t0 = performance.now();
  function frame(now) {
    const t = still ? 2.2 : (now - t0) / 1000;
    lvl = MathUtils.lerp(lvl, level(t), 0.18);
    orbMat.uniforms.uTime.value = t;
    orbMat.uniforms.uLevel.value = lvl;
    orb.rotation.y = t * 0.12;
    orb.scale.setScalar(1 + lvl * 0.05);
    for (const c of cards) {
      const { base, phase } = c.userData;
      c.position.y = base[1] + Math.sin(t * 0.8 + phase) * 0.08;
      c.position.x = base[0] + Math.cos(t * 0.5 + phase) * 0.05;
    }
    look.lerp(pointer, 0.06);
    deck.rotation.y = look.x * 0.35;
    deck.rotation.x = look.y * 0.2;
    camera.position.x = look.x * 0.6;
    camera.position.y = -look.y * 0.4;
    camera.position.z = baseZ;
    camera.lookAt(0, 0, 0);
    renderer.render(scene, camera);
  }
  function loop(now = performance.now()) {
    cancelAnimationFrame(raf);
    if (!visible) return;
    frame(now);
    raf = requestAnimationFrame(loop);
  }
  host.classList.add("ready");
  if (still) frame(performance.now()); else loop();
}

// Card text uses the page fonts: wait for them so the canvases don't draw with fallbacks.
Promise.all([
  document.fonts.load('800 120px "Barlow Condensed"'),
  document.fonts.load('600 40px "JetBrains Mono"'),
]).catch(() => {}).finally(start);
