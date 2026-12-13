import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const workspace = await mkdtemp(join(tmpdir(), "ultraagent-dashboard-test-"));
let child;
try {
  child = spawn(process.execPath, [fileURLToPath(new URL("./server.mjs", import.meta.url)), workspace], {
    env: { ...process.env, ULTRAAGENT_DASHBOARD_PORT: "0", ULTRAAGENT_ENTRY: join(workspace, "missing.mjs") },
    stdio: ["ignore", "pipe", "pipe"], windowsHide: true,
  });
  let stdout = "";
  const base = await Promise.race([
    new Promise((resolve, reject) => {
      child.stdout.on("data", chunk => {
        stdout += chunk;
        const found = stdout.match(/http:\/\/127\.0\.0\.1:\d+/);
        if (found) resolve(found[0]);
      });
      child.on("exit", code => reject(new Error(`server exited ${code}`)));
    }),
    new Promise((_, reject) => setTimeout(() => reject(new Error("server did not start")), 5000)),
  ]);
  await test("serves the dashboard and an empty workspace snapshot", async () => {
    const page = await fetch(base);
    assert.equal(page.status, 200);
    assert.match(await page.text(), /UltraAgent/);
    const state = await fetch(base + "/api/state");
    assert.equal(state.status, 200);
    const data = await state.json();
    assert.deepEqual(data.agents, []);
    assert.deepEqual(data.edits, []);
  });
  await test("returns a clear error when command runtime is absent", async () => {
    const response = await fetch(base + "/api/command", {
      method: "POST", headers: { "content-type": "application/json", origin: base },
      body: JSON.stringify({ action: "send", id: "test-agent", text: "hello" }),
    });
    assert.equal(response.status, 503);
    assert.match((await response.json()).error, /ULTRAAGENT_ENTRY/);
  });
} finally {
  if (child) child.kill();
  await rm(workspace, { recursive: true, force: true });
}
