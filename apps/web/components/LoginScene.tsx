'use client';

import { useEffect, useRef } from 'react';

/**
 * Latar animasi halaman masuk (three.js).
 *
 * Adegannya sengaja sederhana supaya tetap 60fps di ponsel:
 *   1. satu bidang titik bercahaya yang bergelombang lambat — kiasan dari
 *      tumpukan CV yang sedang dibaca satu per satu;
 *   2. debu halus di kedalaman sebagai lapisan parallax;
 *   3. satu sorot cahaya biru merek di belakang kartu.
 *
 * Titik bergerak mengikuti waktu, dan makin kencang bila penunjuk digerakkan —
 * halaman jadi terasa hidup tanpa perlu satu pun tombol tambahan.
 *
 * Yang dihindari dengan sengaja:
 *   - three.js diimpor dinamis, jadi bundel awal halaman tetap ringan dan tidak
 *     ada kode WebGL yang jalan di server;
 *   - `prefers-reduced-motion` dihormati: satu bingkai saja, tanpa animasi;
 *   - kalau WebGL tidak tersedia, setiap galat ditelan dan latar gradien CSS
 *     yang tetap tampil (halaman masuk tidak boleh gagal karena hiasan);
 *   - animasi berhenti saat tab tidak terlihat agar baterai tidak terkuras.
 */
export default function LoginScene({ className = '' }: { className?: string }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    let hidup = true;
    let bongkar: (() => void) | null = null;

    void (async () => {
      try {
        const THREE = await import('three');
        if (!hidup) return;
        bongkar = bangun(THREE, canvas);
      } catch {
        // WebGL tidak ada / diblokir: gradien CSS di halaman menjadi latarnya.
      }
    })();

    return () => {
      hidup = false;
      bongkar?.();
    };
  }, []);

  return <canvas ref={canvasRef} className={className} aria-hidden />;
}

function bangun(THREE: typeof import('three'), canvas: HTMLCanvasElement): () => void {
  const tenang = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  const renderer = new THREE.WebGLRenderer({
    canvas,
    alpha: true,
    antialias: true,
    powerPreference: 'high-performance',
  });
  renderer.setClearAlpha(0);

  const scene = new THREE.Scene();
  // Kabut: titik yang jauh memudar ke warna latar, sehingga tepi bidang tidak
  // membentuk garis lurus yang keras di cakrawala.
  scene.fog = new THREE.FogExp2(0x050c17, 0.045);
  const camera = new THREE.PerspectiveCamera(58, 1, 0.1, 240);
  camera.position.set(0, 3.6, 9.4);

  // Titik lembut: tekstur bulat dibuat di kanvas, bukan aset eksternal.
  const titik = (() => {
    const c = document.createElement('canvas');
    c.width = 64;
    c.height = 64;
    const g = c.getContext('2d');
    if (!g) return null;
    const grd = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    grd.addColorStop(0, 'rgba(255,255,255,1)');
    grd.addColorStop(0.35, 'rgba(255,255,255,0.55)');
    grd.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grd;
    g.fillRect(0, 0, 64, 64);
    const t = new THREE.CanvasTexture(c);
    t.needsUpdate = true;
    return t;
  })();

  // ------------------------------------------------------------- bidang gelombang
  const sempit = window.innerWidth < 700;
  const LEBAR = 48;
  const DALAM = 28;
  const kolom = sempit ? 132 : 200;
  const baris = sempit ? 62 : 92;
  const jml = (kolom + 1) * (baris + 1);

  const posisi = new Float32Array(jml * 3);
  const warna = new Float32Array(jml * 3);
  const jatuh = new Float32Array(jml);
  const fase = new Float32Array(jml);

  const cTerang = new THREE.Color(0xa8e2ff);
  const cGelap = new THREE.Color(0x082138);
  const cat = new THREE.Color();

  let i = 0;
  for (let b = 0; b <= baris; b++) {
    const vz = b / baris - 0.5;
    for (let k = 0; k <= kolom; k++, i++) {
      const vx = k / kolom - 0.5;
      posisi[i * 3] = vx * LEBAR;
      posisi[i * 3 + 1] = 0;
      posisi[i * 3 + 2] = vz * DALAM;
      // Titik paling terang di tengah, meredup ke tepi: fokus mata ke kartu.
      jatuh[i] = 1 - Math.min(1, Math.hypot(vx, vz) * 1.55);
      fase[i] = Math.random() * Math.PI * 2;
    }
  }

  const geoCahaya = new THREE.BufferGeometry();
  geoCahaya.setAttribute('position', new THREE.BufferAttribute(posisi, 3));
  geoCahaya.setAttribute('color', new THREE.BufferAttribute(warna, 3));

  const matCahaya = new THREE.PointsMaterial({
    size: sempit ? 0.078 : 0.062,
    map: titik ?? undefined,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    vertexColors: true,
    sizeAttenuation: true,
  });

  const bidang = new THREE.Points(geoCahaya, matCahaya);
  bidang.rotation.x = -0.34;
  bidang.position.y = -0.3;
  scene.add(bidang);

  // Pantulan samar di bawah: geometri yang sama, dicerminkan dan diredupkan.
  // Ini yang mengisi separuh bawah layar sehingga halaman tidak terasa kosong.
  const matPantul = matCahaya.clone();
  matPantul.size = matCahaya.size * 0.75;
  matPantul.opacity = 0.32;
  const pantul = new THREE.Points(geoCahaya, matPantul);
  pantul.rotation.x = bidang.rotation.x;
  pantul.position.y = -2.9;
  pantul.scale.set(1, -0.5, 1);
  scene.add(pantul);

  // ------------------------------------------------------------------- debu jauh
  const jmlDebu = sempit ? 240 : 460;
  const posDebu = new Float32Array(jmlDebu * 3);
  const lajuDebu = new Float32Array(jmlDebu);
  for (let d = 0; d < jmlDebu; d++) {
    posDebu[d * 3] = (Math.random() - 0.5) * 40;
    posDebu[d * 3 + 1] = Math.random() * 12 - 3;
    posDebu[d * 3 + 2] = Math.random() * 30 - 24;
    lajuDebu[d] = 0.35 + Math.random() * 1.1;
  }
  const geoDebu = new THREE.BufferGeometry();
  geoDebu.setAttribute('position', new THREE.BufferAttribute(posDebu, 3));
  const matDebu = new THREE.PointsMaterial({
    size: 0.12,
    map: titik ?? undefined,
    color: 0xa8dcff,
    transparent: true,
    opacity: 0.5,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    sizeAttenuation: true,
  });
  const debu = new THREE.Points(geoDebu, matDebu);
  scene.add(debu);

  // ----------------------------------------------------------------- sorot merek
  const sorotTex = (() => {
    const c = document.createElement('canvas');
    c.width = c.height = 256;
    const g = c.getContext('2d');
    if (!g) return null;
    const grd = g.createRadialGradient(128, 128, 0, 128, 128, 128);
    grd.addColorStop(0, 'rgba(90,175,255,0.85)');
    grd.addColorStop(0.45, 'rgba(0,92,170,0.35)');
    grd.addColorStop(1, 'rgba(0,40,90,0)');
    g.fillStyle = grd;
    g.fillRect(0, 0, 256, 256);
    return new THREE.CanvasTexture(c);
  })();

  const matSorot = new THREE.SpriteMaterial({
    map: sorotTex ?? undefined,
    transparent: true,
    opacity: 0.55,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const sorot = new THREE.Sprite(matSorot);
  sorot.scale.set(30, 20, 1);
  sorot.position.set(-3, -4.5, -14);
  scene.add(sorot);

  // ------------------------------------------------------------------- interaksi
  const sasaran = { x: 0, y: 0 };
  const halus = { x: 0, y: 0 };
  let energi = 0;

  const geser = (e: PointerEvent) => {
    sasaran.x = (e.clientX / Math.max(1, window.innerWidth) - 0.5) * 2;
    sasaran.y = (e.clientY / Math.max(1, window.innerHeight) - 0.5) * 2;
    energi = Math.min(1, energi + 0.14);
  };
  window.addEventListener('pointermove', geser, { passive: true });

  // ---------------------------------------------------------------------- ukuran
  const ukur = () => {
    const w = canvas.clientWidth || window.innerWidth;
    const h = canvas.clientHeight || window.innerHeight;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(w, h, false);
    camera.aspect = w / Math.max(1, h);
    // Di layar tegak (ponsel) kamera mundur agar bidang tidak terpotong.
    const tegak = camera.aspect < 1;
    camera.position.z = tegak ? 13.4 : 9.4;
    camera.updateProjectionMatrix();
  };
  ukur();
  window.addEventListener('resize', ukur);
  const pengamat = new ResizeObserver(ukur);
  pengamat.observe(canvas);

  // -------------------------------------------------------------------- animasi
  const jam = new THREE.Clock();
  let raf = 0;
  let t = 0;

  const gambar = () => {
    const dt = Math.min(jam.getDelta(), 0.05);
    t += dt;

    halus.x += (sasaran.x - halus.x) * Math.min(1, dt * 3.2);
    halus.y += (sasaran.y - halus.y) * Math.min(1, dt * 3.2);
    energi = Math.max(0, energi - dt * 0.55);

    const amp = 0.8 + energi * 0.7;

    let k = 0;
    for (let b = 0; b <= baris; b++) {
      for (let kol = 0; kol <= kolom; kol++, k++) {
        const x = posisi[k * 3];
        const z = posisi[k * 3 + 2];
        const y =
          Math.sin(x * 0.4 + t * 0.8 + fase[k] * 0.35) * amp * 0.55 +
          Math.cos(z * 0.52 - t * 0.62) * amp * 0.42 +
          Math.sin((x + z) * 0.19 + t * 0.42) * amp * 0.62;
        posisi[k * 3 + 1] = y;

        // Puncak gelombang menyala, lembah gelap; meredup ke tepi bidang.
        const nyala = Math.max(0, Math.min(1, y / (amp * 1.5) * 0.5 + 0.5)) * (0.22 + jatuh[k] * 0.78);
        cat.copy(cGelap).lerp(cTerang, nyala);
        warna[k * 3] = cat.r;
        warna[k * 3 + 1] = cat.g;
        warna[k * 3 + 2] = cat.b;
      }
    }
    geoCahaya.attributes.position.needsUpdate = true;
    geoCahaya.attributes.color.needsUpdate = true;

    const arrDebu = geoDebu.attributes.position.array as Float32Array;
    for (let d = 0; d < jmlDebu; d++) {
      arrDebu[d * 3 + 2] += lajuDebu[d] * dt * 2.2;
      if (arrDebu[d * 3 + 2] > 7) {
        arrDebu[d * 3 + 2] = -24;
        arrDebu[d * 3] = (Math.random() - 0.5) * 40;
        arrDebu[d * 3 + 1] = Math.random() * 12 - 3;
      }
    }
    geoDebu.attributes.position.needsUpdate = true;
    debu.rotation.y = t * 0.015;

    // Kamera bernapas pelan walau penunjuk diam (penting di ponsel).
    camera.position.x = halus.x * 1.6 + Math.sin(t * 0.15) * 0.55;
    camera.position.y = 3.6 - halus.y * 1.1 + Math.cos(t * 0.12) * 0.3;
    camera.lookAt(halus.x * 0.7, -0.9, 0);
    bidang.rotation.z = Math.sin(t * 0.09) * 0.03;
    pantul.rotation.z = bidang.rotation.z;

    renderer.render(scene, camera);
    if (!tenang && !document.hidden) raf = requestAnimationFrame(gambar);
  };

  if (tenang) {
    // Satu bingkai saja; halaman tetap punya latar bergaya, tanpa gerak.
    halus.x = 0.25;
    halus.y = 0.1;
    gambar();
  } else {
    raf = requestAnimationFrame(gambar);
  }

  const lihatTab = () => {
    if (tenang) return;
    if (document.hidden) {
      cancelAnimationFrame(raf);
      raf = 0;
    } else if (!raf) {
      jam.getDelta();
      raf = requestAnimationFrame(gambar);
    }
  };
  document.addEventListener('visibilitychange', lihatTab);

  return () => {
    cancelAnimationFrame(raf);
    document.removeEventListener('visibilitychange', lihatTab);
    window.removeEventListener('pointermove', geser);
    window.removeEventListener('resize', ukur);
    pengamat.disconnect();
    geoCahaya.dispose();
    geoDebu.dispose();
    matCahaya.dispose();
    matPantul.dispose();
    matDebu.dispose();
    matSorot.dispose();
    titik?.dispose();
    sorotTex?.dispose();
    renderer.dispose();
  };
}
