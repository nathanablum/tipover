alter table runs add column if not exists public_id text;

create unique index if not exists runs_public_id_idx on runs (public_id);
