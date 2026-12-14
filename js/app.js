import { CATEGORIES, DEFAULT_CATEGORIES, CATEGORY_ICONS, setCategories, catById, BULAN, DEFAULT_SETTINGS, APP_VERSION, SERVER_URL, jenisId } from './config.js';
import { db, uid } from './db.js';
import { server, reportFolderName, makeSetupLink, parseSetup } from './server.js';
import { syncAll, pendingCount, onSyncChange, isSyncing } from './sync.js';
import { syncData, isDataSyncing, markDeleted, SPREADSHEET_NAME } from './datasync.js';
import { readWorkbook, exportWorkbook, reportKey, periodText } from './excel.js';
import { icon, esc, $, $$, fmtTgl, today, fmtSize, toast, modal, confirmDialog, compressImage, makeThumb, slug, waLink } from './ui.js';

let settings = { ...DEFAULT_SETTINGS };
let deferredInstall = null;
const view = () => $('#view');
const objectUrls = [];

/* ---------------- Utilitas data ---------------- */
async function loadSettings() { settings = { ...DEFAULT_SETTINGS, ...(await db.meta('settings', {})) }; if (!settings.serverUrl) settings.serverUrl = SERVER_URL; applyTheme(); }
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
  const [r, m, j, t] = await Promise.all([db.all('reports'), db.all('mahasiswa'), db.all('jenis'), db.meta('tombstones', [])]);
  return r.filter((x) => x.dirty).length + m.filter((x) => x.dirty).length + j.filter((x) => x.dirty).length + t.length;
}
async function runSync({ interactive = false } = {}) {
  if (syncBusy) return;
  if (!server.isConfigured(settings)) { if (interactive) { toast('Koneksi ke Drive marketing belum diatur. Isi di Pengaturan.', 'error'); go('#/pengaturan'); } return; }
  if (!navigator.onLine) { if (interactive) toast('Sedang offline. Data & foto dikirim otomatis saat online.', 'info'); return; }
  syncBusy = true;
  try {
    setSyncText('Menyinkronkan…');
    const res = await syncAll(settings, { onProgress: ({ done, total, name }) => setSyncText(`Mengunggah foto ${done + 1}/${total}: ${name}`) });
    if (res.uploaded) toast(`${res.uploaded} file terunggah ke Google Drive`, 'success');
    if (res.failed) toast(`${res.failed} file gagal: ${res.lastError}`, 'error', 6000);
    setSyncText('Menyinkronkan data laporan…');
    const d = await syncData(settings);
    const katChanged = await refreshCategories();
    if (d.error) toast('Sinkron data gagal: ' + d.error, 'error', 7000);
    else if (interactive) toast(`Sinkron selesai${d.pulled ? ` · ${d.pulled} data diperbarui` : ''}`, 'success');
    else if (d.pulled || d.removed) toast(`${d.pulled + d.removed} data diperbarui dari perangkat lain`, 'success');
    const name = (location.hash.replace(/^#\/?/, '').split(/[/?]/)[0]) || 'dashboard';
    if (!d.error && (res.uploaded || d.pulled || d.removed || katChanged || ['jenis', 'kategori', 'pengaturan'].includes(name)) && !['input', 'edit'].includes(name)) route();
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
  else if (!server.isConfigured(settings)) txt = 'Koneksi Drive belum diatur';
  else txt = n ? `${n} perubahan menunggu sinkron` : `Tersinkron${lastTxt}`;
  setSyncText(txt);
  document.body.classList.toggle('sync-ok', online && !n && server.isConfigured(settings));
  $$('.sync-dot').forEach((el) => { el.dataset.state = !online ? 'off' : n ? 'warn' : server.isConfigured(settings) ? 'ok' : 'idle'; });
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
  siswa: { title: 'Data Siswa', render: viewSiswa },
  pengaturan: { title: 'Pengaturan', render: viewSettings },
  kategori: { title: 'Kategori Kunjungan', render: viewKategori },
  jenis: { title: 'Jenis Kegiatan', render: viewJenis },
  setup: { title: 'Pengaturan Otomatis', render: viewSetup },
};

async function route() {
  const path = (location.hash.replace(/^#\/?/, '').split('?')[0] || 'dashboard').split('/');
  const name = ROUTES[path[0]] ? path[0] : 'dashboard';
  const r = ROUTES[name];
  revokeUrls();
  $('#tip').hidden = true;
  $('#more-sheet').classList.remove('open');
  $$('[data-nav]').forEach((a) => a.classList.toggle('active', a.dataset.nav === name || (name === 'edit' && a.dataset.nav === 'input') || (name === 'laporan' && a.dataset.nav === 'riwayat') || (a.dataset.nav === 'more' && ['rekap', 'pengaturan', 'kategori', 'jenis'].includes(name))));
  document.body.dataset.page = name;
  $('#page-title').textContent = r.title;
  document.title = `${r.title} · Laporan Marketing`;
  $('#back-btn').hidden = !['laporan', 'edit', 'jenis', 'kategori'].includes(name);
  try {
    if (ADMIN_ROUTES.includes(name) && !isAdmin()) {
      if (session) toast('Menu ini khusus admin', 'error');
      location.replace('#/dashboard');
      return;
    }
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
  const [reports, files, siswaAll] = await Promise.all([db.all('reports'), db.all('files'), db.all('siswa')]);
  const nSiswa = siswaAll.length;
  const ys = years(reports);
  const y = +(qs().get('tahun') || ys[0]);
  const inYear = reports.filter((r) => r.tanggal?.startsWith(String(y)));
  const now = new Date();
  const ym = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  const thisMonth = reports.filter((r) => r.tanggal?.startsWith(ym)).length;
  const pend = files.filter((f) => f.status !== 'uploaded').length;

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
      <div class="banner-act"><button class="btn btn-sm btn-primary admin-only" id="dash-import">${icon('upload')}Impor Excel</button></div></div>`;
  } else if (!server.isConfigured(settings)) {
    banner = `<div class="banner banner-warn">${icon('alert')}<div><b>Koneksi ke Google Drive marketing belum diatur.</b> Laporan & foto tetap tersimpan di perangkat dan dikirim setelah koneksi diisi.</div>
      <div class="banner-act"><a class="btn btn-sm" href="#/pengaturan">Atur sekarang</a></div></div>`;
  } else if (pend && navigator.onLine) {
    banner = `<div class="banner banner-warn">${icon('cloudUp')}<div><b>${pend} file dokumentasi</b> belum diunggah ke Google Drive.</div>
      <div class="banner-act"><button class="btn btn-sm btn-primary" data-sync>${icon('refresh')}Unggah sekarang</button></div></div>`;
  }

  el.innerHTML = `
    <div class="page-head">
      <div><h2>Halo${petugasName() ? ', ' + esc(petugasName().split(' ')[0]) : ''} 👋</h2><p class="muted">${fmtTgl(today())}</p></div>
      <div class="row gap">
        <select id="dash-year" class="input input-sm" aria-label="Tahun">${ys.map((v) => `<option ${v === y ? 'selected' : ''}>${v}</option>`).join('')}</select>
        <a href="#/input" class="btn btn-primary hide-mobile">${icon('plus')}Input Laporan</a>
      </div>
    </div>
    ${banner}
    <div class="stats">
      <div class="stat"><span class="stat-label">${icon('calendar')}Total kegiatan ${y}</span><b class="stat-val">${inYear.length}</b></div>
      <div class="stat"><span class="stat-label">${icon('chart')}Bulan ini</span><b class="stat-val">${thisMonth}</b></div>
      <a class="stat" href="#/siswa"><span class="stat-label">${icon('student')}Data siswa</span><b class="stat-val">${nSiswa}</b></a>
    </div>
    <div class="section-head"><h3 class="section-title">Kategori kunjungan ${y}</h3><a class="link small admin-only" href="#/kategori">${icon('edit')}Kelola kategori</a></div>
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
      ${files.length || hasLink ? `<span class="pill pill-${files.length ? st.cls : 'ok'}">${icon(files.length ? st.ic : 'cloudCheck')}${files.length ? st.label : r.jumlahFile ? `${r.jumlahFile} foto` : 'Ada foto'}</span>` : ''}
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
  const jenisList = await db.all('jenis');
  let r = id ? await db.get('reports', id) : null;
  if (id && !r) { el.innerHTML = `<div class="empty">${icon('alert')}<p>Laporan tidak ditemukan.</p></div>`; return; }
  const existingFiles = id ? await db.byIndex('files', 'reportId', id) : [];
  r ||= { kategori: qs().get('kategori') || CATEGORIES[0].id, tanggal: today(), petugas: petugasName() };
  const newFiles = []; // {file, url}
  const removed = new Set();

  const renderFields = () => {
    const c = catById(r.kategori);
    const same = reports.filter((x) => x.kategori === c.id);
    const uniq = (arr) => [...new Set(arr.filter(Boolean).map((s) => s.trim()))].sort();
    $('#dl-nama', el).innerHTML = uniq(same.map((x) => x.nama)).map((v) => `<option value="${esc(v)}">`).join('');
    $('#dl-jenis', el).innerHTML = jenisFor(jenisList, c.id).map((j) => `<option value="${esc(j.nama)}">`).join('');
    $('#kelola-jenis', el).href = `#/jenis?kategori=${c.id}`;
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
          <label class="field field-full"><span class="row" style="justify-content:space-between">Jenis Kegiatan <i>*</i><a class="link small admin-only" id="kelola-jenis" href="#/jenis">${icon('edit')}Kelola daftar</a></span><input class="input" name="jenisKegiatan" list="dl-jenis" required placeholder="Pilih atau ketik jenis kegiatan" value="${esc(r.jenisKegiatan)}"></label>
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
      // Jenis kegiatan baru yang diketik langsung otomatis masuk ke daftar
      if (!jenisList.some((j) => j.kategori === rec.kategori && norm(j.nama) === norm(rec.jenisKegiatan))) {
        await db.put('jenis', { id: jenisId(rec.kategori, rec.jenisKegiatan) + '-' + uid().slice(-4), kategori: rec.kategori, nama: rec.jenisKegiatan, urutan: jenisFor(jenisList, rec.kategori).length + 1, updatedAt: now, dirty: true });
        toast(`“${rec.jenisKegiatan}” ditambahkan ke daftar jenis kegiatan`);
      }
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
      <div class="search-row"><div class="search">${icon('search')}<input class="input" id="f-q" type="search" placeholder="Cari nama, alamat, kontak, jenis kegiatan…" value="${esc(f.q)}"></div>
        <button class="btn btn-ghost filter-toggle" id="f-toggle" aria-expanded="false">${icon('filter')}<span>Filter</span><b class="badge" ${[f.kategori, f.tahun, f.bulan, f.status].filter(Boolean).length ? '' : 'hidden'}>${[f.kategori, f.tahun, f.bulan, f.status].filter(Boolean).length}</b></button></div>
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
  $$('select', el).forEach((s) => { s.onchange = () => { apply(); const n = $$('select', el).filter((x) => x.value).length; const b = $('#f-toggle .badge', el); b.textContent = n; b.hidden = !n; }; });
  $('#f-toggle', el).onclick = () => { const c = $('.filters', el).classList.toggle('open'); $('#f-toggle', el).setAttribute('aria-expanded', c); };
  apply();
}

/* ---------------- Detail ---------------- */
async function viewDetail(el, id) {
  const r = await db.get('reports', id);
  if (!r) { el.innerHTML = `<div class="empty">${icon('alert')}<p>Laporan tidak ditemukan.</p><a href="#/riwayat" class="btn">Kembali</a></div>`; return; }
  const files = await db.byIndex('files', 'reportId', id);
  const c = catById(r.kategori);
  const st = fileStatus(files);
  const wa = waLink(r.noHp);
  const nSiswa = r.kategori === 'sekolah' ? (await db.all('siswa')).filter((x) => norm(x.sekolah) === norm(r.nama)).length : 0;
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
          ${wa ? `<a class="btn btn-wa" target="_blank" rel="noopener" href="${wa}">${icon('wa')}WhatsApp</a>` : ''}</div>` : ''}
      </section>
      <section class="card">
        <div class="card-head"><h3>Dokumentasi</h3><span class="pill pill-${st.cls}">${icon(st.ic)}${st.label}</span></div>
        ${r.driveFolderLink ? `<a class="drive-link" target="_blank" rel="noopener" href="${esc(r.driveFolderLink)}">${icon('folder')}<span><b>Folder Google Drive laporan ini</b><small>${esc(reportFolderName(r))}</small></span>${icon('chevron')}</a>` : ''}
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
    ${r.kategori === 'sekolah' ? `<section class="card siswa-card">
      <span class="item-ic lg">${icon('student')}</span>
      <div class="grow"><h3>Data siswa ${esc(r.nama || '')}</h3><p class="muted small">${nSiswa ? `${nSiswa} siswa tersimpan` : 'Belum ada data siswa dari sekolah ini'}</p></div>
      <div class="row gap wrap">${nSiswa ? `<a class="btn btn-ghost" href="#/siswa?sekolah=${encodeURIComponent(r.nama || '')}">Lihat</a>` : ''}<button class="btn btn-primary" id="add-siswa">${icon('plus')}Tambah siswa</button></div>
    </section>` : ''}
    <p class="muted small center">Dibuat ${new Date(r.createdAt).toLocaleString('id-ID')}${r.updatedAt !== r.createdAt ? ` · Diubah ${new Date(r.updatedAt).toLocaleString('id-ID')}` : ''}${r.imported ? ' · Diimpor dari Excel' : ''}</p>`;

  $('#add-siswa', el)?.addEventListener('click', () => addSiswa({ sekolah: r.nama }));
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

/* ---------------- Data siswa per sekolah & kelas ---------------- */
const SISWA_LS = 'siswa-last';
const sortKelas = (a, b) => String(a).localeCompare(String(b), 'id', { numeric: true });
async function schoolNames() {
  const [reports, siswa] = await Promise.all([db.all('reports'), db.all('siswa')]);
  const m = new Map();
  [...reports.filter((r) => r.kategori === 'sekolah').map((r) => r.nama), ...siswa.map((x) => x.sekolah)]
    .filter(Boolean).forEach((n) => { const k = norm(n); if (!m.has(k)) m.set(k, n.trim()); });
  return [...m.values()].sort((a, b) => a.localeCompare(b));
}
function siswaRow(x) {
  const wa = waLink(x.wa);
  return `<div class="item siswa-item" data-id="${x.id}">
    <span class="avatar">${esc((x.nama || '?').trim().charAt(0).toUpperCase())}</span>
    <span class="item-main" data-edit><span class="item-title">${esc(x.nama)}</span>
      <span class="item-sub">${esc(x.sekolah)}${x.kelas ? ' · Kelas ' + esc(x.kelas) : ''}</span>
      <span class="item-sub">${[x.alamat, x.wa].filter(Boolean).map(esc).join(' · ') || '<i>Belum ada alamat / WA</i>'}</span></span>
    <span class="row siswa-act">
      ${wa ? `<a class="btn btn-wa btn-sm" href="${wa}" target="_blank" rel="noopener" aria-label="Chat WhatsApp ${esc(x.nama)}">${icon('wa')}<span>WhatsApp</span></a>
      <a class="icon-btn" href="tel:${esc(String(x.wa).replace(/[^\d+]/g, ''))}" aria-label="Telepon ${esc(x.nama)}">${icon('phone')}</a>` : ''}
    </span></div>`;
}
async function viewSiswa(el) {
  const all = await db.all('siswa');
  const q = qs();
  const f = { q: q.get('q') || '', sekolah: q.get('sekolah') || '', kelas: q.get('kelas') || '' };
  const sekolahList = [...new Set(all.map((x) => x.sekolah).filter(Boolean))].sort((a, b) => a.localeCompare(b));
  if (f.sekolah && !sekolahList.some((n) => norm(n) === norm(f.sekolah))) sekolahList.unshift(f.sekolah);
  const kelasOf = (sek) => [...new Set(all.filter((x) => !sek || norm(x.sekolah) === norm(sek)).map((x) => x.kelas).filter(Boolean))].sort(sortKelas);

  el.innerHTML = `
    <div class="page-head">
      <div><h2>Data siswa</h2><p class="muted">Nama, alamat & WhatsApp siswa per sekolah dan kelas. Ketuk <b>WhatsApp</b> untuk langsung chat.</p></div>
      <div class="row gap wrap page-actions">
        <button class="btn btn-ghost" id="s-more">${icon('upload')}Impor / Export</button>
        <button class="btn btn-primary" id="s-add">${icon('plus')}Tambah siswa</button>
      </div>
    </div>
    <div class="filters card">
      <div class="search">${icon('search')}<input class="input" id="s-q" type="search" placeholder="Cari nama, alamat, atau nomor…" value="${esc(f.q)}"></div>
      <div class="filter-row filter-2">
        <select class="input" id="s-sek" aria-label="Sekolah"><option value="">Semua sekolah</option>${sekolahList.map((n) => `<option ${norm(n) === norm(f.sekolah) ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select>
        <select class="input" id="s-kls" aria-label="Kelas"><option value="">Semua kelas</option>${kelasOf(f.sekolah).map((k) => `<option ${k === f.kelas ? 'selected' : ''}>${esc(k)}</option>`).join('')}</select>
      </div>
    </div>
    <div id="s-results"></div>`;

  const apply = () => {
    const term = $('#s-q', el).value.toLowerCase().trim(); const sek = $('#s-sek', el).value; const kls = $('#s-kls', el).value;
    history.replaceState(null, '', `#/siswa?${new URLSearchParams(Object.entries({ q: term, sekolah: sek, kelas: kls }).filter(([, v]) => v))}`);
    const list = all.filter((x) => (!sek || norm(x.sekolah) === norm(sek)) && (!kls || x.kelas === kls)
      && (!term || [x.nama, x.alamat, x.wa, x.kelas, x.sekolah].join(' ').toLowerCase().includes(term)));
    const groups = new Map();
    list.sort((a, b) => a.sekolah.localeCompare(b.sekolah) || sortKelas(a.kelas, b.kelas) || a.nama.localeCompare(b.nama))
      .forEach((x) => { const k = `${x.sekolah}\u0000${x.kelas || '-'}`; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(x); });
    let prevSek = null;
    $('#s-results', el).innerHTML = list.length
      ? `<p class="muted small result-count">${list.length} siswa</p>` + [...groups.entries()].map(([k, xs]) => {
        const [sekolah, kelas] = k.split('\u0000');
        const head = sekolah !== prevSek ? `<h3 class="school-title">${icon('school')}<span><small class="muted">Asal sekolah</small>${esc(sekolah)}</span></h3>` : '';
        prevSek = sekolah;
        return `${head}<div class="group-head"><h4 class="group-title">Kelas ${esc(kelas)} <span class="muted">· ${xs.length} siswa</span></h4>
          <button class="link small" data-addto="${esc(sekolah)}" data-kelas="${esc(kelas === '-' ? '' : kelas)}">${icon('plus')}Tambah</button></div>
          <div class="card list">${xs.map(siswaRow).join('')}</div>`;
      }).join('')
      : `<div class="empty">${icon('student')}<p>${all.length ? 'Tidak ada siswa yang cocok.' : 'Belum ada data siswa.<br>Tambahkan satu per satu, atau tempel daftar dari Excel sekaligus.'}</p>
          <div class="row gap wrap center"><button class="btn btn-primary" data-empty-add>${icon('plus')}Tambah siswa</button></div></div>`;
  };
  let t;
  $('#s-q', el).oninput = () => { clearTimeout(t); t = setTimeout(apply, 200); };
  $('#s-sek', el).onchange = () => { go(`#/siswa?sekolah=${encodeURIComponent($('#s-sek', el).value)}`); };
  $('#s-kls', el).onchange = apply;
  const addFlow = (sekolah, kelas) => addSiswa({ sekolah: sekolah ?? $('#s-sek', el).value, kelas: kelas ?? $('#s-kls', el).value });
  $('#s-add', el).onclick = () => addFlow();
  $('#s-more', el).onclick = () => siswaMenu(all, $('#s-sek', el).value);
  $('#s-results', el).addEventListener('click', (e) => {
    if (e.target.closest('[data-empty-add]')) return addFlow();
    const a = e.target.closest('[data-addto]'); if (a) return addFlow(a.dataset.addto, a.dataset.kelas);
    const it = e.target.closest('[data-edit]'); if (it) editSiswa(all.find((x) => x.id === it.closest('[data-id]').dataset.id));
  });
  apply();
}

// Tambah siswa: satu per satu atau banyak sekaligus (tempel dari Excel / WhatsApp)
async function addSiswa(pre = {}) {
  const last = JSON.parse(localStorage.getItem(SISWA_LS) || '{}');
  const sekolah = pre.sekolah || last.sekolah || ''; const kelas = pre.kelas || last.kelas || '';
  const names = await schoolNames();
  const res = await modal({
    title: 'Tambah data siswa', wide: true,
    body: `<form class="fields" onsubmit="return false" autocomplete="off">
      <label class="field"><span>Asal sekolah <i>*</i></span><input class="input" name="sekolah" list="dl-sek" value="${esc(sekolah)}" placeholder="Pilih atau ketik nama sekolah"></label>
      <label class="field"><span>Kelas <i>*</i></span><input class="input" name="kelas" value="${esc(kelas)}" placeholder="mis. XII IPA 1"></label>
      <datalist id="dl-sek">${names.map((n) => `<option value="${esc(n)}">`).join('')}</datalist>
      <div class="seg field-full" role="tablist"><label class="seg-item"><input type="radio" name="mode" value="satu" checked><span>Satu siswa</span></label><label class="seg-item"><input type="radio" name="mode" value="banyak"><span>Banyak sekaligus</span></label></div>
      <div class="field-full fields m-satu">
        <label class="field field-full"><span>Nama siswa <i>*</i></span><input class="input" name="nama"></label>
        <label class="field"><span>No WhatsApp</span><input class="input" name="wa" type="tel" inputmode="tel" placeholder="08xxxxxxxxxx"></label>
        <label class="field"><span>Alamat</span><input class="input" name="alamat"></label>
      </div>
      <div class="field-full m-banyak" hidden>
        <label class="field"><span>Daftar siswa (satu siswa per baris)</span>
          <textarea class="input" name="daftar" rows="8" placeholder="Nama, Alamat, No WA&#10;Budi Santoso, Jl. Melati 3, 081234567890&#10;Siti Aminah, Jl. Mawar 5, 082233445566"></textarea>
          <small class="muted">Bisa salin 3 kolom (Nama, Alamat, No WA) dari Excel lalu tempel di sini. Urutan kolom: Nama, Alamat, No WA.</small></label>
        <p class="small muted" id="b-prev"></p>
      </div></form>`,
    onOpen: (w) => {
      const f = $('form', w);
      const sync = () => { const b = f.mode.value === 'banyak'; $('.m-satu', w).hidden = b; $('.m-banyak', w).hidden = !b; };
      $$('[name=mode]', w).forEach((r) => { r.onchange = sync; });
      f.daftar.oninput = () => { const n = parseSiswaList(f.daftar.value).length; $('#b-prev', w).textContent = n ? `${n} siswa terbaca` : ''; };
      setTimeout(() => (sekolah ? (kelas ? f.nama : f.kelas) : f.sekolah).focus(), 60);
    },
    actions: [{ label: 'Batal', value: null }, { label: 'Simpan', value: (w) => {
      const f = $('form', w);
      const base = { sekolah: f.sekolah.value.trim(), kelas: f.kelas.value.trim() };
      if (!base.sekolah) { invalid(f.sekolah, 'Isi asal sekolah'); return false; }
      if (!base.kelas) { invalid(f.kelas, 'Isi kelas'); return false; }
      if (f.mode.value === 'banyak') {
        const list = parseSiswaList(f.daftar.value);
        if (!list.length) { invalid(f.daftar, 'Tempel daftar siswa dulu'); return false; }
        return { base, list };
      }
      if (!f.nama.value.trim()) { invalid(f.nama, 'Isi nama siswa'); return false; }
      return { base, list: [{ nama: f.nama.value.trim(), alamat: f.alamat.value.trim(), wa: f.wa.value.trim() }], again: true };
    } }],
  });
  if (!res) return;
  localStorage.setItem(SISWA_LS, JSON.stringify(res.base));
  const now = new Date().toISOString();
  await db.putMany('siswa', res.list.map((x) => ({ id: uid(), ...res.base, ...x, petugas: petugasName(), createdAt: now, updatedAt: now, dirty: true })));
  toast(res.list.length > 1 ? `${res.list.length} siswa ditambahkan ke ${res.base.sekolah} kelas ${res.base.kelas}` : `${res.list[0].nama} ditambahkan`, 'success');
  scheduleSync();
  go(`#/siswa?sekolah=${encodeURIComponent(res.base.sekolah)}&kelas=${encodeURIComponent(res.base.kelas)}`);
  if (location.hash.startsWith('#/siswa')) route();
}

function parseSiswaList(txt) {
  const isHp = (v) => /^[+\d][\d\s().-]{7,}$/.test(String(v).trim());
  return String(txt || '').split(/\r?\n/).map((line) => line.trim()).filter(Boolean).map((line) => {
    let parts = line.includes('\t') ? line.split('\t') : line.includes(';') ? line.split(';') : line.includes('|') ? line.split('|') : line.split(',');
    parts = parts.map((p) => p.trim()).filter((p, i, a) => p || i < a.length - 1);
    let wa = '';
    if (parts.length > 1 && isHp(parts[parts.length - 1])) wa = parts.pop();
    else { const m = line.match(/(\+?62|0)8[\d\s-]{7,}/); if (m) { wa = m[0]; parts = parts.map((p) => p.replace(m[0], '').trim()).filter(Boolean); } }
    const nama = (parts.shift() || '').replace(/^\d+[.)]\s*/, '');
    return { nama, alamat: parts.join(', '), wa: wa.replace(/\s+/g, '') };
  }).filter((x) => x.nama && !/^nama( siswa)?$/i.test(x.nama));
}

async function editSiswa(x) {
  if (!x) return;
  const names = await schoolNames();
  const wa = waLink(x.wa);
  const res = await modal({
    title: x.nama,
    body: `${wa ? `<div class="row gap wrap mb"><a class="btn btn-wa" href="${wa}" target="_blank" rel="noopener">${icon('wa')}Chat WhatsApp</a><a class="btn btn-ghost" href="tel:${esc(String(x.wa).replace(/[^\d+]/g, ''))}">${icon('phone')}Telepon</a></div>` : ''}
      <form class="fields" onsubmit="return false" autocomplete="off">
      <label class="field field-full"><span>Nama siswa</span><input class="input" name="nama" value="${esc(x.nama)}"></label>
      <label class="field"><span>Asal sekolah</span><input class="input" name="sekolah" list="dl-sek2" value="${esc(x.sekolah)}"></label>
      <label class="field"><span>Kelas</span><input class="input" name="kelas" value="${esc(x.kelas)}"></label>
      <datalist id="dl-sek2">${names.map((n) => `<option value="${esc(n)}">`).join('')}</datalist>
      <label class="field"><span>No WhatsApp</span><input class="input" name="wa" type="tel" value="${esc(x.wa)}"></label>
      <label class="field"><span>Alamat</span><input class="input" name="alamat" value="${esc(x.alamat)}"></label>
      <label class="field field-full"><span>Keterangan</span><input class="input" name="keterangan" value="${esc(x.keterangan || '')}" placeholder="mis. minat jurusan, sudah dihubungi"></label></form>`,
    actions: [{ label: 'Hapus', value: 'delete', cls: 'btn-ghost btn-danger-text' }, { label: 'Batal', value: null }, { label: 'Simpan', value: (w) => {
      const f = $('form', w); const v = Object.fromEntries(['nama', 'sekolah', 'kelas', 'wa', 'alamat', 'keterangan'].map((k) => [k, f[k].value.trim()]));
      if (!v.nama) { invalid(f.nama, 'Nama wajib diisi'); return false; }
      return v;
    } }],
  });
  if (!res) return;
  if (res === 'delete') {
    if (!(await confirmDialog('Hapus siswa?', `Hapus <b>${esc(x.nama)}</b> dari data siswa?`, 'Hapus', true))) return;
    await markDeleted('siswa', x.id); await db.del('siswa', x.id); toast('Data siswa dihapus', 'success');
  } else { await db.put('siswa', { ...x, ...res, updatedAt: new Date().toISOString(), dirty: true }); toast('Data siswa disimpan', 'success'); }
  scheduleSync(); route();
}

async function siswaMenu(all, sekolah) {
  const res = await modal({
    title: 'Impor / Export data siswa',
    body: `<div class="list">
      <button class="item" data-v="import"><span class="item-ic">${icon('upload')}</span><span class="item-main"><span class="item-title">Impor dari file Excel</span><span class="item-sub">Kolom: Sekolah, Kelas, Nama, Alamat, No WA</span></span></button>
      <button class="item" data-v="export"><span class="item-ic">${icon('download')}</span><span class="item-main"><span class="item-title">Unduh ke Excel</span><span class="item-sub">${sekolah ? esc(sekolah) : 'Semua sekolah'} · satu sheet per sekolah</span></span></button></div>`,
    onOpen: (w) => $$('[data-v]', w).forEach((b) => { b.onclick = () => { w.dataset.pick = b.dataset.v; $('[data-i="1"]', w).click(); }; }),
    actions: [{ label: 'Tutup', value: null }, { label: 'Pilih', value: (w) => w.dataset.pick || false, cls: 'hidden-btn' }],
  });
  if (res === 'export') exportSiswa(all.filter((x) => !sekolah || norm(x.sekolah) === norm(sekolah)), sekolah);
  if (res === 'import') importSiswa();
}

function exportSiswa(list, sekolah) {
  if (!list.length) return toast('Belum ada data siswa', 'error');
  const wb = XLSX.utils.book_new(); const used = new Set();
  const bySek = new Map(); list.forEach((x) => { if (!bySek.has(x.sekolah)) bySek.set(x.sekolah, []); bySek.get(x.sekolah).push(x); });
  for (const [sek, xs] of [...bySek.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    xs.sort((a, b) => sortKelas(a.kelas, b.kelas) || a.nama.localeCompare(b.nama));
    const aoa = [[`DATA SISWA ${sek.toUpperCase()}`], ['No', 'Nama Siswa', 'Asal Sekolah', 'Kelas', 'Alamat', 'No WhatsApp', 'Link WhatsApp', 'Keterangan']];
    xs.forEach((x, i) => aoa.push([i + 1, x.nama, x.sekolah, x.kelas, x.alamat, x.wa, waLink(x.wa), x.keterangan || '']));
    const ws = XLSX.utils.aoa_to_sheet(aoa);
    ws['!cols'] = [{ wch: 5 }, { wch: 30 }, { wch: 30 }, { wch: 12 }, { wch: 36 }, { wch: 16 }, { wch: 28 }, { wch: 24 }];
    xs.forEach((x, i) => { const l = waLink(x.wa); if (l) ws[XLSX.utils.encode_cell({ r: i + 2, c: 6 })].l = { Target: l }; });
    let name = sek.replace(/[\\/?*[\]:]/g, ' ').slice(0, 28) || 'Sekolah'; let n = 2; while (used.has(name)) name = name.slice(0, 26) + ' ' + n++;
    used.add(name); XLSX.utils.book_append_sheet(wb, ws, name);
  }
  XLSX.writeFile(wb, `Data Siswa ${sekolah || 'Semua Sekolah'} ${today()}.xlsx`);
  toast('File Excel diunduh', 'success');
}

function importSiswa() {
  const inp = document.createElement('input'); inp.type = 'file'; inp.accept = '.xlsx,.xls,.csv';
  inp.onchange = async () => {
    const file = inp.files[0]; if (!file) return;
    try {
      const wb = XLSX.read(await file.arrayBuffer());
      const out = [];
      for (const sn of wb.SheetNames) {
        const rows = XLSX.utils.sheet_to_json(wb.Sheets[sn], { header: 1, defval: '' });
        const hi = rows.findIndex((r) => r.some((c) => /nama/i.test(String(c))));
        if (hi < 0) continue;
        const h = rows[hi].map((c) => norm(c));
        const col = (re) => h.findIndex((c) => re.test(c));
        const ci = { nama: col(/^nama( siswa)?$|nama siswa|^nama/), kelas: col(/kelas/), sekolah: col(/sekolah/), alamat: col(/alamat/), wa: col(/wa|whatsapp|hp|telp|telepon|kontak/), ket: col(/ket/) };
        const sheetSek = /siswa/i.test(sn) ? '' : sn;
        const title = String(rows[0]?.[0] || ''); const tSek = /data siswa (.+)/i.exec(title)?.[1] || '';
        rows.slice(hi + 1).forEach((r) => {
          const nama = String(r[ci.nama] ?? '').trim(); if (!nama) return;
          out.push({ nama, kelas: String(ci.kelas >= 0 ? r[ci.kelas] : '').trim(), sekolah: String(ci.sekolah >= 0 ? r[ci.sekolah] : '').trim() || tSek || sheetSek,
            alamat: String(ci.alamat >= 0 ? r[ci.alamat] : '').trim(), wa: String(ci.wa >= 0 ? r[ci.wa] : '').trim(), keterangan: String(ci.ket >= 0 ? r[ci.ket] : '').trim() });
        });
      }
      if (!out.length) return toast('Tidak menemukan kolom "Nama" di file ini', 'error', 6000);
      const existing = new Set((await db.all('siswa')).map((x) => `${norm(x.sekolah)}|${norm(x.kelas)}|${norm(x.nama)}`));
      const fresh = out.filter((x) => x.sekolah && !existing.has(`${norm(x.sekolah)}|${norm(x.kelas)}|${norm(x.nama)}`));
      const noSek = out.filter((x) => !x.sekolah).length;
      if (!(await confirmDialog('Impor data siswa?', `${fresh.length} siswa baru akan ditambahkan.${out.length - fresh.length - noSek ? ` ${out.length - fresh.length - noSek} sudah ada (dilewati).` : ''}${noSek ? ` ${noSek} baris tanpa nama sekolah dilewati.` : ''}`, 'Impor'))) return;
      const now = new Date().toISOString();
      await db.putMany('siswa', fresh.map((x) => ({ id: uid(), ...x, petugas: petugasName(), createdAt: now, updatedAt: now, dirty: true })));
      toast(`${fresh.length} siswa diimpor`, 'success'); scheduleSync(); route();
    } catch (e) { toast('File tidak bisa dibaca: ' + e.message, 'error'); }
  };
  inp.click();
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
        <button class="btn btn-ghost admin-only" id="x-import">${icon('upload')}Impor Excel</button>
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
    if (!inPeriod.length) return toast('Tidak ada data pada periode ini', 'error');
    exportWorkbook({ reports: inPeriod, files, mahasiswa: [], periodLabel: period, filename: `Laporan Kegiatan Marketing ${period.replace('Periode ', '')}.xlsx` });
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
    <div class="print-sign"><div><p>Mengetahui,</p><br><br><br><p>(..............................)</p></div><div><p>${fmtTgl(today()).split(', ')[1]}<br>Petugas Marketing,</p><br><br><p>(${esc(petugasName() || '..............................')})</p></div></div>`;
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
    try { sheets = (await readWorkbook(file)).filter((x) => x.type !== 'mahasiswa'); } catch (e) { return toast('File tidak bisa dibaca: ' + e.message, 'error'); }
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
    toast(`Impor selesai: ${nR} laporan${skip ? `, ${skip} duplikat dilewati` : ''}`, 'success', 5000);
    route();
    scheduleSync();
  };
  input.click();
}

/* ---------------- Kategori kunjungan ---------------- */
async function seedKategori() {
  if ((await db.all('kategori')).length) return;
  const now = new Date().toISOString();
  await db.putMany('kategori', DEFAULT_CATEGORIES.map((c, i) => ({ id: c.id, label: c.label, nameLabel: c.nameLabel, contactLabel: c.contactLabel, icon: c.icon, urutan: i + 1, updatedAt: now, seed: true })));
}
async function refreshCategories() {
  const before = CATEGORIES.map((c) => [c.id, c.label, c.icon, c.nameLabel, c.contactLabel].join('|')).join(';');
  setCategories(await db.all('kategori'));
  return before !== CATEGORIES.map((c) => [c.id, c.label, c.icon, c.nameLabel, c.contactLabel].join('|')).join(';');
}
async function editKategori(k, list) {
  const res = await modal({
    title: k ? `Ubah kategori ${k.label}` : 'Tambah kategori kunjungan',
    body: `<form class="fields" onsubmit="return false">
      <label class="field field-full"><span>Nama kategori</span><input class="input" name="label" value="${esc(k?.label || '')}" placeholder="mis. Kampus, Pesantren, Event"></label>
      <label class="field"><span>Judul kolom nama</span><input class="input" name="nameLabel" value="${esc(k?.nameLabel || 'Nama Instansi')}"></label>
      <label class="field"><span>Judul kolom kontak</span><input class="input" name="contactLabel" value="${esc(k?.contactLabel || 'Nama yang Ditemui')}"></label>
      <div class="field field-full"><span>Ikon</span><div class="icon-pick">${CATEGORY_ICONS.map((ic) => `<label><input type="radio" name="icon" value="${ic}" ${(k?.icon || 'folder') === ic ? 'checked' : ''}><span>${icon(ic)}</span></label>`).join('')}</div></div>
      ${k ? '<p class="small muted field-full">Nama tab di spreadsheet dan folder kategori di Google Drive ikut diganti otomatis saat sinkron.</p>' : ''}</form>`,
    actions: [{ label: 'Batal', value: null }, { label: 'Simpan', value: (w) => {
      const f = $('form', w);
      const v = { label: f.label.value.trim(), nameLabel: f.nameLabel.value.trim() || 'Nama Instansi', contactLabel: f.contactLabel.value.trim() || 'Nama yang Ditemui', icon: f.icon.value || 'folder' };
      if (!v.label) { toast('Nama kategori wajib diisi', 'error'); return false; }
      if (list.some((x) => x.id !== k?.id && norm(x.label) === norm(v.label))) { toast('Kategori dengan nama itu sudah ada', 'error'); return false; }
      return v;
    } }],
    onOpen: (w) => setTimeout(() => $('[name=label]', w).focus(), 50),
  });
  if (!res) return;
  const now = new Date().toISOString();
  if (k) await db.put('kategori', { ...k, ...res, updatedAt: now, dirty: true });
  else await db.put('kategori', { id: 'k-' + uid().slice(0, 8), ...res, urutan: (list.at(-1)?.urutan || list.length) + 1, createdAt: now, updatedAt: now, dirty: true });
  await refreshCategories();
  toast(k ? 'Kategori diperbarui' : 'Kategori ditambahkan', 'success'); scheduleSync(); route();
}
async function viewKategori(el) {
  const [all, reports] = await Promise.all([db.all('kategori'), db.all('reports')]);
  const list = all.sort((a, b) => (a.urutan ?? 999) - (b.urutan ?? 999));
  const usage = (id) => reports.filter((r) => r.kategori === id).length;
  el.innerHTML = `
    <div class="form">
    <section class="card">
      <div class="card-head"><h3>Kategori kunjungan</h3><button class="btn btn-primary btn-sm" id="k-add">${icon('plus')}Tambah kategori</button></div>
      <p class="muted small">Kategori tampil di Beranda, form input, riwayat, dan rekap. Setiap kategori punya tab sendiri di spreadsheet dan folder sendiri di Google Drive.</p>
      <div class="list mt" id="k-list">
        ${list.map((k, i) => `<div class="item" data-id="${k.id}">
          <span class="item-ic">${icon(k.icon || 'folder')}</span>
          <span class="item-main"><span class="item-title">${esc(k.label)}</span><span class="item-sub">${usage(k.id)} laporan · ${esc(k.nameLabel || '')}${k.dirty ? ' · belum tersinkron' : ''}</span></span>
          <span class="row">
            <button class="icon-btn" data-act="up" aria-label="Naikkan" ${i === 0 ? 'disabled' : ''}>${icon('back', 'rot90')}</button>
            <button class="icon-btn" data-act="edit" aria-label="Ubah">${icon('edit')}</button>
            <button class="icon-btn danger-text" data-act="del" aria-label="Hapus">${icon('trash')}</button>
          </span></div>`).join('')}
      </div>
    </section>
    <section class="card">
      <div class="card-head"><h3>Jenis kegiatan</h3></div>
      <p class="muted small">Pilihan jenis kegiatan diatur per kategori.</p>
      <a class="btn" href="#/jenis">${icon('list')}Kelola jenis kegiatan</a>
    </section>
    </div>`;
  $('#k-add', el).onclick = () => editKategori(null, list);
  $('#k-list', el).addEventListener('click', async (e) => {
    const b = e.target.closest('[data-act]'); if (!b) return;
    const k = list.find((x) => x.id === b.closest('[data-id]').dataset.id);
    const now = new Date().toISOString();
    if (b.dataset.act === 'up') {
      const i = list.indexOf(k); list.splice(i - 1, 2, k, list[i - 1]);
      await db.putMany('kategori', list.map((x, n) => ({ ...x, urutan: n + 1, updatedAt: x.urutan === n + 1 ? x.updatedAt : now, dirty: x.dirty || x.urutan !== n + 1 })));
      await refreshCategories(); scheduleSync(); route();
    } else if (b.dataset.act === 'edit') editKategori(k, list);
    else if (b.dataset.act === 'del') {
      const n = usage(k.id);
      if (n) return toast(`Tidak bisa dihapus: masih ada ${n} laporan di kategori ${k.label}. Ganti namanya saja jika perlu.`, 'error', 6000);
      if (list.length <= 1) return toast('Minimal harus ada satu kategori', 'error');
      if (!(await confirmDialog('Hapus kategori?', `Kategori <b>${esc(k.label)}</b> akan dihapus dari aplikasi.`, 'Hapus', true))) return;
      await markDeleted('kategori', k.id); await db.del('kategori', k.id);
      await refreshCategories(); toast('Kategori dihapus', 'success'); scheduleSync(); route();
    }
  });
}

/* ---------------- Jenis kegiatan ---------------- */
const norm = (x) => String(x ?? '').toLowerCase().replace(/\s+/g, ' ').trim();
function jenisFor(list, kategori) {
  return list.filter((j) => j.kategori === kategori)
    .sort((a, b) => (a.urutan ?? 999) - (b.urutan ?? 999) || String(a.nama).localeCompare(String(b.nama)));
}
async function seedJenis() {
  if ((await db.all('jenis')).length) return;
  const now = new Date().toISOString();
  const seeds = [];
  CATEGORIES.forEach((c) => c.jenis.forEach((nama, i) => seeds.push({ id: jenisId(c.id, nama), kategori: c.id, nama, urutan: i + 1, updatedAt: now, seed: true })));
  await db.putMany('jenis', seeds);
}

async function viewJenis(el) {
  const kat = qs().get('kategori') || CATEGORIES[0].id;
  const c = catById(kat);
  const [all, reports] = await Promise.all([db.all('jenis'), db.all('reports')]);
  const list = jenisFor(all, c.id);
  const usage = (nama) => reports.filter((r) => r.kategori === c.id && norm(r.jenisKegiatan) === norm(nama)).length;
  // Jenis yang dipakai di laporan tapi belum ada di daftar
  const extra = [...new Set(reports.filter((r) => r.kategori === c.id && r.jenisKegiatan && !list.some((j) => norm(j.nama) === norm(r.jenisKegiatan))).map((r) => r.jenisKegiatan.trim()))];

  el.innerHTML = `
    <div class="form">
    <section class="card">
      <h3 class="card-title">Kategori</h3>
      <div class="seg" role="radiogroup" aria-label="Kategori">
        ${CATEGORIES.map((x) => `<label class="seg-item"><input type="radio" name="jk" value="${x.id}" ${x.id === c.id ? 'checked' : ''}><span>${icon(x.icon)}${x.label}</span></label>`).join('')}
      </div>
    </section>
    <section class="card">
      <div class="card-head"><h3>Jenis kegiatan ${esc(c.label)}</h3><span class="muted small">${list.length} pilihan</span></div>
      <form id="j-add" class="row gap" autocomplete="off">
        <input class="input" name="nama" placeholder="Tambah jenis kegiatan baru…" aria-label="Jenis kegiatan baru">
        <button class="btn btn-primary">${icon('plus')}Tambah</button>
      </form>
      <div class="list mt" id="j-list">
        ${list.map((j, i) => `<div class="item jenis-item" data-id="${j.id}">
          <span class="item-main"><span class="item-title">${esc(j.nama)}</span><span class="item-sub">Dipakai di ${usage(j.nama)} laporan${j.dirty ? ' · belum tersinkron' : ''}</span></span>
          <span class="row">
            <button class="icon-btn" data-act="up" aria-label="Naikkan" ${i === 0 ? 'disabled' : ''}>${icon('back', 'rot90')}</button>
            <button class="icon-btn" data-act="edit" aria-label="Ganti nama">${icon('edit')}</button>
            <button class="icon-btn danger-text" data-act="del" aria-label="Hapus">${icon('trash')}</button>
          </span></div>`).join('') || '<p class="muted">Belum ada jenis kegiatan.</p>'}
      </div>
      ${extra.length ? `<div class="banner banner-info mt">${icon('list')}<div><b>Dipakai di laporan tapi belum ada di daftar:</b> ${extra.map(esc).join(', ')}</div>
        <div class="banner-act"><button class="btn btn-sm" id="j-import">Masukkan ke daftar</button></div></div>` : ''}
    </section>
    </div>`;

  const now = () => new Date().toISOString();
  $$('[name=jk]', el).forEach((r) => { r.onchange = () => go(`#/jenis?kategori=${r.value}`); });
  $('#j-add', el).onsubmit = async (e) => {
    e.preventDefault();
    const nama = e.target.nama.value.trim();
    if (!nama) return;
    if (list.some((j) => norm(j.nama) === norm(nama))) return toast('Jenis kegiatan itu sudah ada', 'error');
    await db.put('jenis', { id: uid(), kategori: c.id, nama, urutan: (list.at(-1)?.urutan || list.length) + 1, updatedAt: now(), dirty: true });
    toast('Jenis kegiatan ditambahkan', 'success'); scheduleSync(); route();
  };
  $('#j-import', el)?.addEventListener('click', async () => {
    let u = (list.at(-1)?.urutan || list.length);
    await db.putMany('jenis', extra.map((nama) => ({ id: uid(), kategori: c.id, nama, urutan: ++u, updatedAt: now(), dirty: true })));
    toast(`${extra.length} jenis kegiatan ditambahkan`, 'success'); scheduleSync(); route();
  });
  $('#j-list', el).addEventListener('click', async (e) => {
    const b = e.target.closest('[data-act]'); if (!b) return;
    const j = list.find((x) => x.id === b.closest('[data-id]').dataset.id);
    const n = usage(j.nama);
    if (b.dataset.act === 'up') {
      const i = list.indexOf(j); const prev = list[i - 1];
      list.splice(i - 1, 2, j, prev);
      await db.putMany('jenis', list.map((x, k) => ({ ...x, urutan: k + 1, updatedAt: x.urutan === k + 1 ? x.updatedAt : now(), dirty: x.dirty || x.urutan !== k + 1 })));
      scheduleSync(); route();
    } else if (b.dataset.act === 'edit') {
      const res = await modal({
        title: 'Ganti nama jenis kegiatan',
        body: `<form class="fields" onsubmit="return false"><label class="field field-full"><span>Nama baru</span><input class="input" name="nama" value="${esc(j.nama)}"></label>
          ${n ? `<label class="check field-full"><input type="checkbox" name="semua" checked><span>Ubah juga di <b>${n} laporan</b> yang sudah ada</span></label>` : ''}</form>`,
        actions: [{ label: 'Batal', value: null }, { label: 'Simpan', value: (w) => { const f = $('form', w); const v = f.nama.value.trim(); if (!v) return false; return { nama: v, semua: f.semua?.checked }; } }],
        onOpen: (w) => setTimeout(() => $('[name=nama]', w).select(), 50),
      });
      if (!res || res.nama === j.nama) return;
      await db.put('jenis', { ...j, nama: res.nama, updatedAt: now(), dirty: true });
      if (res.semua) {
        const t = now();
        const changed = reports.filter((r) => r.kategori === c.id && norm(r.jenisKegiatan) === norm(j.nama)).map((r) => ({ ...r, jenisKegiatan: res.nama, updatedAt: t, dirty: true }));
        await db.putMany('reports', changed);
        toast(`Nama diganti, ${changed.length} laporan ikut diperbarui`, 'success');
      } else toast('Nama jenis kegiatan diganti', 'success');
      scheduleSync(); route();
    } else if (b.dataset.act === 'del') {
      if (!(await confirmDialog('Hapus jenis kegiatan?', `<b>${esc(j.nama)}</b> akan dihapus dari daftar pilihan.${n ? ` ${n} laporan yang sudah memakainya <b>tidak berubah</b>.` : ''}`, 'Hapus', true))) return;
      await markDeleted('jenis', j.id); await db.del('jenis', j.id);
      toast('Jenis kegiatan dihapus', 'success'); scheduleSync(); route();
    }
  });
}

/* ---------------- Link pengaturan otomatis ---------------- */
async function viewSetup(el) {
  const cfg = parseSetup(qs().get('c') || '');
  history.replaceState(null, '', '#/dashboard');
  if (!cfg) { toast('Link pengaturan tidak valid. Minta link baru ke admin.', 'error', 6000); return route(); }
  await saveSettings(cfg);
  toast('Aplikasi tersambung ke server marketing', 'success');
  if (!session) return showLogin();
  route();
}

/* ---------------- Pengaturan ---------------- */
async function viewSettings(el) {
  const est = await navigator.storage?.estimate?.();
  const persisted = await navigator.storage?.persisted?.();
  const counts = { r: (await db.all('reports')).length, f: (await db.all('files')).length, m: (await db.all('mahasiswa')).length };
  const configured = server.isConfigured(settings);
  const folderLink = await db.meta('rootFolderLink');
  const isIos = /iphone|ipad|ipod/i.test(navigator.userAgent);
  const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
  const lastSync = await db.meta('lastDataSync');
  const sheetLink = await db.meta('spreadsheetLink');
  const nPend = await pendingData();

  el.innerHTML = `
    <div class="settings">
    <section class="card">
      <h3 class="card-title">${icon('google')}Koneksi Google Drive marketing</h3>
      <p class="muted small">Petugas <b>tidak perlu login Google</b>. Foto & data dikirim ke Google Drive akun marketing melalui server kecil (Google Apps Script) yang dipasang sekali oleh admin.</p>
      <form id="s-server" class="fields mt" onsubmit="return false">
        <label class="field field-full"><span>URL server (Web app Apps Script)</span><input class="input mono" name="serverUrl" placeholder="https://script.google.com/macros/s/…/exec" value="${esc(settings.serverUrl)}"></label>
        <div class="field"><button type="button" class="btn btn-primary" id="s-test">${icon('check')}Simpan & tes koneksi</button></div>
      </form>
      <div class="drive-status mt" id="s-status">
        <span class="sync-dot" data-state="${!navigator.onLine ? 'off' : nPend ? 'warn' : lastSync && configured ? 'ok' : 'idle'}"></span>
        <div class="grow"><b>${!configured ? 'Belum diatur' : nPend ? `${nPend} perubahan belum terkirim` : lastSync ? 'Terhubung & data sudah sinkron' : 'Belum pernah sinkron'}</b>
          <small class="muted">${lastSync ? 'Terakhir sinkron ' + new Date(lastSync).toLocaleString('id-ID') : 'Klik “Simpan & tes koneksi”'}</small></div>
      </div>
      <div class="row gap wrap mt">
        <button class="btn btn-ghost" data-sync>${icon('refresh')}Sinkron sekarang <span class="badge sync-count" hidden></span></button>
        ${folderLink ? `<a class="btn btn-ghost" href="${esc(folderLink)}" target="_blank" rel="noopener">${icon('folder')}Folder Drive</a>` : ''}
        ${sheetLink ? `<a class="btn btn-ghost" href="${esc(sheetLink)}" target="_blank" rel="noopener">${icon('file')}Spreadsheet data</a>` : ''}
        ${configured ? `<button class="btn btn-ghost" id="s-share">${icon('link')}Link pengaturan untuk petugas</button>` : ''}
      </div>
      <p class="muted small mt">Data laporan tersimpan di spreadsheet <b>“${SPREADSHEET_NAME}”</b> dan foto di folder per laporan. Laporan dari semua HP/laptop otomatis tergabung.</p>
    </section>

    <section class="card">
      <div class="card-head"><h3 class="card-title" style="margin:0">${icon('users')}Akun pengguna</h3><button class="btn btn-primary btn-sm" id="u-add">${icon('plus')}Tambah akun</button></div>
      <p class="muted small">Hanya <b>admin</b> yang bisa membuka menu Pengaturan & mengelola jenis kegiatan. <b>Petugas</b> bisa input laporan, melihat riwayat, rekap, dan export.</p>
      <div class="list mt" id="u-list"><p class="muted small">Memuat daftar akun…</p></div>
    </section>

    <section class="card">
      <h3 class="card-title">${icon('list')}Kategori & jenis kegiatan</h3>
      <p class="muted small">Tambah atau ganti nama kategori kunjungan (Sekolah, Dinas, dll.) dan pilihan jenis kegiatannya. Perubahan ikut ke semua perangkat.</p>
      <div class="row gap mt"><a class="btn btn-ghost" href="#/kategori">${icon('folder')}Kelola kategori kunjungan</a><a class="btn btn-ghost" href="#/jenis">${icon('edit')}Kelola jenis kegiatan</a></div>
    </section>

    <section class="card">
      <h3 class="card-title">${icon('upload')}Upload dokumentasi</h3>
      <form id="s-upload" class="fields">
        <label class="switch field-full"><input type="checkbox" name="autoSync" ${settings.autoSync ? 'checked' : ''}><span></span><div>Sinkron otomatis saat online<small class="muted">Foto & data dikirim otomatis begitu ada internet, dan data dari perangkat lain diambil setiap beberapa menit.</small></div></label>
        <label class="switch field-full"><input type="checkbox" name="compressImages" ${settings.compressImages ? 'checked' : ''}><span></span><div>Kompres foto sebelum upload<small class="muted">Hemat kuota & penyimpanan (maks. sisi panjang di bawah).</small></div></label>
        <label class="field"><span>Ukuran maksimal foto (px)</span><select class="input" name="maxImageSize">${[1280, 1600, 2048, 3000].map((v) => `<option ${+settings.maxImageSize === v ? 'selected' : ''}>${v}</option>`).join('')}</select></label>
        <label class="switch field-full"><input type="checkbox" name="deleteLocalAfterUpload" ${settings.deleteLocalAfterUpload ? 'checked' : ''}><span></span><div>Hapus file asli di perangkat setelah terunggah<small class="muted">Thumbnail tetap disimpan. Menghemat memori HP.</small></div></label>
      </form>
    </section>

    <section class="card">
      <h3 class="card-title">${icon('user')}Profil & tampilan</h3>
      <form id="s-profile" class="fields">
        <label class="field"><span>Nama instansi (kop laporan cetak)</span><input class="input" name="instansi" value="${esc(settings.instansi)}"></label>
        <label class="field"><span>Tema</span><select class="input" name="theme">
          <option value="auto" ${settings.theme === 'auto' ? 'selected' : ''}>Ikuti sistem</option>
          <option value="light" ${settings.theme === 'light' ? 'selected' : ''}>Terang</option>
          <option value="dark" ${settings.theme === 'dark' ? 'selected' : ''}>Gelap</option></select></label>
      </form>
    </section>

    <section class="card">
      <h3 class="card-title">${icon('database')}Data & cadangan</h3>
      <p class="muted small">Data tersimpan di browser perangkat ini: ${counts.r} laporan, ${counts.f} file${est ? ` · memakai ${fmtSize(est.usage || 0)} dari ${fmtSize(est.quota || 0)}` : ''}${persisted ? ' · penyimpanan permanen aktif' : ''}.
      Data juga tersimpan di Google Spreadsheet saat sinkron. Untuk dibuka di Excel, pakai <b>Unduh semua laporan (Excel)</b>. File .json hanya untuk dipulihkan lagi ke aplikasi ini.</p>
      <div class="row gap wrap">
        <button class="btn btn-primary" id="d-excel">${icon('download')}Unduh semua laporan (Excel)</button>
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
      updateSyncBadge();
    });
  };
  bindAutoSave('#s-upload', { maxImageSize: Number }); bindAutoSave('#s-profile');

  $('#s-test', el).onclick = async () => {
    const f = $('#s-server', el);
    const url = f.serverUrl.value.trim();
    if (!/^https:\/\/script\.google(usercontent)?\.com\//.test(url)) return invalid(f.serverUrl, 'URL server harus diawali https://script.google.com/…');
    await saveSettings({ serverUrl: url });
    const btn = $('#s-test', el); btn.disabled = true; btn.textContent = 'Menghubungkan…';
    try {
      await server.call(settings, 'ping');
      await server.call(settings, 'me');
      toast('Server terhubung', 'success');
      await runSync({ interactive: true });
      route();
    } catch (e) { toast(e.message, 'error', 7000); btn.disabled = false; btn.textContent = 'Simpan & tes koneksi'; }
  };
  $('#s-share', el)?.addEventListener('click', async () => {
    const link = makeSetupLink(settings);
    await modal({
      title: 'Link pengaturan untuk petugas',
      body: `<p class="small">Kirim link ini ke petugas (mis. lewat WhatsApp). Saat dibuka di HP mereka, aplikasi langsung tersambung ke server; petugas tinggal login dengan username & password yang Anda buat.</p>
        <input class="input mono mt" readonly value="${esc(link)}" onclick="this.select()">
`,
      actions: [
        { label: 'Kirim via WhatsApp', value: () => { window.open('https://wa.me/?text=' + encodeURIComponent('Buka link ini untuk memasang aplikasi Lapor Marketing: ' + link), '_blank', 'noopener'); return null; }, cls: 'btn-ghost' },
        { label: 'Salin link', value: () => { navigator.clipboard?.writeText(link).then(() => toast('Link disalin', 'success')); return null; } },
      ],
    });
  });
  loadUsersList(el);
  $('#u-add', el).onclick = () => editUser(null, el);
  $('#d-import', el).onclick = importExcelFlow;
  $('#d-excel', el).onclick = async () => {
    const [reports, files] = await Promise.all([db.all('reports'), db.all('files')]);
    if (!reports.length) return toast('Belum ada laporan', 'error');
    exportWorkbook({ reports, files, mahasiswa: [], periodLabel: '(Semua Data)', filename: `Laporan Kegiatan Marketing - Semua Data ${today()}.xlsx` });
    toast('File Excel diunduh', 'success');
  };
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
  return { app: 'laporan-marketing', version: 2, exportedAt: new Date().toISOString(), reports: await db.all('reports'), files, mahasiswa: await db.all('mahasiswa'), jenis: await db.all('jenis') };
}
async function restoreData(data, skipConfirm) {
  if (data?.app !== 'laporan-marketing') throw new Error('bukan file cadangan aplikasi ini');
  if (!skipConfirm && !(await confirmDialog('Pulihkan data?', `${data.reports.length} laporan & ${data.mahasiswa.length} data mahasiswa akan digabung ke data yang ada (data dengan ID sama ditimpa).`, 'Pulihkan'))) return;
  await db.putMany('reports', data.reports.map((r) => ({ ...r, dirty: true })));
  await db.putMany('mahasiswa', (data.mahasiswa || []).map((m) => ({ ...m, dirty: true })));
  await db.putMany('jenis', (data.jenis || []).map((m) => ({ ...m, dirty: true })));
  // File yang belum terunggah saat dicadangkan tidak punya isi → tandai gagal agar jelas
  await db.putMany('files', (data.files || []).map((f) => (f.status === 'uploaded' ? f : { ...f, status: 'error', error: 'File asli tidak ada di cadangan' })));
  toast('Data dipulihkan', 'success'); route(); scheduleSync();
}

/* ---------------- Login & akun ---------------- */
let session = null;
const isAdmin = () => session?.user?.role === 'admin';
const petugasName = () => session?.user?.nama || settings.petugas || '';
const ADMIN_ROUTES = ['pengaturan', 'jenis', 'kategori'];

/* Login offline: simpan sidik password (PBKDF2) di perangkat yang pernah login online */
const b64 = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf)));
async function pwHash(pw, salt) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(pw), 'PBKDF2', false, ['deriveBits']);
  return b64(await crypto.subtle.deriveBits({ name: 'PBKDF2', salt: new TextEncoder().encode(salt), iterations: 150000, hash: 'SHA-256' }, key, 256));
}
async function saveOfflineCred(username, pw, s) {
  try {
    const all = (await db.meta('offlineCreds')) || {};
    const salt = b64(crypto.getRandomValues(new Uint8Array(16)));
    all[username] = { salt, hash: await pwHash(pw, salt), token: s.token, user: s.user, at: Date.now() };
    await db.setMeta('offlineCreds', all);
  } catch (e) { console.warn('offline cred', e); }
}
async function dropOfflineCred(username) {
  const all = (await db.meta('offlineCreds')) || {};
  if (username && all[username]) { delete all[username]; await db.setMeta('offlineCreds', all); }
}
async function offlineLogin(username, pw) {
  const c = ((await db.meta('offlineCreds')) || {})[username];
  if (!c || Date.now() - c.at > 90 * 864e5) return null;
  return (await pwHash(pw, c.salt)) === c.hash ? { token: c.token, user: c.user } : false;
}

async function setSession(s) {
  session = s;
  server.token = s?.token || '';
  await db.setMeta('session', s);
  applyRole();
}
function applyRole() {
  document.body.classList.toggle('role-petugas', !isAdmin());
  $$('.user-name').forEach((e) => { e.textContent = session?.user?.nama || '-'; });
  $$('.user-role').forEach((e) => { e.textContent = session ? (isAdmin() ? 'Admin' : 'Petugas') : ''; });
}

function showLogin(msg = '') {
  let box = $('#login-screen');
  if (!box) { box = document.createElement('div'); box.id = 'login-screen'; document.body.appendChild(box); }
  const needServer = !settings.serverUrl;
  box.innerHTML = `
    <form class="login-card" id="login-form" autocomplete="on">
      <img src="icons/icon-192.png" alt="" width="64" height="64">
      <h1>Lapor Marketing</h1>
      <p class="muted">Masuk untuk melanjutkan</p>
      ${msg ? `<div class="login-msg">${icon('alert')}<span>${esc(msg)}</span></div>` : ''}
      <label class="field"><span>Username</span><input class="input" name="username" autocomplete="username" autocapitalize="none" spellcheck="false" required></label>
      <label class="field"><span>Password</span><input class="input" name="password" type="password" autocomplete="current-password" required></label>
      <label class="field server-field" ${needServer ? '' : 'hidden'}><span>Alamat server (dari admin)</span><input class="input mono" name="serverUrl" placeholder="https://script.google.com/macros/s/…/exec" value="${esc(settings.serverUrl)}"></label>
      <div class="login-err" role="alert" hidden>${icon('alert')}<span></span></div>
      <button class="btn btn-primary btn-block" id="login-btn">Masuk</button>
      ${!navigator.onLine ? '<p class="small muted">Sedang offline. Bisa masuk jika akun ini pernah login di perangkat ini.</p>' : ''}
    </form>`;
  box.hidden = false;
  document.body.classList.add('locked');
  setTimeout(() => $('[name=username]', box).focus(), 50);
  const errBox = $('.login-err', box);
  const fail = (msg, wrongCred) => {
    const btn = $('#login-btn', box); btn.disabled = false; btn.textContent = 'Masuk';
    $('span', errBox).textContent = msg; errBox.hidden = false;
    const card = $('.login-card', box); card.classList.remove('shake'); void card.offsetWidth; card.classList.add('shake');
    if (wrongCred) { $$('[name=username],[name=password]', box).forEach((i) => i.classList.add('is-invalid')); const pw = $('[name=password]', box); pw.value = ''; pw.focus(); }
    navigator.vibrate?.(150);
  };
  $$('input', box).forEach((i) => i.addEventListener('input', () => { errBox.hidden = true; $$('.is-invalid', box).forEach((x) => x.classList.remove('is-invalid')); }));
  $('#login-form', box).onsubmit = async (e) => {
    e.preventDefault();
    const f = e.target; const btn = $('#login-btn', box);
    const url = f.serverUrl.value.trim();
    if (!url) return invalid(f.serverUrl, 'Isi alamat server dari admin');
    if (url !== settings.serverUrl) await saveSettings({ serverUrl: url });
    btn.disabled = true; btn.textContent = 'Memeriksa…';
    const username = f.username.value.trim().toLowerCase(); const pw = f.password.value;
    const done = async (s, offline) => {
      await setSession(s);
      box.hidden = true; box.innerHTML = '';
      document.body.classList.remove('locked');
      toast(offline ? `Masuk offline sebagai ${s.user.nama}. Data dikirim saat online.` : `Selamat datang, ${s.user.nama}`, 'success', offline ? 5000 : 3000);
      await route();
      if (!offline) runSync();
    };
    try {
      const r = await server.call(settings, 'login', { username, password: pw });
      const s = { token: r.token, user: r.user };
      await saveOfflineCred(username, pw, s);
      await done(s, false);
    } catch (err) {
      if (err.code === 'OFFLINE' || err.code === 'NET') {
        const s = await offlineLogin(username, pw);
        if (s) return done(s, true);
        return s === false ? fail('Username atau password salah. Periksa lagi lalu coba ulang.', true)
          : fail(err.code === 'NET' ? 'Tidak bisa menghubungi server. Periksa internet lalu coba lagi.' : 'Sedang offline. Akun ini belum pernah login di perangkat ini, jadi login pertama butuh internet.');
      }
      if (err.code === 'AUTH') { await dropOfflineCred(username); return fail(/salah/i.test(err.message) ? 'Username atau password salah. Periksa lagi lalu coba ulang.' : err.message, true); }
      fail(err.message);
    }
  };
}

async function logout() {
  const n = (await pendingCount()) + (await pendingData());
  if (!(await confirmDialog('Keluar dari akun?', n ? `Masih ada <b>${n} perubahan</b> yang belum terkirim. Perubahan tetap tersimpan di perangkat ini dan terkirim setelah login lagi.` : 'Anda perlu login lagi dengan username & password untuk memakai aplikasi.', 'Keluar', !!n))) return;
  await setSession(null);
  showLogin();
}

async function changePasswordFlow() {
  const res = await modal({
    title: 'Ganti password',
    body: `<form class="fields" onsubmit="return false">
      <label class="field field-full"><span>Password lama</span><input class="input" type="password" name="old" autocomplete="current-password"></label>
      <label class="field field-full"><span>Password baru (min. 6 karakter)</span><input class="input" type="password" name="neu" autocomplete="new-password"></label></form>`,
    actions: [{ label: 'Batal', value: null }, { label: 'Simpan', value: (w) => { const f = $('form', w); if (f.neu.value.length < 6) { toast('Password baru minimal 6 karakter', 'error'); return false; } return { oldPassword: f.old.value, newPassword: f.neu.value }; } }],
  });
  if (!res) return;
  try { await server.call(settings, 'changePassword', res); await saveOfflineCred(session.user.username, res.newPassword, session); toast('Password diganti', 'success'); } catch (e) { toast(e.message, 'error', 6000); }
}

let usersCache = [];
async function loadUsersList(el) {
  const box = $('#u-list', el);
  if (!box) return;
  if (!navigator.onLine) { box.innerHTML = '<p class="muted small">Daftar akun hanya bisa dilihat saat online.</p>'; return; }
  try {
    usersCache = (await server.call(settings, 'users')).users;
    renderUsers(el);
  } catch (e) { box.innerHTML = `<p class="small danger-text">${esc(e.message)}</p>`; }
}
function renderUsers(el) {
  const box = $('#u-list', el);
  if (!box) return;
  box.innerHTML = usersCache.map((u) => `<div class="item">
    <span class="item-ic">${icon(u.role === 'admin' ? 'settings' : 'user')}</span>
    <span class="item-main"><span class="item-title">${esc(u.nama)} ${u.username === session?.user?.username ? '<span class="pill pill-muted">Anda</span>' : ''}</span>
      <span class="item-sub">@${esc(u.username)} · ${u.role === 'admin' ? 'Admin' : 'Petugas'}${u.aktif ? '' : ' · <b class="danger-text">nonaktif</b>'}</span></span>
    <button class="btn btn-ghost btn-sm" data-user="${esc(u.username)}">${icon('edit')}Ubah</button></div>`).join('');
  $$('[data-user]', box).forEach((b) => { b.onclick = () => editUser(usersCache.find((u) => u.username === b.dataset.user), el); });
}
async function editUser(u, el) {
  const isNew = !u;
  const me = u && u.username === session?.user?.username;
  const actions = [{ label: 'Batal', value: null }];
  if (u && !me) actions.unshift({ label: 'Hapus', value: 'delete', cls: 'btn-ghost btn-danger-text' });
  actions.push({ label: 'Simpan', value: (w) => {
    const f = $('form', w);
    const x = { username: f.username.value.trim().toLowerCase(), nama: f.nama.value.trim(), role: f.role.value, aktif: f.aktif.checked, password: f.password.value };
    if (!/^[a-z0-9._-]{3,30}$/.test(x.username)) { toast('Username 3-30 huruf kecil/angka tanpa spasi', 'error'); return false; }
    if (!x.nama) { toast('Nama wajib diisi', 'error'); return false; }
    if ((isNew || x.password) && x.password.length < 6) { toast('Password minimal 6 karakter', 'error'); return false; }
    if (!x.password) delete x.password;
    return x;
  } });
  const res = await modal({
    title: isNew ? 'Tambah akun' : `Ubah akun @${u.username}`,
    body: `<form class="fields" onsubmit="return false" autocomplete="off">
      <label class="field"><span>Username</span><input class="input" name="username" autocapitalize="none" value="${esc(u?.username || '')}" ${isNew ? '' : 'readonly'} placeholder="mis. budi"></label>
      <label class="field"><span>Nama lengkap</span><input class="input" name="nama" value="${esc(u?.nama || '')}"></label>
      <label class="field"><span>Peran</span><select class="input" name="role" ${me ? 'disabled' : ''}>
        <option value="petugas" ${u?.role !== 'admin' ? 'selected' : ''}>Petugas</option><option value="admin" ${u?.role === 'admin' ? 'selected' : ''}>Admin</option></select></label>
      <label class="field"><span>${isNew ? 'Password' : 'Password baru (kosongkan jika tetap)'}</span><input class="input" name="password" type="text" autocomplete="new-password"></label>
      <label class="switch field-full"><input type="checkbox" name="aktif" ${u?.aktif === false ? '' : 'checked'} ${me ? 'disabled' : ''}><span></span><div>Akun aktif<small class="muted">Akun nonaktif tidak bisa login & mengirim data.</small></div></label></form>`,
    actions,
  });
  if (!res) return;
  try {
    if (res === 'delete') {
      if (!(await confirmDialog('Hapus akun?', `Akun <b>@${esc(u.username)}</b> akan dihapus. Laporan yang pernah dibuat tidak ikut terhapus.`, 'Hapus', true))) return;
      usersCache = (await server.call(settings, 'deleteUser', { username: u.username })).users;
    } else {
      if (me) { res.role = 'admin'; res.aktif = true; }
      usersCache = (await server.call(settings, 'saveUser', { user: res, isNew })).users;
      toast(isNew ? `Akun @${res.username} dibuat` : 'Akun diperbarui', 'success');
      if (me) await setSession({ ...session, user: { ...session.user, nama: res.nama } });
    }
    renderUsers(el);
  } catch (e) { toast(e.message, 'error', 6000); }
}

/* ---------------- Start ---------------- */
async function init() {
  await loadSettings();
  await seedKategori();
  await refreshCategories();
  await seedJenis();
  server.onAuthError = async (msg) => { await dropOfflineCred(session?.user?.username); await setSession(null); showLogin(msg); };
  const saved = await db.meta('session');
  if (saved?.token) await setSession(saved); else applyRole();
  $$('[data-logout]').forEach((b) => { b.onclick = (e) => { e.preventDefault(); $('#more-sheet').classList.remove('open'); logout(); }; });
  $$('[data-password]').forEach((b) => { b.onclick = (e) => { e.preventDefault(); $('#more-sheet').classList.remove('open'); changePasswordFlow(); }; });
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
  if (!session && !location.hash.startsWith('#/setup')) showLogin();
  else if (settings.autoSync && navigator.onLine) runSync();
  setInterval(() => { if (settings.autoSync && navigator.onLine && server.isConfigured(settings)) runSync(); }, 3 * 60 * 1000);
  // Saat aplikasi dibuka kembali (pindah dari aplikasi lain), ambil data terbaru
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && navigator.onLine && server.isConfigured(settings)) scheduleSync(); });
}

init();
