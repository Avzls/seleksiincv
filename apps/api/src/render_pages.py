"""Render halaman PDF/GAMBAR ke PNG base64 untuk rute multimodal.

Dipakai karena `pdftoppm.exe` TIDAK ada di mesin ini (cuma pdftotext) dan
kapabilitas model `pdf:false`. PyMuPDF (fitz) sudah terpasang di Python 3.13.

Usage: python render_pages.py <path_file> <max_pages> <dpi> [max_dim] [max_bytes]

`max_dim`      = sisi terpanjang gambar setelah diperkecil (default 1600).
`max_bytes`    = batas total base64 (0 = tanpa batas). Halaman berikutnya
                 dihentikan kalau sudah lewat, dan `truncated` jadi true.

Output: satu baris JSON:
{"images": ["<base64>", ...], "pages": N, "error": null, "truncated": false}
"""
import sys
import os
import json
import base64
import io

def emit(obj):
    print(json.dumps(obj), flush=True)

def main():
    path = sys.argv[1]
    max_pages = int(sys.argv[2]) if len(sys.argv) > 2 else 8
    dpi = int(sys.argv[3]) if len(sys.argv) > 3 else 130
    max_dim = int(sys.argv[4]) if len(sys.argv) > 4 else 1600
    max_bytes = int(sys.argv[5]) if len(sys.argv) > 5 else 0
    images = []

    # Batasi dimensi supaya payload tidak meledak. Rasio 1.375 = A4 (1.414)
    # dipotong sedikit, sama seperti cap 1600x2200 yang dipakai sebelumnya.
    def fit(im):
        im.thumbnail((max_dim, round(max_dim * 1.375)))
        return im

    def encode(im):
        buf = io.BytesIO()
        im.save(buf, format='PNG', optimize=True)
        return base64.b64encode(buf.getvalue()).decode('ascii')
    try:
        import fitz  # PyMuPDF
        from PIL import Image
        ext = os.path.splitext(path)[1].lower()
        if ext in ('.png', '.jpg', '.jpeg', '.webp', '.bmp'):
            with Image.open(path) as im:
                images.append(encode(fit(im.convert('RGB'))))
            emit({"images": images, "pages": 1, "error": None, "truncated": False})
            return
        if ext == '.pdf':
            doc = fitz.open(path)
            n = min(len(doc), max_pages)
            zoom = dpi / 72.0
            mat = fitz.Matrix(zoom, zoom)
            total = 0
            truncated = False
            for i in range(n):
                pix = doc.load_page(i).get_pixmap(matrix=mat, alpha=False)
                b64 = encode(fit(Image.open(io.BytesIO(pix.tobytes('png'))).convert('RGB')))
                if max_bytes and images and total + len(b64) > max_bytes:
                    truncated = True
                    break
                images.append(b64)
                total += len(b64)
            doc.close()
            emit({"images": images, "pages": len(images),
                  "error": None if images else 'PDF tanpa halaman',
                  "truncated": truncated})
            return
        emit({"images": [], "pages": 0, "error": f"Format tidak didukung untuk render: {ext}", "truncated": False})
    except Exception as e:
        emit({"images": [], "pages": 0, "error": f"{type(e).__name__}: {e}", "truncated": False})

if __name__ == '__main__':
    main()
