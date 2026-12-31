import { copyFile, mkdir } from "node:fs/promises";
import { spawn } from "node:child_process";

const files = ["index.html", "app.js", "LICENSE-react.txt", "README.md", ".nojekyll"];
await mkdir("public", { recursive: true });
for (const file of files) {
  await copyFile(file, `public/${file}`);
}

const migrate = spawn(process.execPath, ["scripts/migrate.mjs"], { stdio: "inherit" });
const code = await new Promise((resolve) => migrate.on("exit", resolve));
if (code !== 0) process.exit(code ?? 1);
