// `npm run dev`: MongoDB, Redis, Mailpit and the AI engine run in Docker; the backend and the website run on your
// computer and reload when you save a file. Open http://localhost:3000.
import { spawn, spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const shell = process.platform === "win32"; // npm is a .cmd file on Windows
const compose = ["compose", "-f", join(root, "infra/docker-compose.yml"), "--env-file", join(root, ".env")];

console.info("Starting MongoDB, Redis, Mailpit and the AI engine in Docker...");
const up = spawnSync("docker", [...compose, "up", "-d", "--wait", "mongo", "redis", "mailpit", "ai"], { stdio: "inherit" });
if (up.status !== 0) {
  console.error("Docker services did not start. Is Docker Desktop running?");
  process.exit(1);
}
const procs = [
  spawn("npm", ["run", "dev", "-w", "backend"], { cwd: root, stdio: "inherit", shell }),
  spawn("npm", ["run", "dev", "-w", "frontend"], { cwd: root, stdio: "inherit", shell }),
];
console.info("Backend on http://localhost:4000, website on http://localhost:3000");
const stop = () => procs.forEach((p) => p.kill("SIGINT"));
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
