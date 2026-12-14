// Sinkron data antar perangkat lewat spreadsheet di Drive marketing (melalui server Apps Script).
// Offline-first: perubahan lokal ditandai "dirty", dikirim saat online, lalu semua data terbaru diambil kembali.
import { db } from './db.js';
import { server } from './server.js';
import { parseTanggal } from './excel.js';

export const SPREADSHEET_NAME = 'Data Aplikasi Lapor Marketing';
export const STORES = ['reports', 'mahasiswa', 'jenis', 'kategori', 'siswa'];
const LOCAL_ONLY = ['dirty', 'syncedAt', 'needsFolderSync', 'imported', 'seed'];

let running = false;
export const isDataSyncing = () => running;

const clean = (rec) => { const o = { ...rec }; LOCAL_ONLY.forEach((k) => delete o[k]); return o; };
const stripMeta = ({ syncedAt, dirty, seed, ...r }) => r;

function normalize(store, rec) {
  if (store === 'reports') {
    rec.tanggal = parseTanggal(rec.tanggal) || '';
    if (rec.noHp && /^8\d{7,}$/.test(rec.noHp)) rec.noHp = '0' + rec.noHp;
  }
  return rec;
}

export async function syncData(settings) {
  if (running) return { skipped: true };
  if (!navigator.onLine) return { offline: true };
  if (!server.isConfigured(settings)) return { noConfig: true };
  running = true;
  try {
    const local = {}; const changes = { deletes: await db.meta('tombstones', []) };
    for (const s of STORES) {
      local[s] = await db.all(s);
      changes[s] = local[s].filter((r) => r.dirty).map(clean);
    }
    const res = await server.call(settings, 'sync', { changes });
    const now = new Date().toISOString();

    // Tandai terkirim (kecuali diubah lagi selama proses)
    for (const s of STORES) {
      for (const rec of local[s].filter((r) => r.dirty)) {
        const cur = await db.get(s, rec.id);
        if (cur && cur.updatedAt === rec.updatedAt) { cur.dirty = false; cur.syncedAt = now; await db.put(s, cur); }
      }
    }
    const sent = new Set(changes.deletes.map((t) => t.id));
    await db.setMeta('tombstones', (await db.meta('tombstones', [])).filter((t) => !sent.has(t.id)));

    // Ambil data terbaru dari server
    let pulled = 0; let removed = 0;
    for (const s of STORES) {
      const remote = (res.data?.[s] || []).filter((r) => r.id);
      const cur = new Map((await db.all(s)).map((r) => [r.id, r]));
      const seen = new Set();
      const puts = [];
      for (const rec0 of remote) {
        const rec = normalize(s, rec0);
        seen.add(rec.id);
        const old = cur.get(rec.id);
        if (old?.dirty) continue; // perubahan lokal yang belum terkirim menang
        const merged = { ...(old || {}), ...rec, dirty: false, syncedAt: now };
        delete merged.seed;
        if (!merged.createdAt) merged.createdAt = now;
        if (!merged.updatedAt) merged.updatedAt = merged.createdAt;
        if (!old || JSON.stringify(stripMeta(old)) !== JSON.stringify(stripMeta(merged))) { puts.push(merged); if ((s === 'reports' || s === 'siswa') && old?.syncedAt !== now) pulled++; }
      }
      if (puts.length) await db.putMany(s, puts);
      for (const r of cur.values()) {
        if (seen.has(r.id) || r.dirty) continue;
        if (r.syncedAt || r.seed) {
          await db.del(s, r.id);
          if (s === 'reports') for (const f of await db.byIndex('files', 'reportId', r.id)) if (f.status === 'uploaded') await db.del('files', f.id);
          if (!r.seed && (s === 'reports' || s === 'siswa')) removed++;
        }
      }
    }
    await db.setMeta('lastDataSync', now);
    if (res.sheetUrl) await db.setMeta('spreadsheetLink', res.sheetUrl);
    if (res.folderUrl) await db.setMeta('rootFolderLink', res.folderUrl);
    return { pushed: STORES.reduce((a, s) => a + changes[s].length, 0) + changes.deletes.length, pulled, removed };
  } catch (e) {
    return { error: e.message };
  } finally {
    running = false;
  }
}

export async function markDeleted(store, id) {
  const rec = await db.get(store, id);
  if (rec?.syncedAt) {
    const t = await db.meta('tombstones', []);
    t.push({ store, id });
    await db.setMeta('tombstones', t);
  }
}
