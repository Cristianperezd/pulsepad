import { test } from "node:test";
import assert from "node:assert/strict";
import {
  createSampler,
  lhmPort,
  parseLhm,
  type CpuTimes,
  type SiLike,
} from "../src/metrics.js";

const KEYS = [
  "cpu",
  "ram",
  "ramUsed",
  "ramTotal",
  "down",
  "up",
  "gpu",
  "cpuTemp",
  "gpuTemp",
  "disk",
];

function cpuSource(seq: CpuTimes[][]): () => Array<{ times: CpuTimes }> {
  let i = 0;
  return () =>
    (seq[Math.min(i++, seq.length - 1)] ?? []).map((times) => ({ times }));
}
const t = (busy: number, idle: number): CpuTimes => ({
  user: busy,
  nice: 0,
  sys: 0,
  idle,
  irq: 0,
});

function fakeSi(
  over: Partial<SiLike> = {},
): SiLike & { calls: Record<string, number> } {
  const calls: Record<string, number> = { net: 0, gpu: 0, temp: 0, disk: 0 };
  let rx = 1000;
  return {
    calls,
    networkStats: async () => {
      calls.net!++;
      rx += 2000;
      return [{ iface: "Ethernet", rx_bytes: rx, tx_bytes: rx / 2 }];
    },
    graphics: async () => {
      calls.gpu!++;
      return {
        controllers: [
          { vendor: "Intel" },
          { vendor: "NVIDIA", utilizationGpu: 42, temperatureGpu: 55 },
        ],
      };
    },
    cpuTemperature: async () => {
      calls.temp!++;
      return { main: 61.25 };
    },
    fsSize: async () => {
      calls.disk!++;
      return [
        { fs: "D:", mount: "D:", size: 100, used: 10 },
        { fs: "C:", mount: "C:", size: 200, used: 150 },
      ];
    },
    ...over,
  };
}

function clock(start = 0): {
  now: () => number;
  advance: (ms: number) => void;
} {
  let v = start;
  return { now: () => v, advance: (ms) => (v += ms) };
}

test("returns every metric key with expected values and units", async () => {
  const c = clock();
  const si = fakeSi();
  const s = createSampler({
    si,
    now: c.now,
    platform: "win32",
    env: { SystemDrive: "C:" },
    cpus: cpuSource([
      [t(0, 0), t(0, 0)],
      [t(30, 70), t(50, 50)],
    ]),
    totalmem: () => 16e9,
    freemem: () => 4e9,
  });
  const m1 = await s.sample();
  assert.deepEqual(Object.keys(m1).sort(), [...KEYS].sort());
  assert.equal(m1.cpu, 40);
  assert.equal(m1.ramTotal, 16e9);
  assert.equal(m1.ramUsed, 12e9);
  assert.equal(m1.ram, 75);
  assert.equal(m1.gpu, 42);
  assert.equal(m1.gpuTemp, 55);
  assert.equal(m1.cpuTemp, 61.3);
  assert.equal(m1.disk, 75); // system drive C:, not D:
  assert.equal(m1.down, null); // need two network samples for a rate

  c.advance(1000);
  await s.sample();
  await new Promise((r) => setImmediate(r));
  const m3 = await s.sample();
  assert.equal(m3.down, 2000);
  assert.equal(m3.up, 1000);
});

test("native readings suppress duplicate probes and allow field-level fallback", async () => {
  const si = fakeSi();
  const full = await createSampler({
    si,
    native: () => ({ gpu: 0, cpuTemp: 50, gpuTemp: 39 }),
  }).sample();
  assert.equal(full.gpu, 0);
  assert.equal(full.cpuTemp, 50);
  assert.equal(full.gpuTemp, 39);
  assert.equal(si.calls.gpu, 0);
  assert.equal(si.calls.temp, 0);
  const partial = await createSampler({
    si,
    native: () => ({ gpu: null, cpuTemp: null, gpuTemp: 38 }),
  }).sample();
  assert.equal(partial.gpu, 42);
  assert.equal(partial.cpuTemp, 61.3);
  assert.equal(partial.gpuTemp, 38);
});

test("caches slow metrics by interval and never overlaps refreshes", async () => {
  const c = clock();
  const si = fakeSi();
  const s = createSampler({ si, now: c.now, cpus: () => [] });
  await s.sample();
  await s.sample();
  c.advance(1000);
  await s.sample();
  await new Promise((r) => setImmediate(r));
  assert.equal(si.calls.disk, 1);
  assert.equal(si.calls.temp, 1);
  assert.equal(si.calls.gpu, 1);
  assert.equal(si.calls.net, 2);
  c.advance(30_000);
  await s.sample();
  assert.equal(si.calls.disk, 2);
});

test("missing sensors and failing commands yield null, never throw", async () => {
  const si = fakeSi({
    networkStats: async () => {
      throw new Error("powershell missing");
    },
    graphics: async () => ({ controllers: [{ vendor: "Intel" }] }),
    cpuTemperature: async () => ({ main: null, cores: [] }),
    fsSize: async () => [],
  });
  const s = createSampler({
    si,
    cpus: () => {
      throw new Error("no cpus");
    },
    totalmem: () => 0,
    freemem: () => 0,
  });
  const m = await s.sample();
  for (const k of KEYS) assert.equal(m[k as keyof typeof m], null, k);
});

test("works when systeminformation cannot be loaded", async () => {
  const s = createSampler({
    si: async () => {
      throw new Error("not installed");
    },
    totalmem: () => 8e9,
    freemem: () => 2e9,
  });
  const m = await s.sample();
  assert.equal(m.ram, 75);
  assert.equal(m.gpu, null);
  assert.equal(m.disk, null);
});

test("first sample wait is bounded for slow sources", async () => {
  const si = fakeSi({ graphics: () => new Promise(() => {}) });
  const s = createSampler({ si, firstSampleWaitMs: 50 });
  const start = Date.now();
  const m = await s.sample();
  assert.ok(Date.now() - start < 1000);
  assert.equal(m.gpu, null);
});

test("rejects implausible temperatures", async () => {
  const si = fakeSi({
    cpuTemperature: async () => ({ main: -1, max: 0 }),
    graphics: async () => ({
      controllers: [{ utilizationGpu: 150, temperatureGpu: 999 }],
    }),
  });
  const m = await createSampler({ si }).sample();
  assert.equal(m.cpuTemp, null);
  assert.equal(m.gpuTemp, null);
  assert.equal(m.gpu, 100); // clamped
});

const LHM_TREE = {
  Text: "Sensor",
  Children: [
    {
      Text: "DESKTOP",
      Children: [
        {
          Text: "AMD Ryzen 7 7800X3D",
          ImageURL: "images_icon/cpu.png",
          Children: [
            {
              Text: "Temperatures",
              Children: [
                {
                  Text: "Core (Tctl/Tdie)",
                  Value: "68,5 °C",
                  Type: "Temperature",
                  SensorId: "/amdcpu/0/temperature/2",
                  Children: [],
                },
                {
                  Text: "CCD1 (Tdie)",
                  Value: "66.0 °C",
                  Type: "Temperature",
                  SensorId: "/amdcpu/0/temperature/3",
                  Children: [],
                },
              ],
            },
          ],
        },
        {
          Text: "NVIDIA GeForce RTX 4070",
          ImageURL: "images_icon/nvidia.png",
          Children: [
            {
              Text: "Temperatures",
              Children: [
                { Text: "GPU Hot Spot", Value: "60.0 °C", Children: [] },
                { Text: "GPU Core", Value: "52.0 °C", Children: [] },
              ],
            },
            {
              Text: "Load",
              Children: [{ Text: "GPU Core", Value: "37.0 %", Children: [] }],
            },
          ],
        },
      ],
    },
  ],
};

test("parseLhm extracts CPU/GPU sensors from data.json (new and old formats)", () => {
  assert.deepEqual(parseLhm(LHM_TREE), { cpuTemp: 68.5, gpuTemp: 52, gpu: 37 });
  assert.deepEqual(parseLhm(null), { cpuTemp: null, gpuTemp: null, gpu: null });
  assert.deepEqual(parseLhm({ Children: "bad" }), {
    cpuTemp: null,
    gpuTemp: null,
    gpu: null,
  });
});

test("LHM is only used with PULSEPAD_LHM=1 and only on 127.0.0.1", async () => {
  const urls: string[] = [];
  const fakeFetch = (async (url: string | URL | Request) => {
    urls.push(String(url));
    return new Response(JSON.stringify(LHM_TREE), { status: 200 });
  }) as typeof fetch;
  const si = fakeSi();

  await createSampler({ si, env: {}, fetch: fakeFetch }).sample();
  assert.equal(urls.length, 0);

  const m = await createSampler({
    si,
    env: { PULSEPAD_LHM: "1", PULSEPAD_LHM_PORT: "9000" },
    fetch: fakeFetch,
  }).sample();
  assert.deepEqual(urls, ["http://127.0.0.1:9000/data.json"]);
  assert.equal(m.cpuTemp, 68.5); // LHM overrides systeminformation
  assert.equal(m.gpu, 37);

  urls.length = 0;
  await createSampler({
    si,
    env: { PULSEPAD_LHM: "1", PULSEPAD_LHM_PORT: "evil.com:80" },
    fetch: fakeFetch,
  }).sample();
  assert.equal(urls.length, 0);
});

test("LHM failure falls back to systeminformation values", async () => {
  const fakeFetch = (async () => {
    throw new Error("ECONNREFUSED");
  }) as typeof fetch;
  const m = await createSampler({
    si: fakeSi(),
    env: { PULSEPAD_LHM: "1" },
    fetch: fakeFetch,
  }).sample();
  assert.equal(m.cpuTemp, 61.3);
  assert.equal(m.gpu, 42);
});

test("lhmPort validates the port", () => {
  assert.equal(lhmPort({}), 8085);
  assert.equal(lhmPort({ PULSEPAD_LHM_PORT: "8086" }), 8086);
  assert.equal(lhmPort({ PULSEPAD_LHM_PORT: "0" }), null);
  assert.equal(lhmPort({ PULSEPAD_LHM_PORT: "70000" }), null);
  assert.equal(lhmPort({ PULSEPAD_LHM_PORT: "80; rm" }), null);
});
