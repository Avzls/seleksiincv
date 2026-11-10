import { qualityGate, readCV, mimeFromName } from '../apps/api/src/reader.ts';
import mammoth from 'mammoth';
import fs from 'node:fs/promises';
import path from 'node:path';

const DIR = path.resolve('phase0/dataset');
const manifest = JSON.parse(await fs.readFile(path.join(DIR, 'manifest.json'), 'utf8'));

for (const tipe of ['ats', 'design']) {
  const docx = manifest.find((m: any) => m.tipe === tipe && m.file.endsWith('.docx'));
  const pdf = manifest.find((m: any) => m.tipe === tipe && m.file.endsWith('.pdf'));
  for (const m of [docx, pdf].filter(Boolean)) {
    const f = path.join(DIR, m.file);
    if (m.file.endsWith('.docx')) {
      const r = await mammoth.extractRawText({ path: f });
      const g = qualityGate(String(r.value ?? ''));
      console.log(`${m.id} ${m.tipe} DOCX len=${String(r.value ?? '').length} gate=${g.layak} alasan="${g.alasan}" pendek?=${g.indikasiDuaKolom} keyword=${g.keyword}`);
    } else {
      const rd = await readCV(f, mimeFromName(m.file));
      console.log(`${m.id} ${m.tipe} PDF  route=${rd.route} gate=${rd.gate.layak} alasan="${rd.gate.alasan}" imgs=${rd.images.length}`);
    }
  }
}
