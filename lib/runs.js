import { randomUUID } from "node:crypto";
import { sql } from "./db.js";

const MAX_BODY = 4096;
const RUN_WINDOW_MS = 60_000;
const RUN_LIMIT = 30;
const DAY_MS = 24 * 60 * 60 * 1000;
const END_REASONS = new Set(["no_fit", "out_of_moves", "quit"]);
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const hits = new Map();
let schemaPromise;

function clientIp(req) {
  const forwarded = req.headers["x-forwarded-for"];
  if (typeof forwarded === "string" && forwarded.trim() !== "") {
    return forwarded.split(",")[0].trim();
  }
  return req.socket?.remoteAddress || "unknown";
}

function allow(ip) {
  const now = Date.now();
  const recent = (hits.get(ip) || []).filter((time) => now - time < RUN_WINDOW_MS);
  if (recent.length >= RUN_LIMIT) {
    hits.set(ip, recent);
    return false;
  }
  recent.push(now);
  hits.set(ip, recent);
  return true;
}

function send(res, status, body) {
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
  });
  res.end(JSON.stringify(body));
}

function readBody(req) {
  return new Promise((resolveBody, reject) => {
    const chunks = [];
    let size = 0;
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY) {
        reject(Object.assign(new Error("body too large"), { status: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolveBody(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

async function readJson(req) {
  if (req.body !== undefined && req.body !== null && req.body !== "") {
    if (typeof req.body === "string") return JSON.parse(req.body);
    if (Buffer.isBuffer(req.body)) return JSON.parse(req.body.toString("utf8"));
    if (typeof req.body === "object") return req.body;
  }
  const text = await readBody(req);
  return JSON.parse(text);
}

function isInt(value, min, max) {
  return Number.isInteger(value) && value >= min && value <= max;
}

export async function ensureRunsTable() {
  schemaPromise ??= sql(`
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
      created_at timestamptz not null default now(),
      public_id text
    )
  `).then(() => sql("alter table runs add column if not exists public_id text"))
    .then(() => sql("create unique index if not exists runs_public_id_idx on runs (public_id)"))
    .then(() => sql("create index if not exists runs_created_idx on runs (created_at desc)"))
    .catch((error) => {
      schemaPromise = undefined;
      throw error;
    });
  await schemaPromise;
}

function parseRun(body) {
  if (!body || typeof body !== "object") return null;
  const device = typeof body.device === "string" ? body.device.trim() : "";
  const build = typeof body.build === "string" ? body.build.trim() : "";
  if (!UUID_RE.test(device) || device.length > 64) return null;
  if (build.length < 1 || build.length > 16) return null;
  if (!isInt(body.score, 0, 100000)) return null;
  if (!isInt(body.durationMs, 0, DAY_MS)) return null;
  for (const key of ["piecesPlaced", "linesCleared", "tipOversEarned", "tipOversUsed", "chains", "maxChain"]) {
    if (!isInt(body[key], 0, 100000)) return null;
  }
  if (!END_REASONS.has(body.endReason)) return null;
  if (!isInt(body.goalsCompleted, 0, 100)) return null;
  if (typeof body.savedToLeaderboard !== "boolean") return null;
  return {
    device,
    build,
    score: body.score,
    durationMs: body.durationMs,
    piecesPlaced: body.piecesPlaced,
    linesCleared: body.linesCleared,
    tipOversEarned: body.tipOversEarned,
    tipOversUsed: body.tipOversUsed,
    chains: body.chains,
    maxChain: body.maxChain,
    endReason: body.endReason,
    goalsCompleted: body.goalsCompleted,
    savedToLeaderboard: body.savedToLeaderboard,
  };
}

export async function handleCreateRun(req, res) {
  if (req.method !== "POST") return send(res, 405, { error: "method not allowed" });
  if (!allow(clientIp(req))) return send(res, 429, { error: "rate limited" });
  let parsed;
  try {
    parsed = parseRun(await readJson(req));
  } catch (error) {
    const status = error && error.status === 413 ? 413 : 400;
    return send(res, status, { error: status === 413 ? "body too large" : "invalid json" });
  }
  if (!parsed) return send(res, 400, { error: "invalid run" });
  await ensureRunsTable();
  const publicId = randomUUID();
  const inserted = await sql(
    `insert into runs (
      device, build, score, duration_ms, pieces_placed, lines_cleared,
      tip_overs_earned, tip_overs_used, chains, max_chain, end_reason,
      goals_completed, saved_to_leaderboard, public_id
    ) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
    returning public_id`,
    [
      parsed.device, parsed.build, parsed.score, parsed.durationMs, parsed.piecesPlaced,
      parsed.linesCleared, parsed.tipOversEarned, parsed.tipOversUsed, parsed.chains,
      parsed.maxChain, parsed.endReason, parsed.goalsCompleted, parsed.savedToLeaderboard,
      publicId,
    ],
  );
  const stats = await sql(
    `select
       count(*) filter (where end_reason <> 'quit')::int as completed,
       count(*) filter (where end_reason <> 'quit' and score < $1)::int as below
     from runs`,
    [parsed.score],
  );
  const completedRuns = Number(stats[0]?.completed || 0);
  const below = Number(stats[0]?.below || 0);
  const percentile = parsed.endReason === "quit" || completedRuns < 10
    ? null
    : Math.round((100 * below) / completedRuns);
  send(res, 201, {
    runId: inserted[0].public_id,
    percentile,
    completedRuns,
  });
}

export async function handleSavedRun(req, res) {
  if (req.method !== "POST") return send(res, 405, { error: "method not allowed" });
  let body;
  try {
    body = await readJson(req);
  } catch {
    return send(res, 400, { error: "invalid json" });
  }
  const runId = body && (typeof body.runId === "string" || typeof body.runId === "number")
    ? String(body.runId)
    : "";
  if (!UUID_RE.test(runId)) return send(res, 400, { error: "invalid runId" });
  await ensureRunsTable();
  const updated = await sql(
    "update runs set saved_to_leaderboard = true where public_id = $1 returning public_id",
    [runId],
  );
  if (updated.length === 0) return send(res, 404, { error: "unknown run" });
  send(res, 200, { runId: updated[0].public_id, savedToLeaderboard: true });
}

function num(value) {
  if (value === null || value === undefined) return null;
  return Number(value);
}

export async function handleStats(req, res) {
  if (req.method !== "GET") return send(res, 405, { error: "method not allowed" });
  await ensureRunsTable();
  const totals = await sql(`
    select
      count(*)::int as total_runs,
      count(*) filter (where end_reason <> 'quit')::int as completed_runs,
      count(*) filter (where end_reason = 'quit')::int as quit_runs,
      count(distinct device)::int as unique_devices,
      count(*) filter (where saved_to_leaderboard)::int as runs_saved,
      count(*) filter (where end_reason = 'no_fit')::int as no_fit,
      count(*) filter (where end_reason = 'out_of_moves')::int as out_of_moves,
      count(*) filter (where end_reason = 'quit')::int as quit
    from runs
  `);
  const completed = await sql(`
    select
      percentile_cont(0.10) within group (order by score) as p10,
      percentile_cont(0.25) within group (order by score) as p25,
      percentile_cont(0.50) within group (order by score) as p50,
      percentile_cont(0.75) within group (order by score) as p75,
      percentile_cont(0.90) within group (order by score) as p90,
      percentile_cont(0.95) within group (order by score) as p95,
      percentile_cont(0.99) within group (order by score) as p99,
      max(score) as max,
      avg(score) as mean,
      avg(duration_ms) as avg_duration_ms,
      avg(lines_cleared) as avg_lines,
      avg(case when tip_overs_used > 0 then 1.0 else 0.0 end) as tip_over_usage_rate,
      avg(tip_overs_used) as avg_tip_overs_used,
      avg(case when chains > 0 then 1.0 else 0.0 end) as chain_rate
    from runs
    where end_reason <> 'quit'
  `);
  const byHour = await sql(`
    select to_char(created_at at time zone 'America/New_York', 'YYYY-MM-DD HH24:00') as hour,
           count(*)::int as runs
    from runs
    where created_at >= now() - interval '7 days'
    group by 1
    order by 1
  `);
  const byBuild = await sql(`
    select build, count(*)::int as runs
    from runs
    group by build
    order by build
  `);
  const board = await sql("select count(*)::int as total from scores");
  const row = totals[0] || {};
  const scoreRow = completed[0] || {};
  send(res, 200, {
    totalRuns: Number(row.total_runs || 0),
    completedRuns: Number(row.completed_runs || 0),
    quitRuns: Number(row.quit_runs || 0),
    uniqueDevices: Number(row.unique_devices || 0),
    runsSaved: Number(row.runs_saved || 0),
    scores: {
      p10: num(scoreRow.p10),
      p25: num(scoreRow.p25),
      p50: num(scoreRow.p50),
      p75: num(scoreRow.p75),
      p90: num(scoreRow.p90),
      p95: num(scoreRow.p95),
      p99: num(scoreRow.p99),
      max: num(scoreRow.max),
      mean: num(scoreRow.mean),
    },
    avgDurationMs: num(scoreRow.avg_duration_ms),
    avgLines: num(scoreRow.avg_lines),
    tipOverUsageRate: num(scoreRow.tip_over_usage_rate),
    avgTipOversUsed: num(scoreRow.avg_tip_overs_used),
    chainRate: num(scoreRow.chain_rate),
    endReasons: {
      no_fit: Number(row.no_fit || 0),
      out_of_moves: Number(row.out_of_moves || 0),
      quit: Number(row.quit || 0),
    },
    runsByHour: byHour.map((item) => ({ hour: item.hour, runs: Number(item.runs) })),
    runsByBuild: byBuild.map((item) => ({ build: item.build, runs: Number(item.runs) })),
    totalLeaderboardEntries: Number(board[0]?.total || 0),
  });
}

function exportRow(row) {
  return {
    runId: row.public_id || String(row.id),
    device: row.device,
    build: row.build,
    score: Number(row.score),
    durationMs: Number(row.duration_ms),
    piecesPlaced: Number(row.pieces_placed),
    linesCleared: Number(row.lines_cleared),
    tipOversEarned: Number(row.tip_overs_earned),
    tipOversUsed: Number(row.tip_overs_used),
    chains: Number(row.chains),
    maxChain: Number(row.max_chain),
    endReason: row.end_reason,
    goalsCompleted: Number(row.goals_completed),
    savedToLeaderboard: Boolean(row.saved_to_leaderboard),
    created_at: row.created_at instanceof Date ? row.created_at.toISOString() : new Date(row.created_at).toISOString(),
  };
}

export async function handleExport(req, res) {
  if (req.method !== "GET") return send(res, 405, { error: "method not allowed" });
  const url = new URL(req.url || "/", "http://localhost");
  const raw = url.searchParams.get("limit");
  let limit = 1000;
  if (raw !== null) {
    const parsed = Number(raw);
    if (!Number.isInteger(parsed) || parsed < 1) return send(res, 400, { error: "invalid limit" });
    limit = Math.min(parsed, 5000);
  }
  await ensureRunsTable();
  const rows = await sql(
    `select id, public_id, device, build, score, duration_ms, pieces_placed, lines_cleared,
            tip_overs_earned, tip_overs_used, chains, max_chain, end_reason,
            goals_completed, saved_to_leaderboard, created_at
     from runs
     order by created_at desc, id desc
     limit $1`,
    [limit],
  );
  send(res, 200, rows.map(exportRow));
}
