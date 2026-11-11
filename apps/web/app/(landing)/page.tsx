'use client';

import { useEffect, useRef } from 'react';
import { CARD_CLASS, CARDS, CardFace, metaOf } from './cards';
import Logo from '../../components/Logo';
import './landing.css';

/**
 * Mesin ban berjalan.
 *
 * Satu loop requestAnimationFrame menggerakkan enam kartu CV ke kiri, memotong
 * kartu tepat di garis pemindai, menampilkan data terstruktur di sisi kirinya,
 * lalu menggambar partikel yang seolah-olah terbentuk dari kartu itu.
 */

type Spark = {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  max: number;
  size: number;
  color: string;
};

/** Palet partikel: biru aplikasi, bukan oranye. Kartu gelap dapat titik terang. */
const PAL_DARK = ['#4d9be0', '#7db8e8', '#b8d9f2', '#eaf4ff', '#ffffff'];
/** Kartu berlatar terang butuh titik yang lebih pekat supaya tetap terbaca. */
const PAL_LIGHT = ['#005caa', '#1e6fd9', '#2f7fd0', '#4d9be0', '#8cc0ea'];
/** Dua kartu berlatar terang di ban. */
const LIGHT_CARD = CARDS.map((c) => c.id === 'skor' || c.id === 'catatan');

/** Kartu dan blok kode diposisikan 70px dari atas ban (lihat CSS). */
const CARD_TOP = 70;

function mod(n: number, m: number) {
  return ((n % m) + m) % m;
}

/** Hash bilangan bulat 32-bit → 0..1, dipakai untuk sebaran partikel. */
function hash(a: number, b: number, c: number) {
  let h =
    (Math.imul(a, 374761393) +
      Math.imul(b, 668265263) +
      Math.imul(c, 2147483647)) |
    0;
  h = Math.imul(h ^ (h >>> 13), 1274126177) | 0;
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

export default function LandingPage() {
  const stageRef = useRef<HTMLDivElement | null>(null);
  const beltRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const numRef = useRef<HTMLSpanElement | null>(null);
  const pctRef = useRef<HTMLSpanElement | null>(null);

  useEffect(() => {
    const stage = stageRef.current;
    const belt = beltRef.current;
    const canvas = canvasRef.current;
    if (!stage || !belt || !canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const cardEls = Array.from(stage.querySelectorAll<HTMLElement>('.lp-card'));
    const codeEls = Array.from(stage.querySelectorAll<HTMLElement>('.lp-code'));
    const numEl = numRef.current;
    const pctEl = pctRef.current;
    const n = CARDS.length;
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const nf = new Intl.NumberFormat('id-ID');

    let W = 0;
    let H = 0;
    let dpr = 1;
    let cw = 1;
    let ch = 1;
    let span = 1;
    let period = 1;
    let Lx = 0;
    let off = 0;
    let vel = 0;
    let hover = 0;
    let hoverTo = 0;
    let dragging = false;
    let lastX = 0;
    let lastT = 0;
    let dragVel = 0;
    let shown = 0;
    let active = -1;
    let ready = false;
    let raf = 0;
    let last = performance.now();

    const xs = new Array<number>(n).fill(0);
    const cuts = new Array<number>(n).fill(0);
    const sparks: Spark[] = [];

    /** Lebar --lp-gap dalam piksel (nilainya berubah di layar kecil). */
    const gapPx = () => {
      const probe = document.createElement('span');
      probe.style.cssText =
        'position:absolute;visibility:hidden;width:var(--lp-gap);height:0';
      belt.appendChild(probe);
      const w = probe.getBoundingClientRect().width;
      probe.remove();
      return w;
    };

    const measure = () => {
      const first = cardEls[0];
      if (!first) return;
      const r = first.getBoundingClientRect();
      cw = r.width || 1;
      ch = r.height || 1;
      span = cw + gapPx();
      period = span * n;
      W = belt.clientWidth;
      H = belt.clientHeight;
      Lx = W / 2;
      dpr = Math.min(2, window.devicePixelRatio || 1);
      canvas.width = Math.max(1, Math.round(W * dpr));
      canvas.height = Math.max(1, Math.round(H * dpr));
      // Kartu pertama mulai sudah sedikit melewati garis.
      if (!ready) {
        off = W / 2 - 0.62 * cw;
        ready = true;
      }
    };

    const draw = (t: number, dt: number) => {
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, W, H);

      let scanning = false;

      for (let i = 0; i < n; i++) {
        const cut = cuts[i];
        if (cut <= 0) continue;
        const x = xs[i];
        const pal = LIGHT_CARD[i] ? PAL_LIGHT : PAL_DARK;
        const right = x + cw;
        if (right <= Lx) continue;
        scanning = true;

        // 1. Kabut tipis di garis.
        const hazeW = Math.min(110, right - Lx);
        if (hazeW > 0) {
          const g = ctx.createLinearGradient(Lx, 0, Lx + 110, 0);
          g.addColorStop(0, 'rgba(56, 140, 220, 0.24)');
          g.addColorStop(1, 'rgba(56, 140, 220, 0)');
          ctx.fillStyle = g;
          ctx.fillRect(Lx, CARD_TOP, hazeW, ch);
        }

        // 2. Butir halus yang menempel di permukaan kartu (grid 3px).
        const R = 0.3 * cw;
        const limit = Math.min(cut + R, right - Lx);
        const rows = Math.round(ch / 3);
        const tick = Math.floor(t * 9) + 97;
        const colEnd = Math.ceil(limit / 3);

        for (let gx = Math.floor(cut / 3); gx <= colEnd; gx++) {
          const sx = x + gx * 3;
          const d = sx - Lx;
          if (d < -3) continue;
          const p = Math.pow(1 - Math.min(1, Math.max(0, d) / R), 1.7);
          if (p < 0.004) continue;

          for (let row = -5; row <= rows + 5; row++) {
            const inside = row >= 0 && row < rows;
            const out = row < 0 ? -row : row - rows + 1;
            const prob = inside
              ? p * 0.92
              : p * 0.16 * Math.max(0, 1 - out / 6);
            if (prob <= 0) continue;
            if (hash(gx, row, i + 1) >= prob) continue;
            if (!reduce && hash(gx, row, tick) < 0.22) continue;

            const h2 = hash(row, gx, i + 31);
            // Di bibir garis warnanya hampir putih; makin jauh makin biru tua.
            const color =
              d < 6
                ? pal[pal.length - 1]
                : pal[Math.floor(hash(gx, row, i + 57) * pal.length) % pal.length];
            const size = 1.1 + h2 * 1.7;
            const jx = (hash(gx + 11, row, i + 71) - 0.5) * 1.6;
            const jy = (hash(gx + 17, row, i + 83) - 0.5) * 1.6;

            ctx.fillStyle = color;
            ctx.fillRect(sx + jx, CARD_TOP + row * 3 + jy, size, size);
          }
        }
      }

      // 3. Percikan lepas yang melayang ke sisi kode.
      if (!reduce && scanning && sparks.length < 500) {
        for (let k = 0; k < 3; k++) {
          if (Math.random() > 0.7) continue;
          sparks.push({
            x: Lx + Math.random() * 30,
            y: CARD_TOP - 10 + Math.random() * (ch + 20),
            vx: -30 + Math.random() * 70 + vel * 0.6,
            vy: -25 + Math.random() * 50,
            life: 0,
            max: 0.3 + Math.random() * 0.8,
            size: 0.8 + Math.random() * 1.8,
            color: PAL_LIGHT[Math.floor(Math.random() * PAL_LIGHT.length)],
          });
        }
      }

      for (let i = sparks.length - 1; i >= 0; i--) {
        const s = sparks[i];
        s.life += dt;
        if (s.life >= s.max) {
          sparks.splice(i, 1);
          continue;
        }
        s.x += s.vx * dt;
        s.y += s.vy * dt;
        ctx.globalAlpha =
          Math.min(1, s.life * 2.2) * (1 - Math.pow(s.life / s.max, 3));
        ctx.fillStyle = s.color;
        ctx.fillRect(s.x, s.y, s.size, s.size);
      }
      ctx.globalAlpha = 1;
    };

    const frame = (now: number) => {
      raf = requestAnimationFrame(frame);

      let dt = (now - last) / 1000;
      last = now;
      if (!(dt > 0)) dt = 1 / 60;
      if (dt > 0.05) dt = 0.05;

      // Kecepatan otomatis: sekitar 108 px/detik di layar 1440.
      const auto = reduce ? 0 : -0.075 * W;
      hover += (hoverTo - hover) * (1 - Math.exp(-4 * dt));
      if (!dragging) {
        vel += (auto * (1 - 0.65 * hover) - vel) * (1 - Math.exp(-2.2 * dt));
        off += vel * dt;
      }

      let idx = -1;

      for (let i = 0; i < n; i++) {
        const x = mod(off + i * span + span, period) - span;
        xs[i] = x;
        const cut = Math.min(cw, Math.max(0, Lx - x));
        cuts[i] = cut;
        if (cut > 0 && cut < cw) idx = i;

        const el = cardEls[i];
        if (el) {
          el.style.transform = `translate3d(${x}px,0,0)`;
          if (cut > 0) {
            el.style.clipPath = `inset(0 0 0 ${cut}px round 0 1.6vw 1.6vw 0)`;
            const m = `linear-gradient(90deg, transparent ${cut}px, #000 ${cut + 26}px)`;
            el.style.maskImage = m;
            el.style.webkitMaskImage = m;
          } else {
            el.style.clipPath = 'none';
            el.style.maskImage = 'none';
            el.style.webkitMaskImage = 'none';
          }
        }

        const code = codeEls[i];
        if (code) {
          code.style.transform = `translate3d(${x}px,0,0)`;
          code.style.clipPath = `inset(0 ${Math.max(0, cw - cut)}px 0 0)`;
          code.style.visibility = cut > 0 ? 'visible' : 'hidden';
        }
      }

      // Penghitung: mengikuti kartu yang sedang melintasi garis.
      if (idx >= 0 && numEl && pctEl) {
        const c = CARDS[idx];
        const saved = c.asli - c.hasil;
        const target = saved * (cuts[idx] / cw);
        if (idx !== active) {
          active = idx;
          shown = target;
          pctEl.textContent = `${Math.round((saved / c.asli) * 100)}% lebih ringkas`;
        }
        shown += (target - shown) * Math.min(1, dt * 14);
        numEl.textContent = `−${nf.format(Math.round(shown))}`;
      } else if (idx < 0) {
        active = -1;
      }

      draw(now / 1000, dt);
    };

    /* ---- Interaksi ------------------------------------------------------ */

    const onDown = (e: PointerEvent) => {
      dragging = true;
      dragVel = 0;
      lastX = e.clientX;
      lastT = performance.now();
      belt.classList.add('lp-dragging');
      belt.setPointerCapture(e.pointerId);
    };

    const onMove = (e: PointerEvent) => {
      if (!dragging) return;
      const now = performance.now();
      const dx = e.clientX - lastX;
      const ms = Math.max(8, now - lastT);
      off += dx;
      dragVel = (dx / ms) * 1000 * 0.8 + dragVel * 0.2;
      lastX = e.clientX;
      lastT = now;
    };

    const onUp = (e: PointerEvent) => {
      if (!dragging) return;
      dragging = false;
      belt.classList.remove('lp-dragging');
      vel = dragVel;
      dragVel = 0;
      if (belt.hasPointerCapture(e.pointerId)) {
        belt.releasePointerCapture(e.pointerId);
      }
    };

    const onEnter = () => {
      hoverTo = 1;
    };

    const onLeave = () => {
      hoverTo = 0;
    };

    const onWheel = (e: WheelEvent) => {
      if (Math.abs(e.deltaX) > Math.abs(e.deltaY)) {
        vel -= e.deltaX * 6;
      }
    };

    const onResize = () => measure();

    measure();
    raf = requestAnimationFrame(frame);

    belt.addEventListener('pointerdown', onDown);
    belt.addEventListener('pointermove', onMove);
    belt.addEventListener('pointerup', onUp);
    belt.addEventListener('pointercancel', onUp);
    belt.addEventListener('pointerenter', onEnter);
    belt.addEventListener('pointerleave', onLeave);
    belt.addEventListener('wheel', onWheel, { passive: true });
    window.addEventListener('resize', onResize);

    return () => {
      cancelAnimationFrame(raf);
      belt.removeEventListener('pointerdown', onDown);
      belt.removeEventListener('pointermove', onMove);
      belt.removeEventListener('pointerup', onUp);
      belt.removeEventListener('pointercancel', onUp);
      belt.removeEventListener('pointerenter', onEnter);
      belt.removeEventListener('pointerleave', onLeave);
      belt.removeEventListener('wheel', onWheel);
      window.removeEventListener('resize', onResize);
    };
  }, []);

  return (
    <div className="lp-root">
      <div className="lp-stage" ref={stageRef}>
        <header className="lp-nav">
          <a className="lp-logo" href="/" aria-label="Seleksiin">
            <Logo className="lp-logo-mark" />
            <span className="lp-brand">Seleksiin</span>
          </a>

          <nav className="lp-links" aria-label="Navigasi utama">
            <span className="lp-link">
              Produk
              <svg className="lp-chev" viewBox="0 0 8 5" fill="none" aria-hidden="true">
                <path d="M1 1l3 3 3-3" stroke="currentColor" strokeWidth="1.2" />
              </svg>
            </span>
            <span className="lp-link">
              Cara kerja
              <svg className="lp-chev" viewBox="0 0 8 5" fill="none" aria-hidden="true">
                <path d="M1 1l3 3 3-3" stroke="currentColor" strokeWidth="1.2" />
              </svg>
            </span>
            <span className="lp-link">
              Kriteria
              <svg className="lp-chev" viewBox="0 0 8 5" fill="none" aria-hidden="true">
                <path d="M1 1l3 3 3-3" stroke="currentColor" strokeWidth="1.2" />
              </svg>
            </span>
            <span className="lp-link">Harga</span>
          </nav>

          <div className="lp-nav-right">
            <a className="lp-signin" href="/login">
              Masuk
            </a>
            <a className="lp-trial" href="/dashboard">
              Coba gratis
            </a>
            <a className="lp-demo" href="/dashboard">
              Minta demo
            </a>
          </div>
        </header>

        <div className="lp-hero">
          <div>
            <p className="lp-eyebrow">Screening CV otomatis</p>
            <h1 className="lp-h1">
              Dibuat untuk manusia.
              <br />
              <em>Dibaca oleh mesin.</em>
            </h1>
          </div>

          <div>
            <p className="lp-lede">
              Seleksiin membaca tiap CV lalu mengubahnya jadi data terstruktur
              yang bisa diaudit — tanpa mengubah sepeser pun yang dilihat HRD.
            </p>
            <a className="lp-cta" href="/dashboard">
              Coba Seleksiin
            </a>
          </div>
        </div>

        <div className="lp-scan" aria-hidden="true">
          <i />
          <b />
        </div>

        <div className="lp-badge">
          <span className="lp-badge-label">Hemat token</span>
          <span className="lp-pill">
            <span className="lp-num" ref={numRef}>
              −48.193
            </span>
            <span className="lp-pct" ref={pctRef}>
              91% lebih ringkas
            </span>
          </span>
        </div>

        <p className="lp-sr">
          Ilustrasi: enam CV berjalan melewati garis pemindai. Di kanan garis
          CV tampil seperti dokumen asli, di kiri garis tampil data terstruktur
          yang dibaca mesin, dengan penghematan token 84–94 persen.
        </p>

        <div
          className="lp-belt"
          ref={beltRef}
          aria-hidden="true"
          role="presentation"
        >
          <div className="lp-codes">
            {CARDS.map((c) => (
              <div className="lp-code" key={c.id}>
                <div className="lp-html">{c.kode}</div>
                <div className="lp-meta">{metaOf(c)}</div>
              </div>
            ))}
          </div>

          <div className="lp-cards">
            {CARDS.map((c) => (
              <div className={`lp-card ${CARD_CLASS[c.id] ?? ''}`} key={c.id}>
                <CardFace card={c} />
              </div>
            ))}
          </div>

          <canvas className="lp-fx" ref={canvasRef} />
        </div>

        <footer className="lp-footer">
          <span className="lp-copy">© 2026 Seleksiin</span>
          <nav className="lp-footer-nav">
            <a href="/license">Lisensi</a>
            <a href="/dmca">DMCA</a>
            <a href="/terms">Ketentuan Layanan</a>
            <a href="/privacy">Kebijakan Privasi</a>
          </nav>
          <span className="lp-made">
            Dibuat oleh{' '}
            <a
              className="lp-made-link"
              href="https://www.linkedin.com/in/alvinmalik/"
              target="_blank"
              rel="noopener noreferrer"
            >
              Alvin Malik
            </a>
          </span>
        </footer>
      </div>
    </div>
  );
}