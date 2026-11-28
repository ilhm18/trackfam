-- ============================================================================
-- TRACKFAM — SUPABASE REALTIME SCHEMA
-- Konsep: Buat Kode Baru / Gabung Kode atau Link (Terintegrasi Pemilik Kode)
-- Jalankan script SQL ini di Supabase Dashboard -> SQL Editor -> New Query -> Run
-- ============================================================================

-- 1. Tabel Lingkaran Keluarga (menyimpan pemilik kode, zona aman geofence, & notifikasi)
create table if not exists public.trackfam_circles (
  circle_code text primary key,
  circle_name text not null default 'Keluarga TrackFam',
  owner_device_code text,
  owner_name text,
  state_json jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

-- 2. Tabel Perangkat & Anggota Keluarga (1 baris per perangkat, device_code unik + circle_code terintegrasi)
create table if not exists public.trackfam_members (
  member_id text primary key,
  device_code text not null,
  circle_code text not null,
  joined_via_code text,
  name text not null,
  role_label text not null default '🔥 Live',
  avatar_color text not null default '#0284c7',
  consent_status text not null default 'granted', -- 'granted' (Live) | 'paused' (Beku) | 'revoked' (Hantu)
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

-- Migrasi aman jika tabel sudah pernah dibuat sebelumnya:
alter table public.trackfam_circles
  add column if not exists owner_device_code text;

alter table public.trackfam_circles
  add column if not exists owner_name text;

alter table public.trackfam_members
  add column if not exists device_code text;

alter table public.trackfam_members
  add column if not exists joined_via_code text;

update public.trackfam_members
  set device_code = circle_code
  where device_code is null;

update public.trackfam_circles
  set owner_device_code = circle_code
  where owner_device_code is null;

-- Index untuk pencarian kode pemilik & integrasi lingkaran secara cepat
create index if not exists idx_trackfam_circles_owner_device_code
  on public.trackfam_circles(owner_device_code);

create index if not exists idx_trackfam_members_circle_code
  on public.trackfam_members(circle_code);

create index if not exists idx_trackfam_members_device_code
  on public.trackfam_members(device_code);

-- 3. Pastikan Supabase Realtime mengirim seluruh kolom saat UPDATE / DELETE
alter table public.trackfam_circles replica identity full;
alter table public.trackfam_members replica identity full;

-- 4. Row Level Security (RLS) Tanpa Login (Public Anonymous Access)
alter table public.trackfam_circles enable row level security;
alter table public.trackfam_members enable row level security;

drop policy if exists "Allow public read trackfam_circles" on public.trackfam_circles;
create policy "Allow public read trackfam_circles"
  on public.trackfam_circles for select using (true);

drop policy if exists "Allow public insert trackfam_circles" on public.trackfam_circles;
create policy "Allow public insert trackfam_circles"
  on public.trackfam_circles for insert with check (true);

drop policy if exists "Allow public update trackfam_circles" on public.trackfam_circles;
create policy "Allow public update trackfam_circles"
  on public.trackfam_circles for update using (true) with check (true);

drop policy if exists "Allow public read trackfam_members" on public.trackfam_members;
create policy "Allow public read trackfam_members"
  on public.trackfam_members for select using (true);

drop policy if exists "Allow public insert trackfam_members" on public.trackfam_members;
create policy "Allow public insert trackfam_members"
  on public.trackfam_members for insert with check (true);

drop policy if exists "Allow public update trackfam_members" on public.trackfam_members;
create policy "Allow public update trackfam_members"
  on public.trackfam_members for update using (true) with check (true);

drop policy if exists "Allow public delete trackfam_members" on public.trackfam_members;
create policy "Allow public delete trackfam_members"
  on public.trackfam_members for delete using (true);

-- 5. Daftarkan kedua tabel ke publikasi Supabase Realtime
do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'trackfam_circles'
  ) then
    alter publication supabase_realtime add table public.trackfam_circles;
  end if;

  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'trackfam_members'
  ) then
    alter publication supabase_realtime add table public.trackfam_members;
  end if;
end $$;
