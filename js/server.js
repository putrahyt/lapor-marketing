// Koneksi ke "server" Google Apps Script milik akun marketing.
// Petugas tidak perlu login Google: cukup login dengan akun aplikasi (dibuat admin).

export const server = {
  token: '',
  onAuthError: null,
  isConfigured(settings) { return !!(settings.serverUrl && this.token); },

  async call(settings, action, payload = {}) {
    if (!settings.serverUrl) throw Object.assign(new Error('Alamat server belum diatur.'), { code: 'NO_CONFIG' });
    if (!navigator.onLine) throw Object.assign(new Error('Sedang offline'), { code: 'OFFLINE' });
    let res;
    try {
      // text/plain agar tidak perlu preflight CORS (Apps Script tidak mendukung OPTIONS)
      res = await fetch(settings.serverUrl, {
        method: 'POST', redirect: 'follow',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({ ...payload, action, token: this.token }),
      });
    } catch (e) {
      throw Object.assign(new Error('Tidak bisa menghubungi server. Periksa internet atau URL server.'), { code: 'NET' });
    }
    const txt = await res.text();
    let out;
    try { out = JSON.parse(txt); } catch {
      throw new Error(/<html/i.test(txt) ? 'URL server salah atau akses web app belum "Anyone/Siapa saja".' : 'Jawaban server tidak dikenali.');
    }
    if (!out.ok) {
      if (out.code === 'AUTH' && action !== 'login') this.onAuthError?.(out.error);
      throw Object.assign(new Error(out.error || 'Server menolak permintaan'), { code: out.code });
    }
    return out;
  },
};

export function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(',')[1] || '');
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });
}

export function reportFolderName(r) {
  const nama = (r.nama || r.alamat || 'Tanpa Nama').trim();
  const jenis = (r.jenisKegiatan || '').trim();
  return `${r.tanggal || 'tanpa-tanggal'} - ${nama}${jenis ? ' - ' + jenis : ''}`.replace(/[\r\n/\\]+/g, ' ').slice(0, 150);
}

// Link pengaturan sekali klik untuk dibagikan ke petugas
export const makeSetupLink = (settings) => `${location.origin}${location.pathname}#/setup?c=${encodeURIComponent(btoa(JSON.stringify({ u: settings.serverUrl })))}`;
export function parseSetup(c) {
  try { const o = JSON.parse(atob(decodeURIComponent(c))); if (o.u) return { serverUrl: o.u }; } catch { /* ignore */ }
  return null;
}
