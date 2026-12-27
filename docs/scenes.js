// Every scene on the profile, once. tools/build.mjs films them into the README's GIFs (no `ui`), and
// main.js plays them live on the page, passing `ui` so they answer to the mouse and keyboard.
//
// ui: { inside, mx, my (scene pixels), on (hovered or selected), selected, down, dx, dy, time,
//       clicks: [{ x, y }], keys: ["a", "Enter"...], emit(name, value) }

export async function createScenes(core, load) {
  const { createFrame, createFx, createAct, painterFor, sparkle, hex, mix, rand, textWidth, FONTS, PAL } = core;
  const TAU = Math.PI * 2;

  // the small font's "#" reads as an H, so give it a wider one here
  FONTS.mini.glyphs["#"] = { w: 5, rows: [".#.#.", "#####", ".#.#.", "#####", ".#.#."].map((r) => [...r].map((c) => c === "#")) };

  // ---- shared look: near-black, thin borders, warm accents
  const INK = hex("#0f1014"), LINE = hex("#2c2e38"), WHITE = hex("#f2f3f5"), MUTED = hex("#8b8f9e");
  const RED = hex("#ff4d5a"), ORANGE = hex("#ff8a45"), GOLD = hex("#ffd45a"), TEAL = hex("#2fd5b0"), BLUE = hex("#59a8ff"), VIOLET = hex("#a97bff");
  const DARK = hex("#08080c");

  // ---- helpers
  const P = (frame, x = 0, y = 0, flip = false) => painterFor(frame).place(x, y, flip);
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const within = (ui, x, y, w, h) => !!ui?.inside && ui.mx >= x && ui.mx < x + w && ui.my >= y && ui.my < y + h;
  const clicked = (ui, x, y, w, h) => ui?.clicks.some((c) => c.x >= x && c.x < x + w && c.y >= y && c.y < y + h);

  /** A looping effect, time-stretched so a whole number of its loops fits in T seconds. */
  function looper(mod, T, o) {
    const D = mod.meta.duration, k = Math.max(1, Math.round(T / D)), rate = (k * D) / T;
    const inst = createFx(mod, o);
    for (let t = 0; t < D - 1e-9; t += 1 / 60) inst.update(Math.min(1 / 60, D - t)); // warm up one period
    return { at: inst.options, step: (dt) => inst.update(dt * rate), draw: (f, layer) => inst.draw(f, layer) };
  }

  /** One-shot effects thrown in by a click: keep a few, drop the finished ones. */
  function casts(max = 4) {
    let live = [];
    return {
      add(mod, o) {
        live.push(createFx(mod, o));
        if (live.length > max) live.shift();
      },
      step(dt) {
        for (const e of live) e.update(dt);
        live = live.filter((e) => !e.done());
      },
      draw(f) {
        for (const e of live) e.draw(f);
      },
    };
  }

  const HEART = [".##.##.", "#######", "#######", ".#####.", "..###..", "...#..."];
  function hearts() {
    let live = [];
    return {
      add(x, y) {
        for (let i = 0; i < 3; i++) live.push({ x: x - 3 + (i - 1) * 9, y: y - i * 3, age: -i * 0.12 });
      },
      draw(p, dt) {
        for (const h of live) {
          h.age += dt;
          if (h.age < 0) continue;
          p.sprite(HEART, { "#": RED }, Math.round(h.x + Math.sin(h.age * 6) * 3), Math.round(h.y - h.age * 26), { a: 1 - h.age });
        }
        live = live.filter((h) => h.age < 1);
      },
    };
  }

  function border(p, w, h, c = LINE) {
    p.rect(0, 0, w, 1, c);
    p.rect(0, h - 1, w, 1, c);
    p.rect(0, 0, 1, h, c);
    p.rect(w - 1, 0, 1, h, c);
  }

  /** The corner brackets of whatever is picked. */
  function brackets(p, x, y, w, h, c = WHITE, arm = 6) {
    for (const [cx, cy, dx, dy] of [[x, y, 1, 1], [x + w - 1, y, -1, 1], [x, y + h - 1, 1, -1], [x + w - 1, y + h - 1, -1, -1]])
      for (let k = 0; k < arm; k++) {
        p.px(cx + dx * k, cy, c);
        p.px(cx, cy + dy * k, c);
      }
  }

  /** A night sky from two colors, dithered into bands, as a backdrop for composite(). */
  function sky(top, low) {
    const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];
    let cache;
    return (w, h) => {
      if (cache) return cache;
      cache = new Uint32Array(w * h);
      const a = hex(top), b = hex(low);
      for (let y = 0; y < h; y++)
        for (let x = 0; x < w; x++) {
          const step = ((y / (h - 1)) * 6 + BAYER[((y & 3) << 2) | (x & 3)] / 16) | 0;
          cache[y * w + x] = mix(a, b, Math.min(1, step / 5));
        }
      return cache;
    };
  }

  /** Stars that twinkle a whole number of times in T, so the loop has no jump. */
  function stars(p, w, h, t, T, n, seed) {
    for (let i = 0; i < n; i++) {
      const x = (rand(i, 1, seed) * w) | 0, y = (rand(i, 2, seed) * h) | 0;
      const beats = 1 + ((rand(i, 3, seed) * 4) | 0), v = 0.5 + 0.5 * Math.sin(TAU * ((t * beats) / T + rand(i, 4, seed)));
      p.dot(x, y, v > 0.6 ? WHITE : MUTED, 0.3 + 0.7 * v);
      if (rand(i, 5, seed) > 0.93 && v > 0.85) sparkle(p, x, y, 2, WHITE, BLUE);
    }
  }

  /** A few fireflies, each on its own small orbit that closes after T seconds. */
  function motes(p, t, T, n, x0, y0, w, h, seed) {
    for (let i = 0; i < n; i++) {
      const a = TAU * (t / T + rand(i, 3, seed));
      const x = x0 + rand(i, 1, seed) * w + Math.sin(a) * (3 + rand(i, 4, seed) * 6);
      const y = y0 + rand(i, 2, seed) * h + Math.cos(a * 2) * 3;
      const v = Math.max(0, Math.sin(a * 3 + i));
      if (v <= 0.05) continue;
      p.dot(x, y, hex("#e8ff8a"), v);
      p.glow(x, y, 5, hex("#9ac83a"), 0.55 * v);
    }
  }

  // ---- the cat (the one on the avatar, seen from behind)
  function catMask(W, H, parts) {
    const m = new Array(W * H).fill(null);
    for (const [inside, c] of parts)
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (inside(x + 0.5, y + 0.5)) m[y * W + x] = c;
    return m;
  }
  const oval = (cx, cy, rx, ry) => (x, y) => ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 <= 1;
  const tri = (a, b, c) => (x, y) => {
    const s = (p, q) => (q[0] - p[0]) * (y - p[1]) - (q[1] - p[1]) * (x - p[0]);
    const u = s(a, b), v = s(b, c), w = s(c, a);
    return (u >= 0 && v >= 0 && w >= 0) || (u <= 0 && v <= 0 && w <= 0);
  };
  const shifted = (inside, dx) => (x, y) => inside(x - dx, y);
  const FUR = hex("#e8d3b0"), FUR_SH = hex("#bfa382"), PATCH = hex("#8a6a50"), PATCH_SH = hex("#5f4738"), PINK = hex("#e8929a"), EDGE = hex("#1a1216");

  /** Put a mask down with a dark outline, a shaded underside and a rim of screen light on top. */
  function stamp(p, m, W, H, x0, y0, rim) {
    const at = (x, y) => (x >= 0 && y >= 0 && x < W && y < H ? m[y * W + x] : null);
    for (let y = -1; y <= H; y++)
      for (let x = -1; x <= W; x++) {
        const c = at(x, y);
        if (c === null) {
          if (at(x - 1, y) !== null || at(x + 1, y) !== null || at(x, y - 1) !== null || at(x, y + 1) !== null) p.px(x0 + x, y0 + y, EDGE);
          continue;
        }
        let col = c;
        const low = at(x + 2, y) === null || at(x, y + 2) === null;
        if (low && c === FUR) col = FUR_SH;
        if (low && c === PATCH) col = PATCH_SH;
        if (rim && at(x, y - 1) === null) col = mix(col, rim, 0.55);
        p.px(x0 + x, y0 + y, col);
      }
  }

  /** Sitting cat, 34 x 42. tail: -1..1 sway, ear: 0..2 flick, look: -3..3, how far the head is turned. */
  function sittingCat(p, x, y, tail, ear, rim, look = 0) {
    // tail first, so the body covers its root
    for (let i = 0; i <= 22; i++) {
      const u = i / 22, tx = x + 25 + u * 11 + Math.sin(u * 2.6) * 2, ty = y + 38 - Math.sin(u * 2.2) * 2 - u * u * (9 + tail * 6);
      p.disc(tx, ty, 2.6 - u * 0.8 + 1, EDGE, 1);
    }
    for (let i = 0; i <= 22; i++) {
      const u = i / 22, tx = x + 25 + u * 11 + Math.sin(u * 2.6) * 2, ty = y + 38 - Math.sin(u * 2.2) * 2 - u * u * (9 + tail * 6);
      p.disc(tx, ty, 2.6 - u * 0.8, i % 8 < 3 || u > 0.82 ? PATCH : FUR, 1);
    }
    const W = 36, H = 42, H0 = (s) => shifted(s, look);
    const head = H0(oval(15, 13, 10.5, 9.5));
    const m = catMask(W, H, [
      [oval(16, 31, 12, 11), FUR], // haunches
      [oval(15, 24, 8.5, 10), FUR], // back
      [H0(tri([5, 10], [5 - ear, ear], [13, 5])), FUR],
      [H0(tri([25, 10], [25, 0], [17, 5])), PATCH],
      [head, FUR],
      [(px, py) => head(px, py) && px - look > 15 + Math.sin(py) && py < 12, PATCH],
      [H0(tri([7, 8], [6 - ear, 3 + ear], [11, 6])), PINK],
      [H0(tri([23, 8], [24, 3], [19, 6])), PINK],
      [oval(21, 29, 5.5, 6), PATCH],
      [(px, py) => oval(15, 24, 8, 10)(px, py) && Math.abs(px - 15) < 1 && py > 20 && py % 3 < 1.4, PATCH],
      [oval(9, 39, 4, 2.6), FUR],
      [oval(23, 39, 4, 2.6), FUR],
    ]);
    stamp(p, m, W, H, x, y, rim);
  }

  /** Curled up, about 40 x 24. breathe: 0 or 1. Awake lifts the head and opens the eyes. */
  function sleepingCat(p, x, y, breathe, rim, awake = false) {
    const W = 42, H = 30, b = breathe, up = awake ? 3 : 0;
    const head = oval(12, 21 - up, 8.5, 7.5);
    const m = catMask(W, H, [
      [oval(23, 20 - b / 2, 16, 9 + b / 2), FUR],
      [(px, py) => oval(23, 20 - b / 2, 16, 9 + b / 2)(px, py) && px > 27 + Math.sin(py * 0.9) && py < 21, PATCH],
      [tri([4, 18 - up], [4, 10 - up * 2], [11, 14 - up]), PATCH],
      [tri([20, 17 - up], [19 + up / 2, 9 - up * 2], [13, 14 - up]), FUR],
      [head, FUR],
      [(px, py) => head(px, py) && px < 11 && py < 19 - up, PATCH],
      [tri([6, 16 - up], [6, 12.5 - up * 2], [9, 15 - up]), PINK],
      [oval(26, 27, 13, 3), PATCH], // tail wrapped round the front
    ]);
    stamp(p, m, W, H, x, y - 4, rim);
    const ey0 = y + 18 - up;
    for (const ex of [7, 14]) {
      if (awake) {
        p.rect(x + ex, ey0 - 1, 3, 3, EDGE);
        p.px(x + ex + 1, ey0 - 1, hex("#b8f06a"));
      } else {
        p.px(x + ex, ey0, EDGE);
        p.px(x + ex + 1, ey0 + 1, EDGE);
        p.px(x + ex + 2, ey0, EDGE);
      }
    }
    p.px(x + 11, ey0 + 3, PINK);
    p.px(x + 12, ey0 + 3, PINK);
  }

  const scenes = {};

  // ===================================================================================================
  // 1. the banner: the cat at its screen, and the name, each letter flipping in turn
  scenes.hero = {
    w: 280, h: 120, T: 8, bg: sky("#0b0a14", "#241b3a"), live: true,
    async make() {
      const T = 8;
      const wisp = looper(await load("critters/wisp"), T, { x: 244, y: 112, palette: ["#041418", "#0c5260", "#18b4b0", "#4ce8d8", "#b4fff0", "#ffffff"] });
      const starfall = looper(await load("weather/shooting-stars"), T, { x: 160, y: 116, light: 0.8 });
      const firework = await load("explosions/firework-burst");
      const booms = casts(4), love = hearts();
      const NAME = "KINDERFLIP", S = 3;
      const CODE = [BLUE, TEAL, VIOLET, ORANGE, MUTED, GOLD];
      const WORDS = [["GAMES", "games", RED], ["APPS", "apps", ORANGE], ["HOMELAB", "homelab", TEAL], ["PIXELS", "pixels", VIOLET]];
      const flips = new Array(NAME.length).fill(-9);
      let extra = 0, typed = [], look = 0, seed = 1;
      return (f, t, dt, ui) => {
        const time = ui?.time ?? t;
        wisp.step(dt);
        starfall.step(dt);
        booms.step(dt);
        if (ui) {
          // the wisp comes to the pointer and goes home when it leaves
          const hx = ui.inside ? clamp(ui.mx + (ui.mx > 236 ? -22 : 22), 14, 266) : 244, hy = ui.inside ? clamp(ui.my + 24, 40, 130) : 112;
          const ease = 1 - Math.exp(-dt * 4);
          wisp.at.x += (hx - wisp.at.x) * ease;
          wisp.at.y += (hy - wisp.at.y) * ease;
          look += ((ui.inside ? clamp((ui.mx - 70) / 30, -3, 3) : 0) - look) * ease;
          for (const k of ui.keys) {
            if (k === "Enter" || k === "Escape") typed = [];
            else if (k === "Backspace") typed.pop();
            else if (k.length === 1) typed.push(k === " " ? 0 : CODE[(k.charCodeAt(0) * 7) % CODE.length]);
            if (typed.length > 20) typed = typed.slice(-20);
          }
        }
        let p = P(f);
        stars(p, 280, 82, t, T, 70, 11);
        starfall.draw(f);
        p = P(f);

        // a far skyline with a few lit windows
        for (let x = 0, i = 0; x < 280; i++) {
          const bw = 9 + ((rand(i, 7, 3) * 12) | 0), bh = 6 + ((rand(i, 8, 3) * 20) | 0);
          p.rect(x, 96 - bh, bw - 1, bh, hex("#151227"));
          for (let wy = 96 - bh + 3; wy < 93; wy += 4)
            for (let wx = x + 2; wx < x + bw - 3; wx += 3)
              if (rand(wx, wy, 9) > 0.82 || within(ui, wx - 4, wy - 4, 9, 9)) p.dot(wx, wy, GOLD, Math.sin(TAU * (t / T + rand(wx, wy, 4))) > -0.6 ? 0.8 : 0.2);
          x += bw;
        }

        // desk
        p.rect(0, 96, 280, 24, hex("#171220"));
        p.rect(0, 96, 280, 2, hex("#4a3550"));
        p.rect(0, 98, 280, 1, hex("#241a2c"));

        // monitor
        const mx = 12, my = 30, mw = 74, mh = 52;
        const reading = within(ui, mx, my, mw, mh);
        if (reading) extra += dt * 6;
        p.rect(mx + mw / 2 - 5, my + mh, 10, 14, hex("#23252f"));
        p.rect(mx + mw / 2 - 16, 95, 32, 3, hex("#2e313d"));
        p.rect(mx - 1, my - 1, mw + 2, mh + 2, DARK);
        p.rect(mx, my, mw, mh, hex("#2e313d"));
        p.rect(mx + 3, my + 3, mw - 6, mh - 8, hex("#0c1020"));
        // code scrolling: 16 lines go round once per loop
        const scroll = ((t / T) * 16 + extra) % 16, first = Math.floor(scroll), sub = scroll - first;
        for (let row = 0; row < 11; row++) {
          const line = (row + first) % 16, ly = Math.round(my + 5 + (row - sub) * 4);
          if (ly < my + 4 || ly > my + mh - (typed.length ? 14 : 8)) continue;
          let lx = mx + 6 + [0, 4, 4, 8, 8, 4, 0, 4][line % 8];
          p.dot(mx + 4, ly, hex("#3a4060"), 1);
          for (let k = 0; k < 4 && rand(line, k, 21) > 0.16; k++) {
            const len = 3 + ((rand(line, k, 22) * 11) | 0);
            if (lx + len > mx + mw - 5) break;
            p.rect(lx, ly, len, 2, CODE[(rand(line, k, 23) * CODE.length) | 0]);
            lx += len + 3;
          }
        }
        // what you type lands on the prompt line
        if (typed.length) {
          p.text(">", mx + 5, my + mh - 11, TEAL);
          typed.forEach((c, i) => c && p.rect(mx + 10 + i * 3, my + mh - 10, 2, 3, c));
          if (Math.floor(time * 3) & 1) p.rect(mx + 10 + typed.length * 3, my + mh - 10, 2, 3, WHITE);
        }
        p.glow(mx + mw / 2, my + mh / 2, 62, hex("#2a4a9a"), reading ? 0.55 : 0.34);
        p.dot(mx + mw - 6, my + mh - 3, TEAL, 1);

        // keyboard, lit by a rainbow that walks along it
        p.rect(20, 103, 66, 9, DARK);
        p.rect(21, 104, 64, 7, hex("#22242e"));
        const hit = typed.length ? (typed.length * 17) % 60 : -1;
        for (let r = 0; r < 3; r++)
          for (let c = 0; c < 20; c++) {
            const hue = [RED, ORANGE, GOLD, TEAL, BLUE, VIOLET][(((c / 3 - (t / T) * 12) % 6 + 6) % 6) | 0];
            const kx = 23 + c * 3 + (r % 2), ky = 105 + r * 2;
            const lit = within(ui, kx - 3, ky - 2, 7, 5) || r * 20 + c === hit;
            p.rect(kx, ky, 2, 1, lit ? WHITE : hue);
            if (lit) p.glow(kx + 1, ky, 7, WHITE, 0.45);
            if (r === 1 && c % 4 === 0) p.glow(24 + c * 3, 108, 6, hue, 0.18);
          }
        // mug with steam
        const warm = within(ui, 92, 72, 18, 28);
        p.rect(96, 88, 9, 10, RED);
        p.rect(105, 90, 2, 5, RED);
        p.rect(96, 88, 9, 2, hex("#ff8f98"));
        for (let i = 0; i < (warm ? 30 : 9); i++) {
          const u = (i / (warm ? 30 : 9) + (t / T) * 6) % 1;
          p.dot(100 + Math.sin(u * 7 + i) * (warm ? 5 : 2), 86 - u * (warm ? 30 : 16), WHITE, (warm ? 0.8 : 0.45) * (1 - u));
        }

        // the cat, in front of the screen
        const petting = within(ui, 54, 64, 34, 42);
        const sway = Math.sin(TAU * (t / T) * 3 + (petting ? time * 9 : 0));
        const flick = (t > 2.6 && t < 2.8) || (t > 6.1 && t < 6.3) || (petting && Math.floor(time * 6) & 1) ? 2 : 0;
        sittingCat(p, 54, 64, sway, flick, hex("#7fa8ff"), Math.round(look));
        if (clicked(ui, 54, 64, 34, 42)) love.add(70, 58);

        // the name: each letter takes a turn flipping over to its other side
        const width = textWidth(NAME, "big") * S, left = 186 - width / 2, top = 34;
        let x = left;
        for (let i = 0; i < NAME.length; i++) {
          const ch = NAME[i], cw = textWidth(ch, "big") * S;
          const over = within(ui, x - 1, top - 3, cw + S, 7 * S + 6);
          if (over && time - flips[i] > 0.75) flips[i] = time;
          const mine = (time - flips[i]) / 0.6;
          const u = mine >= 0 && mine <= 1 ? mine : clamp((t - 1 - i * 0.14) / 0.6, 0, 1);
          const turn = Math.cos(u * TAU), squash = Math.abs(turn), back = turn < 0;
          const lift = Math.round(Math.sin(u * Math.PI) * 6) + (over ? 2 : 0);
          // draw the glyph into rows, then squash the rows about the middle of the letter
          const g = createFrame(cw / S, 7);
          P(g).text(ch, 0, 0, WHITE, { font: "big" });
          p = P(f);
          const mid = top + (7 * S) / 2 - lift;
          for (const pass of [0, 1, 2])
            for (let gy = 0; gy < 7; gy++)
              for (let gx = 0; gx < cw / S; gx++) {
                if (!g.color[gy * g.w + gx]) continue;
                const y0 = Math.round(mid + (gy * S - (7 * S) / 2) * squash), y1 = Math.round(mid + ((gy + 1) * S - (7 * S) / 2) * squash);
                const h = Math.max(1, y1 - y0), bx = Math.round(x + gx * S);
                const face = back ? [TEAL, BLUE, VIOLET] : [GOLD, ORANGE, RED];
                if (pass === 0) p.rect(bx - 1, y0 - 1, S + 2, h + 2, over ? WHITE : DARK);
                else if (pass === 1) p.rect(bx + 2, y0 + 3, S, h, DARK);
                else {
                  p.rect(bx, y0, S, h, face[gy < 2 ? 0 : gy < 5 ? 1 : 2]);
                  // a shine sweeps across the whole word
                  const shine = Math.abs(bx - left - ((t - 4.2) * 190 - 20) + gy * 3);
                  if (shine < 7) p.rect(bx, y0, S, h, WHITE, 1);
                  if (gy === 0 && !back) p.rect(bx, y0, S, 1, hex("#fff2c0"));
                }
              }
          x += cw + S;
        }
        p = P(f);
        p.glow(186, 44, 70, ORANGE, 0.1);
        const sub2 = "GAMES  APPS  HOMELAB  PIXELS";
        const lineW = textWidth(sub2);
        let wx = Math.round(186 - lineW / 2);
        for (const [word, key, accent] of WORDS) {
          const ww = textWidth(word);
          const over = within(ui, wx - 3, 61, ww + 6, 11);
          p.text(word, wx, over ? 63 : 64, over ? accent : WHITE, { outline: DARK });
          if (over) p.glow(wx + ww / 2, 66, 16, accent, 0.5);
          if (clicked(ui, wx - 3, 61, ww + 6, 11)) ui.emit("goto", key);
          wx += ww + textWidth("  ") + 2;
        }
        p.rect(186 - lineW / 2, 73, lineW, 1, LINE);
        const run = (t / T) * 2 % 1;
        for (let i = 0; i < 24; i++) {
          const gx = 186 - lineW / 2 + run * (lineW + 24) - i;
          if (gx >= 186 - lineW / 2 && gx < 186 + lineW / 2) p.dot(gx, 73, i < 4 ? WHITE : ORANGE, 1 - i / 24);
        }
        for (const [sx, sy, at] of [[left - 6, 34, 1.3], [left + width + 5, 36, 3.1], [200, 26, 5.4], [150, 58, 6.8]]) {
          const u = (t - at) / 0.6;
          if (u > 0 && u < 1) sparkle(p, sx, sy, Math.round(Math.sin(u * Math.PI) * 5), WHITE, GOLD);
        }

        // a click anywhere that isn't the cat or a word sets off a firework there
        for (const c of ui?.clicks ?? []) {
          if ((c.x >= 54 && c.x < 88 && c.y >= 64) || (c.y >= 61 && c.y < 72 && c.x > 130 && c.x < 244)) continue;
          seed++;
          booms.add(firework, { x: c.x, y: c.y, seed, palette: [PAL.fire, PAL.neon, PAL.cyber, PAL.gold, PAL.arcane][seed % 5] });
        }

        wisp.draw(f);
        booms.draw(f);
        p = P(f);
        motes(p, t, T, 14, 100, 6, 176, 108, 61);
        love.draw(p, dt);
        border(p, 280, 120);
      };
    },
  };

  // ===================================================================================================
  // 2. section headings
  for (const [name, num, title, accent] of [
    ["head-make", "01", "WHAT I MAKE", RED],
    ["head-tools", "02", "TOOLBOX", TEAL],
  ]) {
    scenes[name] = {
      w: 280, h: 19, T: 3, bg: INK, live: true,
      async make() {
        let ahead = 0;
        return (f, t, dt, ui) => {
          const p = P(f);
          if (ui?.inside) ahead += dt * 3;
          border(p, 280, 19);
          p.rect(0, 0, ui?.inside ? 5 : 3, 19, accent);
          p.text(num, 10, 7, accent);
          p.text("/", 21, 7, MUTED);
          p.text(title, 28, 6, WHITE, { font: "big" });
          const x0 = 28 + textWidth(title, "big") + 9, x1 = 270;
          for (let x = x0; x < x1; x += 4) p.rect(x, 9, 2, 1, LINE);
          const u = ((t + ahead) / 3) % 1, gx = x0 + u * (x1 - x0);
          for (let i = 0; i < 26; i++) if (gx - i >= x0) p.dot(gx - i, 9, i < 3 ? WHITE : accent, 1 - i / 26);
          sparkle(p, Math.round(gx), 9, 2 + (Math.floor((t + ahead) * 10) % 2), WHITE, accent);
          p.glow(gx, 9, 11, accent, 0.5);
        };
      },
    };
  }

  // ===================================================================================================
  // 3. four cards
  const CW = 138, CH = 112, FLOOR = 78;

  function card(f, num, title, sub, accent, ui) {
    const p = P(f);
    p.rect(1, FLOOR + 6, CW - 2, CH - FLOOR - 7, ui?.on ? mix(INK, accent, 0.12) : INK);
    p.rect(1, FLOOR + 6, CW - 2, 1, LINE);
    p.rect(8, FLOOR + 6, ui?.on ? CW - 16 : 20, 1, accent);
    p.text(title, 8, FLOOR + 12, WHITE, { font: "big" });
    p.text(sub, 8, FLOOR + 23, MUTED);
    p.text(num, CW - 8, FLOOR + 12, accent, { align: "right" });
    border(p, CW, CH, ui?.selected ? accent : LINE);
    if (ui?.on) brackets(p, 2, 2, CW - 4, CH - 4, ui.selected ? WHITE : accent, 7);
  }
  function floor(p, c = hex("#4a4263")) {
    p.rect(1, FLOOR, CW - 2, 1, c);
    p.rect(1, FLOOR + 1, CW - 2, 5, hex("#1d1928"));
    for (let x = 4; x < CW - 4; x += 12) p.rect(x, FLOOR + 1, 1, 5, hex("#141120"));
  }

  scenes["card-games"] = {
    w: CW, h: CH, T: 3, bg: sky("#100e19", "#1f1a30"), rest: 0,
    async make() {
      // a click hands him the next weapon
      const WEAPONS = ["melee/sword-slash", "melee/heavy-cleave", "melee/hammer-smash", "melee/dagger-flurry", "melee/scythe-reap"];
      const mods = [await load(WEAPONS[0])];
      const loading = new Set();
      let want = 0, held = -1, act, last = 0;
      return (f, t, dt, ui) => {
        if (ui?.clicks.length) {
          want = (want + 1) % WEAPONS.length;
          if (!mods[want] && !loading.has(want)) {
            const i = want;
            loading.add(i);
            load(WEAPONS[i]).then((m) => (mods[i] = m));
          }
        }
        const ready = mods[want] ? want : held;
        if (!act || ready !== held || t < last) {
          held = Math.max(0, ready);
          act = createAct(mods[held], { x: 40, y: FLOOR });
        } else if (dt) act.update(dt);
        last = t;
        stars(P(f), CW, 40, t, 3, 16, 5);
        floor(P(f));
        act.draw(f);
        card(f, "01", "GAMES", "UNITY  C#  MULTIPLAYER", RED, ui);
        if (ui?.on) P(f).text(WEAPONS[held].split("/")[1].replace("-", " "), CW - 8, 7, MUTED, { align: "right" });
      };
    },
  };

  scenes["card-apps"] = {
    w: CW, h: CH, T: 4, bg: sky("#0e1117", "#161d2b"), rest: 1.2,
    async make() {
      let mine = [null, null, null], popped = [-9, -9, -9], rang = -9;
      return (f, t, dt, ui) => {
        const p = P(f), time = ui?.time ?? t;
        stars(p, CW, 30, t, 4, 10, 8);
        // phone
        const x = 45, y = 6, w = 48, h = 78;
        p.rect(x + 1, y - 1, w - 2, h + 2, DARK);
        p.rect(x - 1, y + 1, w + 2, h - 2, DARK);
        p.rect(x, y + 1, w, h - 2, hex("#383b49"));
        p.rect(x + 1, y, w - 2, h, hex("#383b49"));
        p.rect(x + 3, y + 3, w - 6, h - 6, INK);
        p.rect(x + 17, y + 3, 14, 3, DARK);
        p.text("TODAY", x + 7, y + 10, MUTED);
        // three reminders slide in, then get ticked off one by one; on the page you can tick them yourself
        if (ui && !ui.on) mine = [null, null, null];
        [RED, ORANGE, TEAL].forEach((c, i) => {
          const inU = clamp((t - 0.2 - i * 0.25) / 0.35, 0, 1);
          const outU = clamp((t - 3.55 - i * 0.08) / 0.3, 0, 1);
          const hand = mine.some((m) => m !== null);
          if (!hand && (inU <= 0 || outU >= 1)) return;
          const ease = hand ? 1 : 1 - (1 - inU) ** 3, out = hand ? 0 : outU;
          const cx = Math.round(x + 6 + (1 - ease) * 30 - out * out * 30), cy = y + 19 + i * 17;
          const auto = t > 1.4 + i * 0.6;
          if (clicked(ui, x + 4, cy - 1, w - 8, 16)) {
            mine[i] = !(mine[i] ?? auto);
            if (mine[i]) popped[i] = time;
          }
          const done = mine[i] ?? (hand ? false : auto);
          const over = within(ui, x + 4, cy - 1, w - 8, 16);
          const clip = (rx, ry, rw, rh, col) => {
            const a = Math.max(rx, x + 4), b = Math.min(rx + rw, x + w - 4);
            if (b > a) p.rect(a, ry, b - a, rh, col);
          };
          clip(cx, cy, 36, 14, over ? hex("#2b2f3d") : hex("#1c1e27"));
          clip(cx, cy, over ? 3 : 2, 14, c);
          clip(cx + 5, cy + 4, 15 - i * 2, 2, done ? MUTED : WHITE);
          clip(cx + 5, cy + 8, 10 + i * 2, 1, hex("#4b4f5f"));
          clip(cx + 25, cy + 3, 8, 8, done ? TEAL : over ? MUTED : hex("#4b4f5f"));
          if (done && cx + 33 < x + w - 4) {
            for (const [dx, dy] of [[27, 7], [28, 8], [29, 9], [30, 8], [31, 7], [32, 6]]) p.px(cx + dx, cy + dy - 1, INK);
            const u = mine[i] ? (time - popped[i]) / 0.45 : (t - 1.4 - i * 0.6) / 0.45;
            if (u >= 0 && u < 1) {
              sparkle(p, cx + 29, cy + 7, Math.round(Math.sin(u * Math.PI) * 7), WHITE, TEAL);
              p.glow(cx + 29, cy + 7, 16, TEAL, 0.6 * (1 - u));
            }
          }
        });
        // the bell rings when they arrive, and when you tap it
        if (clicked(ui, 102, 14, 24, 20)) rang = time;
        const since = time - rang;
        const ring = since >= 0 && since < 1.2 ? Math.sin(since * 24) * 3 * (1 - since / 1.2) : t < 1.3 && (!ui || ui.on) ? Math.sin(t * 24) * 2 * (1 - t / 1.3) : 0;
        const bell = ["....##....", "...####...", "..######..", "..######..", ".########.", "##########", "....##...."];
        p.sprite(bell, { "#": GOLD }, 108 + Math.round(ring), 20);
        p.glow(113 + ring, 23, 14, GOLD, 0.3);
        const left = 3 - [0, 1, 2].filter((i) => mine[i] ?? (mine.some((m) => m !== null) ? false : t > 1.4 + i * 0.6)).length;
        if (left > 0 && (t < 3.6 || ui)) {
          p.disc(117, 20, 4, RED, 1);
          p.text(String(left), 116, 18, WHITE);
        }
        p.glow(69, 42, 50, hex("#24406a"), 0.25);
        card(f, "02", "APPS", "WEB  MOBILE  DESKTOP", ORANGE, ui);
      };
    },
  };

  scenes["card-homelab"] = {
    w: CW, h: CH, T: 4.8, bg: sky("#0c1216", "#13242a"), rest: 0,
    async make() {
      const TEALS = ["#041418", "#08303a", "#0c5260", "#108088", "#18b4b0", "#4ce8d8", "#b4fff0", "#ffffff"];
      const core_ = looper(await load("scifi/energy-core"), 4.8, { x: 69, y: FLOOR, palette: TEALS });
      const emp = await load("scifi/emp-blast");
      const blasts = casts(2);
      const T = 4.8;
      return (f, t, dt, ui) => {
        core_.step(dt);
        blasts.step(dt);
        if (ui?.clicks.length) blasts.add(emp, { x: 69, y: FLOOR, palette: TEALS });
        let p = P(f);
        stars(p, CW, 24, t, T, 9, 14);
        floor(p, hex("#2f5a5c"));
        for (const [rx, seed] of [[9, 1], [103, 2]]) {
          const busy = within(ui, rx - 2, 18, 30, 62);
          p.rect(rx - 1, 19, 28, 60, busy ? TEAL : DARK);
          p.rect(rx, 20, 26, 58, hex("#232833"));
          p.rect(rx, 20, 26, 2, hex("#3a4252"));
          for (let i = 0; i < 5; i++) {
            const y = 25 + i * 10;
            const over = within(ui, rx, y - 1, 26, 10);
            p.rect(rx + 3 - (over ? 2 : 0), y, 20 + (over ? 4 : 0), 8, over ? hex("#1f2a36") : hex("#12151d"));
            p.rect(rx + 4, y + 1, 9, 1, hex("#3a4252"));
            p.rect(rx + 4, y + 3, 9, 1, hex("#3a4252"));
            for (let k = 0; k < 2; k++) {
              const tick = busy ? Math.floor((ui.time ?? 0) * 24) : Math.floor((t * 10) % (T * 10));
              const on = over || rand(tick, i * 2 + k, seed) > 0.4, c = k ? ORANGE : TEAL;
              p.rect(rx + 16 + k * 3, y + 5, 2, 2, on ? c : hex("#2a303c"));
              if (on) p.glow(rx + 17 + k * 3, y + 6, over ? 7 : 4, c, over ? 0.6 : 0.3);
            }
          }
        }
        core_.draw(f);
        blasts.draw(f);
        p = P(f);
        // packets running between the racks and the core
        const speed = ui?.on ? 12 : 5;
        for (const [x0, x1, y] of [[35, 52, 46], [103, 86, 58], [35, 52, 66], [103, 86, 36]]) {
          for (let x = Math.min(x0, x1); x < Math.max(x0, x1); x += 3) p.dot(x, y, hex("#2f5a5c"), 1);
          const u = ((t / T) * speed + rand(x0, y, 2)) % 1, gx = x0 + (x1 - x0) * u;
          p.rect(Math.round(gx) - 1, y - 1, 3, 3, WHITE);
          p.glow(gx, y, 8, TEAL, 0.7);
        }
        card(f, "03", "HOMELAB", "NAS  DOCKER  SELF HOSTED", TEAL, ui);
      };
    },
  };

  scenes["card-pixels"] = {
    w: CW, h: CH, T: 4.8, bg: sky("#100c1a", "#22163a"), rest: 0,
    async make() {
      const rift = await load("arcane/portal");
      const LOOKS = [null, PAL.cyber, PAL.fire, PAL.heal, PAL.neon];
      const open = (i) => looper(rift, 4.8, { x: 69, y: FLOOR, ...(LOOKS[i] ? { palette: LOOKS[i] } : {}) });
      let look = 0, portal = open(0), yaw = 0, pitch = 0, dragged = 0;
      const T = 4.8;
      return (f, t, dt, ui) => {
        portal.step(dt);
        if (ui) {
          if (ui.down) {
            yaw += ui.dx * 0.06;
            pitch = clamp(pitch + ui.dy * 0.04, -1.1, 0.8);
            dragged += Math.abs(ui.dx) + Math.abs(ui.dy);
          }
          // a click (not the end of a drag) sends the rift somewhere else
          if (ui.clicks.length) {
            if (dragged < 4) portal = open((look = (look + 1) % LOOKS.length));
            dragged = 0;
          }
        }
        let p = P(f);
        stars(p, CW, 40, t, T, 14, 19);
        floor(p, hex("#5a3a8a"));
        portal.draw(f);
        p = P(f);
        // a low-poly gem of a cube, turning in front of the rift; drag it
        const a = 0.65 + (t / T) * Math.PI + yaw, tilt = 0.55 + pitch, S = 11;
        const cx = 69, cy = 38 + Math.sin(TAU * (t / T) * 2) * 3;
        const proj = ([x, y, z]) => {
          const rx = x * Math.cos(a) - z * Math.sin(a), rz = x * Math.sin(a) + z * Math.cos(a);
          return [cx + rx * S, cy + (y * Math.cos(tilt) + rz * Math.sin(tilt)) * S, rz * Math.cos(tilt) - y * Math.sin(tilt)];
        };
        const faces = [
          [[[-1, -1, 1], [1, -1, 1], [1, 1, 1], [-1, 1, 1]], GOLD],
          [[[1, -1, 1], [1, -1, -1], [1, 1, -1], [1, 1, 1]], ORANGE],
          [[[1, -1, -1], [-1, -1, -1], [-1, 1, -1], [1, 1, -1]], GOLD],
          [[[-1, -1, -1], [-1, -1, 1], [-1, 1, 1], [-1, 1, -1]], ORANGE],
          [[[-1, -1, -1], [1, -1, -1], [1, -1, 1], [-1, -1, 1]], hex("#fff2c0")],
          [[[-1, 1, 1], [1, 1, 1], [1, 1, -1], [-1, 1, -1]], RED],
        ];
        const seen = faces
          .map(([v, c]) => ({ v: v.map(proj), c }))
          .map((q) => ({ ...q, area: (q.v[1][0] - q.v[0][0]) * (q.v[2][1] - q.v[0][1]) - (q.v[1][1] - q.v[0][1]) * (q.v[2][0] - q.v[0][0]) }))
          .filter((q) => q.area > 0);
        for (const q of seen) {
          p.poly(q.v.map(([x, y]) => [x, y]), q.c);
          for (let i = 0; i < 4; i++) p.line(q.v[i][0], q.v[i][1], q.v[(i + 1) % 4][0], q.v[(i + 1) % 4][1], DARK);
        }
        p.glow(cx, cy, 30, ORANGE, 0.22);
        for (let i = 0; i < 6; i++) {
          const b = TAU * (i / 6 + t / T) + yaw * 0.5, x = cx + Math.cos(b) * 34, y = cy + Math.sin(b) * 11;
          const c = [RED, ORANGE, GOLD, TEAL, BLUE, VIOLET][i];
          p.rect(Math.round(x) - 1, Math.round(y) - 1, 3, 3, c);
          p.glow(x, y, 6, c, 0.4);
        }
        card(f, "04", "PIXELS + 3D", "BLENDER  CODE DRAWN ART", VIOLET, ui);
      };
    },
  };

  // ===================================================================================================
  // 4. the toolbox: an inventory bar. It hops on its own; point at a slot to take over, click to keep it.
  const TOOLS = [
    ["C#", "C#", VIOLET, "GAMES AND APPS"], ["RS", "RUST", ORANGE, "SERVERS THAT STAY UP"],
    ["PY", "PYTHON", GOLD, "SCRIPTS AND TOOLS"], ["SW", "SWIFT", RED, "IPHONE APPS"],
    ["JS", "JS", hex("#ffe27a"), "WEB PAGES LIKE THIS ONE"], ["UN", "UNITY", WHITE, "2D AND 3D GAMES"],
    ["3D", "BLENDER", hex("#ff9d3c"), "GAME ASSETS"], ["DK", "DOCKER", BLUE, "THE HOMELAB"],
  ];
  scenes.toolbox = {
    w: 280, h: 54, liveH: 66, T: 6.4, bg: INK, live: true,
    async make() {
      const step = 0.8;
      let locked = -1, shown = 0, since = 0;
      return (f, t, dt, ui) => {
        const p = P(f);
        let sel = Math.floor(t / step), u = (t / step) % 1;
        if (ui) {
          let over = -1;
          TOOLS.forEach((_, i) => {
            if (within(ui, 9 + i * 33 - 1, 4, 33, 46)) over = i;
            if (clicked(ui, 9 + i * 33 - 1, 4, 33, 46)) locked = locked === i ? -1 : i;
          });
          const pick = over >= 0 ? over : locked >= 0 ? locked : ui.inside ? shown : sel;
          if (pick !== shown) (shown = pick), (since = ui.time);
          sel = shown;
          u = ((ui.time - since) / step) % 1;
        }
        border(p, 280, ui ? 66 : 54);
        TOOLS.forEach(([mono, label, c], i) => {
          const x = 9 + i * 33, on = i === sel, bob = on ? -Math.round(Math.sin(Math.min(1, u * 1.6) * Math.PI) * 4) : 0;
          p.rect(x, 7, 30, 30, on ? mix(INK, c, 0.22) : hex("#171922"));
          p.rect(x, 7, 30, 1, hex("#2c2e38"));
          p.rect(x, 36, 30, 1, DARK);
          p.text(mono, x + 15, 18 + bob, c, { font: "big", align: "center", shadow: DARK });
          p.text(label, x + 15, 42, on ? WHITE : MUTED, { align: "center" });
          if (i === locked) p.rect(x, 48, 30, 1, c);
          if (on) {
            const g = u < 0.2 ? 2 : 1;
            brackets(p, x - g, 7 - g, 30 + g * 2, 30 + g * 2);
            p.glow(x + 15, 22, 26, c, 0.34);
            if (u < 0.55) sparkle(p, x + 25, 12, Math.round(Math.sin((u / 0.55) * Math.PI) * 4), WHITE, c);
            for (let k = 0; k < 7; k++) {
              const s = (u + rand(i, k, 6)) % 1;
              p.dot(x + 3 + rand(i, k, 7) * 24, 35 - s * 24, c, 1 - s);
            }
          }
        });
        if (ui) {
          p.rect(9, 52, 261, 1, LINE);
          p.text(TOOLS[sel][3], 140, 56, TOOLS[sel][2], { align: "center" });
        }
      };
    },
  };

  // ===================================================================================================
  // 5. the goodbye: a campfire and the cat asleep beside it
  scenes.footer = {
    w: 280, h: 84, T: 6, bg: sky("#0b0a14", "#1c1730"), live: true,
    async make() {
      const T = 6;
      const fire = looper(await load("fire/campfire"), T, { x: 148, y: 72 });
      const firework = await load("explosions/firework-burst");
      const booms = casts(3), love = hearts();
      let awakeUntil = -9, embers = [], flare = 0, seed = 7;
      return (f, t, dt, ui) => {
        const time = ui?.time ?? t;
        fire.step(dt);
        booms.step(dt);
        let p = P(f);
        stars(p, 280, 54, t, T, 46, 31);
        const moon = within(ui, 234, 6, 26, 26);
        p.disc(246, 18, 9, hex("#e9e4d0"), 1);
        p.disc(moon ? 253 : 250, moon ? 13 : 15, 8, hex("#131022"), 1);
        p.glow(243, 20, moon ? 40 : 24, hex("#6a6a9a"), moon ? 0.55 : 0.3);
        p.rect(0, 72, 280, 1, hex("#3d4a3a"));
        p.rect(0, 73, 280, 11, hex("#151b18"));
        for (let i = 0; i < 90; i++) {
          const x = (rand(i, 1, 40) * 280) | 0;
          let lean = Math.sin(TAU * (t / T) + x * 0.07) > 0.4 ? 1 : 0;
          if (ui?.inside && ui.my > 60 && Math.abs(x - ui.mx) < 14) lean = x < ui.mx ? -2 : 2;
          p.px(x, 71, hex("#2f4434"));
          if (rand(i, 2, 40) > 0.5) p.px(x + lean, 70, hex("#4a6a48"));
        }
        fire.draw(f);
        booms.draw(f);
        p = P(f);
        motes(p, t, T, 12, 10, 24, 260, 44, 77);

        // poke the fire
        if (clicked(ui, 130, 36, 38, 38)) {
          flare = 1;
          for (let i = 0; i < 26; i++) embers.push({ x: 148, y: 62, vx: (rand(seed, i, 1) - 0.5) * 70, vy: -20 - rand(seed, i, 2) * 70, age: 0, life: 0.5 + rand(seed, i, 3) });
          seed++;
        }
        flare = Math.max(0, flare - dt * 1.4);
        const near = within(ui, 130, 36, 38, 38);
        if (flare || near) p.glow(148, 60, 46, ORANGE, flare * 0.8 + (near ? 0.18 : 0));
        for (const e of embers) {
          e.age += dt;
          e.x += e.vx * dt;
          e.y += e.vy * dt;
          e.vy += 45 * dt;
          p.dot(e.x, e.y, e.age < e.life * 0.5 ? GOLD : RED, 1 - e.age / e.life);
          p.glow(e.x, e.y, 3, ORANGE, 0.4 * (1 - e.age / e.life));
        }
        embers = embers.filter((e) => e.age < e.life);

        // wake the cat
        if (within(ui, 88, 46, 44, 28)) awakeUntil = time + 1.2;
        const awake = !!ui && time < awakeUntil;
        sleepingCat(p, 90, 47, Math.sin(TAU * (t / T) * 2) > 0 ? 1 : 0, ORANGE, awake);
        if (clicked(ui, 88, 46, 44, 28)) love.add(108, 44);
        if (!awake)
          for (let k = 0; k < 3; k++) {
            const u = ((t / T) * 2 + k / 3) % 1;
            p.text("Z", 96 - u * 12 + Math.sin(u * 6) * 2, 48 - u * 26, u < 0.5 ? WHITE : MUTED, { scale: u > 0.55 ? 2 : 1, a: 1 - u * u });
          }
        for (const c of ui?.clicks ?? []) {
          if (c.y > 42 && c.x > 84 && c.x < 172) continue;
          seed++;
          booms.add(firework, { x: c.x, y: c.y, seed, palette: [PAL.fire, PAL.neon, PAL.cyber, PAL.gold][seed % 4] });
        }
        love.draw(p, dt);
        p.text("THANKS FOR STOPPING BY", 140, 10, WHITE, { align: "center", outline: DARK });
        border(p, 280, 84);
      };
    },
  };

  return { scenes };
}
