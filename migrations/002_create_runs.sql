create table if not exists runs (
  id bigserial primary key,
  device text not null,
  build text not null,
  score integer not null,
  duration_ms integer not null,
  pieces_placed integer not null,
  lines_cleared integer not null,
  tip_overs_earned integer not null,
  tip_overs_used integer not null,
  chains integer not null,
  max_chain integer not null,
  end_reason text not null,
  goals_completed integer not null,
  saved_to_leaderboard boolean not null default false,
  created_at timestamptz not null default now()
);

create index if not exists runs_created_idx on runs (created_at desc);
create index if not exists runs_completed_score_idx on runs (score) where end_reason <> 'quit';
