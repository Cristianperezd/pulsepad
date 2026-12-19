import { createServer } from "node:http";
import { networkInterfaces } from "node:os";
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { WebSocketServer, WebSocket } from "ws";
import QR from "qrcode";
import { loadActions, execute } from "./actions.js";
import { createSampler } from "./metrics.js";
import { windowsReader } from "./windows.js";
const reader = windowsReader(process.argv.includes("--sensors"));
const sampler = createSampler({ native: reader.read });
const actions = loadActions();
const token = randomBytes(32).toString("base64url");
const port = Number(process.env.PORT || 8787);
const local = "127.0.0.1";
const available = Object.values(networkInterfaces())
  .flat()
  .filter(
    (i) =>
      i &&
      i.family === "IPv4" &&
      /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(i.address),
  );
const adapter = process.argv.includes("--lan")
  ? available.find(
      (i) => !process.env.PULSEPAD_IP || i?.address === process.env.PULSEPAD_IP,
    )
  : undefined;
if (process.argv.includes("--lan") && !adapter)
  throw Error("No matching private IPv4 interface");
const link =
  "http://" + (adapter?.address ?? local) + ":" + port + "/#" + token;
const qr = await QR.toBuffer(link, { width: 320 });
const assets = new Map([
  ["/", ["index.html", "text/html"]],
  ["/app.js", ["app.js", "text/javascript"]],
  ["/style.css", ["style.css", "text/css"]],
]);
const wss = new WebSocketServer({ noServer: true, maxPayload: 512 });
let lastAction = 0;
let latest: unknown;
const active = new Set<WebSocket>();
const busy = new Set<string>();
function bind(ip: string) {
  const loop = ip === local;
  const host = ip + ":" + port;
  const allowed = (peer: string | undefined) =>
    loop
      ? peer === local
      : !!peer &&
        peer
          .split(".")
          .every(
            (octet, i) =>
              (Number(octet) & Number(adapter!.netmask.split(".")[i])) ===
              (Number(ip.split(".")[i]) &
                Number(adapter!.netmask.split(".")[i])),
          );
  const server = createServer((req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader(
      "Content-Security-Policy",
      "default-src 'self'; frame-ancestors 'none'; base-uri 'none'; object-src 'none'; connect-src 'self' ws://" +
        host,
    );
    res.setHeader("Referrer-Policy", "no-referrer");
    if (
      !allowed(req.socket.remoteAddress) ||
      req.headers.host !== host ||
      req.method !== "GET"
    )
      return res.writeHead(403).end();
    if (loop && req.url === "/pair")
      return res
        .writeHead(200, { "Content-Type": "text/html; charset=utf-8" })
        .end(
          `<!doctype html><title>Pair Pulsepad</title><link rel="stylesheet" href="/style.css"><main class="pair"><h1>Pulsepad</h1><p>${adapter ? "Scan on your phone over trusted Wi-Fi." : "Local preview only. Run npm run lan for phone access."}</p><img src="/qr" alt="Private pairing code"><p><a href="/#${token}">Open on this PC</a></p></main>`,
        );
    if (loop && req.url === "/qr")
      return res
        .writeHead(200, {
          "Content-Type": "image/png",
          "Cross-Origin-Resource-Policy": "same-origin",
        })
        .end(qr);
    const asset = assets.get(req.url ?? "");
    if (!asset) return res.writeHead(404).end();
    res
      .writeHead(200, { "Content-Type": asset[1] + "; charset=utf-8" })
      .end(readFileSync("public/" + asset[0]));
  });
  server.on("upgrade", (req, socket, head) => {
    if (
      !allowed(req.socket.remoteAddress) ||
      req.headers.host !== host ||
      req.headers.origin !== "http://" + host ||
      req.url !== "/live" ||
      wss.clients.size >= 16
    )
      return socket.destroy();
    wss.handleUpgrade(req, socket, head, (ws) => {
      ws.on("error", () => ws.terminate());
      const timer = setTimeout(() => ws.terminate(), 5000);
      ws.on("close", () => {
        clearTimeout(timer);
        active.delete(ws);
        if (!active.size) reader.idle();
      });
      ws.on("message", (data, binary) => {
        if (binary) return ws.close(1003);
        let msg;
        try {
          msg = JSON.parse(data.toString());
        } catch {
          return ws.close(1007);
        }
        if (!active.has(ws)) {
          if (msg?.token !== token) return ws.close(4001);
          clearTimeout(timer);
          active.add(ws);
          ws.send(
            JSON.stringify({
              actions: actions.map(({ id, label, icon, confirm }) => ({
                id,
                label,
                icon,
                confirm,
              })),
              metrics: latest,
            }),
          );
          return;
        }
        const a = actions.find((a) => a.id === msg?.id);
        if (!a || Object.keys(msg).length !== 1) return ws.close(1008);
        const reply = (status: string) => {
          if (ws.readyState === 1) ws.send(JSON.stringify({ status }));
        };
        if (Date.now() - lastAction < 500 || busy.has(a.id))
          return reply("Busy · try again");
        lastAction = Date.now();
        busy.add(a.id);
        execute(a)
          .then(
            () => reply(a.label + " · OK"),
            () => reply(a.label + " · failed"),
          )
          .finally(() => busy.delete(a.id));
      });
    });
  });
  server.listen(port, ip, () => {
    if (loop) reader.begin();
    console.log(
      loop
        ? "Pair locally at http://" + host + "/pair"
        : "Listening on " + host,
    );
  });
}
bind(local);
if (adapter) bind(adapter.address);
async function tick() {
  if (active.size) {
    try {
      latest = await sampler.sample();
      for (const ws of active)
        if (ws.readyState === 1 && ws.bufferedAmount < 4096)
          ws.send(JSON.stringify({ metrics: latest }));
    } catch {
      console.warn("Sample unavailable");
    }
  }
  setTimeout(tick, 1000);
}
void tick();
const alive = new WeakSet<WebSocket>();
setInterval(() => {
  for (const ws of active) {
    if (alive.has(ws)) {
      ws.terminate();
      continue;
    }
    alive.add(ws);
    ws.once("pong", () => alive.delete(ws));
    ws.ping();
  }
}, 15000);
