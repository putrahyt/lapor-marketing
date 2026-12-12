// Struktur kategori & field mengikuti file "Laporan Kegiatan Marketing 2026.xlsx"
export const APP_VERSION = '2.3.0';

// Field umum yang dipakai semua kategori (urutan = urutan kolom di Excel)
// key: nama properti di database, label: judul kolom/field
export const CATEGORIES = [
  {
    id: 'sekolah',
    label: 'Sekolah',
    icon: 'school',
    sheet: 'Sekolah',
    title: 'Rekap Marketing Ke Sekolah',
    nameLabel: 'Nama Sekolah',
    contactLabel: 'Nama Guru',
    extra: [{ key: 'jumlahMahasiswa', label: 'Jumlah Mahasiswa', type: 'number' }],
    jenis: ['SOSIALISASI', 'MOU', 'MOA & IA', 'PENAWARAN KELAS MITRA', 'SOSIALISASI & KELAS MITRA',
      'SOSIALISASI & MENGANTAR SURAT UNDANGAN PERLOMBAAN GEBYAR TGD', 'BAGI BROSUR SEPULANG UJIAN',
      'KEGIATAN PENSI & BAGI BROSUR', 'EVENT PELATIHAN DESAIN GRAFIS', 'EVENT PELATIHAN DESAIN WEB',
      'SEMINAR MOTIVASI & SOSIALISASI', 'PELATIHAN GURU (AI DIGITAL)', 'PROGRAM KELAS MITRA'],
  },
  {
    id: 'dinas',
    label: 'Dinas',
    icon: 'gov',
    sheet: 'Dinas',
    title: 'Rekap Marketing Ke Dinas',
    nameLabel: 'Nama Instansi',
    contactLabel: 'Nama yang Ditemui',
    extra: [],
    jenis: ['SOSIALISASI MITRA', 'AUDIENSI MITRA', 'FOLLOW UP HASIL AUDIENSI', 'KELAS MITRA', 'KOORDINASI KEGIATAN'],
  },
  {
    id: 'perusahaan',
    label: 'Perusahaan',
    icon: 'company',
    sheet: 'Perusahaan',
    title: 'Rekap Marketing Ke Perusahaan',
    nameLabel: 'Nama Perusahaan',
    contactLabel: 'Nama yang Ditemui',
    extra: [],
    jenis: ['SOSIALISASI MITRA', 'PROGRAM KELAS MITRA', 'BAGI BROSUR PERUSAHAAN', 'AUDIENSI MITRA'],
  },
  {
    id: 'cafe',
    label: 'Cafe',
    icon: 'cafe',
    sheet: 'Cafe',
    title: 'Rekap Marketing Ke Cafe',
    nameLabel: 'Nama Café',
    contactLabel: 'Nama yang Ditemui',
    extra: [],
    jenis: ['Promosi dan Isi Hiburan', 'Promosi', 'Bagi Brosur'],
  },
  {
    id: 'promosi',
    label: 'Kegiatan Promosi',
    icon: 'megaphone',
    sheet: 'Kegiatan Marketing',
    title: 'Promosi Kegiatan Marketing',
    nameLabel: 'Nama Instansi / Lokasi',
    contactLabel: 'Nama yang Ditemui',
    extra: [],
    jenis: ['Kegiatan Marketing Promosi', 'Pemasangan Spanduk', 'Bagi Brosur setelah UTBK',
      'Sosialisasi dan pembagian brosur di kelas', 'Program Kelas Mitra dan Bagi Brosur Perusahaan',
      'Sosialisasi Mitra', 'Car Free Day / Car Free Night'],
  },
];

export const catById = (id) => CATEGORIES.find((c) => c.id === id) || CATEGORIES[0];

export const BULAN = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus',
  'September', 'Oktober', 'November', 'Desember'];

// (Opsional) Isi SERVER_URL setelah server Apps Script dipasang, agar petugas tidak perlu memasukkan alamat server saat login.
export const SERVER_URL = 'https://script.google.com/macros/s/AKfycbzY0gAP3qJ2TGe_EvY1JHO9lzG-yr5BxRbC0N4Ks4EbC7OUmF3dAJlUMy_wx0K0qoUe/exec';

export const DEFAULT_SETTINGS = {
  serverUrl: SERVER_URL,
  petugas: '',
  instansi: 'STMIK Triguna Dharma',
  compressImages: true,
  maxImageSize: 1600,
  deleteLocalAfterUpload: true,
  autoSync: true,
  theme: 'auto',
};

// ID jenis kegiatan bawaan dibuat sama dengan di server agar tidak dobel
export const jenisId = (kategori, nama) => 'j-' + kategori + '-' + String(nama).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 50);
