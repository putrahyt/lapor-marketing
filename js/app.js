import { CATEGORIES, catById, BULAN, DEFAULT_SETTINGS, APP_VERSION } from './config.js';
import { db, uid } from './db.js';
import { drive, folderIdFromLink } from './drive.js';
import { syncAll, pendingCount, onSyncChange, isSyncing } from './sync.js';
import { syncData, isDataSyncing, markDeleted, SPREADSHEET_NAME } from './datasync.js';
import { readWorkbook, exportWorkbook, reportKey, periodText } from './excel.js';
import { icon, esc, $, $$, fmtTgl, today, fmtSize, toast, modal, confirmDialog, compressImage, makeThumb, slug } from './ui.js';

let settings = { ...DEFAULT_SETTINGS };
let deferredInstall = null;
const view = () => $('#view');
const objectUrls = [];

/* ---------------- Utilitas data ---------------- */
async function loadSettings() { settings = { ...DEFAULT_SETTINGS, ...(await db.meta('settings', {})) }; applyTheme(); }
async function saveSettings(patch) { settings = { ...settings, ...patch }; await db.setMeta('settings', settings); applyTheme(); }
function applyTheme() {
  const t = settings.theme === 'auto' ? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light') : settings.theme;
  document.documentElement.dataset.theme = t;
  $('meta[name=theme-color]')?.setAttribute('content', t === 'dark' ? '#0b1220' : '#1d4ed8');
}
const years = (reports) => {
  const ys = new Set(reports.map((r) => +String(r.tanggal).slice(0, 4)).filter(Boolean));
  ys.add(new Date().getFullYear());
  return [...ys].sort((a, b) => b - a);
};
const fileStatus = (files) => {
  if (!files.length) return { cls: 'muted', label: 'Tanpa file', ic: 'file' };
  const pend = files.filter((f) => f.status !== 'uploaded').length;
  if (files.some((f) => f.status === 'error')) return { cls: 'danger', label: `${pend} gagal/menunggu`, ic: 'alert' };
  if (pend) return { cls: 'warn', label: `${pend} menunggu upload`, ic: 'cloudUp' };
  return { cls: 'ok', label: `${files.length} di Drive`, ic: 'cloudCheck' };
};
function revokeUrls() { while (objectUrls.length) URL.revokeObjectURL(objectUrls.pop()); }
const blobUrl = (b) => { const u = URL.createObjectURL(b); objectUrls.push(u); return u; };
const qs = () => new URLSearchParams(location.hash.split('?')[1] || '');
const go = (h) => { location.hash = h; };

/* ---------------- Sinkronisasi ---------------- */
// Satu tombol sinkron: (1) unggah foto dokumentasi, (2) kirim & tarik data laporan lewat Google Sheets
let syncBusy = false;
async function pendingData() {
  const [r, m, t] = await Promise.all([db.all('reports'), db.all('mahasiswa'), db.meta('tombstones', [])]);
  return r.filter((x) => x.dirty).length + m.filter((x) => x.dirty).length + t.length;
}
async function runSync({ interactive = false } = {}) {
  if (syncBusy) return;
  if (!settings.clientId) { if (interactive) { toast('Isi Google Client ID dulu di Pengaturan', 'error'); go('#/pengaturan'); } return; }
  if (!navigator.onLine) { if (interactive) toast('Sedang offline. Data & foto dikirim otomatis saat online.', 'info'); return; }
  if (!drive.isConnected(settings)) {
    if (!interactive) return updateSyncBadge();
    try { await drive.connect(settings.clientId, { team: settings.teamMode }); } catch (e) { toast(e.message, 'error'); return; }
  }
  syncBusy = true;
  try {
    setSyncText('Menyinkronkan…');
    const res = await syncAll(settings, { onProgress: ({ done, total, name }) => setSyncText(`Mengunggah ${done + 1}/${total}: ${name}`) });
    if (res.needAuth) {
      if (!interactive) return;
      await drive.connect(settings.clientId, { team: settings.teamMode });
      syncBusy = false;
      return runSync();
    }
    if (res.uploaded) toast(`${res.uploaded} file terunggah ke Google Drive`, 'success');
    if (res.failed) toast(`${res.failed} file gagal: ${res.lastError}`, 'error', 6000);
    setSyncText('Menyinkronkan data laporan…');
    const d = await syncData(settings);
    if (d.error) toast('Sinkron data gagal: ' + d.error, 'error', 7000);
    else if (interactive) toast(`Sinkron selesai${d.pulled ? ` · ${d.pulled} data diperbarui dari perangkat lain` : ''}`, 'success');
    else if (d.pulled || d.removed) toast(`${d.pulled + d.removed} data diperbarui dari perangkat lain`, 'success');
    const name = (location.hash.replace(/^#\/?/, '').split(/[/?]/)[0]) || 'dashboard';
    if ((res.uploaded || d.pulled || d.removed) && !['input', 'edit'].includes(name)) route();
  } catch (e) {
    toast(e.message, 'error', 6000);
  } finally {
    syncBusy = false;
    updateSyncBadge();
  }
}
let syncTimer;
const scheduleSync = () => { clearTimeout(syncTimer); if (settings.autoSync) syncTimer = setTimeout(() => runSync(), 800); };
function setSyncText(t) { $$('.sync-text').forEach((el) => { el.textContent = t; }); }
async function updateSyncBadge() {
  const n = (await pendingCount()) + (await pendingData());
  const online = navigator.onLine;
  document.body.classList.toggle('is-offline', !online);
  $$('.sync-count').forEach((el) => { el.textContent = n || ''; el.hidden = !n; });
  if (syncBusy || isSyncing() || isDataSyncing()) return;
  const last = await db.meta('lastDataSync');
  const lastTxt = last ? ` · ${new Date(last).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })}` : '';
  let txt;
  if (!online) txt = n ? `Offline · ${n} perubahan menunggu` : 'Offline · data aman di perangkat';
  else if (!settings.clientId) txt = 'Google Drive belum diatur';
  else if (!drive.isConnected(settings)) txt = n ? `${n} perubahan menunggu · ketuk untuk sinkron` : 'Ketuk untuk sinkron dengan Google';
  else txt = n ? `${n} perubahan menunggu sinkron` : `Tersinkron${lastTxt}`;
  setSyncText(txt);
  $$('.sync-dot').forEach((el) => { el.dataset.state = !online ? 'off' : n ? 'warn' : drive.isConnected(settings) ? 'ok' : 'idle'; });
}
onSyncChange(updateSyncBadge);

/* ---------------- Router ---------------- */
const ROUTES = {
  dashboard: { title: 'Dashboard', render: viewDashboard },
  input: { title: 'Input Laporan', render: viewForm },
  edit: { title: 'Edit Laporan', render: viewForm },
  riwayat: { title: 'Riwayat Laporan', render: viewRiwayat },
  laporan: { title: 'Detail Laporan', render: viewDetail },
  rekap: { title: 'Rekap & Export', render: viewRekap },
  mahasiswa: { title: 'Data Mahasiswa Baru', render: viewMahasiswa },
  pengaturan: { title: 'Pengaturan', render: viewSettings },
};

async function route() {
  const path = (location.hash.replace(/^#\/?/, '').split('?')[0] || 'dashboard').split('/');
  const name = ROUTES[path[0]] ? path[0] : 'dashboard';
  const r = ROUTES[name];
  revokeUrls();
  $('#tip').hidden = true;
  $('#more-sheet').classList.remove('open');
  $$('[data-nav]').forEach((a) => a.classList.toggle('active', a.dataset.nav === name || (name === 'edit' && a.dataset.nav === 'input') || (name === 'laporan' && a.dataset.nav === 'riwayat')));
  $('#page-title').textContent = r.title;
  document.title = `${r.title} · Laporan Marketing`;
  $('#back-btn').hidden = !['laporan', 'edit'].includes(name);
  try {
    await r.render(view(), path[1]);
  } catch (e) {
    console.error(e);
    view().innerHTML = `<div class="empty">${icon('alert')}<p>Terjadi kesalahan: ${esc(e.message)}</p></div>`;
  }
  view().focus({ preventScroll: true });
  window.scrollTo(0, 0);
  updateSyncBadge();
}

/* ---------------- Dashboard ---------------- */
async function viewDashboard(el) {
  const [reports, files, mhs] = await Promise.all([db.all('reports'), db.all('files'), db.all('mahasiswa')]);
  const ys = years(reports);
  const y = +(qs().get('tahun') || ys[0]);
  const inYear = reports.filter((r) => r.tanggal?.startsWith(String(y)));
  const now = new Date();
  const ym = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  const thisMonth = reports.filter((r) => r.tanggal?.startsWith(ym)).length;
  const pend = files.filter((f) => f.status !== 'uploaded').length;
  const mhsYear = mhs.filter((m) => m.tahun === y).reduce((a, m) => a + (m.jumlah || 0), 0) || mhs.reduce((a, m) => a + (m.jumlah || 0), 0);
  const mhsLabel = mhs.some((m) => m.tahun === y) ? `Mahasiswa baru ${y}` : 'Mahasiswa baru (semua data)';

  const perMonth = BULAN.map((b, i) => ({ b, n: inYear.filter((r) => +r.tanggal.slice(5, 7) === i + 1).length }));
  const maxM = Math.max(1, ...perMonth.map((m) => m.n));
  const jenisCount = {};
  inYear.forEach((r) => { const k = (r.jenisKegiatan || 'Lainnya').toUpperCase().trim(); jenisCount[k] = (jenisCount[k] || 0) + 1; });
  const topJenis = Object.entries(jenisCount).sort((a, b) => b[1] - a[1]).slice(0, 6);
  const maxJ = Math.max(1, ...topJenis.map((j) => j[1]));
  const recent = [...reports].sort((a, b) => (b.tanggal || '').localeCompare(a.tanggal || '') || (b.createdAt || '').localeCompare(a.createdAt || '')).slice(0, 6);
  const filesBy = groupFiles(files);

  let banner = '';
  if (!reports.length) {
    banner = `<div class="banner banner-info">${icon('database')}<div><b>Belum ada data.</b> Mulai input laporan baru, atau impor data dari file Excel “Laporan Kegiatan Marketing 2026.xlsx”.</div>
      <div class="banner-act"><button class="btn btn-sm btn-primary" id="dash-import">${icon('upload')}Impor Excel</button></div></div>`;
  } else if (!settings.clientId) {
    banner = `<div class="banner banner-warn">${icon('alert')}<div><b>Google Drive belum diatur.</b> Dokumentasi tetap tersimpan di perangkat dan akan diunggah setelah Client ID diisi.</div>
      <div class="banner-act"><a class="btn btn-sm" href="#/pengaturan">Atur sekarang</a></div></div>`;
  } else if (pend && navigator.onLine) {
    banner = `<div class="banner banner-warn">${icon('cloudUp')}<div><b>${pend} file dokumentasi</b> belum diunggah ke Google Drive.</div>
      <div class="banner-act"><button class="btn btn-sm btn-primary" data-sync>${icon('refresh')}Unggah sekarang</button></div></div>`;
  }

  el.innerHTML = `
    <div class="page-head">
      <div><h2>Halo${settings.petugas ? ', ' + esc(settings.petugas.split(' ')[0]) : ''} 👋</h2><p class="muted">${fmtTgl(today())}</p></div>
      <div class="row gap">
        <select id="dash-year" class="input input-sm" aria-label="Tahun">${ys.map((v) => `<option ${v === y ? 'selected' : ''}>${v}</option>`).join('')}</select>
        <a href="#/input" class="btn btn-primary hide-mobile">${icon('plus')}Input Laporan</a>
      </div>
    </div>
    ${banner}
    <div class="stats">
      <div class="stat"><span class="stat-label">${icon('calendar')}Total kegiatan ${y}</span><b class="stat-val">${inYear.length}</b></div>
      <div class="stat"><span class="stat-label">${icon('chart')}Bulan ini</span><b class="stat-val">${thisMonth}</b></div>
      <div class="stat"><span class="stat-label">${icon('cloudUp')}Menunggu upload</span><b class="stat-val">${pend}</b></div>
      <a class="stat" href="#/mahasiswa"><span class="stat-label">${icon('users')}${mhsLabel}</span><b class="stat-val">${mhsYear}</b></a>
    </div>
    <h3 class="section-title">Kategori kunjungan ${y}</h3>
    <div class="cat-grid">
      ${CATEGORIES.map((c) => {
        const n = inYear.filter((r) => r.kategori === c.id).length;
        return `<a class="cat-card" href="#/riwayat?kategori=${c.id}&tahun=${y}">
          <span class="cat-ic">${icon(c.icon)}</span><span class="cat-name">${c.label}</span><b>${n}</b>
          <span class="cat-add" data-add="${c.id}" title="Tambah laporan ${c.label}">${icon('plus')}</span></a>`;
      }).join('')}
    </div>
    <div class="grid-2">
      <section class="card">
        <div class="card-head"><h3>Kegiatan per bulan · ${y}</h3></div>
        <div class="bars" role="img" aria-label="Grafik jumlah kegiatan per bulan">
          ${perMonth.map((m) => `<div class="bar-col" tabindex="0" data-tip="${m.b} ${y}: ${m.n} kegiatan">
            <span class="bar-val">${m.n || ''}</span>
            <span class="bar" style="height:${(m.n / maxM) * 100}%"></span><span class="bar-lbl">${m.b.slice(0, 3)}</span></div>`).join('')}
        </div>
      </section>
      <section class="card">
        <div class="card-head"><h3>Jenis kegiatan terbanyak</h3></div>
        ${topJenis.length ? `<div class="hbars">${topJenis.map(([k, n]) => `<div class="hbar" data-tip="${esc(k)}: ${n}">
            <div class="hbar-top"><span class="hbar-lbl">${esc(k)}</span><b>${n}</b></div>
            <div class="hbar-track"><span style="width:${(n / maxJ) * 100}%"></span></div></div>`).join('')}</div>`
          : '<p class="muted">Belum ada kegiatan di tahun ini.</p>'}
      </section>
    </div>
    <section class="card">
      <div class="card-head"><h3>Laporan terbaru</h3><a href="#/riwayat" class="link">Lihat semua ${icon('chevron')}</a></div>
      ${recent.length ? `<div class="list">${recent.map((r) => reportRow(r, filesBy[r.id] || [])).join('')}</div>` : '<p class="muted">Belum ada laporan.</p>'}
    </section>`;

  $('#dash-year', el).onchange = (e) => go(`#/dashboard?tahun=${e.target.value}`);
  $('#dash-import', el)?.addEventListener('click', importExcelFlow);
  $$('[data-add]', el).forEach((b) => b.addEventListener('click', (e) => { e.preventDefault(); go(`#/input?kategori=${b.dataset.add}`); }));
  bindTips(el);
}

function groupFiles(files) {
  const by = {};
  files.forEach((f) => { (by[f.reportId] ||= []).push(f); });
  return by;
}

function reportRow(r, files) {
  const c = catById(r.kategori);
  const st = fileStatus(files);
  const hasLink = r.driveFolderLink || r.dokumentasiLink;
  return `<a class="item" href="#/laporan/${r.id}">
    <span class="item-ic cat-${c.id}">${icon(c.icon)}</span>
    <span class="item-main">
      <span class="item-title">${esc(r.nama || r.alamat || '(tanpa nama)')}</span>
      <span class="item-sub">${esc(r.jenisKegiatan || '-')}${r.wilayah ? ' · ' + esc(r.wilayah) : ''}</span>
    </span>
    <span class="item-meta">
      <span class="item-date">${fmtTgl(r.tanggal, 'short')}</span>
      <span class="pill pill-${files.length ? st.cls : hasLink ? 'ok' : 'muted'}">${icon(files.length ? st.ic : hasLink ? 'cloudCheck' : 'file')}${files.length ? st.label : r.jumlahFile ? `${r.jumlahFile} di Drive` : hasLink ? 'Ada link' : 'Tanpa file'}</span>
    </span></a>`;
}

function bindTips(root) {
  let tip = $('#tip');
  $$('[data-tip]', root).forEach((n) => {
    const show = () => {
      tip.textContent = n.dataset.tip; tip.hidden = false;
      const b = n.getBoundingClientRect();
      tip.style.left = `${Math.min(window.innerWidth - tip.offsetWidth - 8, Math.max(8, b.left + b.width / 2 - tip.offsetWidth / 2))}px`;
      tip.style.top = `${b.top + window.scrollY - tip.offsetHeight - 8}px`;
    };
    n.addEventListener('mouseenter', show); n.addEventListener('focus', show);
    n.addEventListener('mouseleave', () => { tip.hidden = true; }); n.addEventListener('blur', () => { tip.hidden = true; });
  });
}

/* ---------------- Form input / edit ---------------- */
async function viewForm(el, id) {
  const reports = await db.all('reports');
  let r = id ? await db.get('reports', id) : null;
  if (id && !r) { el.innerHTML = `<div class="empty">${icon('alert')}<p>Laporan tidak ditemukan.</p></div>`; return; }
  const existingFiles = id ? await db.byIndex('files', 'reportId', id) : [];
  r ||= { kategori: qs().get('kategori') || 'sekolah', tanggal: today(), petugas: settings.petugas };
  const newFiles = []; // {file, url}
  const removed = new Set();

  const renderFields = () => {
    const c = catById(r.kategori);
    const same = reports.filter((x) => x.kategori === c.id);
    const uniq = (arr) => [...new Set(arr.filter(Boolean).map((s) => s.trim()))].sort();
    $('#dl-nama', el).innerHTML = uniq(same.map((x) => x.nama)).map((v) => `<option value="${esc(v)}">`).join('');
    $('#dl-jenis', el).innerHTML = uniq([...c.jenis, ...same.map((x) => x.jenisKegiatan)]).map((v) => `<option value="${esc(v)}">`).join('');
    $('#dl-wilayah', el).innerHTML = uniq(reports.map((x) => x.wilayah)).map((v) => `<option value="${esc(v)}">`).join('');
    $('#lbl-nama', el).textContent = c.nameLabel;
    $('#lbl-kontak', el).textContent = c.contactLabel;
    $('#extra-fields', el).innerHTML = c.extra.map((e) => `<label class="field"><span>${e.label}</span>
      <input class="input" type="${e.type}" name="${e.key}" min="0" inputmode="numeric" value="${esc(r[e.key] ?? '')}"></label>`).join('');
  };

  el.innerHTML = `
    <form id="form" class="form" novalidate autocomplete="off">
      <section class="card">
        <h3 class="card-title">Kategori kunjungan</h3>
        <div class="seg" role="radiogroup" aria-label="Kategori">
          ${CATEGORIES.map((c) => `<label class="seg-item"><input type="radio" name="kategori" value="${c.id}" ${r.kategori === c.id ? 'checked' : ''}>
            <span>${icon(c.icon)}${c.label}</span></label>`).join('')}
        </div>
      </section>
      <section class="card">
        <h3 class="card-title">Data kegiatan</h3>
        <div class="fields">
          <label class="field"><span>Tanggal <i>*</i></span><input class="input" type="date" name="tanggal" required value="${esc(r.tanggal)}"></label>
          <label class="field"><span>Wilayah</span><input class="input" name="wilayah" list="dl-wilayah" placeholder="mis. Medan, Deli Serdang" value="${esc(r.wilayah)}"></label>
          <label class="field field-full"><span id="lbl-nama">Nama</span> <input class="input" name="nama" list="dl-nama" placeholder="Ketik nama, pilih dari daftar jika pernah dikunjungi" value="${esc(r.nama)}"></label>
          <label class="field field-full"><span>Alamat</span><textarea class="input" name="alamat" rows="2">${esc(r.alamat)}</textarea></label>
          <label class="field"><span id="lbl-kontak">Nama yang Ditemui</span><input class="input" name="kontak" value="${esc(r.kontak)}"></label>
          <label class="field"><span>No HP</span><input class="input" type="tel" name="noHp" inputmode="tel" placeholder="08xxxxxxxxxx" value="${esc(r.noHp)}"></label>
          <label class="field field-full"><span>Jenis Kegiatan <i>*</i></span><input class="input" name="jenisKegiatan" list="dl-jenis" required placeholder="Pilih atau ketik jenis kegiatan" value="${esc(r.jenisKegiatan)}"></label>
          <div id="extra-fields" class="field-full fields-inner"></div>
          <label class="field"><span>Petugas</span><input class="input" name="petugas" value="${esc(r.petugas)}"></label>
          <div class="field"><span>Lokasi GPS</span>
            <div class="row gap"><button type="button" class="btn btn-ghost" id="gps">${icon('pin')}${r.lat ? 'Perbarui lokasi' : 'Ambil lokasi'}</button>
            <span class="muted small" id="gps-txt">${r.lat ? `${(+r.lat).toFixed(5)}, ${(+r.lng).toFixed(5)}` : 'Opsional'}</span></div></div>
          <label class="field field-full"><span>Keterangan / hasil kegiatan</span><textarea class="input" name="keterangan" rows="3" placeholder="Catatan, tindak lanjut, kelas yang dihadiri, dll.">${esc(r.keterangan)}</textarea></label>
        </div>
        <datalist id="dl-nama"></datalist><datalist id="dl-jenis"></datalist><datalist id="dl-wilayah"></datalist>
      </section>
      <section class="card">
        <h3 class="card-title">Bukti dokumentasi</h3>
        <p class="muted small">Foto/file disimpan dulu di perangkat (aman saat offline), lalu diunggah ke Google Drive ke folder khusus laporan ini.</p>
        <div class="row gap wrap">
          <label class="btn btn-ghost">${icon('camera')}Ambil Foto<input type="file" accept="image/*" capture="environment" hidden id="f-cam"></label>
          <label class="btn btn-ghost">${icon('image')}Pilih File<input type="file" accept="image/*,video/*,application/pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx" multiple hidden id="f-pick"></label>
        </div>
        <div class="thumbs" id="thumbs"></div>
        <label class="field"><span>Link dokumentasi lain (opsional)</span><input class="input" type="url" name="dokumentasiLink" placeholder="https://drive.google.com/…" value="${esc(r.dokumentasiLink)}"></label>
      </section>
      <div class="form-actions">
        <button type="button" class="btn btn-ghost" id="cancel">Batal</button>
        <button type="submit" class="btn btn-primary" id="save">${icon('check')}${id ? 'Simpan Perubahan' : 'Simpan Laporan'}</button>
      </div>
    </form>`;

  renderFields();
  const form = $('#form', el);

  const renderThumbs = () => {
    const ex = existingFiles.filter((f) => !removed.has(f.id));
    $('#thumbs', el).innerHTML = [
      ...ex.map((f) => thumbHtml({ name: f.name, size: f.size, src: f.thumb || (f.blob && f.type.startsWith('image/') ? blobUrl(f.blob) : null), status: f.status, key: 'ex:' + f.id })),
      ...newFiles.map((n, i) => thumbHtml({ name: n.file.name, size: n.file.size, src: n.url, status: 'new', key: 'new:' + i })),
    ].join('') || '<p class="muted small">Belum ada file.</p>';
  };
  renderThumbs();

  form.addEventListener('change', (e) => {
    if (e.target.name === 'kategori') { r = { ...r, ...formData(form), kategori: e.target.value }; renderFields(); }
    if (e.target.name === 'nama') autofill(e.target.value);
  });
  // Auto-isi alamat/kontak jika nama sudah pernah dikunjungi
  let lastAuto = '';
  function autofill(nama) {
    if (nama === lastAuto) return;
    lastAuto = nama;
    const prev = reports.filter((x) => x.kategori === form.kategori.value && x.nama?.trim().toLowerCase() === nama.trim().toLowerCase())
      .sort((a, b) => (b.tanggal || '').localeCompare(a.tanggal || ''))[0];
    if (!prev) return;
    ['alamat', 'kontak', 'noHp', 'wilayah'].forEach((k) => { if (!form[k].value && prev[k]) form[k].value = prev[k]; });
    toast('Data alamat & kontak diisi dari kunjungan sebelumnya');
  }

  const addFiles = (list) => {
    for (const file of list) newFiles.push({ file, url: file.type.startsWith('image/') ? blobUrl(file) : null });
    renderThumbs();
  };
  $('#f-cam', el).onchange = (e) => { addFiles(e.target.files); e.target.value = ''; };
  $('#f-pick', el).onchange = (e) => { addFiles(e.target.files); e.target.value = ''; };
  $('#thumbs', el).addEventListener('click', async (e) => {
    const b = e.target.closest('[data-remove]');
    if (!b) return;
    const [kind, key] = b.dataset.remove.split(':');
    if (kind === 'new') newFiles.splice(+key, 1);
    else {
      const f = existingFiles.find((x) => x.id === key);
      if (f.status === 'uploaded' && !(await confirmDialog('Hapus file?', 'File ini sudah ada di Google Drive. Menghapus di sini hanya menghapus catatannya di aplikasi, file di Drive tetap ada.', 'Hapus', true))) return;
      removed.add(key);
    }
    renderThumbs();
  });

  $('#gps', el).onclick = () => {
    if (!navigator.geolocation) return toast('Perangkat tidak mendukung GPS', 'error');
    $('#gps-txt', el).textContent = 'Mencari lokasi…';
    navigator.geolocation.getCurrentPosition((p) => {
      r.lat = p.coords.latitude; r.lng = p.coords.longitude;
      $('#gps-txt', el).textContent = `${r.lat.toFixed(5)}, ${r.lng.toFixed(5)} (±${Math.round(p.coords.accuracy)} m)`;
    }, (err) => { $('#gps-txt', el).textContent = 'Gagal: ' + err.message; }, { enableHighAccuracy: true, timeout: 15000 });
  };
  $('#cancel', el).onclick = () => history.length > 1 ? history.back() : go('#/dashboard');

  form.onsubmit = async (e) => {
    e.preventDefault();
    const d = formData(form);
    if (!d.tanggal) return invalid(form.tanggal, 'Tanggal wajib diisi');
    if (!d.nama && !d.alamat) return invalid(form.nama, `${catById(d.kategori).nameLabel} atau alamat wajib diisi`);
    if (!d.jenisKegiatan) return invalid(form.jenisKegiatan, 'Jenis kegiatan wajib diisi');
    const btn = $('#save', el); btn.disabled = true; btn.textContent = 'Menyimpan…';
    try {
      const now = new Date().toISOString();
      const rec = { ...r, ...d, id: r.id || uid(), updatedAt: now, createdAt: r.createdAt || now, dirty: true };
      if (d.jumlahMahasiswa !== undefined) rec.jumlahMahasiswa = d.jumlahMahasiswa === '' ? null : +d.jumlahMahasiswa;
      if (r.id && rec.driveFolderId && (r.nama !== rec.nama || r.tanggal !== rec.tanggal || r.jenisKegiatan !== rec.jenisKegiatan)) rec.needsFolderSync = true;
      await db.put('reports', rec);
      for (const fid of removed) await db.del('files', fid);
      const seq0 = existingFiles.length - removed.size;
      for (let i = 0; i < newFiles.length; i++) {
        const src = newFiles[i].file;
        const blob = settings.compressImages ? await compressImage(src, settings.maxImageSize) : src;
        const ext = (blob.type === 'image/jpeg' && blob !== src) ? 'jpg' : (src.name.split('.').pop() || 'bin').toLowerCase();
        const name = `${rec.tanggal}_${slug(rec.nama || rec.alamat)}_${String(seq0 + i + 1).padStart(2, '0')}.${ext}`;
        await db.put('files', {
          id: uid(), reportId: rec.id, name, originalName: src.name, type: blob.type || src.type, size: blob.size,
          blob, thumb: await makeThumb(blob), status: 'pending', createdAt: now,
        });
      }
      navigator.storage?.persist?.();
      toast(id ? 'Perubahan disimpan' : 'Laporan tersimpan', 'success');
      go(`#/laporan/${rec.id}`);
      scheduleSync();
    } catch (err) {
      console.error(err); toast('Gagal menyimpan: ' + err.message, 'error');
      btn.disabled = false; btn.textContent = 'Simpan Laporan';
    }
  };
}

function thumbHtml({ name, size, src, status, key }) {
  const st = { new: ['muted', 'Baru'], pending: ['warn', 'Menunggu'], error: ['danger', 'Gagal'], uploaded: ['ok', 'Di Drive'] }[status] || ['muted', status];
  return `<figure class="thumb">
    ${src ? `<img src="${src}" alt="${esc(name)}" loading="lazy">` : `<div class="thumb-file">${icon('file')}</div>`}
    <figcaption><span class="truncate">${esc(name)}</span><span class="pill pill-${st[0]}">${st[1]}</span>${size ? `<small class="muted">${fmtSize(size)}</small>` : ''}</figcaption>
    <button type="button" class="thumb-del" data-remove="${key}" aria-label="Hapus ${esc(name)}">${icon('x')}</button></figure>`;
}

function formData(form) {
  const o = {};
  new FormData(form).forEach((v, k) => { o[k] = typeof v === 'string' ? v.trim() : v; });
  return o;
}
function invalid(input, msg) { input.focus(); input.classList.add('is-invalid'); setTimeout(() => input.classList.remove('is-invalid'), 2500); toast(msg, 'error'); }

/* ---------------- Riwayat ---------------- */
async function viewRiwayat(el) {
  const [reports, files] = await Promise.all([db.all('reports'), db.all('files')]);
  const filesBy = groupFiles(files);
  const q = qs();
  const f = { q: q.get('q') || '', kategori: q.get('kategori') || '', tahun: q.get('tahun') || '', bulan: q.get('bulan') || '', status: q.get('status') || '' };
  const ys = years(reports);

  el.innerHTML = `
    <div class="filters card">
      <div class="search">${icon('search')}<input class="input" id="f-q" type="search" placeholder="Cari nama, alamat, kontak, jenis kegiatan…" value="${esc(f.q)}"></div>
      <div class="filter-row">
        <select class="input" id="f-kat" aria-label="Kategori"><option value="">Semua kategori</option>${CATEGORIES.map((c) => `<option value="${c.id}" ${f.kategori === c.id ? 'selected' : ''}>${c.label}</option>`).join('')}</select>
        <select class="input" id="f-tahun" aria-label="Tahun"><option value="">Semua tahun</option>${ys.map((y) => `<option ${String(y) === f.tahun ? 'selected' : ''}>${y}</option>`).join('')}</select>
        <select class="input" id="f-bulan" aria-label="Bulan"><option value="">Semua bulan</option>${BULAN.map((b, i) => `<option value="${i + 1}" ${String(i + 1) === f.bulan ? 'selected' : ''}>${b}</option>`).join('')}</select>
        <select class="input" id="f-status" aria-label="Status dokumentasi"><option value="">Semua status</option>
          <option value="pending" ${f.status === 'pending' ? 'selected' : ''}>Menunggu upload</option>
          <option value="uploaded" ${f.status === 'uploaded' ? 'selected' : ''}>Sudah di Drive</option>
          <option value="none" ${f.status === 'none' ? 'selected' : ''}>Tanpa dokumentasi</option></select>
      </div>
    </div>
    <div id="results"></div>`;

  const apply = () => {
    const term = $('#f-q', el).value.toLowerCase().trim();
    const kat = $('#f-kat', el).value, th = $('#f-tahun', el).value, bl = $('#f-bulan', el).value, st = $('#f-status', el).value;
    history.replaceState(null, '', `#/riwayat?${new URLSearchParams(Object.entries({ q: term, kategori: kat, tahun: th, bulan: bl, status: st }).filter(([, v]) => v))}`);
    const list = reports.filter((r) => {
      if (kat && r.kategori !== kat) return false;
      if (th && !r.tanggal?.startsWith(th)) return false;
      if (bl && +r.tanggal?.slice(5, 7) !== +bl) return false;
      const fs = filesBy[r.id] || [];
      if (st === 'pending' && !fs.some((x) => x.status !== 'uploaded')) return false;
      if (st === 'uploaded' && !(fs.length && fs.every((x) => x.status === 'uploaded')) && !r.dokumentasiLink) return false;
      if (st === 'none' && (fs.length || r.dokumentasiLink)) return false;
      if (term && ![r.nama, r.alamat, r.kontak, r.jenisKegiatan, r.wilayah, r.noHp, r.keterangan, r.petugas].join(' ').toLowerCase().includes(term)) return false;
      return true;
    }).sort((a, b) => (b.tanggal || '').localeCompare(a.tanggal || '') || (b.createdAt || '').localeCompare(a.createdAt || ''));

    // Kelompokkan per bulan
    const groups = {};
    list.forEach((r) => { const k = r.tanggal?.slice(0, 7) || 'Tanpa tanggal'; (groups[k] ||= []).push(r); });
    $('#results', el).innerHTML = list.length
      ? `<p class="muted small result-count">${list.length} laporan</p>` + Object.entries(groups).map(([k, rs]) => `
        <h3 class="group-title">${k.includes('-') ? `${BULAN[+k.slice(5, 7) - 1]} ${k.slice(0, 4)}` : k} <span class="muted">· ${rs.length}</span></h3>
        <div class="card list">${rs.map((r) => reportRow(r, filesBy[r.id] || [])).join('')}</div>`).join('')
      : `<div class="empty">${icon('list')}<p>Tidak ada laporan yang cocok.</p><a class="btn btn-primary" href="#/input${kat ? '?kategori=' + kat : ''}">${icon('plus')}Input Laporan</a></div>`;
  };
  let t;
  $('#f-q', el).oninput = () => { clearTimeout(t); t = setTimeout(apply, 200); };
  $$('select', el).forEach((s) => { s.onchange = apply; });
  apply();
}

/* ---------------- Detail ---------------- */
async function viewDetail(el, id) {
  const r = await db.get('reports', id);
  if (!r) { el.innerHTML = `<div class="empty">${icon('alert')}<p>Laporan tidak ditemukan.</p><a href="#/riwayat" class="btn">Kembali</a></div>`; return; }
  const files = await db.byIndex('files', 'reportId', id);
  const c = catById(r.kategori);
  const st = fileStatus(files);
  const wa = r.noHp ? r.noHp.split(/[/,]/)[0].replace(/\D/g, '').replace(/^0/, '62') : '';
  const row = (label, v, extra = '') => v ? `<div class="kv"><dt>${label}</dt><dd>${esc(v)}${extra}</dd></div>` : '';

  el.innerHTML = `
    <section class="card detail-head">
      <span class="item-ic lg cat-${c.id}">${icon(c.icon)}</span>
      <div class="grow">
        <span class="pill pill-muted">${c.label}</span>
        <h2>${esc(r.nama || r.alamat || '(tanpa nama)')}</h2>
        <p class="muted">${fmtTgl(r.tanggal)} · ${esc(r.jenisKegiatan)}</p>
      </div>
      <div class="row gap wrap detail-actions">
        <a class="btn btn-ghost" href="#/edit/${r.id}">${icon('edit')}Edit</a>
        <button class="btn btn-ghost btn-danger-text" id="del">${icon('trash')}Hapus</button>
      </div>
    </section>
    <div class="grid-2">
      <section class="card">
        <h3 class="card-title">Informasi kegiatan</h3>
        <dl class="kvs">
          ${row('Tanggal', fmtTgl(r.tanggal))}
          ${row('Wilayah', r.wilayah)}
          ${row(c.nameLabel, r.nama)}
          ${row('Alamat', r.alamat)}
          ${row(c.contactLabel, r.kontak)}
          ${row('No HP', r.noHp)}
          ${row('Jenis Kegiatan', r.jenisKegiatan)}
          ${c.extra.map((e) => row(e.label, r[e.key] ?? '')).join('')}
          ${row('Petugas', r.petugas)}
          ${row('Keterangan', r.keterangan)}
          ${r.lat ? `<div class="kv"><dt>Lokasi</dt><dd><a class="link" target="_blank" rel="noopener" href="https://www.google.com/maps?q=${r.lat},${r.lng}">${(+r.lat).toFixed(5)}, ${(+r.lng).toFixed(5)} ${icon('chevron')}</a></dd></div>` : ''}
        </dl>
        ${r.noHp ? `<div class="row gap wrap mt">
          <a class="btn btn-ghost" href="tel:${esc(r.noHp.split(/[/,]/)[0].trim())}">${icon('phone')}Telepon</a>
          <a class="btn btn-ghost" target="_blank" rel="noopener" href="https://wa.me/${wa}">${icon('chat')}WhatsApp</a></div>` : ''}
      </section>
      <section class="card">
        <div class="card-head"><h3>Dokumentasi</h3><span class="pill pill-${st.cls}">${icon(st.ic)}${st.label}</span></div>
        ${r.driveFolderLink ? `<a class="drive-link" target="_blank" rel="noopener" href="${esc(r.driveFolderLink)}">${icon('folder')}<span><b>Folder Google Drive laporan ini</b><small>${esc(drive.reportFolderName(r))}</small></span>${icon('chevron')}</a>` : ''}
        ${r.dokumentasiLink ? `<a class="drive-link" target="_blank" rel="noopener" href="${esc(r.dokumentasiLink)}">${icon('link')}<span><b>Link dokumentasi</b><small class="truncate">${esc(r.dokumentasiLink)}</small></span>${icon('chevron')}</a>` : ''}
        <div class="gallery">
          ${files.map((f) => {
            const src = f.thumb || (f.blob && f.type?.startsWith('image/') ? blobUrl(f.blob) : null);
            const href = f.webViewLink || (f.blob ? blobUrl(f.blob) : '#');
            const s = { pending: ['warn', 'Menunggu'], error: ['danger', 'Gagal'], uploaded: ['ok', 'Di Drive'] }[f.status];
            return `<a class="gal" href="${href}" target="_blank" rel="noopener" title="${esc(f.error || f.name)}">
              ${src ? `<img src="${src}" alt="${esc(f.name)}" loading="lazy">` : `<span class="thumb-file">${icon('file')}<small>${esc(f.name.split('.').pop())}</small></span>`}
              <span class="pill pill-${s[0]} gal-st">${s[1]}</span></a>`;
          }).join('')}
        </div>
        ${!files.length && !r.dokumentasiLink ? `<p class="muted">Belum ada dokumentasi. <a class="link" href="#/edit/${r.id}">Tambah foto</a></p>` : ''}
        ${files.some((f) => f.status !== 'uploaded') ? `<button class="btn btn-primary mt" data-sync>${icon('cloudUp')}Unggah ke Google Drive</button>` : ''}
        ${files.some((f) => f.status === 'error') ? `<p class="small danger-text mt">${esc(files.find((f) => f.status === 'error').error)}</p>` : ''}
      </section>
    </div>
    <p class="muted small center">Dibuat ${new Date(r.createdAt).toLocaleString('id-ID')}${r.updatedAt !== r.createdAt ? ` · Diubah ${new Date(r.updatedAt).toLocaleString('id-ID')}` : ''}${r.imported ? ' · Diimpor dari Excel' : ''}</p>`;

  $('#del', el).onclick = async () => {
    if (!(await confirmDialog('Hapus laporan?', `Laporan <b>${esc(r.nama || r.alamat)}</b> akan dihapus dari aplikasi. Folder & file yang sudah ada di Google Drive tidak ikut terhapus.`, 'Hapus', true))) return;
    await markDeleted('reports', r.id);
    for (const f of files) await db.del('files', f.id);
    await db.del('reports', r.id);
    scheduleSync();
    toast('Laporan dihapus', 'success');
    go('#/riwayat');
  };
}

/* ---------------- Rekap & Export ---------------- */
async function viewRekap(el) {
  const [reports, files, mhs] = await Promise.all([db.all('reports'), db.all('files'), db.all('mahasiswa')]);
  const ys = years(reports);
  const q = qs();
  const y = q.get('tahun') ?? String(ys[0]);
  const m = q.get('bulan') || '';
  const inPeriod = reports.filter((r) => (!y || r.tanggal?.startsWith(y)) && (!m || +r.tanggal?.slice(5, 7) === +m));
  const period = periodText(y, +m);

  const matrix = CATEGORIES.map((c) => {
    const rs = inPeriod.filter((r) => r.kategori === c.id);
    return { c, months: BULAN.map((_, i) => rs.filter((r) => +r.tanggal?.slice(5, 7) === i + 1).length), total: rs.length };
  });
  const jenis = {};
  inPeriod.forEach((r) => { const k = `${r.kategori}|${(r.jenisKegiatan || '-').toUpperCase().trim()}`; jenis[k] = (jenis[k] || 0) + 1; });

  el.innerHTML = `
    <div class="card filters">
      <div class="filter-row">
        <label class="field"><span>Tahun</span><select class="input" id="r-tahun"><option value="">Semua</option>${ys.map((v) => `<option ${String(v) === y ? 'selected' : ''}>${v}</option>`).join('')}</select></label>
        <label class="field"><span>Bulan</span><select class="input" id="r-bulan"><option value="">Semua bulan</option>${BULAN.map((b, i) => `<option value="${i + 1}" ${String(i + 1) === m ? 'selected' : ''}>${b}</option>`).join('')}</select></label>
      </div>
      <div class="row gap wrap">
        <button class="btn btn-primary" id="x-excel">${icon('download')}Export Excel</button>
        <button class="btn btn-ghost" id="x-print">${icon('printer')}Cetak / PDF</button>
        <button class="btn btn-ghost" id="x-import">${icon('upload')}Impor Excel</button>
      </div>
    </div>
    <section class="card">
      <div class="card-head"><h3>Rekap jumlah kegiatan · ${esc(period)}</h3><b>${inPeriod.length} kegiatan</b></div>
      <div class="table-wrap"><table class="table">
        <thead><tr><th>Kategori</th>${BULAN.map((b) => `<th class="num">${b.slice(0, 3)}</th>`).join('')}<th class="num">Total</th></tr></thead>
        <tbody>${matrix.map(({ c, months, total }) => `<tr><td><a class="link" href="#/riwayat?kategori=${c.id}&tahun=${y}">${c.label}</a></td>${months.map((n) => `<td class="num ${n ? '' : 'zero'}">${n}</td>`).join('')}<td class="num"><b>${total}</b></td></tr>`).join('')}</tbody>
        <tfoot><tr><td>Total</td>${BULAN.map((_, i) => `<td class="num">${matrix.reduce((a, x) => a + x.months[i], 0)}</td>`).join('')}<td class="num"><b>${inPeriod.length}</b></td></tr></tfoot>
      </table></div>
    </section>
    <section class="card">
      <h3 class="card-title">Rincian jenis kegiatan</h3>
      <div class="jenis-grid">
        ${CATEGORIES.map((c) => {
          const items = Object.entries(jenis).filter(([k]) => k.startsWith(c.id + '|')).sort((a, b) => b[1] - a[1]);
          return `<div><h4>${icon(c.icon)}${c.label}</h4>${items.length ? `<ul class="jenis-list">${items.map(([k, n]) => `<li><span title="${esc(k.split('|')[1])}">${esc(k.split('|')[1])}</span><b>${n}</b></li>`).join('')}</ul>` : '<p class="muted small">Tidak ada kegiatan</p>'}</div>`;
        }).join('')}
      </div>
    </section>`;

  const upd = () => go(`#/rekap?tahun=${$('#r-tahun', el).value}&bulan=${$('#r-bulan', el).value}`);
  $('#r-tahun', el).onchange = upd; $('#r-bulan', el).onchange = upd;
  $('#x-import', el).onclick = importExcelFlow;
  $('#x-excel', el).onclick = () => {
    if (!inPeriod.length && !mhs.length) return toast('Tidak ada data pada periode ini', 'error');
    exportWorkbook({ reports: inPeriod, files, mahasiswa: mhs.filter((x) => !y || String(x.tahun) === y || !m), periodLabel: period, filename: `Laporan Kegiatan Marketing ${period.replace('Periode ', '')}.xlsx` });
    toast('File Excel diunduh', 'success');
  };
  $('#x-print', el).onclick = () => printReport(inPeriod, period);
}

function printReport(reports, period) {
  const area = $('#print-area');
  area.innerHTML = `
    <div class="print-kop"><h1>${esc(settings.instansi || '')}</h1><h2>LAPORAN KEGIATAN MARKETING</h2><p>${esc(period)}</p></div>
    ${CATEGORIES.map((c) => {
      const rs = reports.filter((r) => r.kategori === c.id).sort((a, b) => (a.tanggal || '').localeCompare(b.tanggal || ''));
      if (!rs.length) return '';
      return `<h3>${esc(c.title)}</h3><table><thead><tr><th>No</th><th>Tanggal</th><th>Wilayah</th><th>${c.nameLabel}</th><th>Alamat</th><th>${c.contactLabel}</th><th>No HP</th><th>Jenis Kegiatan</th>${c.extra.map((e) => `<th>${e.label}</th>`).join('')}<th>Dokumentasi</th></tr></thead>
        <tbody>${rs.map((r, i) => `<tr><td>${i + 1}</td><td>${fmtTgl(r.tanggal, 'short')}</td><td>${esc(r.wilayah)}</td><td>${esc(r.nama)}</td><td>${esc(r.alamat)}</td><td>${esc(r.kontak)}</td><td>${esc(r.noHp)}</td><td>${esc(r.jenisKegiatan)}</td>${c.extra.map((e) => `<td>${esc(r[e.key] ?? '')}</td>`).join('')}<td>${r.driveFolderLink || r.dokumentasiLink ? `<a href="${esc(r.driveFolderLink || r.dokumentasiLink)}">Lihat</a>` : '-'}</td></tr>`).join('')}</tbody></table>`;
    }).join('')}
    <div class="print-sign"><div><p>Mengetahui,</p><br><br><br><p>(..............................)</p></div><div><p>${fmtTgl(today()).split(', ')[1]}<br>Petugas Marketing,</p><br><br><p>(${esc(settings.petugas || '..............................')})</p></div></div>`;
  window.print();
}

/* ---------------- Data Mahasiswa ---------------- */
async function viewMahasiswa(el) {
  const all = await db.all('mahasiswa');
  const ys = [...new Set(all.map((m) => m.tahun))].sort((a, b) => b - a);
  const y = qs().get('tahun') || (ys[0] ? String(ys[0]) : '');
  const list = all.filter((m) => !y || String(m.tahun) === y);
  const total = list.reduce((a, m) => a + (m.jumlah || 0), 0);
  const byProv = {}; const byDaerah = {};
  list.forEach((m) => {
    const p = m.propinsi || '-'; byProv[p] = (byProv[p] || 0) + m.jumlah;
    const d = (m.daerah || '-').trim(); byDaerah[d] = (byDaerah[d] || 0) + m.jumlah;
  });
  const topD = Object.entries(byDaerah).sort((a, b) => b[1] - a[1]).slice(0, 6);
  const maxD = Math.max(1, ...topD.map((d) => d[1]));

  el.innerHTML = `
    <div class="page-head">
      <div><h2>Mahasiswa baru & asal sekolah</h2><p class="muted">Pantau sekolah asal mahasiswa sebagai hasil kegiatan marketing.</p></div>
      <div class="row gap">
        <select class="input input-sm" id="m-tahun"><option value="">Semua tahun</option>${ys.map((v) => `<option ${String(v) === y ? 'selected' : ''}>${v}</option>`).join('')}</select>
        <button class="btn btn-primary" id="m-add">${icon('plus')}Tambah</button>
      </div>
    </div>
    <div class="stats">
      <div class="stat"><span class="stat-label">${icon('users')}Total mahasiswa</span><b class="stat-val">${total}</b></div>
      <div class="stat"><span class="stat-label">${icon('school')}Jumlah asal sekolah</span><b class="stat-val">${list.length}</b></div>
      <div class="stat"><span class="stat-label">${icon('pin')}Provinsi</span><b class="stat-val">${Object.keys(byProv).length}</b></div>
    </div>
    <div class="grid-2">
      <section class="card"><h3 class="card-title">Daerah asal terbanyak</h3>
        ${topD.length ? `<div class="hbars">${topD.map(([k, n]) => `<div class="hbar" data-tip="${esc(k)}: ${n} mahasiswa"><div class="hbar-top"><span class="hbar-lbl">${esc(k)}</span><b>${n}</b></div><div class="hbar-track"><span style="width:${(n / maxD) * 100}%"></span></div></div>`).join('')}</div>` : '<p class="muted">Belum ada data.</p>'}
      </section>
      <section class="card"><h3 class="card-title">Per provinsi</h3>
        <ul class="jenis-list">${Object.entries(byProv).sort((a, b) => b[1] - a[1]).map(([k, n]) => `<li><span>${esc(k)}</span><b>${n}</b></li>`).join('') || '<li class="muted">Belum ada data.</li>'}</ul>
      </section>
    </div>
    <section class="card">
      <div class="search">${icon('search')}<input class="input" id="m-q" type="search" placeholder="Cari asal sekolah atau daerah…"></div>
      <div class="table-wrap"><table class="table table-hover">
        <thead><tr><th>No</th><th>Asal Sekolah</th><th>Daerah</th><th>Provinsi</th><th>Tahun</th><th class="num">Jumlah</th></tr></thead>
        <tbody id="m-body"></tbody></table></div>
    </section>`;

  const sorted = [...list].sort((a, b) => a.asalSekolah.localeCompare(b.asalSekolah));
  const renderBody = () => {
    const term = $('#m-q', el).value.toLowerCase();
    const rows = sorted.filter((m) => !term || `${m.asalSekolah} ${m.daerah} ${m.propinsi}`.toLowerCase().includes(term));
    $('#m-body', el).innerHTML = rows.map((m, i) => `<tr data-id="${m.id}" tabindex="0"><td>${i + 1}</td><td>${esc(m.asalSekolah)}</td><td>${esc(m.daerah)}</td><td>${esc(m.propinsi)}</td><td>${m.tahun}</td><td class="num">${m.jumlah}</td></tr>`).join('')
      || '<tr><td colspan="6" class="muted center">Belum ada data. Klik Tambah, atau impor dari Excel di menu Rekap.</td></tr>';
  };
  renderBody();
  $('#m-q', el).oninput = renderBody;
  $('#m-tahun', el).onchange = (e) => go(`#/mahasiswa?tahun=${e.target.value}`);
  $('#m-add', el).onclick = () => editMhs(null, y);
  $('#m-body', el).addEventListener('click', (e) => { const tr = e.target.closest('tr[data-id]'); if (tr) editMhs(all.find((m) => m.id === tr.dataset.id)); });
  bindTips(el);
}

async function editMhs(m, tahun) {
  const v = m || { asalSekolah: '', daerah: '', propinsi: 'Sumatera Utara', jumlah: 1, tahun: +tahun || new Date().getFullYear() };
  const actions = [{ label: 'Batal', value: null }];
  if (m) actions.unshift({ label: 'Hapus', value: 'delete', cls: 'btn-ghost btn-danger-text' });
  actions.push({
    label: 'Simpan', value: (w) => {
      const f = $('form', w);
      if (!f.asalSekolah.value.trim()) { f.asalSekolah.focus(); return false; }
      return { asalSekolah: f.asalSekolah.value.trim(), daerah: f.daerah.value.trim(), propinsi: f.propinsi.value.trim(), jumlah: +f.jumlah.value || 0, tahun: +f.tahun.value || v.tahun };
    },
  });
  const res = await modal({
    title: m ? 'Edit data mahasiswa' : 'Tambah data mahasiswa',
    body: `<form class="fields" onsubmit="return false">
      <label class="field field-full"><span>Asal Sekolah *</span><input class="input" name="asalSekolah" value="${esc(v.asalSekolah)}"></label>
      <label class="field"><span>Daerah</span><input class="input" name="daerah" value="${esc(v.daerah)}"></label>
      <label class="field"><span>Provinsi</span><input class="input" name="propinsi" value="${esc(v.propinsi)}"></label>
      <label class="field"><span>Tahun</span><input class="input" type="number" name="tahun" value="${v.tahun}"></label>
      <label class="field"><span>Jumlah Mahasiswa</span><input class="input" type="number" min="0" name="jumlah" value="${v.jumlah}"></label></form>`,
    actions,
  });
  if (!res) return;
  if (res === 'delete') {
    if (await confirmDialog('Hapus data?', `Hapus <b>${esc(m.asalSekolah)}</b>?`, 'Hapus', true)) { await markDeleted('mahasiswa', m.id); await db.del('mahasiswa', m.id); }
  } else await db.put('mahasiswa', { ...v, ...res, id: m?.id || uid(), updatedAt: new Date().toISOString(), dirty: true });
  scheduleSync();
  route();
}

/* ---------------- Impor Excel ---------------- */
async function importExcelFlow() {
  const input = document.createElement('input');
  input.type = 'file'; input.accept = '.xlsx,.xls,.xlsm';
  input.onchange = async () => {
    const file = input.files[0];
    if (!file) return;
    let sheets;
    try { sheets = await readWorkbook(file); } catch (e) { return toast('File tidak bisa dibaca: ' + e.message, 'error'); }
    if (!sheets.length) return toast('Tidak ditemukan sheet yang sesuai format laporan', 'error');
    const existing = await db.all('reports');
    const keys = new Set(existing.map(reportKey));
    const res = await modal({
      title: 'Impor dari Excel',
      body: `<p class="muted small">Pilih sheet yang akan diimpor. Baris yang sudah ada (tanggal + nama + jenis kegiatan sama) dilewati otomatis.</p>
        <div class="check-list">${sheets.map((s, i) => `<label class="check"><input type="checkbox" data-s="${i}" ${s.defaultOn ? 'checked' : ''}>
          <span><b>Sheet “${esc(s.sheet.trim())}”</b> → ${esc(s.label)}<small class="muted">${s.items.length} baris${s.defaultOn ? '' : ' · isinya mirip sheet sebelumnya; tetap dipakai untuk melengkapi kolom Wilayah'}</small></span></label>`).join('')}</div>`,
      actions: [{ label: 'Batal', value: null }, { label: 'Impor', value: (w) => $$('[data-s]:checked', w).map((c) => sheets[+c.dataset.s]) }],
    });
    if (!res?.length) return;
    let nR = 0, nM = 0, skip = 0;
    const mhsExisting = new Set((await db.all('mahasiswa')).map((m) => `${m.tahun}|${m.asalSekolah.toLowerCase()}`));
    // Lengkapi Wilayah dari sheet lain dengan kategori sama (mis. sheet "Sekolah " yang punya kolom Wilayah)
    const nk = (x) => String(x || '').toLowerCase().replace(/[^a-z0-9]/g, '');
    const wil = {};
    sheets.forEach((s) => s.items.forEach((r) => { if (r.wilayah && r.nama) wil[`${r.kategori}|${nk(r.nama)}`] ||= r.wilayah; }));
    for (const s of res) {
      if (s.type === 'mahasiswa') {
        const fresh = s.items.filter((m) => { if (mhsExisting.has(`${m.tahun}|${m.asalSekolah.toLowerCase()}`)) { skip++; return false; } return true; });
        fresh.forEach((x) => { x.dirty = true; x.updatedAt = new Date().toISOString(); });
        await db.putMany('mahasiswa', fresh); nM += fresh.length;
      } else {
        const fresh = s.items.filter((r) => { if (keys.has(reportKey(r))) { skip++; return false; } return true; });
        fresh.forEach((r) => { if (!r.wilayah) r.wilayah = wil[`${r.kategori}|${nk(r.nama)}`] || ''; });
        fresh.forEach((r) => keys.add(reportKey(r)));
        fresh.forEach((x) => { x.dirty = true; });
        await db.putMany('reports', fresh); nR += fresh.length;
      }
    }
    navigator.storage?.persist?.();
    toast(`Impor selesai: ${nR} laporan, ${nM} data mahasiswa${skip ? `, ${skip} duplikat dilewati` : ''}`, 'success', 5000);
    route();
    scheduleSync();
  };
  input.click();
}

/* ---------------- Pengaturan ---------------- */
async function viewSettings(el) {
  const est = await navigator.storage?.estimate?.();
  const persisted = await navigator.storage?.persisted?.();
  const counts = { r: (await db.all('reports')).length, f: (await db.all('files')).length, m: (await db.all('mahasiswa')).length };
  const connected = drive.isConnected(settings);
  const origin = location.origin;
  const isIos = /iphone|ipad|ipod/i.test(navigator.userAgent);
  const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
  const lastSync = await db.meta('lastDataSync');
  const sheetLink = await db.meta('spreadsheetLink');
  const nPend = await pendingData();

  el.innerHTML = `
    <div class="settings">
    <section class="card">
      <h3 class="card-title">${icon('google')}Google Drive</h3>
      <div class="drive-status ${connected ? 'ok' : ''}">
        <span class="sync-dot" data-state="${connected ? 'ok' : 'idle'}"></span>
        <div class="grow"><b>${connected ? 'Terhubung' : drive.hasConsented() ? 'Sesi berakhir (hubungkan lagi untuk upload)' : 'Belum terhubung'}</b>
        <small class="muted">${esc(drive.account() || 'Login dengan akun Google tempat folder dokumentasi disimpan')}</small></div>
        ${connected ? `<button class="btn btn-ghost btn-sm" id="g-off">Putuskan</button>` : `<button class="btn btn-primary btn-sm" id="g-on">${icon('google')}Hubungkan Google</button>`}
      </div>
      <form id="s-drive" class="fields">
        <label class="field field-full"><span>Google OAuth Client ID</span><input class="input mono" name="clientId" placeholder="xxxxxxxx.apps.googleusercontent.com" value="${esc(settings.clientId)}">
          <small class="muted">Buat di Google Cloud Console (lihat README). Origin yang harus didaftarkan: <code>${esc(origin)}</code></small></label>
        <label class="switch field-full"><input type="checkbox" name="teamMode" ${settings.teamMode ? 'checked' : ''}><span></span>
          <div>Mode tim: petugas memakai akun Google masing-masing<small class="muted">Semua akun menyimpan data & foto ke satu folder bersama. Matikan jika semua petugas login dengan satu akun Google yang sama.</small></div></label>
        ${settings.teamMode
          ? `<label class="field field-full"><span>Link folder Google Drive bersama</span><input class="input" name="sharedRootLink" placeholder="https://drive.google.com/drive/folders/…" value="${esc(settings.sharedRootLink)}">
            <small class="muted">Buat 1 folder di Drive, bagikan ke semua petugas sebagai <b>Editor</b>, lalu tempel link-nya di sini (di setiap HP/laptop).</small></label>`
          : `<label class="field"><span>Nama folder utama di Drive</span><input class="input" name="rootFolderName" value="${esc(settings.rootFolderName)}"></label>`}
        <label class="field"><span>Struktur folder</span><select class="input" name="folderPattern">
          <option value="kategori-bulan" ${settings.folderPattern === 'kategori-bulan' ? 'selected' : ''}>Folder utama / Kategori / Bulan / Laporan</option>
          <option value="kategori" ${settings.folderPattern === 'kategori' ? 'selected' : ''}>Folder utama / Kategori / Laporan</option>
          <option value="datar" ${settings.folderPattern === 'datar' ? 'selected' : ''}>Folder utama / Laporan</option></select></label>
        <label class="switch field-full"><input type="checkbox" name="shareAnyone" ${settings.shareAnyone ? 'checked' : ''}><span></span>
          <div>Folder laporan bisa dibuka siapa saja yang punya link<small class="muted">Matikan jika cukup dibagikan manual ke atasan (bagikan folder utama sekali, subfolder ikut).</small></div></label>
      </form>
      <div class="row gap wrap mt">
        <button class="btn btn-ghost" id="g-open" ${connected ? '' : 'disabled'}>${icon('folder')}Buka folder di Drive</button>
      </div>
    </section>

    <section class="card">
      <h3 class="card-title">${icon('refresh')}Sinkron data antar perangkat</h3>
      <p class="muted small">Semua laporan & data mahasiswa otomatis disimpan ke Google Spreadsheet <b>“${SPREADSHEET_NAME}”</b> di folder utama Drive.
        HP dan laptop lain yang login dengan Google akan mengambil data yang sama. Tetap bisa input saat offline, data dikirim begitu online.
        Spreadsheet ini juga bisa dibuka atasan sebagai rekap langsung.</p>
      <div class="drive-status mt">
        <span class="sync-dot" data-state="${!navigator.onLine ? 'off' : nPend ? 'warn' : lastSync && connected ? 'ok' : 'idle'}"></span>
        <div class="grow"><b>${nPend ? `${nPend} perubahan belum terkirim` : lastSync ? 'Data sudah sinkron' : 'Belum pernah sinkron'}</b>
          <small class="muted">${lastSync ? 'Terakhir sinkron ' + new Date(lastSync).toLocaleString('id-ID') : 'Hubungkan Google untuk mulai sinkron'}</small></div>
      </div>
      <div class="row gap wrap mt">
        <button class="btn btn-primary" data-sync>${icon('refresh')}Sinkron sekarang <span class="badge sync-count" hidden></span></button>
        ${sheetLink ? `<a class="btn btn-ghost" href="${esc(sheetLink)}" target="_blank" rel="noopener">${icon('file')}Buka Spreadsheet</a>` : ''}
      </div>
    </section>

    <section class="card">
      <h3 class="card-title">${icon('upload')}Upload dokumentasi</h3>
      <form id="s-upload" class="fields">
        <label class="switch field-full"><input type="checkbox" name="autoSync" ${settings.autoSync ? 'checked' : ''}><span></span><div>Sinkron otomatis saat online<small class="muted">Foto & data dikirim otomatis selama sesi Google aktif (±1 jam per login). Jika sesi habis, ketuk ikon awan.</small></div></label>
        <label class="switch field-full"><input type="checkbox" name="compressImages" ${settings.compressImages ? 'checked' : ''}><span></span><div>Kompres foto sebelum upload<small class="muted">Hemat kuota & penyimpanan (maks. sisi panjang di bawah).</small></div></label>
        <label class="field"><span>Ukuran maksimal foto (px)</span><select class="input" name="maxImageSize">${[1280, 1600, 2048, 3000].map((v) => `<option ${+settings.maxImageSize === v ? 'selected' : ''}>${v}</option>`).join('')}</select></label>
        <label class="switch field-full"><input type="checkbox" name="deleteLocalAfterUpload" ${settings.deleteLocalAfterUpload ? 'checked' : ''}><span></span><div>Hapus file asli di perangkat setelah terunggah<small class="muted">Thumbnail tetap disimpan. Menghemat memori HP.</small></div></label>
      </form>
    </section>

    <section class="card">
      <h3 class="card-title">${icon('user')}Profil & tampilan</h3>
      <form id="s-profile" class="fields">
        <label class="field"><span>Nama petugas (default)</span><input class="input" name="petugas" value="${esc(settings.petugas)}"></label>
        <label class="field"><span>Nama instansi (kop laporan cetak)</span><input class="input" name="instansi" value="${esc(settings.instansi)}"></label>
        <label class="field"><span>Tema</span><select class="input" name="theme">
          <option value="auto" ${settings.theme === 'auto' ? 'selected' : ''}>Ikuti sistem</option>
          <option value="light" ${settings.theme === 'light' ? 'selected' : ''}>Terang</option>
          <option value="dark" ${settings.theme === 'dark' ? 'selected' : ''}>Gelap</option></select></label>
      </form>
    </section>

    <section class="card">
      <h3 class="card-title">${icon('database')}Data & cadangan</h3>
      <p class="muted small">Data tersimpan di browser perangkat ini: ${counts.r} laporan, ${counts.f} file, ${counts.m} data mahasiswa${est ? ` · memakai ${fmtSize(est.usage || 0)} dari ${fmtSize(est.quota || 0)}` : ''}${persisted ? ' · penyimpanan permanen aktif' : ''}.
      Data juga tersimpan di Google Spreadsheet saat sinkron. Cadangan file .json tetap bisa dibuat untuk berjaga-jaga.</p>
      <div class="row gap wrap">
        <button class="btn btn-ghost" id="d-import">${icon('upload')}Impor Excel</button>
        <button class="btn btn-ghost" id="d-backup">${icon('download')}Unduh cadangan (.json)</button>
        <label class="btn btn-ghost">${icon('refresh')}Pulihkan dari file<input type="file" accept=".json,application/json" hidden id="d-restore"></label>
        <button class="btn btn-ghost btn-danger-text" id="d-wipe">${icon('trash')}Hapus semua data</button>
      </div>
    </section>

    <section class="card">
      <h3 class="card-title">${icon('install')}Pasang aplikasi</h3>
      ${standalone ? '<p class="muted">Aplikasi sudah terpasang di perangkat ini. ✔</p>'
        : deferredInstall ? `<p class="muted small">Pasang di layar utama agar bisa dibuka seperti aplikasi biasa, termasuk saat offline.</p><button class="btn btn-primary" id="install">${icon('install')}Pasang Aplikasi</button>`
        : isIos ? '<p class="muted small">Di iPhone/iPad: buka di Safari → tombol Bagikan → <b>Tambah ke Layar Utama</b>.</p>'
        : '<p class="muted small">Di Chrome/Edge: menu ⋮ → <b>Instal aplikasi</b> / <b>Tambahkan ke layar utama</b>.</p>'}
      <p class="muted small mt">Versi ${APP_VERSION}</p>
    </section>
    </div>`;

  const bindAutoSave = (id, cast = {}) => {
    $(id, el).addEventListener('change', async (e) => {
      const t = e.target;
      const v = t.type === 'checkbox' ? t.checked : cast[t.name] ? cast[t.name](t.value) : t.value.trim();
      await saveSettings({ [t.name]: v });
      toast('Pengaturan disimpan', 'success', 1500);
      if (t.name === 'teamMode') { drive.disconnect(); route(); }
      if (t.name === 'sharedRootLink' && settings.sharedRootLink && !folderIdFromLink(settings.sharedRootLink)) toast('Link folder tidak dikenali. Salin link dari tombol Bagikan di Google Drive.', 'error', 5000);
      updateSyncBadge();
    });
  };
  bindAutoSave('#s-drive'); bindAutoSave('#s-upload', { maxImageSize: Number }); bindAutoSave('#s-profile');

  $('#g-on', el)?.addEventListener('click', async () => {
    const cid = $('[name=clientId]', el).value.trim();
    if (cid !== settings.clientId) await saveSettings({ clientId: cid });
    try { await drive.connect(cid, { team: settings.teamMode }); toast('Google terhubung', 'success'); route(); runSync(); } catch (e) { toast(e.message, 'error', 6000); }
  });
  $('#g-off', el)?.addEventListener('click', () => { drive.disconnect(); toast('Google Drive diputus'); route(); });
  $('#g-open', el).onclick = async () => {
    try { window.open(await drive.rootFolderLink(settings), '_blank', 'noopener'); } catch (e) { toast(e.message, 'error'); }
  };
  $('#d-import', el).onclick = importExcelFlow;
  $('#d-backup', el).onclick = async () => {
    const data = await backupData();
    const a = document.createElement('a');
    a.href = blobUrl(new Blob([JSON.stringify(data, null, 1)], { type: 'application/json' }));
    a.download = `backup-laporan-marketing-${today()}.json`; a.click();
  };
  $('#d-restore', el).onchange = async (e) => {
    const f = e.target.files[0]; if (!f) return;
    try { await restoreData(JSON.parse(await f.text())); } catch (err) { toast('File cadangan tidak valid: ' + err.message, 'error'); }
  };
  $('#d-wipe', el).onclick = async () => {
    if (!(await confirmDialog('Hapus semua data?', 'Semua data di perangkat ini dihapus (laporan, foto yang belum terunggah, data mahasiswa). Data yang sudah tersinkron di Google Spreadsheet & Drive tidak terhapus, dan akan diambil lagi saat sinkron berikutnya.', 'Hapus semua', true))) return;
    await Promise.all(['reports', 'files', 'mahasiswa'].map((s) => db.clear(s)));
    await db.setMeta('tombstones', []);
    toast('Semua data dihapus', 'success'); route();
  };
  $('#install', el)?.addEventListener('click', async () => { deferredInstall.prompt(); await deferredInstall.userChoice; deferredInstall = null; route(); });
}

// Cadangan JSON: laporan + data mahasiswa + info file (tanpa isi file besar)
async function backupData() {
  const files = (await db.all('files')).map(({ blob, ...f }) => f);
  return { app: 'laporan-marketing', version: 1, exportedAt: new Date().toISOString(), reports: await db.all('reports'), files, mahasiswa: await db.all('mahasiswa') };
}
async function restoreData(data, skipConfirm) {
  if (data?.app !== 'laporan-marketing') throw new Error('bukan file cadangan aplikasi ini');
  if (!skipConfirm && !(await confirmDialog('Pulihkan data?', `${data.reports.length} laporan & ${data.mahasiswa.length} data mahasiswa akan digabung ke data yang ada (data dengan ID sama ditimpa).`, 'Pulihkan'))) return;
  await db.putMany('reports', data.reports.map((r) => ({ ...r, dirty: true })));
  await db.putMany('mahasiswa', (data.mahasiswa || []).map((m) => ({ ...m, dirty: true })));
  // File yang belum terunggah saat dicadangkan tidak punya isi → tandai gagal agar jelas
  await db.putMany('files', (data.files || []).map((f) => (f.status === 'uploaded' ? f : { ...f, status: 'error', error: 'File asli tidak ada di cadangan' })));
  toast('Data dipulihkan', 'success'); route(); scheduleSync();
}

/* ---------------- Start ---------------- */
async function init() {
  await loadSettings();
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', applyTheme);
  window.addEventListener('hashchange', route);
  window.addEventListener('online', () => { updateSyncBadge(); toast('Kembali online', 'success'); if (settings.autoSync) runSync(); });
  window.addEventListener('offline', () => { updateSyncBadge(); toast('Offline: laporan tetap bisa diisi & disimpan'); });
  window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); deferredInstall = e; $('#install-chip').hidden = false; });
  $('#install-chip').onclick = () => go('#/pengaturan');
  document.addEventListener('click', (e) => { if (e.target.closest('[data-sync]')) { e.preventDefault(); runSync({ interactive: true }); } });
  $('#back-btn').onclick = () => (history.length > 1 ? history.back() : go('#/riwayat'));
  $('#more-btn').onclick = () => $('#more-sheet').classList.toggle('open');
  $('#more-sheet').addEventListener('click', (e) => { if (e.target.closest('a') || e.target === $('#more-sheet')) $('#more-sheet').classList.remove('open'); });
  window.addEventListener('afterprint', () => { $('#print-area').innerHTML = ''; });
  if ('serviceWorker' in navigator && location.protocol !== 'file:') {
    navigator.serviceWorker.register('./sw.js').then((reg) => {
      reg.addEventListener('updatefound', () => {
        const nw = reg.installing;
        nw?.addEventListener('statechange', () => {
          if (nw.state === 'installed' && navigator.serviceWorker.controller) toast('Versi baru tersedia. Tutup & buka lagi aplikasi untuk memperbarui.', 'info', 6000);
        });
      });
    }).catch(() => {});
  }
  await route();
  if (settings.autoSync && navigator.onLine) runSync();
  setInterval(() => { if (settings.autoSync && navigator.onLine && drive.isConnected(settings)) runSync(); }, 3 * 60 * 1000);
  // Saat aplikasi dibuka kembali (pindah dari aplikasi lain), ambil data terbaru
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && navigator.onLine && drive.isConnected(settings)) scheduleSync(); });
}

init();
