import { createServer } from "node:http";
import { execFile } from "node:child_process";
import {
  closeSync, existsSync, mkdirSync, openSync, readFileSync, readSync,
  readdirSync, renameSync, statSync, unlinkSync, writeFileSync,
} from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import WebSocket, { WebSocketServer } from "ws";

const assets = dirname(fileURLToPath(import.meta.url));
const workspace = resolve(process.argv[2] || process.cwd());
const agentEntry = resolve(process.env.ULTRAAGENT_ENTRY || resolve(assets, "..", "ultraagent.mjs"));
const runtime = resolve(workspace, ".ultraagent");
const agentsDir = resolve(runtime, "agents");
const dashboardDir = resolve(runtime, "dashboard");
const registration = resolve(dashboardDir, "socket.json");
const key = randomUUID();
const requestedPort = Number(process.env.ULTRAAGENT_DASHBOARD_PORT ?? 4173);
const agentPattern = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,47}$/;
const hub = new WebSocketServer({ noServer: true, maxPayload: 64 * 1024 });
const browsers = new Set();
const served = new Map([
  ["/", ["index.html", "text/html"]],
  ["/style.css", ["style.css", "text/css"]],
  ["/app.js", ["app.js", "text/javascript"]],
]);

function readJSON(path) {
  try { return JSON.parse(readFileSync(path, "utf8")); } catch { return null; }
}

function alive(pid) {
  if (!Number.isInteger(pid) || pid < 1) return false;
  try { process.kill(pid, 0); return true; } catch (error) { return error.code === "EPERM"; }
}

function tail(path, maxBytes = 16 * 1024) {
  try {
    const size = statSync(path).size;
    const bytes = Buffer.alloc(Math.min(size, maxBytes));
    const fd = openSync(path, "r");
    try {
      const length = readSync(fd, bytes, 0, bytes.length, size - bytes.length);
      const text = bytes.subarray(0, length).toString("utf8");
      return size > maxBytes ? text.slice(text.indexOf("\n") + 1) : text;
    } finally { closeSync(fd); }
  } catch { return ""; }
}

function history(dir) {
  const events = tail(resolve(dir, "activity.ndjson")).split("\n").flatMap((line) => {
    try { return [JSON.parse(line)]; } catch { return []; }
  });
  return events.slice(-20);
}

function claims() {
  const path = resolve(runtime, "edits.sqlite");
  if (!existsSync(path)) return [];
  try {
    const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite");
    const db = new DatabaseSync(path, { readOnly: true });
    try {
      return db.prepare("SELECT agent, path, first, last, pid FROM claims WHERE expires > ? ORDER BY path, first")
        .all(Date.now()).filter(({ pid }) => alive(pid))
        .map(({ agent, path, first, last }) => ({ agent, path, first, last }));
    } finally { db.close(); }
  } catch { return []; }
}

function roomHistory() {
  return tail(resolve(runtime, "room.ndjson"), 512 * 1024).split("\n").flatMap((line) => {
    try { return [JSON.parse(line)]; } catch { return []; }
  }).slice(-60);
}

function snapshot() {
  const ids = existsSync(agentsDir) ? readdirSync(agentsDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && agentPattern.test(entry.name)).map((entry) => entry.name) : [];
  const edits = claims();
  const agents = ids.map((id) => {
    const dir = resolve(agentsDir, id);
    const events = history(dir);
    const config = readJSON(resolve(dir, "config.json"));
    const online = alive(readJSON(resolve(dir, "socket.json"))?.pid);
    const working = events.findLast((event) => ["working", "idle", "error"].includes(event.type))?.type === "working";
    return {
      id, model: config?.model ?? "", online,
      status: !online ? "Offline" : working ? "Working" : "Available",
      claim: edits.find((edit) => edit.agent === id),
      events,
    };
  });
  agents.sort((a, b) => Number(b.online) - Number(a.online) || a.id.localeCompare(b.id, undefined, { numeric: true }));
  return { type: "snapshot", workspace, agents, edits, room: roomHistory() };
}

function handleCommand(req, res) {
  if (req.headers.origin !== `http://127.0.0.1:${server.address().port}`) {
    res.writeHead(403).end();
    return;
  }
  const chunks = [];
  let size = 0;
  function reply(status, body) {
    res.writeHead(status, { "Content-Type": "application/json" }).end(JSON.stringify(body));
  }
  req.on("data", (chunk) => {
    size += chunk.length;
    if (size <= 32_000) chunks.push(chunk);
  });
  req.on("end", () => {
    let command;
    try { command = size <= 32_000 ? JSON.parse(Buffer.concat(chunks).toString("utf8")) : null; } catch {}
    const { action, id, text } = command || {};
    if (!["deploy", "send"].includes(action) || typeof id !== "string" || !agentPattern.test(id)
        || typeof text !== "string" || text.length > 4000 || (action === "send" && !text.trim())) {
      reply(400, { error: "Enter a valid agent name and message." });
      return;
    }
    if (!existsSync(agentEntry)) { reply(503, { error: "Set ULTRAAGENT_ENTRY to enable agent commands." }); return; }
    execFile(process.execPath, [agentEntry, "--dashboard-action", action, id, text], {
      cwd: workspace, windowsHide: true, timeout: 8000,
    }, (error, stdout) => {
      let result;
      try { result = JSON.parse(stdout.trim().split("\n").at(-1)); } catch {}
      if (error) reply(400, { error: result?.error || "UltraAgent could not perform that action." });
      else {
        reply(200, result || { result: "Done." });
        broadcast(snapshot());
      }
    });
  });
}

const server = createServer((req, res) => {
  const url = new URL(req.url, "http://127.0.0.1");
  if (req.method === "POST" && url.pathname === "/api/command") { handleCommand(req, res); return; }
  if (req.method !== "GET") { res.writeHead(405).end(); return; }
  if (url.pathname === "/api/state") {
    res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" }).end(JSON.stringify(snapshot()));
    return;
  }
  const entry = served.get(url.pathname);
  if (!entry) { res.writeHead(404).end(); return; }
  res.writeHead(200, { "Content-Type": entry[1] + "; charset=utf-8", "Cache-Control": "no-store" });
  res.end(readFileSync(resolve(assets, entry[0])));
});

function broadcast(value) {
  const payload = JSON.stringify(value);
  for (const socket of browsers) {
    if (socket.readyState === WebSocket.OPEN && socket.bufferedAmount < 1_000_000) socket.send(payload);
  }
}

server.on("upgrade", (req, socket, head) => {
  const browser = req.url === "/stream";
  const origin = `http://127.0.0.1:${server.address().port}`;
  if (browser ? req.headers.origin !== origin : req.url !== "/" || req.headers.origin) {
    socket.destroy();
    return;
  }
  hub.handleUpgrade(req, socket, head, (connection) => {
    connection.on("error", () => {});
    if (browser) {
      browsers.add(connection);
      connection.on("close", () => browsers.delete(connection));
      connection.send(JSON.stringify(snapshot()));
      return;
    }
    connection.on("message", (raw) => {
      let event;
      try { event = JSON.parse(raw.toString()); } catch { return; }
      if (event.key !== key || event.kind !== "dashboard" || (event.from !== "_operator" && !agentPattern.test(event.from))
          || typeof event.text !== "string") return;
      const { type, from, text, item, time } = event;
      if (type === "room_message" || type === "room_delta") {
        const { to, id, streamId, end } = event;
        if (to !== "_operator" && !agentPattern.test(to)) return;
        if (type === "room_message" && typeof id !== "string") return;
        if (type === "room_delta" && typeof streamId !== "string") return;
        broadcast({ type, from, to, id, streamId, end, text, time });
        return;
      }
      if (!["working", "idle", "error", "tool", "file", "result", "said", "text_delta", "reasoning_started", "reasoning_delta"].includes(type)) return;
      broadcast({ type, from, text, item, time });
    });
  });
});

const refresh = setInterval(() => { if (browsers.size) broadcast(snapshot()); }, 2000);
refresh.unref();
server.listen(requestedPort, "127.0.0.1", () => {
  mkdirSync(dashboardDir, { recursive: true });
  const port = server.address().port;
  const temporary = registration + "." + key;
  writeFileSync(temporary, JSON.stringify({ port, key, pid: process.pid }), { flag: "wx" });
  renameSync(temporary, registration);
  console.log(`UltraAgent dashboard: http://127.0.0.1:${port}`);
});
server.on("error", (error) => {
  console.error(error.message);
  process.exitCode = 1;
});
process.on("exit", () => {
  if (readJSON(registration)?.key === key) unlinkSync(registration);
});
