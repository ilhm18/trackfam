-- ============================================================================
-- TrackFam — Supabase Database Schema & Realtime Configuration
-- Jalankan script SQL ini di Supabase Dashboard -> SQL Editor -> New Query
-- ============================================================================

-- 1. Tabel utama lingkaran keluarga (menyimpan zona aman geofence, permintaan izin & notifikasi)
create table if not exists public.trackfam_circles (
  circle_code text primary key,
  circle_name text not null default 'Keluarga TrackFam',
  state_json jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

-- 2. Tabel posisi GPS & baterai real-time setiap anggota keluarga (1 baris per user/perangkat)
create table if not exists public.trackfam_members (
  member_id text primary key,
  circle_code text not null,
  name text not null,
  role_label text not null default 'Anggota Keluarga',
  avatar_color text not null default '#0284c7',
  consent_status text not null default 'granted',
  share_duration text not null default 'always',
  lat double precision,
  lng double precision,
  accuracy_meters double precision default 12,
  speed_kmh double precision default 0,
  heading double precision,
  battery_level integer default 92,
  is_charging boolean default false,
  is_online boolean default true,
  last_seen_at bigint not null default (extract(epoch from now()) * 1000)::bigint,
  updated_at timestamptz not null default now()
);

create index if not exists idx_trackfam_members_circle_code
  on public.trackfam_members(circle_code);

-- Pastikan Realtime mengirim seluruh kolom saat UPDATE / DELETE
alter table public.trackfam_circles replica identity full;
alter table public.trackfam_members replica identity full;

-- 3. Aktifkan Row Level Security (RLS) agar semua anggota di Kode Keluarga yang sama bisa saling baca & update lokasi
alter table public.trackfam_circles enable row level security;
alter table public.trackfam_members enable row level security;

drop policy if exists "Allow public read trackfam_circles" on public.trackfam_circles;
create policy "Allow public read trackfam_circles"
  on public.trackfam_circles for select
  using (true);

drop policy if exists "Allow public insert trackfam_circles" on public.trackfam_circles;
create policy "Allow public insert trackfam_circles"
  on public.trackfam_circles for insert
  with check (true);

drop policy if exists "Allow public update trackfam_circles" on public.trackfam_circles;
create policy "Allow public update trackfam_circles"
  on public.trackfam_circles for update
  using (true);

drop policy if exists "Allow public read trackfam_members" on public.trackfam_members;
create policy "Allow public read trackfam_members"
  on public.trackfam_members for select
  using (true);

drop policy if exists "Allow public insert trackfam_members" on public.trackfam_members;
create policy "Allow public insert trackfam_members"
  on public.trackfam_members for insert
  with check (true);

drop policy if exists "Allow public update trackfam_members" on public.trackfam_members;
create policy "Allow public update trackfam_members"
  on public.trackfam_members for update
  using (true);

drop policy if exists "Allow public delete trackfam_members" on public.trackfam_members;
create policy "Allow public delete trackfam_members"
  on public.trackfam_members for delete
  using (true);

-- 4. Aktifkan Supabase Realtime (Postgres Changes) untuk kedua tabel
do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and tablename = 'trackfam_circles'
  ) then
    alter publication supabase_realtime add table public.trackfam_circles;
  end if;

  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and tablename = 'trackfam_members'
  ) then
    alter publication supabase_realtime add table public.trackfam_members;
  end if;
end $$;
