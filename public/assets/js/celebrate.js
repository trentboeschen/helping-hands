// Canvas particle celebrations. One shared full-screen canvas, one animation
// loop that only runs while particles are alive.
//
//   celebrate('confetti', { x, y, color: '#FF6B6B', big: false })

export const CELEBRATIONS = [
  { id: 'confetti', name: 'Confetti', icon: 'party-popper' },
  { id: 'fireworks', name: 'Fireworks', icon: 'sparkles' },
  { id: 'sparkles', name: 'Starburst', icon: 'star' },
  { id: 'hearts', name: 'Hearts', icon: 'heart' },
  { id: 'bubbles', name: 'Bubbles', icon: 'bubbles' },
  { id: 'balloons', name: 'Balloons', icon: 'balloon' },
  { id: 'ripple', name: 'Calm ripple', icon: 'sun' },
];

const canvas = document.getElementById('celebrate');
const ctx = canvas.getContext('2d');
let particles = [];
let running = false;
let last = 0;
let W = 0;
let H = 0;

function resize() {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  W = window.innerWidth;
  H = window.innerHeight;
  canvas.width = W * dpr;
  canvas.height = H * dpr;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
}
resize();
window.addEventListener('resize', resize);

const deviceReducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

/** True when celebrations should be calm: this screen's Motion setting, else the device's. */
export function motionReduced() {
  const choice = document.documentElement.dataset.motion;
  if (choice === 'on') return false;
  if (choice === 'off') return true;
  return deviceReducedMotion.matches;
}
export const deviceReducesMotion = () => deviceReducedMotion.matches;

const rand = (a, b) => a + Math.random() * (b - a);
const pick = (arr) => arr[(Math.random() * arr.length) | 0];

// ---------------------------------------------------------------- color

function hexToHsl(hex) {
  const n = parseInt(hex.slice(1), 16);
  const r = ((n >> 16) & 255) / 255, g = ((n >> 8) & 255) / 255, b = (n & 255) / 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  let h = 0, s = 0;
  const l = (max + min) / 2;
  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
    h *= 60;
  }
  return [h, s * 100, l * 100];
}
const hsl = (h, s, l, a = 1) => `hsla(${(h + 360) % 360},${s}%,${l}%,${a})`;

/** The person's color, its neighbours on the wheel, and a couple of bright accents. */
function paletteFor(hex) {
  const [h, s, l] = hexToHsl(hex);
  const sat = Math.max(s, 70);
  return [
    hex, hex, hex,
    hsl(h + 28, sat, Math.min(l + 8, 70)),
    hsl(h - 28, sat, Math.min(l + 4, 66)),
    hsl(h + 180, 75, 62),
    hsl(48, 96, 62),
    '#FFFFFF',
  ];
}

// ---------------------------------------------------------------- shapes

function star(x, y, r, points = 4, inset = 0.42) {
  ctx.beginPath();
  for (let i = 0; i < points * 2; i++) {
    const rad = i % 2 === 0 ? r : r * inset;
    const a = (i / (points * 2)) * Math.PI * 2 - Math.PI / 2;
    ctx.lineTo(x + Math.cos(a) * rad, y + Math.sin(a) * rad);
  }
  ctx.closePath();
}

function heart(x, y, s) {
  ctx.beginPath();
  ctx.moveTo(x, y + s * 0.35);
  ctx.bezierCurveTo(x - s * 1.1, y - s * 0.4, x - s * 0.45, y - s * 1.15, x, y - s * 0.45);
  ctx.bezierCurveTo(x + s * 0.45, y - s * 1.15, x + s * 1.1, y - s * 0.4, x, y + s * 0.35);
  ctx.closePath();
}

// ---------------------------------------------------------------- effects
// Each spawner pushes particles with { update(p, dt, t), draw(p) , life }.

const effects = {
  confetti({ x, y, colors, big }) {
    const n = big ? 170 : 70;
    for (let i = 0; i < n; i++) {
      const a = rand(-Math.PI * 0.92, -Math.PI * 0.08);
      const v = rand(5, big ? 17 : 13);
      particles.push({
        x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v,
        w: rand(7, 12), h: rand(4, 7), rot: rand(0, 6.28), vr: rand(-0.25, 0.25),
        flip: rand(0, 6.28), vflip: rand(0.08, 0.2), round: Math.random() < 0.25,
        color: pick(colors), life: rand(1.8, 2.8),
        update(p, dt) {
          p.vy += 0.32 * dt; p.vx *= 0.985 ** dt; p.vy *= 0.985 ** dt;
          p.vx += Math.sin(p.flip) * 0.06 * dt;
          p.x += p.vx * dt; p.y += p.vy * dt; p.rot += p.vr * dt; p.flip += p.vflip * dt;
        },
        draw(p) {
          ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.rot);
          ctx.scale(1, Math.cos(p.flip));
          ctx.fillStyle = p.color;
          if (p.round) { ctx.beginPath(); ctx.arc(0, 0, p.h * 0.75, 0, 6.28); ctx.fill(); }
          else ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
          ctx.restore();
        },
      });
    }
  },

  fireworks({ x, y, colors, big }) {
    const rockets = big ? 6 : 3;
    for (let r = 0; r < rockets; r++) {
      const tx = x + rand(-220, 220);
      const ty = Math.max(60, y - rand(180, 360));
      const delay = r * 0.16;
      const color = pick(colors.slice(0, 6));
      particles.push({
        x, y, sx: x, sy: y, tx, ty, color, life: 0.55 + delay, delay, born: 0,
        update(p, dt, t) {
          const k = Math.min(1, Math.max(0, (t - p.delay) / 0.55));
          const e = 1 - (1 - k) ** 3;
          p.px = p.x; p.py = p.y;
          p.x = p.sx + (p.tx - p.sx) * e; p.y = p.sy + (p.ty - p.sy) * e;
          if (k >= 1 && !p.burst) { p.burst = true; burst(p.x, p.y, p.color, colors, big); }
        },
        draw(p, t) {
          if (t < p.delay || p.burst) return;
          ctx.strokeStyle = p.color; ctx.lineWidth = 3; ctx.lineCap = 'round';
          ctx.beginPath(); ctx.moveTo(p.px ?? p.x, (p.py ?? p.y) + 10); ctx.lineTo(p.x, p.y); ctx.stroke();
        },
      });
    }
    function burst(bx, by, color, palette, isBig) {
      const n = isBig ? 60 : 42;
      for (let i = 0; i < n; i++) {
        const a = (i / n) * Math.PI * 2 + rand(-0.05, 0.05);
        const v = rand(3, isBig ? 8 : 6.5);
        particles.push({
          x: bx, y: by, px: bx, py: by, vx: Math.cos(a) * v, vy: Math.sin(a) * v,
          color: Math.random() < 0.7 ? color : pick(palette), life: rand(0.9, 1.4),
          update(p, dt) {
            p.px = p.x; p.py = p.y;
            p.vx *= 0.955 ** dt; p.vy = p.vy * 0.955 ** dt + 0.08 * dt;
            p.x += p.vx * dt; p.y += p.vy * dt;
          },
          draw(p) {
            ctx.strokeStyle = p.color; ctx.lineWidth = 2.6; ctx.lineCap = 'round';
            ctx.beginPath(); ctx.moveTo(p.px - p.vx * 2, p.py - p.vy * 2); ctx.lineTo(p.x, p.y); ctx.stroke();
            if (Math.random() < 0.3) { ctx.fillStyle = '#fff'; ctx.fillRect(p.x - 1, p.y - 1, 2, 2); }
          },
        });
      }
    }
  },

  sparkles({ x, y, colors, big }) {
    const n = big ? 60 : 26;
    for (let i = 0; i < n; i++) {
      const a = rand(0, Math.PI * 2);
      const v = rand(3, big ? 13 : 9);
      particles.push({
        x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, r: rand(6, big ? 18 : 14),
        rot: rand(0, 1), vr: rand(-0.08, 0.08), tw: rand(0, 6), color: pick(colors), life: rand(0.9, 1.6),
        update(p, dt) {
          p.vx *= 0.92 ** dt; p.vy *= 0.92 ** dt; p.vy += 0.03 * dt;
          p.x += p.vx * dt; p.y += p.vy * dt; p.rot += p.vr * dt; p.tw += 0.25 * dt;
        },
        draw(p, t, k) {
          const s = p.r * (0.6 + 0.4 * Math.abs(Math.sin(p.tw))) * Math.min(1, k * 6);
          ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.rot);
          ctx.fillStyle = p.color; star(0, 0, s); ctx.fill(); ctx.restore();
        },
      });
    }
  },

  hearts({ x, y, colors, big }) {
    const n = big ? 34 : 14;
    for (let i = 0; i < n; i++) {
      particles.push({
        x: x + rand(-30, 30), y, vy: rand(-2.2, -4.2) * (big ? 1.3 : 1), s: rand(9, big ? 22 : 17),
        sway: rand(0, 6.28), sw: rand(0.04, 0.08), amp: rand(0.6, 1.8), color: pick(colors.slice(0, 5)),
        life: rand(1.6, 2.6), delay: rand(0, big ? 0.6 : 0.25),
        update(p, dt, t) {
          if (t < p.delay) return;
          p.sway += p.sw * dt; p.x += Math.sin(p.sway) * p.amp * dt; p.y += p.vy * dt; p.vy *= 0.995 ** dt;
        },
        draw(p, t) {
          if (t < p.delay) return;
          const grow = Math.min(1, (t - p.delay) * 5);
          const pop = grow < 1 ? 1 + Math.sin(grow * Math.PI) * 0.25 : 1;
          ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(Math.sin(p.sway) * 0.25);
          ctx.fillStyle = p.color; heart(0, 0, p.s * grow * pop); ctx.fill(); ctx.restore();
        },
      });
    }
  },

  bubbles({ x, y, colors, big }) {
    const n = big ? 40 : 16;
    for (let i = 0; i < n; i++) {
      const r = rand(7, big ? 26 : 20);
      particles.push({
        x: x + rand(-40, 40), y: y + rand(-10, 10), vy: rand(-1.6, -3.6), vx: rand(-1, 1), r,
        wob: rand(0, 6.28), color: pick(colors.slice(0, 5)), life: rand(1.2, big ? 2.6 : 2), delay: rand(0, 0.4),
        update(p, dt, t) {
          if (t < p.delay) return;
          p.wob += 0.09 * dt; p.x += (p.vx + Math.sin(p.wob) * 0.8) * dt; p.y += p.vy * dt;
        },
        draw(p, t, k) {
          if (t < p.delay) return;
          const left = 1 - k;
          const popping = left < 0.12;
          const rr = p.r * Math.min(1, (t - p.delay) * 6) * (popping ? 1 + (0.12 - left) * 6 : 1);
          ctx.globalAlpha *= popping ? left / 0.12 : 1;
          ctx.lineWidth = popping ? 1.5 : 2.5; ctx.strokeStyle = p.color;
          ctx.fillStyle = p.color.startsWith('#') ? p.color + '22' : p.color.replace(/,1\)$/, ',.14)');
          ctx.beginPath(); ctx.arc(p.x, p.y, rr, 0, 6.28); ctx.fill(); ctx.stroke();
          ctx.fillStyle = 'rgba(255,255,255,.85)';
          ctx.beginPath(); ctx.ellipse(p.x - rr * 0.35, p.y - rr * 0.38, rr * 0.22, rr * 0.13, -0.7, 0, 6.28); ctx.fill();
        },
      });
    }
  },

  balloons({ x, colors, big }) {
    const n = big ? 14 : 6;
    for (let i = 0; i < n; i++) {
      const r = rand(22, 34);
      particles.push({
        x: Math.min(W - 40, Math.max(40, x + rand(-180, 180) * (big ? 2.2 : 1))), y: H + r * 2 + rand(0, 120),
        vy: rand(-5.5, -8), r, sway: rand(0, 6.28), color: pick(colors.slice(0, 6)), life: rand(2.6, 3.4),
        update(p, dt) { p.sway += 0.04 * dt; p.x += Math.sin(p.sway) * 0.7 * dt; p.y += p.vy * dt; },
        draw(p) {
          const tilt = Math.sin(p.sway) * 0.12;
          ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(tilt);
          ctx.strokeStyle = 'rgba(120,128,150,.7)'; ctx.lineWidth = 1.5;
          ctx.beginPath(); ctx.moveTo(0, p.r * 1.2);
          ctx.bezierCurveTo(8, p.r * 1.8, -8, p.r * 2.4, 0, p.r * 3.2); ctx.stroke();
          ctx.fillStyle = p.color;
          ctx.beginPath(); ctx.ellipse(0, 0, p.r, p.r * 1.2, 0, 0, 6.28); ctx.fill();
          ctx.beginPath(); ctx.moveTo(-5, p.r * 1.25); ctx.lineTo(5, p.r * 1.25); ctx.lineTo(0, p.r * 1.12); ctx.fill();
          ctx.fillStyle = 'rgba(255,255,255,.45)';
          ctx.beginPath(); ctx.ellipse(-p.r * 0.38, -p.r * 0.45, p.r * 0.18, p.r * 0.32, -0.5, 0, 6.28); ctx.fill();
          ctx.restore();
        },
      });
    }
  },

  // Calm option: soft, wobbly rings that drift outward and fade.
  ripple({ x, y, colors, big }) {
    const rings = big ? 4 : 3;
    const reach = big ? 230 : 46; // how far the outer edge travels
    for (let i = 0; i < rings; i++) {
      const life = (big ? 2.8 : 2.1) + i * 0.1;
      particles.push({
        x, y, delay: i * (big ? 0.42 : 0.34), life: life + i * (big ? 0.42 : 0.34),
        color: i % 2 ? colors[3] : colors[0],
        lobes: 5 + i, // number of bumps around the ring
        spin: rand(0, Math.PI * 2), spinRate: (i % 2 ? -1 : 1) * rand(0.6, 0.9),
        reach: reach * (1 - i * 0.12), start: big ? 18 : 9,
        update() {},
        draw(p, t) {
          if (t < p.delay) return;
          const k = Math.min(1, (t - p.delay) / (p.life - p.delay));
          const grow = 1 - (1 - k) ** 2.4; // eases out: quick start, long gentle drift
          const r = p.start + grow * p.reach;
          const wobble = r * (big ? 0.06 : 0.09) * (1 - k * 0.6); // settles as it spreads
          const phase = p.spin + t * p.spinRate * 2;
          const fadeIn = Math.min(1, k * 8);
          ctx.globalAlpha = fadeIn * (1 - k) ** 1.7 * 0.75;
          ctx.strokeStyle = p.color;
          ctx.lineWidth = (big ? 5 : 3.2) * (1 - k * 0.7);
          ctx.beginPath();
          for (let s = 0; s <= 72; s++) {
            const a = (s / 72) * Math.PI * 2;
            const rr = r + wobble * Math.sin(a * p.lobes + phase) + wobble * 0.5 * Math.sin(a * (p.lobes - 2) - phase * 1.3);
            const px = p.x + Math.cos(a) * rr;
            const py = p.y + Math.sin(a) * rr;
            if (s === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
          }
          ctx.closePath();
          ctx.stroke();
        },
      });
    }
    // A soft glow that blooms and fades behind the rings.
    const glow = big ? 150 : 44;
    particles.push({
      x, y, life: big ? 1.8 : 1.3, color: colors[0], update() {},
      draw(p, t) {
        const k = t / p.life;
        const rr = glow * (0.5 + 0.5 * (1 - (1 - k) ** 2));
        const g = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, rr);
        g.addColorStop(0, p.color + '55'); g.addColorStop(1, p.color + '00');
        ctx.globalAlpha = Math.min(1, k * 6) * (1 - k) ** 1.5;
        ctx.fillStyle = g;
        ctx.beginPath(); ctx.arc(p.x, p.y, rr, 0, 6.28); ctx.fill();
      },
    });
  },
};

// ---------------------------------------------------------------- loop

function frame(now) {
  const dt = Math.min(3, (now - last) / 16.667);
  last = now;
  ctx.clearRect(0, 0, W, H);
  particles = particles.filter((p) => {
    p.t = (p.t ?? 0) + dt / 60;
    if (p.t >= p.life) return false;
    p.update(p, dt, p.t);
    const k = p.t / p.life;
    ctx.save();
    ctx.globalAlpha = k > 0.75 ? (1 - k) / 0.25 : 1;
    p.draw(p, p.t, k);
    ctx.restore();
    return true;
  });
  if (particles.length) requestAnimationFrame(frame);
  else { running = false; ctx.clearRect(0, 0, W, H); }
}

export function celebrate(type, { x = W / 2, y = H / 2, color = '#4A9DFF', big = false } = {}) {
  const colors = paletteFor(color);
  const calm = motionReduced();
  if (calm) type = 'ripple';
  (effects[type] || effects.confetti)({ x, y, colors, big });

  // The "all done" moment also gets a wide burst from the bottom corners.
  if (big && !calm && type !== 'balloons' && type !== 'ripple') {
    setTimeout(() => {
      effects.confetti({ x: W * 0.08, y: H + 10, colors, big: false });
      effects.confetti({ x: W * 0.92, y: H + 10, colors, big: false });
      kick();
    }, 260);
  }
  kick();
}

function kick() {
  if (running) return;
  running = true;
  last = performance.now();
  requestAnimationFrame(frame);
}
