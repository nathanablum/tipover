import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize, resolve, sep } from "node:path";
import { sql } from "./lib/db.js";

const ROOT = resolve(".");
const PORT = Number(process.env.PORT || 8787);
const NAME_MAX = 12;
const SCORE_MAX = 100000;
const POST_WINDOW_MS = 60_000;
const POST_LIMIT = 8;
const GET_WINDOW_MS = 60_000;
const GET_LIMIT = 60;
const MAX_BODY = 1024;
const hits = new Map();

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".ico": "image/x-icon",
};

function clientIp(req) {
  const forwarded = req.headers["x-forwarded-for"];
  if (typeof forwarded === "string" && forwarded.trim() !== "") {
    return forwarded.split(",")[0].trim();
  }
  return req.socket.remoteAddress || "unknown";
}

function allow(ip, kind) {
  const now = Date.now();
  const windowMs = kind === "post" ? POST_WINDOW_MS : GET_WINDOW_MS;
  const limit = kind === "post" ? POST_LIMIT : GET_LIMIT;
  const key = `${kind}:${ip}`;
  const recent = (hits.get(key) || []).filter((time) => now - time < windowMs);
  if (recent.length >= limit) {
    hits.set(key, recent);
    return false;
  }
  recent.push(now);
  hits.set(key, recent);
  return true;
}

function send(res, status, body, headers = {}) {
  const payload = typeof body === "string" ? body : JSON.stringify(body);
  res.writeHead(status, {
    "content-type": typeof body === "string" ? "text/plain; charset=utf-8" : "application/json; charset=utf-8",
    "cache-control": "no-store",
    ...headers,
  });
  res.end(payload);
}

function cleanName(value) {
  if (typeof value !== "string") return "";
  return value
    .replace(/<[^>]*>/g, "")
    .replace(/[<>]/g, "")
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .trim()
    .slice(0, NAME_MAX);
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

function publicRow(row) {
  const date = row.date instanceof Date ? row.date.toISOString() : new Date(row.date).toISOString();
  return { name: row.name, score: Number(row.score), date };
}

async function topScores() {
  const rows = await sql(
    `select name, score, created_at as date
     from scores
     order by score desc, created_at asc
     limit 10`,
  );
  return rows.map(publicRow);
}

async function handleScores(req, res) {
  const ip = clientIp(req);
  if (req.method === "GET") {
    if (!allow(ip, "get")) return send(res, 429, { error: "rate limited" });
    return send(res, 200, await topScores());
  }
  if (req.method === "POST") {
    if (!allow(ip, "post")) return send(res, 429, { error: "rate limited" });
    let parsed;
    try {
      parsed = JSON.parse(await readBody(req));
    } catch (error) {
      const status = error && error.status === 413 ? 413 : 400;
      return send(res, status, { error: status === 413 ? "body too large" : "invalid json" });
    }
    const name = cleanName(parsed && parsed.name);
    const score = parsed && parsed.score;
    if (name === "") return send(res, 400, { error: "name required" });
    if (!Number.isInteger(score) || score < 0 || score > SCORE_MAX) {
      return send(res, 400, { error: "score must be an integer from 0 to 100000" });
    }
    await sql("insert into scores (name, score) values ($1, $2)", [name, score]);
    return send(res, 201, await topScores());
  }
  send(res, 405, { error: "method not allowed" }, { allow: "GET, POST" });
}

async function serveStatic(req, res, pathname) {
  const relative = pathname === "/" ? "index.html" : pathname.replace(/^\/+/, "");
  const target = resolve(ROOT, normalize(relative));
  if (target !== ROOT && !target.startsWith(ROOT + sep)) {
    return send(res, 403, "forbidden");
  }
  try {
    const data = await readFile(target);
    res.writeHead(200, { "content-type": TYPES[extname(target)] || "application/octet-stream" });
    res.end(data);
  } catch {
    send(res, 404, "not found");
  }
}

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);
    if (url.pathname === "/api/scores") {
      await handleScores(req, res);
      return;
    }
    if (req.method !== "GET" && req.method !== "HEAD") {
      send(res, 405, "method not allowed");
      return;
    }
    await serveStatic(req, res, url.pathname);
  } catch (error) {
    console.error(error);
    if (!res.headersSent) send(res, 500, { error: "server error" });
  }
});

server.listen(PORT, "0.0.0.0", () => {
  console.log(`tipover listening on ${PORT}`);
});
