"""Fase 0 — Generator golden dataset SINTETIS ber-ground-truth.

PERHATIAN JUJUR: ini BUKAN 100 CV asli pelamar. Dataset asli berlabel HRD
(plan.md §5) tetap wajib dikumpulkan sebelum angka akurasi final dipakai.
Dataset sintetis ini dipakai untuk regression test prompt/skema dan untuk
menguji seluruh jalur pipeline (teks / multimodal / gagal baca).

Komposisi: 40 ATS-friendly (PDF teks + sebagian DOCX), 40 full-design
(PDF dua kolom), 20 scan (PNG, 3 di antaranya sengaja buram -> Gagal Baca).

Output:
  phase0/dataset/cv_XXXX.<ext>
  phase0/dataset/ground_truth.json
  phase0/dataset/manifest.json
"""
import os
import json
import random
import math
import io
import sys

ROOT = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(ROOT, 'dataset')
os.makedirs(OUT, exist_ok=True)
random.seed(20261105)

FIRST = ['Budi', 'Siti', 'Andi', 'Dewi', 'Rizky', 'Nur', 'Agus', 'Maya', 'Fajar', 'Lina',
         'Dian', 'Rian', 'Putri', 'Bagas', 'Intan', 'Yusuf', 'Ayu', 'Dimas', 'Sari', 'Tegar']
LAST = ['Santoso', 'Aminah', 'Pratama', 'Lestari', 'Ramadhan', 'Hayati', 'Setiawan',
        'Kusuma', 'Nugroho', 'Wulandari', 'Hidayat', 'Pangestu', 'Anggraini', 'Wibowo']
CITIES = ['Jakarta', 'Bekasi', 'Bandung', 'Surabaya', 'Tangerang', 'Yogyakarta', 'Depok']
JURUSAN = ['Teknik Informatika', 'Sistem Informasi', 'Manajemen', 'Akuntansi',
           'Teknik Industri', 'Psikologi', 'Ilmu Komunikasi', 'Statistika']
UNIV = ['Universitas Indonesia', 'Institut Teknologi Bandung', 'Universitas Gadjah Mada',
        'Universitas Brawijaya', 'Universitas Padjadjaran', 'Universitas Diponegoro',
        'Universitas Airlangga', 'Institut Pertanian Bogor']
JENJANG = ['S1', 'S1', 'S1', 'S1', 'D3', 'S2', 'SMA', 'S2']
SKILLS_POOL = ['MS Excel', 'SQL', 'HRIS', 'Python', 'Power BI', 'Tableau',
               'Photoshop', 'SAP', 'Google Sheets', 'SPSS']
SERTIF = ['Brevet A', 'Brevet B', 'TOEFL', 'BNSP HRD', 'ISO 9001', '-']
BAHASA = [('Inggris', 'Mahir'), ('Inggris', 'Menengah'), ('Inggris', 'Pemula'),
          ('Mandarin', 'Dasar'), ('Jepang', 'Menengah')]
POSISI = ['Staff HRD', 'HR Officer', 'Admin HR', 'Recruiter', 'Staff Admin',
          'Asisten Manager', 'Data Analyst', 'Customer Service']
PERUSAHAAN = ['PT Aneka Karya', 'PT Bumi Sentosa', 'CV Cahaya Abadi', 'PT Delta Prima',
              'PT Estu Nusantara', 'PT Fajar Mandiri', 'PT Graha Utama']

CRITERIA = [
    {"id": "r1", "field": "umur", "op": "lte", "value": 32, "required": True, "weight": 0, "sort": 0},
    {"id": "r2", "field": "pendidikan_min", "op": "gte", "value": "S1", "required": True, "weight": 0, "sort": 1},
    {"id": "r3", "field": "ipk", "op": "gte", "value": 3.0, "required": True, "weight": 0, "sort": 2},
    {"id": "r4", "field": "skill", "op": "has_any", "value": ["Excel", "SQL"], "required": True, "weight": 0, "sort": 3},
    {"id": "r5", "field": "pengalaman_bulan", "op": "gte", "value": 24, "required": True, "weight": 0, "sort": 4},
    {"id": "r6", "field": "domisili", "op": "in_any", "value": ["Jakarta", "Bekasi"], "required": False, "weight": 1, "sort": 5},
    {"id": "r7", "field": "sertifikasi", "op": "has_any", "value": ["Brevet A"], "required": False, "weight": 1, "sort": 6},
]
CUSTOMS = [{"key": "punya_sim_a", "question": "Apakah kandidat memiliki SIM A?", "type": "boolean"}]
EXPERIENCE_CONFIG = {"counted_types": ["full_time", "kontrak"], "position_alias": "Staff HRD"}


def make_person(i):
    r = random.Random(1000 + i)
    nama = f"{r.choice(FIRST)} {r.choice(LAST)}"
    y = r.randint(1988, 2001)
    mo = r.randint(1, 12)
    d = r.randint(1, 28)
    tgl = f"{y:04d}-{mo:02d}-{d:02d}"
    kota = r.choice(CITIES)
    jenjang = r.choice(JENJANG)
    jurusan = r.choice(JURUSAN)
    univ = r.choice(UNIV)
    ipk = round(r.uniform(2.40, 3.92), 2)
    skala = 4.0
    th_lulus = r.randint(2012, 2021)

    # Kadang IPK tidak ditulis -> GROUND TRUTH juga null. Jangan simpan data
    # "rahasia" yang tidak ada di CV: HRD yang melabeli CV asli juga tidak
    # akan mengetahuinya. Kriteria IPK jadi unknown -> Perlu Review.
    ipk_tertulis = r.random() > 0.10
    bukti_pendidikan = (
        f"{jenjang} {jurusan} {univ} {th_lulus} IPK {ipk:.2f}"
        if ipk_tertulis else f"{jenjang} {jurusan} {univ} {th_lulus}"
    )
    edu = {
        "jenjang": jenjang, "institusi": univ, "jurusan": jurusan,
        "ipk": ipk if ipk_tertulis else None,
        "ipk_skala": skala if ipk_tertulis else None,
        "tahun_lulus": th_lulus,
        "bukti": bukti_pendidikan,
    }

    exp = []
    n_exp = r.randint(1, 3)
    start_y = r.randint(max(2014, th_lulus), 2022)
    cursor = start_y * 12 + r.randint(1, 6)
    for j in range(n_exp):
        s_y, s_m = divmod(cursor - 1, 12)
        s_m += 1
        dur = r.randint(8, 30)
        e = cursor + dur
        e_y, e_m = divmod(e - 1, 12)
        e_m += 1
        selesai = f"{e_y:04d}-{e_m:02d}"
        if e_y >= 2026:
            selesai = "sekarang"
        tipe = r.choice(['full_time', 'full_time', 'full_time', 'kontrak', 'magang'])
        pos = r.choice(POSISI)
        pt = r.choice(PERUSAHAAN)
        mulai = f"{s_y:04d}-{s_m:02d}"
        exp.append({
            "perusahaan": pt, "posisi": pos, "mulai": mulai, "selesai": selesai,
            "tipe": tipe,
            "bukti": f"{pt} {pos} {mulai} s.d {selesai}",
        })
        cursor = e + r.randint(0, 4)
        if e_y > 2026:
            break

    skills = r.sample(SKILLS_POOL, r.randint(2, 5))
    sertifikasi = [x for x in [r.choice(SERTIF)] if x != '-']
    bhs = list(r.choice(BAHASA))
    punya_sim = r.random() > 0.45

    gt = {
        "nama": nama,
        "tanggal_lahir": tgl,
        "domisili": kota,
        "pendidikan": [edu],
        "pengalaman": exp,
        "skills": skills,
        "sertifikasi": sertifikasi,
        "bahasa": [{"nama": bhs[0], "level": bhs[1]}],
        "custom": {"punya_sim_a": {
            "nilai": punya_sim,
            "bukti": "Memiliki SIM A" if punya_sim else "Tidak memiliki SIM A",
        }},
    }
    return gt, {"ipk_tertulis": ipk_tertulis, "punya_sim": punya_sim}


def cv_lines(gt, meta):
    """Baris teks CV. String `bukti` di ground truth PERSIS muncul di sini."""
    L = []
    L.append(f"NAMA: {gt['nama']}")
    L.append(f"TANGGAL LAHIR: {gt['tanggal_lahir']}")
    L.append(f"DOMISILI: {gt['domisili']}")
    L.append("KONTAK: kandidat.contoh@email.com | 081234567890")
    L.append("")
    L.append("RINGKASAN")
    L.append("Profesional dengan pengalaman kerja dan kemampuan analisis data.")
    L.append("")
    L.append("PENDIDIKAN")
    e = gt['pendidikan'][0]
    if meta['ipk_tertulis']:
        L.append(f"{e['bukti']} (skala {e['ipk_skala']:.1f})")
    else:
        L.append(f"{e['jenjang']} {e['jurusan']} {e['institusi']} {e['tahun_lulus']}")
    L.append("")
    L.append("PENGALAMAN KERJA")
    for p in gt['pengalaman']:
        L.append(f"{p['bukti']} ({p['tipe']})")
    L.append("")
    L.append("KEAHLIAN")
    L.append(", ".join(gt['skills']))
    L.append("")
    L.append("SERTIFIKASI")
    L.append(", ".join(gt['sertifikasi']) if gt['sertifikasi'] else "Tidak ada")
    L.append("")
    L.append("BAHASA")
    b = gt['bahasa'][0]
    L.append(f"{b['nama']} - {b['level']}")
    L.append("")
    L.append("KETERANGAN TAMBAHAN")
    L.append(gt['custom']['punya_sim_a']['bukti'])
    return L


# ---------- Renderer ----------
def write_ats_pdf(path, lines):
    from reportlab.lib.pagesizes import A4
    from reportlab.pdfgen import canvas
    c = canvas.Canvas(path, pagesize=A4)
    w, h = A4
    y = h - 55
    c.setFont('Helvetica', 10.5)
    for ln in lines:
        if y < 55:
            c.showPage(); c.setFont('Helvetica', 10.5); y = h - 55
        if ln and ln.isupper() is False and ln.startswith(('NAMA:', 'TANGGAL', 'DOMISILI')):
            c.setFont('Helvetica-Bold', 11)
        c.drawString(50, y, ln)
        c.setFont('Helvetica', 10.5)
        y -= 16
    c.save()


def write_ats_docx(path, lines):
    from docx import Document
    doc = Document()
    for ln in lines:
        doc.add_paragraph(ln if ln else ' ')
    doc.save(path)


def wrap_words(text, width_chars):
    """Potong per KATA, bukan per karakter — jangan merusak tanggal/nama/posisi."""
    if not text:
        return [' ']
    out, cur = [], ''
    for word in text.split(' '):
        cand = (cur + ' ' + word).strip()
        if len(cand) > width_chars and cur:
            out.append(cur)
            cur = word
        else:
            cur = cand
    if cur:
        out.append(cur)
    return out or [' ']


def write_design_pdf(path, lines):
    """Full-design: sidebar + dua kolom dekoratif.

    PENTING: generator TIDAK boleh merusak teks di sumber. Yang bikin urutan
    baca kacau harus murni LAYOUT (sidebar + kotak + dua kolom), bukan potongan
    kata. Kalau tidak, Fase 0 mengukur bug generator, bukan kemampuan router.
    Ekspektasi: gate kualitas menolak teks ini -> rute B multimodal.
    """
    from reportlab.lib.pagesizes import A4
    from reportlab.lib.colors import HexColor
    from reportlab.pdfgen import canvas
    c = canvas.Canvas(path, pagesize=A4)
    w, h = A4
    c.setFillColor(HexColor('#005CAA'))
    c.rect(0, 0, 175, h, fill=1, stroke=0)
    c.setFillColor(HexColor('#FFFFFF'))
    c.setFont('Helvetica-Bold', 15)
    c.drawString(18, h - 70, 'CURRICULUM')
    c.drawString(18, h - 90, 'VITAE')
    c.setFont('Helvetica', 9)
    c.drawString(18, h - 130, 'PORTOFOLIO')
    c.drawString(18, h - 148, 'PROFESIONAL')
    c.drawString(18, h - 166, '2026')

    c.setFillColor(HexColor('#0F1B2D'))
    y = h - 55
    x = 200
    col_w = 24  # karakter per baris, tapi potongnya per kata
    for ln in lines:
        chunks = wrap_words(ln, col_w)
        for ch in chunks:
            if y < 60:
                c.showPage()
                c.setFillColor(HexColor('#005CAA')); c.rect(0, 0, 175, h, fill=1, stroke=0)
                c.setFillColor(HexColor('#0F1B2D')); y = h - 55
            c.setFillColor(HexColor('#E6F0F9'))
            c.roundRect(x - 5, y - 4, w - x - 35, 13, 3, fill=1, stroke=0)
            c.setFillColor(HexColor('#0F1B2D'))
            c.setFont('Helvetica-Bold' if ln and ln.isupper() else 'Helvetica', 8.6)
            c.drawString(x, y, ch)
            y -= 13
        y -= 3
    c.save()


def write_scan_png(path, lines, buram=False):
    from PIL import Image, ImageDraw, ImageFont, ImageFilter
    W, H = 1240, 1754
    img = Image.new('RGB', (W, H), (252, 251, 247))
    d = ImageDraw.Draw(img)
    font = ImageFont.truetype('arial.ttf', 25) if os.name == 'nt' else ImageFont.load_default()
    try:
        font = ImageFont.truetype('C:\\Windows\\Fonts\\arial.ttf', 25)
        bold = ImageFont.truetype('C:\\Windows\\Fonts\\arialbd.ttf', 30)
    except Exception:
        bold = font
    y = 90
    for i, ln in enumerate(lines):
        if y > H - 90:
            break
        d.text((95, y), ln if ln else ' ', fill=(28, 32, 38), font=bold if (ln and ln.isupper()) else font)
        y += 42 if ln else 24
    # Noise + sedikit rotasi supaya menyerupai hasil scan.
    if buram:
        img = img.filter(ImageFilter.GaussianBlur(radius=3.6))
        img = img.rotate(2.4, expand=False, fillcolor=(250, 249, 245))
    else:
        img = img.rotate(random.uniform(-0.8, 0.8), expand=False, fillcolor=(252, 251, 247))
        px = img.load()
        for _ in range(2600):
            xx = random.randint(0, W - 1); yy = random.randint(0, H - 1)
            v = random.randint(225, 250)
            px[xx, yy] = (v, v, v - 3)
    img.save(path, 'PNG', optimize=True)


def main():
    gt_all = {}
    manifest = []
    plan = (['ats'] * 40) + (['design'] * 40) + (['scan'] * 20)
    random.shuffle(plan)
    buram_idx = set(random.sample([i for i, t in enumerate(plan) if t == 'scan'], 3))

    for i, tipe in enumerate(plan, start=1):
        gt, meta = make_person(i)
        lines = cv_lines(gt, meta)
        idx = f"{i:04d}"
        if tipe == 'ats':
            # 10 dari 40 ATS dibuat DOCX untuk menguji jalur mammoth.
            if i % 4 == 0:
                fn = f"cv_{idx}.docx"; write_ats_docx(os.path.join(OUT, fn), lines)
            else:
                fn = f"cv_{idx}.pdf"; write_ats_pdf(os.path.join(OUT, fn), lines)
        elif tipe == 'design':
            fn = f"cv_{idx}.pdf"; write_design_pdf(os.path.join(OUT, fn), lines)
        else:
            fn = f"cv_{idx}.png"; write_scan_png(os.path.join(OUT, fn), lines, buram=(i - 1) in buram_idx)

        expect_readable = not ((i - 1) in buram_idx)
        gt_all[idx] = gt
        manifest.append({
            "id": idx, "file": fn, "tipe": tipe,
            "expect_readable": expect_readable,
            "ipk_tertulis": meta['ipk_tertulis'],
            "ground_truth": gt,
        })

    with open(os.path.join(OUT, 'ground_truth.json'), 'w', encoding='utf8') as f:
        json.dump({"criteria": CRITERIA, "customs": CUSTOMS,
                   "experience_config": EXPERIENCE_CONFIG, "items": gt_all}, f, ensure_ascii=False, indent=2)
    with open(os.path.join(OUT, 'manifest.json'), 'w', encoding='utf8') as f:
        json.dump(manifest, f, ensure_ascii=False, indent=2)
    print(json.dumps({
        "total": len(manifest),
        "ats": sum(1 for m in manifest if m['tipe'] == 'ats'),
        "design": sum(1 for m in manifest if m['tipe'] == 'design'),
        "scan": sum(1 for m in manifest if m['tipe'] == 'scan'),
        "docx": sum(1 for m in manifest if m['file'].endswith('.docx')),
        "sengaja_buram": len(buram_idx),
        "out": OUT,
    }, indent=2))


if __name__ == '__main__':
    main()
