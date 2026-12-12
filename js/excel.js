// Impor dari file Excel lama & ekspor rekap ke Excel (format kolom sama seperti file asli)
/* global XLSX */
import { CATEGORIES, catById, BULAN } from './config.js';
import { uid } from './db.js';

const norm = (s) => String(s ?? '').toLowerCase().replace(/\s+/g, ' ').replace(/[é]/g, 'e').trim();
const pad = (n) => String(n).padStart(2, '0');

const BULAN_MAP = { jan: 1, feb: 2, mar: 3, apr: 4, mei: 5, may: 5, jun: 6, jul: 7, agu: 8, agt: 8, aug: 8, sep: 9, okt: 10, oct: 10, nov: 11, des: 12, dec: 12 };

export function parseTanggal(v) {
  if (v == null || v === '') return '';
  if (typeof v === 'number') {
    const d = XLSX.SSF.parse_date_code(v);
    if (d) return `${d.y}-${pad(d.m)}-${pad(d.d)}`;
  }
  if (v instanceof Date && !isNaN(v)) return `${v.getFullYear()}-${pad(v.getMonth() + 1)}-${pad(v.getDate())}`;
  const s = norm(v);
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) return `${m[1]}-${pad(m[2])}-${pad(m[3])}`;
  m = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})/);
  if (m) return `${m[3]}-${pad(m[2])}-${pad(m[1])}`;
  m = s.match(/^(\d{1,2})\s+([a-z]+)\s+(\d{4})/);
  if (m) { const mo = BULAN_MAP[m[2].slice(0, 3)]; if (mo) return `${m[3]}-${pad(mo)}-${pad(m[1])}`; }
  return '';
}

function normHp(v) {
  if (v == null || v === '') return '';
  let s = typeof v === 'number' ? String(Math.round(v)) : String(v).trim();
  if (/^8\d{7,}$/.test(s)) s = '0' + s;
  return s;
}

function headerKey(h) {
  const s = norm(h);
  if (!s) return null;
  if (s === 'no' || s === 'no.') return 'no';
  if (s.startsWith('tanggal')) return 'tanggal';
  if (s.startsWith('wilayah')) return 'wilayah';
  if (/^nama (sekolah|instansi|perusahaan|cafe|caf)/.test(s)) return 'nama';
  if (s.startsWith('alamat')) return 'alamat';
  if (s.startsWith('nama guru') || s.startsWith('nama yang ditemui')) return 'kontak';
  if (s.startsWith('no hp') || s.startsWith('no. hp') || s === 'hp') return 'noHp';
  if (s.startsWith('jenis kegiatan')) return 'jenisKegiatan';
  if (s.startsWith('jumlah mahasiswa')) return 'jumlahMahasiswa';
  if (s.startsWith('dokumentasi')) return 'dokumentasiLink';
  if (s.startsWith('asal sekolah')) return 'asalSekolah';
  if (s.startsWith('daerah')) return 'daerah';
  if (s.startsWith('propinsi') || s.startsWith('provinsi')) return 'propinsi';
  if (s.startsWith('jlh mhs') || s.startsWith('jumlah mhs') || s === 'jumlah') return 'jumlah';
  if (s.startsWith('petugas')) return 'petugas';
  if (s.startsWith('keterangan')) return 'keterangan';
  return null;
}

function detectSheetType(name) {
  const s = norm(name);
  if (s.startsWith('mhs') || s.includes('mahasiswa')) return 'mahasiswa';
  if (s.includes('kegiatan') || s.includes('promosi')) return 'promosi';
  for (const c of CATEGORIES) if (s.startsWith(c.id) || s.startsWith(norm(c.label)) || s.startsWith(norm(c.sheet))) return c.id;
  return null;
}

function sheetRows(ws) {
  const rows = XLSX.utils.sheet_to_json(ws, { header: 1, raw: true, defval: null, blankrows: false });
  // Isi sel gabungan (merged) ke semua baris, mis. kolom Wilayah
  const range = XLSX.utils.decode_range(ws['!ref'] || 'A1');
  for (const m of ws['!merges'] || []) {
    const v = ws[XLSX.utils.encode_cell(m.s)]?.v;
    if (v == null || m.s.r < 2) continue;
    for (let r = m.s.r; r <= m.e.r; r++) for (let c = m.s.c; c <= m.e.c; c++) {
      const ri = r - range.s.r;
      if (!rows[ri]) continue;
      if (rows[ri][c - range.s.c] == null) rows[ri][c - range.s.c] = v;
    }
  }
  return rows;
}

// Membaca workbook, mengembalikan daftar sheet + baris hasil pemetaan (belum disimpan)
export async function readWorkbook(file) {
  const buf = await file.arrayBuffer();
  const wb = XLSX.read(buf, { type: 'array', cellDates: false });
  const result = [];
  const seenCat = new Set();
  for (const name of wb.SheetNames) {
    const type = detectSheetType(name);
    if (!type) continue;
    const rows = sheetRows(wb.Sheets[name]);
    let hIdx = rows.findIndex((r, i) => i < 12 && r && r.some((c) => ['tanggal', 'asalSekolah', 'nama'].includes(headerKey(c))));
    if (hIdx < 0) continue;
    const keys = rows[hIdx].map(headerKey);
    const items = [];
    const yearMatch = name.match(/20\d\d/) || String(rows[0]?.find((c) => c) || '').match(/20\d\d/);
    for (const r of rows.slice(hIdx + 1)) {
      if (!r) continue;
      const o = {};
      keys.forEach((k, i) => { if (k && k !== 'no' && r[i] != null && r[i] !== '') o[k] = r[i]; });
      // Cari link Drive di kolom mana pun (mis. sheet Perusahaan menaruhnya di kolom Jenis Kegiatan)
      for (const k of Object.keys(o)) {
        if (typeof o[k] === 'string' && /^https?:\/\//i.test(o[k].trim()) && k !== 'dokumentasiLink') {
          o.dokumentasiLink = o.dokumentasiLink || o[k].trim(); delete o[k];
        }
      }
      if (type === 'mahasiswa') {
        if (!o.asalSekolah || (typeof o.jumlah === 'string' && o.jumlah.startsWith('='))) continue;
        items.push({
          id: uid(), asalSekolah: String(o.asalSekolah).trim(), daerah: String(o.daerah || '').trim(),
          propinsi: String(o.propinsi || '').trim(), jumlah: Number(o.jumlah) || 0,
          tahun: yearMatch ? +yearMatch[0] : new Date().getFullYear(),
        });
      } else {
        if (!o.nama && !o.alamat && !o.jenisKegiatan) continue;
        const str = (v) => String(v ?? '').replace(/\s+\n/g, '\n').trim();
        items.push({
          id: uid(), kategori: type, tanggal: parseTanggal(o.tanggal), wilayah: str(o.wilayah),
          nama: str(o.nama), alamat: str(o.alamat), kontak: str(o.kontak), noHp: normHp(o.noHp),
          jenisKegiatan: str(o.jenisKegiatan), jumlahMahasiswa: o.jumlahMahasiswa != null ? Number(o.jumlahMahasiswa) || null : null,
          dokumentasiLink: str(o.dokumentasiLink), petugas: str(o.petugas), keterangan: str(o.keterangan),
          createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), imported: true,
        });
      }
    }
    const dup = seenCat.has(type);
    seenCat.add(type);
    result.push({ sheet: name, type, label: type === 'mahasiswa' ? 'Data Mahasiswa Baru' : catById(type).label, items, defaultOn: !dup });
  }
  return result;
}

export const reportKey = (r) => [r.kategori, r.tanggal, norm(r.nama || r.alamat), norm(r.jenisKegiatan)].join('|');

function fmtTglCell(t) {
  if (!t) return '';
  const [y, m, d] = t.split('-').map(Number);
  return { t: 'd', v: new Date(Date.UTC(y, m - 1, d)), z: 'dd/mm/yyyy' };
}

// Ekspor laporan ke Excel: satu sheet per kategori + sheet data mahasiswa
export function exportWorkbook({ reports, mahasiswa, files, periodLabel, filename }) {
  const wb = XLSX.utils.book_new();
  for (const c of CATEGORIES) {
    const list = reports.filter((r) => r.kategori === c.id).sort((a, b) => (a.tanggal || '').localeCompare(b.tanggal || ''));
    const header = ['No', 'Tanggal', 'Wilayah', c.nameLabel, 'Alamat', c.contactLabel, 'NO HP', 'Jenis Kegiatan',
      ...c.extra.map((e) => e.label), 'Dokumentasi', 'Jumlah File', 'Petugas', 'Keterangan'];
    const aoa = [[`${c.title} ${periodLabel}`], header];
    list.forEach((r, i) => {
      const nFiles = files.filter((f) => f.reportId === r.id).length;
      aoa.push([i + 1, fmtTglCell(r.tanggal), r.wilayah, r.nama, r.alamat, r.kontak, r.noHp, r.jenisKegiatan,
        ...c.extra.map((e) => r[e.key] ?? ''), r.driveFolderLink || r.dokumentasiLink || '', nFiles || '', r.petugas, r.keterangan]);
    });
    const ws = XLSX.utils.aoa_to_sheet(aoa, { cellDates: true });
    ws['!merges'] = [{ s: { r: 0, c: 0 }, e: { r: 0, c: header.length - 1 } }];
    ws['!cols'] = header.map((h) => ({ wch: { No: 5, Tanggal: 12, 'NO HP': 15, Dokumentasi: 45, 'Jumlah File': 10 }[h] || (h.startsWith('Nama') || h === 'Alamat' ? 32 : 18) }));
    // Link dokumentasi bisa diklik
    const docCol = header.indexOf('Dokumentasi');
    list.forEach((r, i) => {
      const link = r.driveFolderLink || r.dokumentasiLink;
      if (link) { const ref = XLSX.utils.encode_cell({ r: i + 2, c: docCol }); ws[ref].l = { Target: link }; }
    });
    XLSX.utils.book_append_sheet(wb, ws, c.sheet.slice(0, 31));
  }
  if (mahasiswa?.length) {
    const list = [...mahasiswa].sort((a, b) => a.asalSekolah.localeCompare(b.asalSekolah));
    const aoa = [['DATA JUMLAH MAHASISWA BARU DAN ASAL SEKOLAH'], ['NO.', 'ASAL SEKOLAH', 'DAERAH', 'PROPINSI', 'TAHUN', 'JLH MHS']];
    list.forEach((m, i) => aoa.push([i + 1, m.asalSekolah, m.daerah, m.propinsi, m.tahun, m.jumlah]));
    aoa.push(['', 'TOTAL', '', '', '', { f: `SUM(F3:F${list.length + 2})` }]);
    const ws = XLSX.utils.aoa_to_sheet(aoa);
    ws['!cols'] = [{ wch: 6 }, { wch: 45 }, { wch: 20 }, { wch: 20 }, { wch: 8 }, { wch: 10 }];
    XLSX.utils.book_append_sheet(wb, ws, 'Mahasiswa Baru');
  }
  XLSX.writeFile(wb, filename);
}

export function periodText(year, month) {
  if (!year) return 'Semua Periode';
  if (month) return `Periode ${BULAN[month - 1]} ${year}`;
  return `Periode Januari - Desember ${year}`;
}
