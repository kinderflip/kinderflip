// Runs the scenes live: one clock per canvas, fed with what the pointer and keyboard are doing.

import * as core from "./lib/core/index.js";
import { createScenes } from "./scenes.js";

const STEP = 1 / 30;
const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;

const modules = new Map();
function load(id) {
  if (!modules.has(id))
    modules.set(id, import(`./lib/fx/${id}.js`).then((m) => ({ ...m, meta: { fps: 30, bg: "dark", loop: false, duration: 1, tags: [], options: {}, ...m.meta } })));
  return modules.get(id);
}

const { scenes } = await createScenes(core, load);

const views = [];

function goto(key) {
  const canvas = document.querySelector(`[data-scene="card-${key}"]`);
  canvas.scrollIntoView({ behavior: "smooth", block: "center" });
  select(canvas);
}
function select(canvas) {
  for (const v of views) if (v.canvas?.dataset.scene?.startsWith("card-")) v.selected = v.canvas === canvas;
}

/** Wire a canvas up to a painter. */
function view(canvas, { w, h, bg, T, rest = 0, live = false }, paint) {
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  const frame = core.createFrame(w, h);
  const image = new ImageData(w, h);
  const back = typeof bg === "function" ? bg(w, h) : bg;
  const v = { canvas, t: live ? 0 : rest, started: false, selected: false, visible: false, hover: false, focus: false };
  const ui = { inside: false, mx: -99, my: -99, on: false, selected: false, down: false, dx: 0, dy: 0, time: 0, clicks: [], keys: [], emit: (name, value) => name === "goto" && goto(value) };
  v.ui = ui;

  const at = (e) => {
    const r = canvas.getBoundingClientRect();
    return { x: ((e.clientX - r.left) * w) / r.width, y: ((e.clientY - r.top) * h) / r.height };
  };
  const move = (e) => {
    const p = at(e);
    if (ui.down) (ui.dx += p.x - ui.mx), (ui.dy += p.y - ui.my);
    ui.mx = p.x;
    ui.my = p.y;
  };
  canvas.addEventListener("pointerenter", (e) => { v.hover = true; move(e); });
  canvas.addEventListener("pointermove", move);
  canvas.addEventListener("pointerdown", (e) => { v.hover = true; move(e); ui.down = true; });
  canvas.addEventListener("pointerleave", () => { v.hover = false; ui.down = false; });
  canvas.addEventListener("pointerup", () => { ui.down = false; });
  canvas.addEventListener("pointercancel", () => { v.hover = false; ui.down = false; });
  canvas.addEventListener("click", (e) => {
    ui.clicks.push(at(e));
    if (canvas.dataset.scene?.startsWith("card-")) select(canvas);
  });
  canvas.addEventListener("focus", () => { v.focus = canvas.matches(":focus-visible"); });
  canvas.addEventListener("blur", () => { v.focus = false; });
  canvas.addEventListener("keydown", (e) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      ui.clicks.push({ x: ui.inside ? ui.mx : w / 2, y: ui.inside ? ui.my : h / 2 });
      if (canvas.dataset.scene?.startsWith("card-")) select(canvas);
    }
  });

  v.tick = (dt, time) => {
    ui.inside = v.hover;
    ui.selected = v.selected;
    ui.on = v.hover || v.focus || v.selected;
    ui.time = time;
    // cards rest until pointed at; when let go they finish their loop first
    let run = dt;
    if (!live && !ui.on) {
      const left = (rest - v.t + T) % T;
      if (left < dt * 1.5) (v.t = rest), (run = 0);
    }
    if (calm && !ui.on) run = 0;
    if (run && v.started) v.t = (v.t + run) % T;
    core.clearFrame(frame);
    paint(frame, v.t, v.started ? run : 0, ui);
    v.started = true;
    core.composite(frame, image.data, back);
    ctx.putImageData(image, 0, 0);
    ui.clicks.length = 0;
    ui.keys.length = 0;
    ui.dx = ui.dy = 0;
  };
  views.push(v);
  watcher.observe(canvas);
  return v;
}

const watcher = new IntersectionObserver((entries) => {
  for (const e of entries) {
    const v = views.find((x) => x.canvas === e.target);
    if (v) v.visible = e.isIntersecting;
  }
}, { rootMargin: "80px" });

await Promise.all(
  [...document.querySelectorAll("canvas[data-scene]")].map(async (canvas) => {
    const s = scenes[canvas.dataset.scene];
    view(canvas, { ...s, h: s.liveH ?? s.h }, await s.make());
  }),
);

// typing anywhere types on the banner's screen
addEventListener("keydown", (e) => {
  if (e.ctrlKey || e.metaKey || e.altKey || e.target.closest("a")) return;
  const hero = views.find((v) => v.canvas?.dataset.scene === "hero");
  if (!hero?.visible) return;
  if (e.key === " " && e.target === document.body) e.preventDefault();
  if (!e.target.closest("canvas") || (e.key !== "Enter" && e.key !== " ")) hero.ui.keys.push(e.key);
});

// a trail of sparks behind the pointer
const trail = document.getElementById("trail");
if (!calm) {
  const SCALE = 3;
  const ctx = trail.getContext("2d");
  const COLORS = ["#ffd45a", "#ff8a45", "#ff4d5a", "#a97bff", "#59a8ff", "#2fd5b0"];
  let sparks = [], n = 0;
  const fit = () => {
    trail.width = Math.ceil(innerWidth / SCALE);
    trail.height = Math.ceil(innerHeight / SCALE);
  };
  fit();
  addEventListener("resize", fit);
  addEventListener("pointermove", (e) => {
    sparks.push({ x: e.clientX / SCALE, y: e.clientY / SCALE, vx: (Math.random() - 0.5) * 20, vy: Math.random() * 14, age: 0, c: COLORS[(n++ >> 3) % COLORS.length] });
    if (sparks.length > 60) sparks.shift();
  });
  views.push({
    visible: true,
    tick(dt) {
      ctx.clearRect(0, 0, trail.width, trail.height);
      for (const s of sparks) {
        s.age += dt;
        s.x += s.vx * dt;
        s.y += s.vy * dt;
        ctx.globalAlpha = Math.max(0, 1 - s.age / 0.5);
        ctx.fillStyle = s.c;
        ctx.fillRect(Math.round(s.x), Math.round(s.y) + 3, 1, 1);
      }
      sparks = sparks.filter((s) => s.age < 0.5);
    },
  });
}

let before = performance.now(), owed = 0, time = 0;
requestAnimationFrame(function loop(now) {
  owed = Math.min(owed + (now - before) / 1000, STEP * 3);
  before = now;
  for (; owed >= STEP; owed -= STEP) {
    time += STEP;
    for (const v of views) if (v.visible) v.tick(STEP, time);
  }
  requestAnimationFrame(loop);
});
