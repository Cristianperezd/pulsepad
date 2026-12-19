import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createServer } from "node:net";
import { WebSocket } from "ws";
import { parseActions } from "../src/actions.js";

const action = {
  id: "safe",
  type: "command",
  label: "Test",
  icon: "link",
  program: process.execPath,
  args: ["-e", "process.exit(0)"],
};
test("rejects duplicate IDs, unsafe URLs and invalid arguments", () => {
  for (const data of [
    [action, action],
    [{ ...action, type: "url", url: "file:///etc" }],
    [{ ...action, args: [1] }],
    [{ ...action, type: "media", key: "constructor" }],
  ])
    assert.throws(() => parseActions(data));
});
test(
  "pairing, origin checks, action privacy and strict routing",
  { timeout: 15000 },
  async (t) => {
    const probe = createServer().listen(0, "127.0.0.1");
    await once(probe, "listening");
    const addr = probe.address();
    if (!addr || typeof addr === "string") throw Error("Missing port");
    await new Promise<void>((r) => probe.close(() => r()));
    const cwd = mkdtempSync(join(tmpdir(), "pulsepad-"));
    writeFileSync(join(cwd, "actions.json"), JSON.stringify([action]));
    const proc = spawn(
      process.execPath,
      ["--import", import.meta.resolve("tsx"), resolve("src/server.ts")],
      {
        cwd,
        env: { ...process.env, PORT: String(addr.port) },
        stdio: ["ignore", "pipe", "inherit"],
      },
    );
    t.after(async () => {
      if (proc.exitCode === null && proc.signalCode === null) {
        const exited = once(proc, "exit");
        proc.kill();
        await exited;
      }
      rmSync(cwd, { recursive: true, force: true, maxRetries: 5 });
    });
    await once(proc.stdout, "data");
    const base = "http://127.0.0.1:" + addr.port;
    const html = await (await fetch(base + "/pair")).text();
    const token = html.match(/#([\w-]{43})/)?.[1];
    assert.ok(token);
    assert.equal((await fetch(base + "/actions.json")).status, 404);
    const connect = (origin = base) => {
      const ws = new WebSocket(base.replace("http", "ws") + "/live", {
        origin,
      });
      t.after(() => ws.terminate());
      return ws;
    };
    const alien = connect("https://example.org");
    await once(alien, "error");
    const bad = connect();
    await once(bad, "open");
    bad.send('{"token":"wrong"}');
    assert.equal((await once(bad, "close"))[0], 4001);
    const ws = connect();
    await once(ws, "open");
    ws.send(JSON.stringify({ token }));
    const hello = JSON.parse((await once(ws, "message"))[0].toString());
    assert.deepEqual(hello.actions, [
      { id: "safe", label: "Test", icon: "link" },
    ]);
    ws.send('{"id":"safe"}');
    let status;
    while (!status)
      status = JSON.parse((await once(ws, "message"))[0].toString()).status;
    assert.equal(status, "Test · OK");
    ws.send('{"id":"safe","args":["extra"]}');
    assert.equal((await once(ws, "close"))[0], 1008);
  },
);
