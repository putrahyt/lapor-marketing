// Antrean upload dokumentasi: file disimpan dulu di perangkat, lalu diunggah ke Drive saat online
import { db } from './db.js';
import { drive } from './drive.js';

let running = false;
const listeners = new Set();
export const onSyncChange = (fn) => listeners.add(fn);
const emit = (state) => listeners.forEach((fn) => fn(state));

export async function pendingCount() {
  const files = await db.byIndex('files', 'status', 'pending');
  const errs = await db.byIndex('files', 'status', 'error');
  return files.length + errs.length;
}

export async function syncAll(settings, { onProgress } = {}) {
  if (running) return { skipped: true };
  if (!navigator.onLine) return { offline: true };
  if (!drive.isConnected(settings)) return { needAuth: true };
  running = true;
  emit({ running: true });
  let uploaded = 0; let failed = 0; let lastError = null;
  try {
    const pending = [...await db.byIndex('files', 'status', 'pending'), ...await db.byIndex('files', 'status', 'error')];
    const byReport = new Map();
    pending.forEach((f) => { if (!byReport.has(f.reportId)) byReport.set(f.reportId, []); byReport.get(f.reportId).push(f); });

    // Laporan yang namanya berubah tapi sudah punya folder → rename folder juga
    const reports = await db.all('reports');
    for (const r of reports) if (r.driveFolderId && r.needsFolderSync && !byReport.has(r.id)) byReport.set(r.id, []);

    const total = pending.length; let done = 0;
    for (const [reportId, files] of byReport) {
      const r = await db.get('reports', reportId);
      if (!r) { for (const f of files) await db.del('files', f.id); continue; }
      try {
        const folder = await drive.ensureReportFolder(r, settings);
        if (r.driveFolderId !== folder.id || r.driveFolderLink !== folder.webViewLink) r.dirty = true;
        r.driveFolderId = folder.id;
        r.driveFolderLink = folder.webViewLink;
        r.needsFolderSync = false;
        await db.put('reports', r);
        for (const f of files) {
          try {
            onProgress?.({ done, total, name: f.name });
            const res = await drive.upload(f.blob, f.name, f.type, folder.id);
            f.status = 'uploaded'; f.driveId = res.id; f.webViewLink = res.webViewLink; f.error = null;
            f.uploadedAt = new Date().toISOString();
            if (settings.deleteLocalAfterUpload) f.blob = null;
            await db.put('files', f);
            const cur = await db.get('reports', reportId);
            if (cur) { cur.jumlahFile = (cur.jumlahFile || 0) + 1; cur.dirty = true; await db.put('reports', cur); }
            uploaded++;
          } catch (e) {
            if (e.code === 'NO_TOKEN') throw e;
            f.status = 'error'; f.error = e.message; await db.put('files', f); failed++; lastError = e.message;
          }
          done++;
        }
      } catch (e) {
        if (e.code === 'NO_TOKEN') throw e;
        failed += files.length; lastError = e.message;
      }
    }
    return { uploaded, failed, lastError };
  } catch (e) {
    return { uploaded, failed, lastError: e.message, needAuth: e.code === 'NO_TOKEN' };
  } finally {
    running = false;
    emit({ running: false });
  }
}

export const isSyncing = () => running;
