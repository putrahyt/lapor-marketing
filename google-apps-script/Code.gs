/**
 * SERVER APLIKASI LAPOR MARKETING (Google Apps Script)
 * ------------------------------------------------------------
 * Dipasang SEKALI di akun Google marketing. Semua petugas cukup memakai aplikasi
 * tanpa login Google: foto & data otomatis masuk ke Google Drive akun ini.
 *
 * Yang perlu diubah hanya KODE_AKSES di bawah (bebas, mis. "marketing2026").
 * Kode ini dimasukkan sekali di aplikasi setiap HP/laptop petugas.
 */
const KODE_AKSES = 'GANTI-KODE-INI';

// Opsional
const NAMA_FOLDER_UTAMA = 'Laporan Kegiatan Marketing';
const NAMA_SPREADSHEET = 'Data Aplikasi Lapor Marketing';
const STRUKTUR_FOLDER = 'kategori-bulan'; // 'kategori-bulan' | 'kategori' | 'datar'

/* ====================== Jangan diubah di bawah ini ====================== */
const BULAN = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];
const KATEGORI = {
  sekolah: { label: 'Sekolah', nama: 'Nama Sekolah', kontak: 'Nama Guru', extra: [['jumlahMahasiswa', 'Jumlah Mahasiswa']] },
  dinas: { label: 'Dinas', nama: 'Nama Instansi', kontak: 'Nama yang Ditemui', extra: [] },
  perusahaan: { label: 'Perusahaan', nama: 'Nama Perusahaan', kontak: 'Nama yang Ditemui', extra: [] },
  cafe: { label: 'Cafe', nama: 'Nama Café', kontak: 'Nama yang Ditemui', extra: [] },
  promosi: { label: 'Kegiatan Promosi', nama: 'Nama Instansi / Lokasi', kontak: 'Nama yang Ditemui', extra: [] },
};
const JENIS_AWAL = {
  sekolah: ['SOSIALISASI', 'MOU', 'MOA & IA', 'PENAWARAN KELAS MITRA', 'SOSIALISASI & KELAS MITRA', 'SOSIALISASI & MENGANTAR SURAT UNDANGAN PERLOMBAAN GEBYAR TGD', 'BAGI BROSUR SEPULANG UJIAN', 'KEGIATAN PENSI & BAGI BROSUR', 'EVENT PELATIHAN DESAIN GRAFIS', 'EVENT PELATIHAN DESAIN WEB', 'SEMINAR MOTIVASI & SOSIALISASI', 'PELATIHAN GURU (AI DIGITAL)', 'PROGRAM KELAS MITRA'],
  dinas: ['SOSIALISASI MITRA', 'AUDIENSI MITRA', 'FOLLOW UP HASIL AUDIENSI', 'KELAS MITRA', 'KOORDINASI KEGIATAN'],
  perusahaan: ['SOSIALISASI MITRA', 'PROGRAM KELAS MITRA', 'BAGI BROSUR PERUSAHAAN', 'AUDIENSI MITRA'],
  cafe: ['Promosi dan Isi Hiburan', 'Promosi', 'Bagi Brosur'],
  promosi: ['Kegiatan Marketing Promosi', 'Pemasangan Spanduk', 'Bagi Brosur setelah UTBK', 'Sosialisasi dan pembagian brosur di kelas', 'Program Kelas Mitra dan Bagi Brosur Perusahaan', 'Sosialisasi Mitra', 'Car Free Day / Car Free Night'],
};
const NUM = ['jumlahMahasiswa', 'jumlahFile', 'lat', 'lng', 'tahun', 'jumlah', 'urutan'];

function tabs() {
  const list = Object.keys(KATEGORI).map(function (id) {
    const c = KATEGORI[id];
    return {
      title: c.label, store: 'reports', kategori: id,
      cols: [['id', 'ID'], ['tanggal', 'Tanggal'], ['wilayah', 'Wilayah'], ['nama', c.nama], ['alamat', 'Alamat'], ['kontak', c.kontak], ['noHp', 'NO HP'], ['jenisKegiatan', 'Jenis Kegiatan']]
        .concat(c.extra)
        .concat([['driveFolderLink', 'Dokumentasi (Folder Drive)'], ['dokumentasiLink', 'Link Dokumentasi Lain'], ['jumlahFile', 'Jumlah File'], ['petugas', 'Petugas'], ['keterangan', 'Keterangan'], ['lat', 'Lat'], ['lng', 'Lng'], ['driveFolderId', 'ID Folder Drive'], ['createdAt', 'Dibuat'], ['updatedAt', 'Diubah']]),
    };
  });
  list.push({ title: 'Mahasiswa Baru', store: 'mahasiswa', cols: [['id', 'ID'], ['asalSekolah', 'Asal Sekolah'], ['daerah', 'Daerah'], ['propinsi', 'Provinsi'], ['tahun', 'Tahun'], ['jumlah', 'Jumlah Mahasiswa'], ['updatedAt', 'Diubah']] });
  list.push({ title: 'Jenis Kegiatan', store: 'jenis', cols: [['id', 'ID'], ['kategori', 'Kategori'], ['nama', 'Jenis Kegiatan'], ['urutan', 'Urutan'], ['updatedAt', 'Diubah']] });
  return list;
}

/* ---------------- Pintu masuk web app ---------------- */
function doGet() {
  return json({ ok: true, app: 'lapor-marketing', pesan: 'Server Lapor Marketing aktif.' });
}

function doPost(e) {
  let out;
  try {
    const req = JSON.parse(e.postData.contents);
    if (String(req.key || '') !== KODE_AKSES) throw new Error('Kode akses salah. Periksa kode di Pengaturan aplikasi.');
    if (req.action === 'ping') out = ping();
    else if (req.action === 'upload') out = upload(req);
    else if (req.action === 'sync') out = sync(req);
    else throw new Error('Aksi tidak dikenal');
  } catch (err) {
    out = { ok: false, error: String((err && err.message) || err) };
  }
  return json(out);
}

function json(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}

function ping() {
  const ss = spreadsheet();
  return { ok: true, akun: Session.getEffectiveUser().getEmail(), folderUrl: rootFolder().getUrl(), sheetUrl: ss.getUrl() };
}

/* ---------------- Folder Drive ---------------- */
function rootFolder() {
  const props = PropertiesService.getScriptProperties();
  const id = props.getProperty('ROOT_ID');
  if (id) {
    try { const f = DriveApp.getFolderById(id); if (!f.isTrashed()) return f; } catch (e) { /* buat ulang */ }
  }
  const it = DriveApp.getRootFolder().getFoldersByName(NAMA_FOLDER_UTAMA);
  const f = it.hasNext() ? it.next() : DriveApp.getRootFolder().createFolder(NAMA_FOLDER_UTAMA);
  props.setProperty('ROOT_ID', f.getId());
  return f;
}

function child(parent, name) {
  const it = parent.getFoldersByName(name);
  return it.hasNext() ? it.next() : parent.createFolder(name);
}

function folderName(r) {
  const nama = String(r.nama || r.alamat || 'Tanpa Nama').trim();
  const jenis = String(r.jenisKegiatan || '').trim();
  return (String(r.tanggal || 'tanpa-tanggal') + ' - ' + nama + (jenis ? ' - ' + jenis : '')).replace(/[\r\n/\\]+/g, ' ').slice(0, 150);
}

function reportFolder(r) {
  const name = folderName(r);
  if (r.driveFolderId) {
    try {
      const f = DriveApp.getFolderById(r.driveFolderId);
      if (!f.isTrashed()) { if (f.getName() !== name) f.setName(name); return f; }
    } catch (e) { /* buat ulang */ }
  }
  let p = rootFolder();
  if (STRUKTUR_FOLDER !== 'datar') {
    p = child(p, (KATEGORI[r.kategori] || { label: 'Lainnya' }).label);
    if (STRUKTUR_FOLDER === 'kategori-bulan' && /^\d{4}-\d{2}/.test(r.tanggal || '')) {
      const y = r.tanggal.slice(0, 4); const m = +r.tanggal.slice(5, 7);
      p = child(p, y + '-' + r.tanggal.slice(5, 7) + ' ' + BULAN[m - 1]);
    }
  }
  return child(p, name);
}

function upload(req) {
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  let folder;
  try { folder = reportFolder(req.report || {}); } finally { lock.releaseLock(); }
  const f = req.file;
  const blob = Utilities.newBlob(Utilities.base64Decode(f.data), f.type || 'application/octet-stream', f.name || 'file');
  const file = folder.createFile(blob);
  return { ok: true, fileId: file.getId(), fileUrl: file.getUrl(), folderId: folder.getId(), folderUrl: folder.getUrl() };
}

/* ---------------- Spreadsheet data ---------------- */
function spreadsheet() {
  const props = PropertiesService.getScriptProperties();
  const id = props.getProperty('SHEET_ID');
  if (id) {
    try { const f = DriveApp.getFileById(id); if (!f.isTrashed()) return SpreadsheetApp.openById(id); } catch (e) { /* buat ulang */ }
  }
  const root = rootFolder();
  const it = root.getFilesByName(NAMA_SPREADSHEET);
  let ss;
  if (it.hasNext()) ss = SpreadsheetApp.open(it.next());
  else {
    ss = SpreadsheetApp.create(NAMA_SPREADSHEET);
    DriveApp.getFileById(ss.getId()).moveTo(root);
  }
  props.setProperty('SHEET_ID', ss.getId());
  return ss;
}

// Baca satu tab ke memori: { sheet, header, rows }
function loadTab(ss, t) {
  let sh = ss.getSheetByName(t.title);
  let fresh = false;
  if (!sh) {
    const first = ss.getSheets()[0];
    if (ss.getSheets().length === 1 && first.getLastRow() === 0 && !tabs().some(function (x) { return x.title === first.getName(); })) { sh = first; sh.setName(t.title); }
    else sh = ss.insertSheet(t.title);
    fresh = true;
  }
  const lastRow = sh.getLastRow(); const lastCol = Math.max(sh.getLastColumn(), 1);
  const values = lastRow ? sh.getRange(1, 1, lastRow, lastCol).getValues() : [[]];
  let header = values[0].map(function (h) { return String(h || ''); });
  while (header.length && !header[header.length - 1]) header.pop();
  const need = t.cols.map(function (c) { return c[1]; }).filter(function (l) { return header.map(norm).indexOf(norm(l)) < 0; });
  let changed = false;
  if (need.length) {
    header = header.concat(need);
    sh.getRange(1, 1, 1, header.length).setValues([header]).setFontWeight('bold').setBackground('#dbe7ff');
    sh.setFrozenRows(1);
    changed = true;
  }
  const rows = values.slice(1).map(function (r) { const a = r.slice(0, header.length); while (a.length < header.length) a.push(''); return a; })
    .filter(function (r) { return r.some(function (v) { return v !== '' && v !== null; }); });
  const idx = {};
  t.cols.forEach(function (c) { idx[c[0]] = header.map(norm).indexOf(norm(c[1])); });
  const d = { t: t, sheet: sh, header: header, rows: rows, idx: idx, changed: changed || fresh, fresh: fresh };
  if (fresh && t.store === 'jenis') seedJenis(d);
  return d;
}

function seedJenis(d) {
  Object.keys(JENIS_AWAL).forEach(function (k) {
    JENIS_AWAL[k].forEach(function (nama, i) {
      d.rows.push(toRow(d, { id: 'j-' + k + '-' + slug(nama), kategori: k, nama: nama, urutan: i + 1, updatedAt: new Date().toISOString() }));
    });
  });
  d.changed = true;
}

function norm(s) { return String(s == null ? '' : s).toLowerCase().replace(/\s+/g, ' ').trim(); }
function slug(s) { return String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 50); }
function newId() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 8); }

function toRow(d, rec, base) {
  const row = base ? base.slice() : d.header.map(function () { return ''; });
  d.t.cols.forEach(function (c) {
    const i = d.idx[c[0]];
    if (i < 0 || !(c[0] in rec)) return;
    let v = rec[c[0]];
    if (c[0] === 'kategori' && d.t.store === 'jenis') v = (KATEGORI[v] || { label: v }).label;
    row[i] = v === null || v === undefined ? '' : (NUM.indexOf(c[0]) >= 0 && v !== '' ? Number(v) : String(v));
  });
  return row;
}

function fromRow(d, row) {
  const rec = {};
  d.t.cols.forEach(function (c) {
    const i = d.idx[c[0]];
    if (i < 0) return;
    let v = row[i];
    if (v instanceof Date) v = Utilities.formatDate(v, Session.getScriptTimeZone(), c[0] === 'tanggal' ? 'yyyy-MM-dd' : "yyyy-MM-dd'T'HH:mm:ss");
    if (v === null || v === undefined) v = '';
    if (NUM.indexOf(c[0]) >= 0) v = v === '' ? null : Number(v);
    else v = String(v).trim();
    rec[c[0]] = v;
  });
  if (d.t.kategori) rec.kategori = d.t.kategori;
  if (d.t.store === 'jenis') {
    const lbl = norm(rec.kategori);
    Object.keys(KATEGORI).forEach(function (k) { if (norm(KATEGORI[k].label) === lbl || k === lbl) rec.kategori = k; });
  }
  return rec;
}

function writeTab(d) {
  if (!d.changed) return;
  const sh = d.sheet; const w = d.header.length;
  const textCols = [];
  d.t.cols.forEach(function (c) { if (NUM.indexOf(c[0]) < 0 && d.idx[c[0]] >= 0) textCols.push(d.idx[c[0]] + 1); });
  const n = Math.max(d.rows.length, 1);
  if (sh.getMaxRows() < n + 1) sh.insertRowsAfter(sh.getMaxRows(), n + 1 - sh.getMaxRows());
  textCols.forEach(function (col) { sh.getRange(2, col, sh.getMaxRows() - 1, 1).setNumberFormat('@'); });
  const old = sh.getLastRow();
  if (old > 1) sh.getRange(2, 1, old - 1, Math.max(w, sh.getLastColumn())).clearContent();
  if (d.rows.length) sh.getRange(2, 1, d.rows.length, w).setValues(d.rows);
}

function sync(req) {
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    const ss = spreadsheet();
    const T = tabs().map(function (t) { return loadTab(ss, t); });
    const ch = req.changes || {};
    const byStore = function (store) { return T.filter(function (d) { return d.t.store === store; }); };
    const removeId = function (store, id, keep) {
      byStore(store).forEach(function (d) {
        if (d === keep) return;
        const i = d.idx.id;
        const before = d.rows.length;
        d.rows = d.rows.filter(function (r) { return String(r[i]) !== String(id); });
        if (d.rows.length !== before) d.changed = true;
      });
    };
    (ch.deletes || []).forEach(function (x) { removeId(x.store, x.id, null); });
    ['reports', 'mahasiswa', 'jenis'].forEach(function (store) {
      (ch[store] || []).forEach(function (rec) {
        if (!rec || !rec.id) return;
        const d = store === 'reports' ? T.filter(function (x) { return x.t.kategori === rec.kategori; })[0] : byStore(store)[0];
        if (!d) return;
        removeId(store, rec.id, d);
        const i = d.idx.id;
        const pos = d.rows.findIndex(function (r) { return String(r[i]) === String(rec.id); });
        if (pos >= 0) d.rows[pos] = toRow(d, rec, d.rows[pos]);
        else d.rows.push(toRow(d, rec));
        d.changed = true;
        if (store === 'reports' && rec.driveFolderId) {
          try { const f = DriveApp.getFolderById(rec.driveFolderId); const nm = folderName(rec); if (f.getName() !== nm) f.setName(nm); } catch (e) { /* abaikan */ }
        }
      });
    });
    // Baris yang diketik manual (tanpa ID) diberi ID
    T.forEach(function (d) {
      const i = d.idx.id;
      d.rows.forEach(function (r) { if (!r[i]) { r[i] = newId(); d.changed = true; } });
      if (d.changed && d.t.store === 'reports' && d.idx.tanggal >= 0) {
        const ti = d.idx.tanggal;
        d.rows.sort(function (a, b) { return String(a[ti]).localeCompare(String(b[ti])); });
      }
      writeTab(d);
    });
    const data = { reports: [], mahasiswa: [], jenis: [] };
    T.forEach(function (d) { d.rows.forEach(function (r) { data[d.t.store].push(fromRow(d, r)); }); });
    return { ok: true, data: data, sheetUrl: ss.getUrl(), folderUrl: rootFolder().getUrl(), time: new Date().toISOString() };
  } finally {
    lock.releaseLock();
  }
}

// Jalankan fungsi ini sekali dari editor (tombol ▶ Run) untuk memberi izin & membuat folder/spreadsheet
function setupAwal() {
  const r = ping();
  sync({ changes: {} });
  Logger.log('Siap! Folder: ' + r.folderUrl + '  Spreadsheet: ' + r.sheetUrl);
}
