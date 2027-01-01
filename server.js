import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, normalize, resolve, sep } from "node:path";
import { handleScores } from "./lib/scores.js";
import { handleCreateRun, handleExport, handleSavedRun, handleStats } from "./lib/runs.js";

const ROOT = resolve(".");
const PORT = Number(process.env.PORT || 8787);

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

function send(res, status, body) {
  res.writeHead(status, {
    "content-type": "text/plain; charset=utf-8",
  });
  res.end(body);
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
    if (url.pathname === "/api/runs") {
      await handleCreateRun(req, res);
      return;
    }
    if (url.pathname === "/api/runs/saved") {
      await handleSavedRun(req, res);
      return;
    }
    if (url.pathname === "/api/runs/export") {
      await handleExport(req, res);
      return;
    }
    if (url.pathname === "/api/stats") {
      await handleStats(req, res);
      return;
    }
    if (req.method !== "GET" && req.method !== "HEAD") {
      send(res, 405, "method not allowed");
      return;
    }
    await serveStatic(req, res, url.pathname);
  } catch (error) {
    console.error(error);
    if (!res.headersSent) send(res, 500, "server error");
  }
});

server.listen(PORT, "0.0.0.0", () => {
  console.log(`tipover listening on ${PORT}`);
});
