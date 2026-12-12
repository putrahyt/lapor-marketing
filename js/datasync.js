// Sinkron data laporan antar perangkat lewat satu Google Spreadsheet di folder utama Drive.
// Prinsip: offline-first. Perubahan lokal ditandai "dirty", dikirim saat online,
// lalu semua baris spreadsheet ditarik kembali ke perangkat (termasuk edit manual di spreadsheet).
import { db, uid } from './db.js';
import { drive, SHEETS_API } from './drive.js';
import { CATEGORIES, catById } from './config.js';
import { parseTanggal } from './excel.js';

export const SPREADSHEET_NAME = 'Data Aplikasi Lapor Marketing';
const MHS_TAB = 'Mahasiswa Baru';

// Kolom per kategori. Kolom dibaca berdasarkan judulnya, jadi urutan boleh diubah & kolom tambahan dibiarkan.
function reportCols(c) {
  return [
    ['id', 'ID'], ['tanggal', 'Tanggal'], ['wilayah', 'Wilayah'], ['nama', c.nameLabel], ['alamat', 'Alamat'],
    ['kontak', c.contactLabel], ['noHp', 'NO HP'], ['jenisKegiatan', 'Jenis Kegiatan'],
    ...c.extra.map((e) => [e.key, e.label]),
    ['driveFolderLink', 'Dokumentasi (Folder Drive)'], ['dokumentasiLink', 'Link Dokumentasi Lain'], ['jumlahFile', 'Jumlah File'],
    ['petugas', 'Petugas'], ['keterangan', 'Keterangan'], ['lat', 'Lat'], ['lng', 'Lng'],
    ['driveFolderId', 'ID Folder Drive'], ['createdAt', 'Dibuat'], ['updatedAt', 'Diubah'],
  ];
}
const MHS_COLS = [['id', 'ID'], ['asalSekolah', 'Asal Sekolah'], ['daerah', 'Daerah'], ['propinsi', 'Provinsi'], ['tahun', 'Tahun'], ['jumlah', 'Jumlah Mahasiswa'], ['updatedAt', 'Diubah']];
const NUM = new Set(['jumlahMahasiswa', 'jumlahFile', 'lat', 'lng', 'tahun', 'jumlah']);

const TABS = [...CATEGORIES.map((c) => ({ title: c.label, store: 'reports', kategori: c.id, cols: reportCols(c) })),
  { title: MHS_TAB, store: 'mahasiswa', cols: MHS_COLS }];
const tabFor = (store, rec) => (store === 'mahasiswa' ? TABS.at(-1) : TABS.find((t) => t.kategori === catById(rec.kategori).id));
const q = (title) => `'${title.replace(/'/g, "''")}'`;
const norm = (s) => String(s ?? '').toLowerCase().replace(/\s+/g, ' ').trim();

const sheetsApi = (path, opts = {}) => drive.api(path, opts, SHEETS_API);
const jsonOpts = (method, body) => ({ method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

let running = false;
export const isDataSyncing = () => running;

async function ensureSpreadsheet(settings) {
  const root = await drive.ensureRoot(settings);
  const cacheKey = `spreadsheet:${root.id}`;
  let ss = await db.meta(cacheKey);
  if (ss) {
    try {
      const f = await drive.api(`/files/${ss.id}?fields=id,trashed,webViewLink`);
      if (f.trashed) ss = null;
    } catch { ss = null; }
  }
  if (!ss) {
    const esc = SPREADSHEET_NAME.replace(/'/g, "\\'");
    const found = await drive.api(`/files?q=${encodeURIComponent(`name='${esc}' and '${root.id}' in parents and mimeType='application/vnd.google-apps.spreadsheet' and trashed=false`)}&fields=files(id,webViewLink)&orderBy=createdTime`);
    ss = found.files?.[0] || await drive.api('/files?fields=id,webViewLink', jsonOpts('POST', {
      name: SPREADSHEET_NAME, mimeType: 'application/vnd.google-apps.spreadsheet', parents: [root.id],
    }));
    await db.setMeta(cacheKey, ss);
  }
  await db.setMeta('spreadsheetLink', ss.webViewLink);
  return ss;
}

// Pastikan semua tab & judul kolom ada. Mengembalikan peta judul tab → sheetId
async function ensureTabs(ssId) {
  const meta = await sheetsApi(`/${ssId}?fields=sheets.properties(sheetId,title,index)`);
  const sheets = meta.sheets.map((s) => s.properties);
  const ids = Object.fromEntries(sheets.map((s) => [s.title, s.sheetId]));
  const requests = [];
  const missing = TABS.filter((t) => ids[t.title] === undefined);
  if (missing.length) {
    // Spreadsheet baru: ganti nama "Sheet1" menjadi tab pertama
    const blank = sheets.length === 1 && !TABS.some((t) => t.title === sheets[0].title) && /^(sheet|lembar)\s?1$/i.test(sheets[0].title) ? sheets[0] : null;
    missing.forEach((t, i) => {
      if (i === 0 && blank) {
        requests.push({ updateSheetProperties: { properties: { sheetId: blank.sheetId, title: t.title, gridProperties: { frozenRowCount: 1 } }, fields: 'title,gridProperties.frozenRowCount' } });
        ids[t.title] = blank.sheetId;
      } else {
        requests.push({ addSheet: { properties: { title: t.title, gridProperties: { frozenRowCount: 1 } } } });
      }
    });
    const res = await sheetsApi(`/${ssId}:batchUpdate`, jsonOpts('POST', { requests }));
    (res.replies || []).forEach((r) => { if (r.addSheet) ids[r.addSheet.properties.title] = r.addSheet.properties.sheetId; });
    await sheetsApi(`/${ssId}:batchUpdate`, jsonOpts('POST', {
      requests: missing.map((t) => ({
        repeatCell: { range: { sheetId: ids[t.title], startRowIndex: 0, endRowIndex: 1 }, cell: { userEnteredFormat: { textFormat: { bold: true }, backgroundColor: { red: 0.86, green: 0.91, blue: 1 } } }, fields: 'userEnteredFormat(textFormat,backgroundColor)' },
      })),
    }));
  }
  return ids;
}

async function readAll(ssId) {
  const ranges = TABS.map((t) => `ranges=${encodeURIComponent(`${q(t.title)}!A1:AZ`)}`).join('&');
  const res = await sheetsApi(`/${ssId}/values:batchGet?${ranges}&valueRenderOption=UNFORMATTED_VALUE&dateTimeRenderOption=FORMATTED_STRING`);
  const out = {};
  TABS.forEach((t, i) => {
    const values = res.valueRanges?.[i]?.values || [];
    const header = (values[0] || []).map((h) => String(h ?? ''));
    out[t.title] = { header, rows: values.slice(1) };
  });
  return out;
}

// Lengkapi baris judul jika ada kolom yang belum ada (mis. spreadsheet lama atau tab baru)
async function ensureHeaders(ssId, data) {
  const updates = [];
  for (const t of TABS) {
    const d = data[t.title];
    const have = d.header.map(norm);
    const add = t.cols.map((c) => c[1]).filter((label) => !have.includes(norm(label)));
    if (add.length) {
      d.header = [...d.header, ...add];
      updates.push({ range: `${q(t.title)}!A1`, values: [d.header] });
    }
  }
  if (updates.length) await sheetsApi(`/${ssId}/values:batchUpdate`, jsonOpts('POST', { valueInputOption: 'RAW', data: updates }));
}

function colIndex(t, header) {
  const h = header.map(norm);
  return Object.fromEntries(t.cols.map(([key, label]) => [key, h.indexOf(norm(label))]));
}

function rowToRec(t, idx, row) {
  const rec = {};
  for (const [key] of t.cols) {
    const i = idx[key];
    if (i < 0) continue;
    let v = row[i];
    if (v === undefined || v === null) v = '';
    if (key === 'tanggal') v = parseTanggal(v) || '';
    else if (key === 'noHp') { v = typeof v === 'number' ? String(Math.round(v)) : String(v).trim(); if (/^8\d{7,}$/.test(v)) v = '0' + v; }
    else if (NUM.has(key)) v = v === '' ? null : Number(v);
    else v = String(v).trim();
    rec[key] = v;
  }
  if (t.kategori) rec.kategori = t.kategori;
  return rec;
}

function recToRow(t, header, rec, base = []) {
  const idx = colIndex(t, header);
  const row = header.map((_, i) => (base[i] === undefined ? '' : base[i]));
  for (const [key] of t.cols) {
    if (idx[key] < 0) continue;
    const v = rec[key];
    row[idx[key]] = v === undefined || v === null ? '' : NUM.has(key) && v !== '' ? Number(v) : String(v);
  }
  return row;
}

function locate(data) {
  const loc = new Map(); // id → {tab, row(1-based sheet row), values}
  for (const t of TABS) {
    const d = data[t.title];
    const i = colIndex(t, d.header).id;
    if (i < 0) continue;
    d.rows.forEach((r, n) => { const id = r[i]; if (id) loc.set(String(id), { t, row: n + 2, values: r }); });
  }
  return loc;
}

export async function syncData(settings) {
  if (running) return { skipped: true };
  if (!navigator.onLine) return { offline: true };
  if (!drive.isConnected(settings)) return { needAuth: true };
  running = true;
  try {
    const ss = await ensureSpreadsheet(settings);
    const sheetIds = await ensureTabs(ss.id);
    let data = await readAll(ss.id);
    await ensureHeaders(ss.id, data);
    let loc = locate(data);

    const reports = await db.all('reports');
    const mhs = await db.all('mahasiswa');
    const dirty = [...reports.filter((r) => r.dirty).map((rec) => ({ store: 'reports', rec })), ...mhs.filter((m) => m.dirty).map((rec) => ({ store: 'mahasiswa', rec }))];
    const tombs = await db.meta('tombstones', []);

    // 1) Hapus baris: laporan yang dihapus, atau yang pindah kategori (dihapus dari tab lama)
    const del = [];
    for (const tb of tombs) { const l = loc.get(tb.id); if (l) del.push(l); }
    for (const { store, rec } of dirty) {
      const l = loc.get(rec.id);
      if (l && l.t !== tabFor(store, rec)) del.push(l);
    }
    if (del.length) {
      del.sort((a, b) => (a.t.title === b.t.title ? b.row - a.row : a.t.title.localeCompare(b.t.title)));
      await sheetsApi(`/${ss.id}:batchUpdate`, jsonOpts('POST', {
        requests: del.map((l) => ({ deleteDimension: { range: { sheetId: sheetIds[l.t.title], dimension: 'ROWS', startIndex: l.row - 1, endIndex: l.row } } })),
      }));
      data = await readAll(ss.id);
      loc = locate(data);
    }

    // 2) Kirim perubahan lokal (update baris yang ada / tambah baris baru)
    const updates = []; const appends = {};
    dirty.sort((x, y) => String(x.rec.tanggal || x.rec.asalSekolah || '').localeCompare(String(y.rec.tanggal || y.rec.asalSekolah || '')));
    for (const { store, rec } of dirty) {
      const t = tabFor(store, rec);
      const header = data[t.title].header;
      const l = loc.get(rec.id);
      if (l && l.t === t) updates.push({ range: `${q(t.title)}!A${l.row}`, values: [recToRow(t, header, rec, l.values)] });
      else (appends[t.title] ||= []).push(recToRow(t, header, rec));
    }
    // Baris yang diketik manual di spreadsheet (tanpa ID) diberi ID agar bisa dilacak
    for (const t of TABS) {
      const d = data[t.title];
      const idx = colIndex(t, d.header);
      d.rows.forEach((r, n) => {
        const hasContent = r.some((v, i) => i !== idx.id && v !== '' && v != null);
        if (!r[idx.id] && hasContent) {
          const id = uid();
          updates.push({ range: `${q(t.title)}!${colLetter(idx.id)}${n + 2}`, values: [[id]] });
        }
      });
    }
    if (updates.length) await sheetsApi(`/${ss.id}/values:batchUpdate`, jsonOpts('POST', { valueInputOption: 'RAW', data: updates }));
    for (const [title, rows] of Object.entries(appends)) {
      await sheetsApi(`/${ss.id}/values/${encodeURIComponent(`${q(title)}!A1`)}:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`, jsonOpts('POST', { values: rows }));
    }

    // Tandai sudah terkirim (kecuali diubah lagi selama sinkron)
    const now = new Date().toISOString();
    for (const { store, rec } of dirty) {
      const cur = await db.get(store, rec.id);
      if (cur && cur.updatedAt === rec.updatedAt) { cur.dirty = false; cur.syncedAt = now; await db.put(store, cur); }
    }
    const doneTomb = new Set(tombs.map((t) => t.id));
    await db.setMeta('tombstones', (await db.meta('tombstones', [])).filter((t) => !doneTomb.has(t.id)));

    // 3) Tarik semua data terbaru dari spreadsheet
    data = await readAll(ss.id);
    let pulled = 0; let removed = 0;
    for (const store of ['reports', 'mahasiswa']) {
      const local = new Map((await db.all(store)).map((r) => [r.id, r]));
      const seen = new Set();
      const puts = [];
      for (const t of TABS.filter((x) => x.store === store)) {
        const d = data[t.title];
        const idx = colIndex(t, d.header);
        for (const row of d.rows) {
          const rec = rowToRec(t, idx, row);
          if (!rec.id) continue;
          seen.add(rec.id);
          const cur = local.get(rec.id);
          if (cur?.dirty) continue; // perubahan lokal yang belum terkirim menang
          const merged = { ...(cur || {}), ...rec, dirty: false, syncedAt: now };
          if (!merged.createdAt) merged.createdAt = now;
          if (!merged.updatedAt) merged.updatedAt = merged.createdAt;
          if (!cur || JSON.stringify(stripMeta(cur)) !== JSON.stringify(stripMeta(merged))) { puts.push(merged); pulled++; }
        }
      }
      if (puts.length) await db.putMany(store, puts);
      // Dihapus di perangkat lain / di spreadsheet
      for (const r of local.values()) {
        if (!seen.has(r.id) && r.syncedAt && !r.dirty) {
          await db.del(store, r.id);
          if (store === 'reports') for (const f of await db.byIndex('files', 'reportId', r.id)) if (f.status === 'uploaded') await db.del('files', f.id);
          removed++;
        }
      }
    }
    await db.setMeta('lastDataSync', now);
    return { pushed: dirty.length + tombs.length, pulled, removed, link: ss.webViewLink };
  } catch (e) {
    return { error: e.message, needAuth: e.code === 'NO_TOKEN' };
  } finally {
    running = false;
  }
}

const stripMeta = ({ syncedAt, dirty, ...r }) => r;
function colLetter(i) { let s = ''; i += 1; while (i > 0) { const m = (i - 1) % 26; s = String.fromCharCode(65 + m) + s; i = Math.floor((i - 1) / 26); } return s; }

export async function markDeleted(store, id) {
  const rec = await db.get(store, id);
  if (rec?.syncedAt) {
    const t = await db.meta('tombstones', []);
    t.push({ store, id });
    await db.setMeta('tombstones', t);
  }
}
