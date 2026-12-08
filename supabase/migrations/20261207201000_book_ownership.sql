begin;

create table public.paid_books (
  id uuid primary key default gen_random_uuid(),
  title text not null check (char_length(trim(title)) between 1 and 180),
  object_path text not null unique
    check (object_path ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}[.]pdf$'),
  available boolean not null default false
);

create table public.book_ownership (
  user_id uuid not null references auth.users(id) on delete cascade,
  book_id uuid not null references public.paid_books(id) on delete restrict,
  granted_by uuid references auth.users(id) on delete set null,
  granted_at timestamptz not null default now(),
  primary key (user_id, book_id)
);

alter table public.paid_books enable row level security;
alter table public.book_ownership enable row level security;
revoke all on public.paid_books, public.book_ownership from public, anon, authenticated;
grant select on public.paid_books to service_role;
grant select, insert on public.book_ownership to service_role;

-- This bucket is exclusively for paid books and is never a public media bucket.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('haress-paid-books', 'haress-paid-books', false, 26214400, array['application/pdf'])
on conflict (id) do nothing;

do $$
begin
  if not exists (
    select 1 from storage.buckets
    where id = 'haress-paid-books' and public is false
      and file_size_limit between 1 and 26214400
      and allowed_mime_types = array['application/pdf']
  ) then
    raise exception 'The paid-books bucket must be private, restricted to PDF and no larger than 25 MiB';
  end if;
end $$;

-- Defend against existing permissive storage policies on another bucket.
create policy "No browser role reads or writes paid-book objects"
on storage.objects as restrictive for all to anon, authenticated
using (bucket_id <> 'haress-paid-books') with check (bucket_id <> 'haress-paid-books');

commit;
