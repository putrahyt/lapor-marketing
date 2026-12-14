/**
 * SERVER APLIKASI LAPOR MARKETING (Google Apps Script)
 * ------------------------------------------------------------
 * Dipasang SEKALI di akun Google marketing. Petugas tidak perlu login Google:
 * foto & data otomatis masuk ke Google Drive akun ini.
 *
 * Login aplikasi memakai akun yang dibuat admin (tab "Pengguna" di spreadsheet).
 * Akun admin pertama: username "admin", password = PASSWORD_ADMIN_AWAL di bawah.
 * Ganti password itu sebelum Deploy. Setelah login, admin bisa mengganti password
 * dan membuat akun petugas dari menu Pengaturan di aplikasi.
 *
 * Lupa password admin? Jalankan fungsi resetPasswordAdmin dari editor ini (▶ Run):
 * password akun "admin" kembali ke PASSWORD_ADMIN_AWAL.
 */
const PASSWORD_ADMIN_AWAL = 'GANTI-PASSWORD-INI';

// Opsional
const NAMA_FOLDER_UTAMA = 'Laporan Kegiatan Marketing';
const NAMA_SPREADSHEET = 'Data Aplikasi Lapor Marketing';
const STRUKTUR_FOLDER = 'kategori-bulan'; // 'kategori-bulan' | 'kategori' | 'datar'

/* ====================== Jangan diubah di bawah ini ====================== */
const BULAN = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];
const KATEGORI_AWAL = {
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

/* ---------------- Kategori kunjungan (bisa ditambah / diganti nama admin) ---------------- */
const KATEGORI_TAB = { title: 'Kategori', store: 'kategori', cols: [['id', 'ID'], ['label', 'Nama Kategori'], ['nameLabel', 'Judul Kolom Nama'], ['contactLabel', 'Judul Kolom Kontak'], ['icon', 'Ikon'], ['urutan', 'Urutan'], ['updatedAt', 'Diubah']] };
const IKON_AWAL = { sekolah: 'school', dinas: 'gov', perusahaan: 'company', cafe: 'cafe', promosi: 'megaphone' };
let KATEGORI = null;   // { id: { label, nama, kontak, extra } } dari tab "Kategori"
let KAT_DATA = null;   // isi tab "Kategori"
let KAT_ALIAS = {};    // nama lama -> id (setelah ganti nama)

function seedKategori(d) {
  Object.keys(KATEGORI_AWAL).forEach(function (id, i) {
    const c = KATEGORI_AWAL[id];
    d.rows.push(toRow(d, { id: id, label: c.label, nameLabel: c.nama, contactLabel: c.kontak, icon: IKON_AWAL[id] || 'folder', urutan: i + 1, updatedAt: new Date().toISOString() }));
  });
  d.changed = true;
}
function buildKategori() {
  KATEGORI = {};
  KAT_DATA.rows.map(function (r) { return fromRow(KAT_DATA, r); })
    .filter(function (k) { return k.id && k.label; })
    .sort(function (a, b) { return (a.urutan || 999) - (b.urutan || 999); })
    .forEach(function (k) {
      const base = KATEGORI_AWAL[k.id] || {};
      KATEGORI[k.id] = { label: k.label, nama: k.nameLabel || base.nama || 'Nama Instansi', kontak: k.contactLabel || base.kontak || 'Nama yang Ditemui', extra: base.extra || [] };
    });
  if (!Object.keys(KATEGORI).length) KATEGORI = KATEGORI_AWAL;
}
function kat() {
  if (!KATEGORI) {
    KAT_DATA = loadTab(spreadsheet(), KATEGORI_TAB);
    if (KAT_DATA.changed) writeTab(KAT_DATA);
    KAT_DATA.changed = false;
    buildKategori();
  }
  return KATEGORI;
}
function judulTab(label) { return String(label).replace(/[\[\]*?:\/\\]/g, ' ').slice(0, 90); }

// Terapkan perubahan kategori dari admin: ganti nama tab spreadsheet & folder Drive bila nama diganti
function applyKategori(ss, list, deletes) {
  kat();
  const d = KAT_DATA; const i = d.idx.id;
  (deletes || []).forEach(function (id) {
    const before = d.rows.length;
    d.rows = d.rows.filter(function (r) { return String(r[i]) !== String(id); });
    if (d.rows.length !== before) d.changed = true;
  });
  (list || []).forEach(function (rec) {
    if (!rec || !rec.id || !rec.label) return;
    const pos = d.rows.findIndex(function (r) { return String(r[i]) === String(rec.id); });
    const old = pos >= 0 ? fromRow(d, d.rows[pos]) : null;
    if (old && old.label && norm(old.label) !== norm(rec.label)) {
      KAT_ALIAS[norm(old.label)] = rec.id;
      const sh = ss.getSheetByName(judulTab(old.label));
      if (sh && !ss.getSheetByName(judulTab(rec.label))) sh.setName(judulTab(rec.label));
      try {
        const it = rootFolder().getFoldersByName(old.label);
        if (it.hasNext() && !rootFolder().getFoldersByName(rec.label).hasNext()) it.next().setName(rec.label);
      } catch (e) { /* abaikan */ }
    }
    if (pos >= 0) d.rows[pos] = toRow(d, rec, d.rows[pos]); else d.rows.push(toRow(d, rec));
    d.changed = true;
  });
  writeTab(d); d.changed = false;
  buildKategori();
}

function tabs() {
  const K = kat();
  const list = Object.keys(K).map(function (id) {
    const c = K[id];
    return {
      title: judulTab(c.label), store: 'reports', kategori: id,
      cols: [['id', 'ID'], ['tanggal', 'Tanggal'], ['wilayah', 'Wilayah'], ['nama', c.nama], ['alamat', 'Alamat'], ['kontak', c.kontak], ['noHp', 'NO HP'], ['jenisKegiatan', 'Jenis Kegiatan']]
        .concat(c.extra)
        .concat([['driveFolderLink', 'Dokumentasi (Folder Drive)'], ['dokumentasiLink', 'Link Dokumentasi Lain'], ['jumlahFile', 'Jumlah File'], ['petugas', 'Petugas'], ['keterangan', 'Keterangan'], ['lat', 'Lat'], ['lng', 'Lng'], ['driveFolderId', 'ID Folder Drive'], ['createdAt', 'Dibuat'], ['updatedAt', 'Diubah']]),
    };
  });
  list.push({ title: 'Mahasiswa Baru', store: 'mahasiswa', cols: [['id', 'ID'], ['asalSekolah', 'Asal Sekolah'], ['daerah', 'Daerah'], ['propinsi', 'Provinsi'], ['tahun', 'Tahun'], ['jumlah', 'Jumlah Mahasiswa'], ['updatedAt', 'Diubah']] });
  list.push({ title: 'Data Siswa', store: 'siswa', cols: [['id', 'ID'], ['sekolah', 'Asal Sekolah'], ['kelas', 'Kelas'], ['nama', 'Nama Siswa'], ['alamat', 'Alamat'], ['wa', 'No WhatsApp'], ['keterangan', 'Keterangan'], ['petugas', 'Petugas'], ['createdAt', 'Dibuat'], ['updatedAt', 'Diubah']] });
  list.push({ title: 'Jenis Kegiatan', store: 'jenis', cols: [['id', 'ID'], ['kategori', 'Kategori'], ['nama', 'Jenis Kegiatan'], ['urutan', 'Urutan'], ['updatedAt', 'Diubah']] });
  return list;
}

/* ---------------- Pintu masuk web app ---------------- */
function doGet() {
  return json({ ok: true, app: 'lapor-marketing', pesan: 'Server Lapor Marketing aktif.' });
}

function doPost(e) {
  let out;
  KATEGORI = null; KAT_DATA = null; KAT_ALIAS = {};
  try {
    const req = JSON.parse(e.postData.contents);
    const a = req.action;
    if (a === 'ping') out = { ok: true, app: 'lapor-marketing' };
    else if (a === 'login') out = login(req);
    else if (a === 'me') out = { ok: true, user: publicUser(auth(req)) };
    else if (a === 'upload') { auth(req); out = upload(req); }
    else if (a === 'sync') out = sync(req, auth(req));
    else if (a === 'users') { auth(req, true); out = { ok: true, users: loadUsers().list.map(publicUser) }; }
    else if (a === 'saveUser') out = saveUser(req, auth(req, true));
    else if (a === 'deleteUser') out = deleteUser(req, auth(req, true));
    else if (a === 'changePassword') out = changePassword(req, auth(req));
    else throw new Error('Aksi tidak dikenal');
  } catch (err) {
    out = { ok: false, error: String((err && err.message) || err), code: (err && err.code) || '' };
  }
  return json(out);
}

function json(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}

/* ---------------- Akun pengguna & login ---------------- */
const USERS_TAB = { title: 'Pengguna', store: 'users', cols: [['username', 'Username'], ['nama', 'Nama'], ['role', 'Peran'], ['aktif', 'Aktif'], ['hash', 'Hash Password'], ['salt', 'Salt'], ['createdAt', 'Dibuat']] };

function authError(msg) { const e = new Error(msg); e.code = 'AUTH'; return e; }
function secret() {
  const p = PropertiesService.getScriptProperties();
  let s = p.getProperty('SECRET');
  if (!s) { s = Utilities.getUuid() + Utilities.getUuid(); p.setProperty('SECRET', s); }
  return s;
}
function sign(s) { return Utilities.base64EncodeWebSafe(Utilities.computeHmacSha256Signature(s, secret())); }
function hashPw(pw, salt) {
  return Utilities.base64Encode(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, salt + ':' + pw, Utilities.Charset.UTF_8));
}
function publicUser(u) { return { username: u.username, nama: u.nama, role: u.role, aktif: u.aktif }; }

function loadUsers() {
  const d = loadTab(spreadsheet(), USERS_TAB);
  let list = d.rows.map(function (r) {
    const u = fromRow(d, r);
    u.username = String(u.username).toLowerCase().trim();
    u.role = norm(u.role) === 'admin' ? 'admin' : 'petugas';
    u.aktif = norm(u.aktif) !== 'tidak';
    return u;
  }).filter(function (u) { return u.username; });
  if (!list.some(function (u) { return u.role === 'admin'; })) {
    const salt = Utilities.getUuid();
    list.push({ username: 'admin', nama: 'Admin Marketing', role: 'admin', aktif: true, salt: salt, hash: hashPw(PASSWORD_ADMIN_AWAL, salt), createdAt: new Date().toISOString() });
    saveUsers(d, list);
  }
  return { d: d, list: list };
}
function saveUsers(d, list) {
  d.rows = list.map(function (u) { return toRow(d, { username: u.username, nama: u.nama, role: u.role, aktif: u.aktif ? 'Ya' : 'Tidak', hash: u.hash, salt: u.salt, createdAt: u.createdAt || '' }); });
  d.changed = true;
  writeTab(d);
}

function login(req) {
  const username = String(req.username || '').toLowerCase().trim();
  const u = loadUsers().list.filter(function (x) { return x.username === username; })[0];
  Utilities.sleep(300); // perlambat tebak-tebakan password
  if (!u || !u.aktif || hashPw(String(req.password || ''), u.salt) !== u.hash) throw authError('Username atau password salah');
  const payload = Utilities.base64EncodeWebSafe(JSON.stringify({ u: u.username, exp: Date.now() + 90 * 864e5 }));
  return { ok: true, token: payload + '.' + sign(payload), user: publicUser(u) };
}

function auth(req, needAdmin) {
  const parts = String(req.token || '').split('.');
  if (parts.length !== 2 || sign(parts[0]) !== parts[1]) throw authError('Silakan login dulu');
  const o = JSON.parse(Utilities.newBlob(Utilities.base64DecodeWebSafe(parts[0])).getDataAsString());
  if (o.exp < Date.now()) throw authError('Sesi login berakhir, silakan login lagi');
  const u = loadUsers().list.filter(function (x) { return x.username === o.u; })[0];
  if (!u || !u.aktif) throw authError('Akun tidak aktif. Hubungi admin.');
  if (needAdmin && u.role !== 'admin') throw new Error('Hanya admin yang boleh melakukan ini');
  return u;
}

function saveUser(req, me) {
  const lock = LockService.getScriptLock(); lock.waitLock(30000);
  try {
    const x = req.user || {};
    const username = String(x.username || '').toLowerCase().trim();
    if (!/^[a-z0-9._-]{3,30}$/.test(username)) throw new Error('Username 3-30 huruf kecil/angka (boleh . _ -), tanpa spasi');
    const U = loadUsers();
    let u = U.list.filter(function (y) { return y.username === username; })[0];
    if (req.isNew && u) throw new Error('Username sudah dipakai');
    if (!u) {
      if (!x.password || String(x.password).length < 6) throw new Error('Password minimal 6 karakter');
      u = { username: username, createdAt: new Date().toISOString() };
      U.list.push(u);
    }
    u.nama = String(x.nama || u.nama || username).trim();
    u.role = x.role === 'admin' ? 'admin' : 'petugas';
    u.aktif = x.aktif !== false;
    if (u.username === me.username && (u.role !== 'admin' || !u.aktif)) throw new Error('Tidak bisa menurunkan/menonaktifkan akun sendiri');
    if (x.password) {
      if (String(x.password).length < 6) throw new Error('Password minimal 6 karakter');
      u.salt = Utilities.getUuid(); u.hash = hashPw(String(x.password), u.salt);
    }
    saveUsers(U.d, U.list);
    return { ok: true, users: U.list.map(publicUser) };
  } finally { lock.releaseLock(); }
}

function deleteUser(req, me) {
  const lock = LockService.getScriptLock(); lock.waitLock(30000);
  try {
    const username = String(req.username || '').toLowerCase();
    if (username === me.username) throw new Error('Tidak bisa menghapus akun sendiri');
    const U = loadUsers();
    saveUsers(U.d, U.list.filter(function (u) { return u.username !== username; }));
    return { ok: true, users: loadUsers().list.map(publicUser) };
  } finally { lock.releaseLock(); }
}

function changePassword(req, me) {
  if (hashPw(String(req.oldPassword || ''), me.salt) !== me.hash) throw new Error('Password lama salah');
  if (String(req.newPassword || '').length < 6) throw new Error('Password baru minimal 6 karakter');
  const U = loadUsers();
  U.list.forEach(function (u) { if (u.username === me.username) { u.salt = Utilities.getUuid(); u.hash = hashPw(String(req.newPassword), u.salt); } });
  saveUsers(U.d, U.list);
  return { ok: true };
}

// Jalankan dari editor jika lupa password admin
function resetPasswordAdmin() {
  const U = loadUsers();
  let a = U.list.filter(function (u) { return u.username === 'admin'; })[0];
  if (!a) { a = { username: 'admin', nama: 'Admin Marketing', createdAt: new Date().toISOString() }; U.list.push(a); }
  a.role = 'admin'; a.aktif = true; a.salt = Utilities.getUuid(); a.hash = hashPw(PASSWORD_ADMIN_AWAL, a.salt);
  saveUsers(U.d, U.list);
  Logger.log('Password akun "admin" sudah dikembalikan ke PASSWORD_ADMIN_AWAL');
}

function info() {
  const ss = spreadsheet();
  return { akun: Session.getEffectiveUser().getEmail(), folderUrl: rootFolder().getUrl(), sheetUrl: ss.getUrl() };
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
    p = child(p, (kat()[r.kategori] || { label: 'Lainnya' }).label);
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
    if (ss.getSheets().length === 1 && first.getLastRow() === 0) { sh = first; sh.setName(t.title); }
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
  if (fresh && t.store === 'kategori') seedKategori(d);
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
    if (c[0] === 'kategori' && d.t.store === 'jenis') v = (kat()[v] || { label: v }).label;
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
    const lbl = norm(rec.kategori); const K = kat();
    if (KAT_ALIAS[lbl]) rec.kategori = KAT_ALIAS[lbl];
    Object.keys(K).forEach(function (k) { if (norm(K[k].label) === lbl || k === lbl) rec.kategori = k; });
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

function sync(req, me) {
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    const ss = spreadsheet();
    const ch = req.changes || {};
    if (me.role !== 'admin') { ch.jenis = []; ch.kategori = []; ch.deletes = (ch.deletes || []).filter(function (x) { return x.store !== 'jenis' && x.store !== 'kategori'; }); }
    // Kategori dulu (bisa mengganti nama tab), baru tab lainnya
    kat();
    const katDel = (ch.deletes || []).filter(function (x) { return x.store === 'kategori'; }).map(function (x) { return x.id; });
    if ((ch.kategori || []).length || katDel.length) applyKategori(ss, ch.kategori, katDel);
    ch.deletes = (ch.deletes || []).filter(function (x) { return x.store !== 'kategori'; });
    const T = tabs().map(function (t) { return loadTab(ss, t); });
    // Setelah ganti nama kategori, tulis ulang kolom Kategori di tab Jenis Kegiatan
    if (Object.keys(KAT_ALIAS).length) T.forEach(function (d) {
      if (d.t.store !== 'jenis') return;
      d.rows = d.rows.map(function (r) { return toRow(d, fromRow(d, r), r); });
      d.changed = true;
    });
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
    ['reports', 'mahasiswa', 'jenis', 'siswa'].forEach(function (store) {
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
      if (d.changed && d.t.store === 'siswa') {
        const k = function (r) { return [r[d.idx.sekolah], r[d.idx.kelas], r[d.idx.nama]].map(function (x) { return String(x).toLowerCase(); }).join('|'); };
        d.rows.sort(function (a, b) { return k(a).localeCompare(k(b)); });
      }
      writeTab(d);
    });
    const data = { reports: [], mahasiswa: [], jenis: [], kategori: [], siswa: [] };
    T.forEach(function (d) { d.rows.forEach(function (r) { data[d.t.store].push(fromRow(d, r)); }); });
    KAT_DATA.rows.forEach(function (r) { const k = fromRow(KAT_DATA, r); if (k.id && k.label) data.kategori.push(k); });
    const res = { ok: true, data: data, time: new Date().toISOString(), user: publicUser(me) };
    if (me.role === 'admin') { res.sheetUrl = ss.getUrl(); res.folderUrl = rootFolder().getUrl(); }
    return res;
  } finally {
    lock.releaseLock();
  }
}

// Jalankan fungsi ini sekali dari editor (tombol ▶ Run) untuk memberi izin & membuat folder/spreadsheet
function setupAwal() {
  const r = info();
  loadUsers();
  sync({ changes: {} }, { role: 'admin', username: 'admin' });
  Logger.log('Siap! Folder: ' + r.folderUrl + '  Spreadsheet: ' + r.sheetUrl);
}
