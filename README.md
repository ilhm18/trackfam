# TrackFam — Aplikasi Pelacakan Lokasi Keluarga Real-Time Berbasis Izin

**TrackFam** adalah aplikasi web pelacakan lokasi keluarga secara real-time dengan izin eksplisit (*consent-first*), indikator daya baterai langsung, zona aman (*geofencing*), dan fitur berbagi link undangan keluarga 1-klik yang terintegrasi dengan **Supabase (`@supabase/supabase-js`)** & **Google Maps Platform**.

---

## 1. Integrasi Database & Realtime Supabase (`@supabase/supabase-js`)

Agar seluruh anggota keluarga dapat saling melihat lokasi GPS dan indikator baterai secara real-time lintas perangkat menggunakan **Supabase**:

1. Buka [Supabase Dashboard](https://supabase.com/dashboard) dan pilih project Anda.
2. Masuk ke menu **SQL Editor** → **New Query**, lalu salin & jalankan seluruh isi file **[`supabase_schema.sql`](./supabase_schema.sql)** untuk membuat tabel `public.trackfam_circles` dan `public.trackfam_members` beserta *Row Level Security (RLS)* dan publikasi `supabase_realtime`.
3. Buka menu **Project Settings** → **API** di Supabase, lalu salin:
   - **Project URL** (`https://xxxx.supabase.co`) → masukkan ke variabel **`VITE_SUPABASE_URL`**
   - **anon / public key** → masukkan ke variabel **`VITE_SUPABASE_ANON_KEY`**
4. Tambahkan kedua variabel tersebut (`VITE_SUPABASE_URL` dan `VITE_SUPABASE_ANON_KEY`) pada panel **Secrets / Environment Variables** (atau di GitHub Repository **Settings → Secrets and variables → Actions** jika di-deploy ke GitHub Pages).

> **Catatan**: Bahkan sebelum SQL dijalankan, TrackFam juga otomatis menggunakan **Supabase Realtime Broadcast & Presence** pada channel `trackfam:<KODE_KELUARGA>` sehingga perangkat yang membuka Kode Keluarga yang sama langsung tersinkronisasi secara real-time.

---

## 2. Cara Deploy di GitHub Pages (`https://ilhm18.github.io/trackfam/`)

Repository ini sudah dilengkapi bundle siap pakai di `public/bundle/trackfam.js` & `public/bundle/trackfam.css` serta workflow GitHub Actions otomatis di `.github/workflows/deploy.yml`:

1. Push repository ke GitHub (`ilhm18/trackfam`).
2. Di GitHub repository, buka **Settings → Secrets and variables → Actions → New repository secret**, lalu tambahkan:
   - `VITE_SUPABASE_URL`
   - `VITE_SUPABASE_ANON_KEY`
   - `VITE_GOOGLE_MAPS_API_KEY` (opsional)
3. Buka **Settings → Pages**:
   - Pilih **Source: GitHub Actions** (agar workflow `.github/workflows/deploy.yml` mem-build aplikasi dengan secret Supabase Anda), atau **Deploy from a branch (`main` / `/root`)**.
