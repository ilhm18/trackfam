# TrackFam — Aplikasi Pelacak Lokasi Keluarga Real-Time Berbasis Izin

**TrackFam** adalah aplikasi web pelacakan lokasi keluarga berbasis izin (*consent-first family locator*) yang terintegrasi dengan **Google Maps Platform**, indikator baterai perangkat real-time, zona aman (*Geofence*), serta fitur undangan tautan keluarga 1-klik.

---

## Cara Deploy ke GitHub (GitHub Pages)

Proyek ini sudah dilengkapi dengan konfigurasi **GitHub Actions** (`.github/workflows/deploy.yml`) dan **Mode Fallback Statis Otomatis** sehingga bisa langsung di-deploy ke **GitHub Pages** secara gratis.

### Langkah 1: Push Kode ke Repository GitHub
1. Di Google AI Studio, klik ikon **Export / Save to GitHub** (atau unduh ZIP proyek lalu unggah ke repository GitHub baru Anda).
2. Pastikan branch utama Anda bernama `main` atau `master`.

### Langkah 2: Tambahkan Google Maps API Key di GitHub Secrets
Agar peta Google Maps berfungsi penuh di domain `github.io` Anda:
1. Buka repository GitHub Anda, lalu masuk ke menu **Settings** → **Secrets and variables** → **Actions**.
2. Klik tombol **New repository secret**.
3. Isi:
   - **Name**: `VITE_GOOGLE_MAPS_API_KEY`
   - **Secret**: Masukkan Google Maps API Key Anda dari [Google Cloud Console](https://console.cloud.google.com/google/maps-apis/credentials).
4. Klik **Add secret**.

### Langkah 3: Aktifkan GitHub Pages
1. Di repository GitHub Anda, buka menu **Settings** → **Pages**.
2. Pada bagian **Build and deployment** → **Source**, ubah pilihan menjadi **GitHub Actions**.
3. Buka tab **Actions** di repository Anda, pilih workflow **Deploy TrackFam to GitHub Pages**, lalu klik **Run workflow** (atau lakukan push commit baru).
4. Setelah selesai (sekitar 1 menit), aplikasi **TrackFam** Anda akan aktif di `https://<username-github-anda>.github.io/<nama-repo>/`.

---

## Cara Deploy Full-Stack (Dengan Server WebSocket Real-Time)

Jika Anda ingin menjalankan server backend Node.js + WebSocket (`server.ts`) agar semua HP keluarga tersinkronisasi lintas jaringan secara *real-time* melalui server:
- Anda dapat menghubungkan repository GitHub Anda ke layanan seperti **Render**, **Railway**, **Fly.io**, atau **Google Cloud Run**.
- Gunakan perintah berikut:
  - **Build Command**: `npm install && npm run build`
  - **Start Command**: `npx tsx server.ts`
  - **Environment Variable**: `VITE_GOOGLE_MAPS_API_KEY=<API_KEY_ANDA>`
