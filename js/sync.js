// Antrean upload dokumentasi: file disimpan dulu di perangkat, lalu diunggah ke Drive marketing saat online
import { db } from './db.js';
import { server, blobToBase64 } from './server.js';

const MAX_BYTES = 35 * 1024 * 1024; // batas aman ukuran kiriman ke Apps Script
let running = false;
const listeners = new Set();
export const onSyncChange = (fn) => listeners.add(fn);
const emit = (state) => listeners.forEach((fn) => fn(state));

export async function pendingCount() {
  const files = await db.byIndex('files', 'status', 'pending');
  const errs = await db.byIndex('files', 'status', 'error');
  return files.length + errs.length;
}

const reportPayload = (r) => ({ id: r.id, kategori: r.kategori, tanggal: r.tanggal, nama: r.nama, alamat: r.alamat, jenisKegiatan: r.jenisKegiatan, driveFolderId: r.driveFolderId || '' });

export async function syncAll(settings, { onProgress } = {}) {
  if (running) return { skipped: true };
  if (!navigator.onLine) return { offline: true };
  if (!server.isConfigured(settings)) return { noConfig: true };
  running = true;
  emit({ running: true });
  let uploaded = 0; let failed = 0; let lastError = null;
  try {
    const pending = [...await db.byIndex('files', 'status', 'pending'), ...await db.byIndex('files', 'status', 'error')]
      .filter((f) => f.blob)
      .sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)));
    let done = 0;
    for (const f of pending) {
      const r = await db.get('reports', f.reportId);
      if (!r) { await db.del('files', f.id); continue; }
      onProgress?.({ done, total: pending.length, name: f.name });
      try {
        if (f.blob.size > MAX_BYTES) throw new Error('File terlalu besar (maks. 35 MB). Unggah manual ke folder Drive laporan ini.');
        const res = await server.call(settings, 'upload', {
          report: reportPayload(r),
          file: { name: f.name, type: f.type || f.blob.type, data: await blobToBase64(f.blob) },
        });
        f.status = 'uploaded'; f.driveId = res.fileId; f.webViewLink = res.fileUrl; f.error = null;
        f.uploadedAt = new Date().toISOString();
        if (settings.deleteLocalAfterUpload) f.blob = null;
        await db.put('files', f);
        const cur = await db.get('reports', f.reportId);
        if (cur) {
          cur.driveFolderId = res.folderId; cur.driveFolderLink = res.folderUrl;
          cur.jumlahFile = (cur.jumlahFile || 0) + 1; cur.dirty = true;
          await db.put('reports', cur);
        }
        uploaded++;
      } catch (e) {
        if (e.code === 'OFFLINE') break;
        f.status = 'error'; f.error = e.message; await db.put('files', f); failed++; lastError = e.message;
        if (e.code === 'AUTH' || /login|URL server|menghubungi server/i.test(e.message)) break; // masalah koneksi/pengaturan: hentikan
      }
      done++;
    }
    return { uploaded, failed, lastError };
  } finally {
    running = false;
    emit({ running: false });
  }
}

export const isSyncing = () => running;
