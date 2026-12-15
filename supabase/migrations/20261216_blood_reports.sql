-- Blood report reader (staff only).
-- A doctor uploads a lab report (PDF or photo). The file goes to a PRIVATE storage bucket; the AI's draft reading
-- is saved on the row for the doctor to check and sign off. Nothing here is reachable without a Studio sign-in:
-- no public bucket, no public URLs, anon has no grants, and every policy requires is_studio_member().

create table if not exists public.blood_reports (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  created_by uuid default auth.uid() references auth.users (id) on delete set null,
  client_ref text not null check (length(trim(client_ref)) between 1 and 60),
  context text check (context is null or length(context) <= 2000),
  file_path text not null check (length(file_path) <= 300),
  file_type text not null check (file_type in ('application/pdf', 'image/jpeg', 'image/png', 'image/webp')),
  status text not null default 'uploaded' check (status in ('uploaded', 'reading', 'done', 'failed')),
  result jsonb,
  model text,
  error text,
  doctor_notes text check (doctor_notes is null or length(doctor_notes) <= 5000),
  reviewed_by text,
  reviewed_at timestamptz
);

create index if not exists blood_reports_created_at on public.blood_reports (created_at desc);

alter table public.blood_reports enable row level security;
revoke all on public.blood_reports from anon, authenticated;
grant select, insert, update, delete on public.blood_reports to authenticated;

drop policy if exists blood_reports_staff_select on public.blood_reports;
drop policy if exists blood_reports_staff_insert on public.blood_reports;
drop policy if exists blood_reports_staff_update on public.blood_reports;
drop policy if exists blood_reports_staff_delete on public.blood_reports;
create policy blood_reports_staff_select on public.blood_reports for select to authenticated using (public.is_studio_member());
create policy blood_reports_staff_insert on public.blood_reports for insert to authenticated with check (public.is_studio_member());
create policy blood_reports_staff_update on public.blood_reports for update to authenticated using (public.is_studio_member()) with check (public.is_studio_member());
create policy blood_reports_staff_delete on public.blood_reports for delete to authenticated using (public.is_studio_member());

-- Private bucket: 15 MB cap, PDFs and common photo types only.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('blood-reports', 'blood-reports', false, 15728640, array['application/pdf', 'image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists blood_reports_files_select on storage.objects;
drop policy if exists blood_reports_files_insert on storage.objects;
drop policy if exists blood_reports_files_delete on storage.objects;
create policy blood_reports_files_select on storage.objects for select to authenticated
  using (bucket_id = 'blood-reports' and public.is_studio_member());
create policy blood_reports_files_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'blood-reports' and public.is_studio_member());
create policy blood_reports_files_delete on storage.objects for delete to authenticated
  using (bucket_id = 'blood-reports' and public.is_studio_member());
