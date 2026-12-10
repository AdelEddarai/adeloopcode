-- ACode Cloud session archive (M2c) — apply in Supabase later.
-- Source of truth: src/cloud/archive.ts (PostgresSessionArchive).
-- Redis keeps the live tail of each session; this keeps the whole log.

create table if not exists acode_session_events (
  sid  text        not null,
  seq  bigint      not null,
  raw  text        not null,          -- one stored event, JSON with its "seq" inside
  primary key (sid, seq)
);

create table if not exists acode_session_index (
  sid          text    not null,
  user_id      text    not null,
  listed_at_ms bigint  not null default 0,
  hidden       boolean not null default false,
  primary key (sid, user_id)
);

create index if not exists acode_session_index_user_listed_idx
  on acode_session_index (user_id, listed_at_ms desc);
