// Integrasi Google Drive (client-side, tanpa server) memakai Google Identity Services.
// Scope drive.file: aplikasi hanya bisa melihat/mengubah file & folder yang dibuatnya sendiri.
import { db } from './db.js';
import { BULAN, catById } from './config.js';

// Mode biasa: drive.file (hanya file buatan aplikasi). Mode tim: drive penuh, agar banyak akun Google bisa memakai satu folder bersama.
const SCOPE_BASIC = 'https://www.googleapis.com/auth/drive.file';
const SCOPE_TEAM = 'https://www.googleapis.com/auth/drive';
export const folderIdFromLink = (s) => (String(s || '').match(/folders\/([\w-]{10,})/) || String(s || '').match(/[?&]id=([\w-]{10,})/) || String(s || '').match(/^([\w-]{20,})$/) || [])[1] || '';
const API = 'https://www.googleapis.com/drive/v3';
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3';
export const SHEETS_API = 'https://sheets.googleapis.com/v4/spreadsheets';
const FOLDER_MIME = 'application/vnd.google-apps.folder';

let tokenClient = null;
let gisLoading = null;

function loadGis() {
  if (window.google?.accounts?.oauth2) return Promise.resolve();
  if (gisLoading) return gisLoading;
  gisLoading = new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = 'https://accounts.google.com/gsi/client';
    s.async = true;
    s.onload = () => resolve();
    s.onerror = () => { gisLoading = null; reject(new Error('Gagal memuat Google Sign-In. Periksa koneksi internet.')); };
    document.head.appendChild(s);
  });
  return gisLoading;
}

function getStoredToken() {
  try {
    const t = JSON.parse(localStorage.getItem('gdrive_token') || 'null');
    if (t && t.expires_at > Date.now() + 60_000) return t;
  } catch { /* ignore */ }
  return null;
}

export const drive = {
  isConnected(settings) {
    const t = getStoredToken();
    return !!t && (!settings || !!t.team === !!settings.teamMode);
  },
  hasConsented() { return localStorage.getItem('gdrive_consented') === '1'; },
  account() { return localStorage.getItem('gdrive_email') || ''; },

  // Harus dipanggil dari aksi pengguna (klik) agar popup tidak diblokir
  async connect(clientId, { silent = false, team = false } = {}) {
    if (!clientId) throw new Error('Google Client ID belum diisi di Pengaturan.');
    if (!navigator.onLine) throw new Error('Sedang offline. Hubungkan Google saat online.');
    await loadGis();
    return new Promise((resolve, reject) => {
      tokenClient = google.accounts.oauth2.initTokenClient({
        client_id: clientId,
        scope: team ? SCOPE_TEAM : SCOPE_BASIC,
        callback: async (resp) => {
          if (resp.error) return reject(new Error(resp.error_description || resp.error));
          const t = { access_token: resp.access_token, expires_at: Date.now() + (resp.expires_in || 3600) * 1000, team };
          localStorage.setItem('gdrive_token', JSON.stringify(t));
          localStorage.setItem('gdrive_consented', '1');
          try {
            const about = await this.api('/about?fields=user(emailAddress,displayName)');
            localStorage.setItem('gdrive_email', about.user?.emailAddress || '');
          } catch { /* ignore */ }
          resolve(t);
        },
        error_callback: (err) => reject(new Error(err?.message || err?.type || 'Login Google dibatalkan')),
      });
      tokenClient.requestAccessToken({ prompt: silent || this.hasConsented() ? '' : 'consent' });
    });
  },

  disconnect() {
    const t = getStoredToken();
    if (t && window.google?.accounts?.oauth2) google.accounts.oauth2.revoke(t.access_token, () => {});
    localStorage.removeItem('gdrive_token');
    localStorage.removeItem('gdrive_consented');
    localStorage.removeItem('gdrive_email');
  },

  async api(path, opts = {}, base = API) {
    const t = getStoredToken();
    if (!t) throw Object.assign(new Error('Sesi Google habis. Klik "Hubungkan Google" lagi.'), { code: 'NO_TOKEN' });
    if (base !== SHEETS_API && path.startsWith('/files')) {
      path += (path.includes('?') ? '&' : '?') + 'supportsAllDrives=true' + (path.includes('q=') ? '&includeItemsFromAllDrives=true' : '');
    }
    const res = await fetch(base + path, {
      ...opts,
      headers: { Authorization: `Bearer ${t.access_token}`, ...(opts.headers || {}) },
    });
    if (res.status === 401) {
      localStorage.removeItem('gdrive_token');
      throw Object.assign(new Error('Sesi Google habis. Klik "Hubungkan Google" lagi.'), { code: 'NO_TOKEN' });
    }
    if (!res.ok) {
      let msg = res.statusText;
      try { msg = (await res.json()).error?.message || msg; } catch { /* ignore */ }
      throw new Error(`Google Drive: ${msg}`);
    }
    if (opts.raw) return res;
    const txt = await res.text();
    return txt ? JSON.parse(txt) : {};
  },

  // Folder utama: mode tim memakai folder bersama dari link; mode biasa dicari/dibuat berdasarkan nama
  async ensureRoot(settings) {
    if (settings.teamMode) {
      const id = folderIdFromLink(settings.sharedRootLink);
      if (!id) throw new Error('Mode tim aktif: isi link folder Google Drive bersama di Pengaturan.');
      return this.api(`/files/${id}?fields=id,name,webViewLink`);
    }
    return this.ensureFolder(settings.rootFolderName || 'Laporan Kegiatan Marketing', null);
  },

  async findFolder(name, parentId) {
    const esc = name.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
    const q = `name='${esc}' and mimeType='${FOLDER_MIME}' and trashed=false` + (parentId ? ` and '${parentId}' in parents` : '');
    const r = await this.api(`/files?q=${encodeURIComponent(q)}&fields=files(id,name,webViewLink)&spaces=drive`);
    return r.files?.[0] || null;
  },

  async createFolder(name, parentId) {
    return this.api('/files?fields=id,name,webViewLink', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, mimeType: FOLDER_MIME, parents: parentId ? [parentId] : undefined }),
    });
  },

  // Cari folder (cache lokal → cari di Drive → buat baru)
  async ensureFolder(name, parentId) {
    const cacheKey = `folder:${parentId || 'root'}:${name}`;
    const cached = await db.meta(cacheKey);
    if (cached) {
      try {
        const f = await this.api(`/files/${cached.id}?fields=id,trashed,webViewLink`);
        if (!f.trashed) return cached;
      } catch { /* folder hilang, buat ulang */ }
    }
    const f = (await this.findFolder(name, parentId)) || (await this.createFolder(name, parentId));
    await db.setMeta(cacheKey, f);
    return f;
  },

  async rename(fileId, name) {
    return this.api(`/files/${fileId}?fields=id,name`, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name }),
    });
  },

  async shareAnyone(fileId) {
    return this.api(`/files/${fileId}/permissions`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ role: 'reader', type: 'anyone' }),
    });
  },

  async upload(blob, name, mimeType, parentId) {
    const meta = { name, parents: [parentId] };
    const type = mimeType || blob.type || 'application/octet-stream';
    if (blob.size <= 5 * 1024 * 1024) {
      const boundary = 'lm' + Math.random().toString(36).slice(2);
      const body = new Blob([
        `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(meta)}\r\n`,
        `--${boundary}\r\nContent-Type: ${type}\r\n\r\n`, blob, `\r\n--${boundary}--`,
      ]);
      return this.api('/files?uploadType=multipart&fields=id,name,webViewLink', {
        method: 'POST', headers: { 'Content-Type': `multipart/related; boundary=${boundary}` }, body,
      }, UPLOAD);
    }
    // File besar (video dll): resumable upload
    const init = await this.api('/files?uploadType=resumable&fields=id,name,webViewLink', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json; charset=UTF-8', 'X-Upload-Content-Type': type },
      body: JSON.stringify(meta), raw: true,
    }, UPLOAD);
    const loc = init.headers.get('Location');
    if (!loc) throw new Error('Google Drive tidak memberi URL upload.');
    const res = await fetch(loc, { method: 'PUT', headers: { 'Content-Type': type }, body: blob });
    if (!res.ok) throw new Error('Upload file besar gagal: ' + res.status);
    return res.json();
  },

  // Struktur: Root / Kategori / 2026-01 Januari / 2026-01-12 - Nama - Jenis
  reportFolderName(r) {
    const nama = (r.nama || r.alamat || 'Tanpa Nama').trim();
    const jenis = (r.jenisKegiatan || '').trim();
    return `${r.tanggal || 'tanpa-tanggal'} - ${nama}${jenis ? ' - ' + jenis : ''}`.replace(/[\r\n/\\]+/g, ' ').slice(0, 150);
  },

  async ensureReportFolder(r, settings) {
    const root = await this.ensureRoot(settings);
    let parent = root;
    if (settings.folderPattern !== 'datar') {
      parent = await this.ensureFolder(catById(r.kategori).label, parent.id);
      if (settings.folderPattern === 'kategori-bulan' && r.tanggal) {
        const [y, m] = r.tanggal.split('-');
        parent = await this.ensureFolder(`${y}-${m} ${BULAN[+m - 1]}`, parent.id);
      }
    }
    const name = this.reportFolderName(r);
    if (r.driveFolderId) {
      try {
        const f = await this.api(`/files/${r.driveFolderId}?fields=id,name,trashed,webViewLink`);
        if (!f.trashed) {
          if (f.name !== name) await this.rename(f.id, name);
          return f;
        }
      } catch { /* buat ulang */ }
    }
    const f = await this.createFolder(name, parent.id);
    if (settings.shareAnyone) { try { await this.shareAnyone(f.id); } catch { /* ignore */ } }
    return f;
  },

  async rootFolderLink(settings) {
    const root = await this.ensureRoot(settings);
    return root.webViewLink;
  },

  async uploadJson(name, obj, settings) {
    const root = await this.ensureRoot(settings);
    const backup = await this.ensureFolder('_Backup Data Aplikasi', root.id);
    const blob = new Blob([JSON.stringify(obj)], { type: 'application/json' });
    return this.upload(blob, name, 'application/json', backup.id);
  },

  async latestBackup(settings) {
    const root = await this.ensureRoot(settings);
    const backup = await this.ensureFolder('_Backup Data Aplikasi', root.id);
    const q = `'${backup.id}' in parents and trashed=false and mimeType='application/json'`;
    const r = await this.api(`/files?q=${encodeURIComponent(q)}&orderBy=createdTime desc&pageSize=1&fields=files(id,name,createdTime)`);
    const f = r.files?.[0];
    if (!f) return null;
    const res = await this.api(`/files/${f.id}?alt=media`, { raw: true });
    return { file: f, data: await res.json() };
  },
};
