import { handleScores } from "../lib/scores.js";

export default async function handler(req, res) {
  try {
    await handleScores(req, res);
  } catch (error) {
    console.error(error);
    if (!res.headersSent) {
      res.writeHead(500, {
        "content-type": "application/json; charset=utf-8",
        "cache-control": "no-store",
      });
      res.end(JSON.stringify({ error: "server error" }));
    }
  }
}
