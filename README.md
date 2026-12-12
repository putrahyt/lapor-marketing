# Lapor Marketing: Aplikasi Laporan Kegiatan Marketing

Aplikasi web (PWA) untuk mencatat kegiatan marketing ke **Sekolah, Dinas, Perusahaan, Cafe, dan Kegiatan Promosi**, ditambah **Data Mahasiswa Baru**. Kolom dan menunya mengikuti file *Laporan Kegiatan Marketing 2026.xlsx*.

- Bisa dibuka di laptop dan HP (responsive), dan bisa dipasang seperti aplikasi ("Install / Tambah ke Layar Utama").
- **Bisa offline.** Laporan dan foto disimpan di perangkat. Setelah online lagi, foto diunggah otomatis ke Google Drive.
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

## 1. Buat Google Client ID (sekali saja, ±10 menit)

Client ID diperlukan agar aplikasi boleh mengunggah ke Google Drive milik Anda.

1. Buka https://console.cloud.google.com/ dan login dengan akun Google kantor/marketing.
2. Buat project baru, misalnya `Lapor Marketing`.
3. Menu **APIs & Services → Library** → aktifkan (**Enable**) dua API: **Google Drive API** dan **Google Sheets API**.
4. Menu **Google Auth Platform** (atau *OAuth consent screen*):
   - App name: `Lapor Marketing`, isi email support.
   - Audience / User type: **External** (atau **Internal** jika memakai Google Workspace kampus).
   - Data Access / Scopes: tambahkan `.../auth/drive.file`. Scope ini hanya bisa mengakses file yang dibuat oleh aplikasi ini, tidak bisa membaca file Drive lainnya. Jika memakai **Mode tim** (lihat di bawah), tambahkan juga `.../auth/drive`.
   - Jika External dan status **Testing**: tambahkan email semua petugas marketing di **Test users**. (Atau klik **Publish app**. Untuk scope `drive.file` biasanya tidak perlu verifikasi Google.)
5. Menu **Clients** (atau *Credentials*) → **Create client** → **Web application**.
   - **Authorized JavaScript origins**: isi alamat aplikasi tanpa garis miring di akhir, misalnya:
     - `https://lapor-marketing.vercel.app` (Vercel)
     - `https://namaakun.github.io` (GitHub Pages)
     - `http://localhost:8080` (untuk uji coba di komputer)
   - *Redirect URI* tidak perlu diisi.
6. Salin **Client ID** (berakhiran `.apps.googleusercontent.com`).
7. Buka aplikasi → **Pengaturan** → tempel di **Google OAuth Client ID** → klik **Hubungkan Google**.

> Alamat origin yang harus didaftarkan juga tampil di halaman Pengaturan aplikasi.

**Agar atasan bisa mengecek file:** buka Google Drive, klik kanan folder **Laporan Kegiatan Marketing** → *Bagikan* → masukkan email atasan. Semua subfolder laporan ikut terbagi. Ada juga opsi di Pengaturan agar setiap folder laporan bisa dibuka siapa saja yang punya link.

## 2. Online di Vercel (disarankan)

**Cara cepat tanpa Git:**
1. Daftar/login di https://vercel.com.
2. Install Vercel CLI di komputer: `npm i -g vercel`
3. Di folder aplikasi ini jalankan: `vercel` lalu `vercel --prod`.
4. Salin alamat `https://….vercel.app`, lalu daftarkan di *Authorized JavaScript origins* (langkah 1.5).

**Lewat GitHub:** upload folder ini ke repository GitHub → di Vercel pilih **Add New → Project → Import** repository tersebut → Framework: *Other*, tanpa build command → **Deploy**.

## 3. Alternatif: GitHub Pages

1. Buat repository di GitHub (mis. `lapor-marketing`) dan upload semua isi folder ini (termasuk file `.nojekyll`).
2. **Settings → Pages → Source: Deploy from a branch → main / (root)** → Save.
3. Aplikasi tersedia di `https://namaakun.github.io/lapor-marketing/`.
4. Daftarkan origin `https://namaakun.github.io` di Google Cloud (langkah 1.5).

## 4. Coba di komputer sendiri

```bash
cd aplikasi-laporan-marketing
python -m http.server 8080      # atau: npx serve -l 8080
```
Buka http://localhost:8080. Jangan membuka `index.html` dengan klik dua kali (`file://`), karena mode offline dan login Google tidak berjalan.

## 5. Pasang di HP

- **Android (Chrome):** buka alamat aplikasi → menu ⋮ → **Instal aplikasi / Tambahkan ke layar utama**.
- **iPhone (Safari):** tombol Bagikan → **Tambah ke Layar Utama**.

Setelah dibuka sekali saat online, aplikasi tetap bisa dibuka dan dipakai input laporan tanpa internet.

---

## Sinkron data antar perangkat

- Setiap kali online dan sesi Google aktif, aplikasi otomatis: (1) mengunggah foto ke folder laporan, (2) mengirim laporan baru/yang diubah/dihapus ke spreadsheet, (3) mengambil data terbaru dari perangkat lain. Ini juga terjadi saat aplikasi dibuka kembali dan setiap 3 menit.
- Saat offline, laporan tetap bisa diisi. Badge merah di ikon awan menunjukkan jumlah perubahan yang belum terkirim.
- Isi spreadsheet boleh diedit langsung (misalnya memperbaiki salah ketik atau menambah baris). Perubahan itu ikut masuk ke aplikasi pada sinkron berikutnya. Jangan mengubah atau menghapus kolom **ID**.
- Sesi login Google berlaku ±1 jam. Jika habis, ketuk ikon awan / **Sinkron sekarang** untuk login ulang (biasanya cukup satu klik).

### Satu akun atau banyak akun Google?

- **Satu akun bersama (paling mudah):** semua petugas login di aplikasi dengan akun Google marketing yang sama. Biarkan **Mode tim** mati.
- **Akun masing-masing (Mode tim):**
  1. Di Google Cloud, tambahkan scope `.../auth/drive` (langkah 1.4).
  2. Buat satu folder di Google Drive, misalnya *Laporan Kegiatan Marketing*, lalu bagikan ke semua petugas sebagai **Editor**.
  3. Di setiap perangkat buka **Pengaturan**, aktifkan **Mode tim**, tempel link folder tersebut, lalu klik **Hubungkan Google**.
  4. Karena scope `drive` termasuk akses penuh, Google akan menampilkan peringatan "aplikasi belum diverifikasi" (klik *Lanjutkan*) selama app berstatus Testing. Untuk akun Google Workspace kampus dengan audience **Internal**, peringatan ini tidak muncul.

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
js/drive.js             Google Drive (login, buat folder, upload)
js/sync.js              antrean upload foto saat online
js/datasync.js          sinkron data laporan ke Google Spreadsheet
js/excel.js             impor/export Excel
sw.js, manifest.webmanifest   mode offline & instalasi (PWA)
vendor/xlsx.full.min.js       pustaka SheetJS untuk Excel
```
