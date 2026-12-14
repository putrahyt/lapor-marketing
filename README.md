# Lapor Marketing: Aplikasi Laporan Kegiatan Marketing

Aplikasi web (PWA) untuk mencatat kegiatan marketing ke **Sekolah, Dinas, Perusahaan, Cafe, dan Kegiatan Promosi**. Kolom dan menunya mengikuti file *Laporan Kegiatan Marketing 2026.xlsx*.

- Bisa dibuka di laptop dan HP (responsive), dan bisa dipasang seperti aplikasi ("Install / Tambah ke Layar Utama").
- **Bisa offline.** Laporan dan foto disimpan di perangkat. Setelah online lagi, foto diunggah otomatis ke Google Drive.
- **Petugas tidak perlu login Google.** Foto & data masuk ke Drive akun marketing.
- **Data siswa per sekolah & kelas** (nama, alamat, No WhatsApp) dengan tombol chat WhatsApp (wa.me) dan telepon. Bisa tambah satu-satu, tempel banyak sekaligus dari Excel, impor/unduh Excel. Tersimpan di tab **Data Siswa**.
- **Kategori kunjungan bisa ditambah / diganti nama** oleh admin (Beranda → *Kelola kategori*, atau Pengaturan). Tab spreadsheet & folder Drive ikut diganti otomatis.
- **Login aplikasi (admin & petugas).** Akun dibuat admin di aplikasi. Hanya **admin** yang bisa membuka menu **Pengaturan**, mengelola akun, dan mengubah jenis kegiatan.
- **Dokumentasi masuk ke Google Drive, dipisah per laporan:**
  ```
  Laporan Kegiatan Marketing/
  ├── Sekolah/
  │   └── 2026-01 Januari/
  │       └── 2026-01-12 - SMK SWASTA MULIA PRATAMA - MOU/   ← foto-foto laporan ini
  ├── Dinas/ …
  ├── Perusahaan/ …
  ├── Cafe/ …
  ├── Kegiatan Promosi/ …
  └── Data Aplikasi Lapor Marketing   ← Google Spreadsheet berisi semua data laporan
  ```
  Link folder otomatis tersimpan di laporan dan ikut ke kolom **Dokumentasi** saat export Excel.
- **Data otomatis sinkron antar perangkat** lewat Google Spreadsheet *“Data Aplikasi Lapor Marketing”* di folder utama Drive (satu tab per kategori, kolom seperti Excel). Laporan yang diisi di HP langsung muncul di laptop, dan sebaliknya. Spreadsheet ini juga bisa dibuka atasan sebagai rekap langsung.
- Tidak perlu server atau database. Cukup hosting statis gratis (Vercel atau GitHub Pages).

## Menu

| Menu | Isi |
|---|---|
| Dashboard | Total kegiatan, per kategori, grafik per bulan, jenis kegiatan terbanyak, laporan terbaru, status upload |
| Input Laporan | Pilih kategori → Tanggal, Wilayah, Nama, Alamat, Nama Guru / yang Ditemui, No HP, Jenis Kegiatan, Jumlah Mahasiswa (khusus Sekolah), Petugas, Lokasi GPS, Keterangan, foto/file dokumentasi |
| Riwayat Laporan | Cari & filter (kategori, tahun, bulan, status upload), detail, edit, hapus, telepon/WhatsApp kontak |
| Rekap & Export | Rekap per kategori × bulan, rincian jenis kegiatan, **Export Excel** (format kolom seperti file asli), **Cetak / PDF** dengan kop & tanda tangan, **Impor Excel** |
| Data Mahasiswa | Asal sekolah, daerah, provinsi, jumlah mahasiswa per tahun (sheet "MHS 2025") |
| Pengaturan | Google Drive, struktur folder, kompres foto, profil petugas, tema gelap, cadangan data |

Data lama bisa langsung dimasukkan lewat **Rekap & Export → Impor Excel** dengan memilih file `Laporan Kegiatan Marketing 2026.xlsx`.

---

## 1. Pasang "server" di akun Google marketing (sekali saja, ±5 menit)

Petugas **tidak perlu login Google**. Semua foto & data dikirim ke Drive akun marketing lewat Google Apps Script.

1. Login ke akun Google **marketing**, buka https://script.google.com → **Proyek baru / New project**.
2. Hapus isi editor, lalu salin-tempel seluruh isi file [`google-apps-script/Code.gs`](google-apps-script/Code.gs).
3. Di bagian atas, ganti `GANTI-PASSWORD-INI` dengan password awal untuk akun **admin** (minimal 6 karakter). Klik ikon **Simpan** 💾.
4. Klik **Terapkan / Deploy → Deployment baru / New deployment** → ikon roda ⚙ → **Aplikasi web / Web app**.
   - *Jalankan sebagai / Execute as*: **Saya (akun marketing)**
   - *Yang memiliki akses / Who has access*: **Siapa saja / Anyone**
   - Klik **Terapkan / Deploy** → **Izinkan akses / Authorize access** → pilih akun → **Lanjutan / Advanced** → **Buka … (tidak aman)** → **Izinkan / Allow**.
5. Salin **URL aplikasi web** (berakhiran `/exec`).
6. Buka aplikasi. Di layar login isi **Alamat server** (URL tadi), username **admin**, dan password dari langkah 3 → **Masuk**.
   Folder **Laporan Kegiatan Marketing** dan spreadsheet **Data Aplikasi Lapor Marketing** (dengan tab **Pengguna**) otomatis dibuat di Drive marketing.
7. Buka **Pengaturan → Akun pengguna → Tambah akun** untuk setiap petugas (username + password). Ganti juga password admin lewat ikon gembok 🔒.
8. Klik **Link pengaturan untuk petugas** dan kirim link itu ke petugas lewat WhatsApp, bersama username & password masing-masing. Petugas membuka link, lalu login.

> Lupa password admin? Di editor Apps Script pilih fungsi `resetPasswordAdmin` → **Jalankan / Run**. Password akun `admin` kembali ke `PASSWORD_ADMIN_AWAL`.
> **Login offline:** perangkat yang pernah login online bisa login lagi tanpa internet (berlaku 90 hari). Login pertama di perangkat baru tetap butuh internet.
> **Tombol Keluar:** di laptop ada di pojok kiri bawah (ikon panah di samping nama), di HP ada di menu **Lainnya**.
> Akun petugas yang dinonaktifkan atau dihapus langsung tidak bisa login/mengirim data.

> Jika suatu saat kode `Code.gs` diperbarui: tempel kode baru → **Deploy → Kelola deployment / Manage deployments** → ✏️ → Versi: **Versi baru** → Deploy. URL tetap sama.

## 2. Online di Vercel (disarankan)

**Cara cepat tanpa Git:**
1. Daftar/login di https://vercel.com.
2. Install Vercel CLI di komputer: `npm i -g vercel`
3. Di folder aplikasi ini jalankan: `vercel` lalu `vercel --prod`.
4. Selesai, alamat `https://….vercel.app` siap dipakai.

**Lewat GitHub:** upload folder ini ke repository GitHub → di Vercel pilih **Add New → Project → Import** repository tersebut → Framework: *Other*, tanpa build command → **Deploy**.

## 3. Alternatif: GitHub Pages

1. Buat repository di GitHub (mis. `lapor-marketing`) dan upload semua isi folder ini (termasuk file `.nojekyll`).
2. **Settings → Pages → Source: Deploy from a branch → main / (root)** → Save.
3. Aplikasi tersedia di `https://namaakun.github.io/lapor-marketing/`.

## 4. Coba di komputer sendiri

```bash
cd aplikasi-laporan-marketing
python -m http.server 8080      # atau: npx serve -l 8080
```
Buka http://localhost:8080. Jangan membuka `index.html` dengan klik dua kali (`file://`), karena mode offline tidak berjalan.

## 5. Pasang di HP

- **Android (Chrome):** buka alamat aplikasi → menu ⋮ → **Instal aplikasi / Tambahkan ke layar utama**.
- **iPhone (Safari):** tombol Bagikan → **Tambah ke Layar Utama**.

Setelah dibuka sekali saat online, aplikasi tetap bisa dibuka dan dipakai input laporan tanpa internet.

---

## Sinkron data antar perangkat

- Setiap kali online, aplikasi otomatis: (1) mengunggah foto ke folder laporan, (2) mengirim laporan baru/yang diubah/dihapus ke spreadsheet, (3) mengambil data terbaru dari perangkat lain. Ini juga terjadi saat aplikasi dibuka kembali dan setiap 3 menit.
- Saat offline, laporan tetap bisa diisi. Badge merah di ikon awan menunjukkan jumlah perubahan yang belum terkirim.
- Isi spreadsheet boleh diedit langsung (misalnya memperbaiki salah ketik atau menambah baris). Perubahan itu ikut masuk ke aplikasi pada sinkron berikutnya. Jangan mengubah atau menghapus kolom **ID**.

## Jenis kegiatan

Menu **Pengaturan → Kelola jenis kegiatan** (atau link *Kelola daftar* di form input): tambah, ganti nama (bisa sekaligus mengganti di laporan lama), ubah urutan, atau hapus. Daftar ini juga ada di tab **Jenis Kegiatan** pada spreadsheet dan ikut tersinkron ke semua perangkat. Jenis baru yang diketik langsung di form otomatis masuk ke daftar.

## Penting diketahui

- Data juga tersimpan di perangkat agar bisa dipakai offline. Menghapus data browser hanya menghapus salinan di perangkat itu. Data akan diambil lagi dari spreadsheet pada sinkron berikutnya, kecuali perubahan yang belum sempat terkirim.
- Foto dikompres otomatis (default sisi terpanjang 1600 px) agar hemat kuota. Bisa diubah atau dimatikan di Pengaturan.
- Jika mengubah file aplikasi lalu deploy ulang, naikkan versi `CACHE` di `sw.js` agar HP mengambil versi baru.

## Struktur file

```
index.html              tampilan utama & menu
css/app.css             desain (terang/gelap, responsive, cetak)
js/config.js            kategori & kolom (ubah di sini jika format laporan berubah)
js/app.js               halaman: dashboard, input, riwayat, rekap, mahasiswa, pengaturan
js/db.js                penyimpanan offline (IndexedDB)
js/server.js            koneksi ke server Apps Script
google-apps-script/Code.gs   kode server (dipasang di akun Google marketing)
js/sync.js              antrean upload foto saat online
js/datasync.js          sinkron data laporan & jenis kegiatan ke Google Spreadsheet
js/excel.js             impor/export Excel
sw.js, manifest.webmanifest   mode offline & instalasi (PWA)
vendor/xlsx.full.min.js       pustaka SheetJS untuk Excel
```
