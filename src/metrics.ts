/**
 * System metrics sampler tuned for fast (~1 s) steady updates on Windows 11.
 *
 * - CPU and RAM come from `node:os` (no child processes, sub-millisecond).
 * - Network, GPU, temperatures and disk come from `systeminformation`, which on
 *   Windows spawns PowerShell/WMI/nvidia-smi. Those are refreshed in the
 *   background (stale-while-revalidate, single-flight) and `sample()` returns
 *   the latest cached values without waiting on them.
 * - Optional LibreHardwareMonitor (LHM) web server support via PULSEPAD_LHM=1.
 *   Only 127.0.0.1 is ever contacted; the port comes from PULSEPAD_LHM_PORT
 *   (validated integer, default 8085).
 *
 * Every field is `null` when the metric is unavailable. Units: percent (0-100),
 * bytes, bytes/second, degrees Celsius.
 */
import os from "node:os";

export interface Metrics {
  cpu: number | null;
  ram: number | null;
  ramUsed: number | null;
  ramTotal: number | null;
  down: number | null;
  up: number | null;
  gpu: number | null;
  cpuTemp: number | null;
  gpuTemp: number | null;
  disk: number | null;
}

/** Minimal subset of the systeminformation API used here (eases testing). */
export interface SiLike {
  networkStats(iface?: string): Promise<
    Array<{
      iface?: string;
      rx_bytes?: number;
      tx_bytes?: number;
      operstate?: string;
    }>
  >;
  graphics(): Promise<{
    controllers?: Array<{
      utilizationGpu?: number | null;
      temperatureGpu?: number | null;
      vendor?: string;
    }>;
  }>;
  cpuTemperature(): Promise<{
    main?: number | null;
    max?: number | null;
    cores?: number[];
  }>;
  fsSize(): Promise<
    Array<{
      fs?: string;
      mount?: string;
      size?: number;
      used?: number;
      use?: number;
    }>
  >;
}

export interface CpuTimes {
  user: number;
  nice: number;
  sys: number;
  idle: number;
  irq: number;
}

export interface SamplerOptions {
  native?: () => LhmReadings | undefined;
  /** systeminformation implementation; lazily imported when omitted. */
  si?: SiLike | (() => Promise<SiLike>);
  /** CPU time source; defaults to os.cpus(). */
  cpus?: () => Array<{ times: CpuTimes }>;
  totalmem?: () => number;
  freemem?: () => number;
  now?: () => number;
  fetch?: typeof fetch;
  env?: NodeJS.ProcessEnv;
  platform?: NodeJS.Platform;
  /** Refresh intervals in ms. */
  intervals?: Partial<Record<SlowKey, number>>;
  /** Max time the very first sample() waits for slow metrics (ms). */
  firstSampleWaitMs?: number;
  /** Timeout for a single LHM HTTP request (ms). */
  lhmTimeoutMs?: number;
}

type SlowKey = "net" | "gpu" | "temp" | "disk" | "lhm";

const DEFAULT_INTERVALS: Record<SlowKey, number> = {
  net: 1000,
  gpu: 2000,
  temp: 5000,
  disk: 30_000,
  lhm: 1000,
};

const NULL_METRICS: Metrics = {
  cpu: null,
  ram: null,
  ramUsed: null,
  ramTotal: null,
  down: null,
  up: null,
  gpu: null,
  cpuTemp: null,
  gpuTemp: null,
  disk: null,
};

function finite(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

function pct(v: unknown): number | null {
  const n = finite(v);
  if (n === null) return null;
  return Math.round(Math.min(100, Math.max(0, n)) * 10) / 10;
}

function celsius(v: unknown): number | null {
  const n = finite(v);
  // Reject sentinel/garbage readings (0, negative, absurdly high).
  if (n === null || n <= 0 || n >= 150) return null;
  return Math.round(n * 10) / 10;
}

function sumTimes(t: CpuTimes): { idle: number; total: number } {
  return { idle: t.idle, total: t.user + t.nice + t.sys + t.idle + t.irq };
}

/** Validated LHM port, or null when the env value is not a valid TCP port. */
export function lhmPort(env: NodeJS.ProcessEnv): number | null {
  const raw = env.PULSEPAD_LHM_PORT;
  if (raw === undefined || raw === "") return 8085;
  if (!/^\d{1,5}$/.test(raw)) return null;
  const port = Number(raw);
  return port >= 1 && port <= 65535 ? port : null;
}

export interface LhmReadings {
  cpuTemp: number | null;
  gpuTemp: number | null;
  gpu: number | null;
}

interface LhmNode {
  Text?: unknown;
  Value?: unknown;
  Type?: unknown;
  SensorId?: unknown;
  ImageURL?: unknown;
  Children?: unknown;
}

function lhmNumber(v: unknown): number | null {
  if (typeof v === "number") return finite(v);
  if (typeof v !== "string") return null;
  const n = Number.parseFloat(v.replace(",", "."));
  return Number.isFinite(n) ? n : null;
}

type HwKind = "cpu" | "gpu" | null;

function hwKindOf(node: LhmNode): HwKind {
  const id =
    typeof node.SensorId === "string" ? node.SensorId.toLowerCase() : "";
  if (/^\/(amdcpu|intelcpu)\//.test(id)) return "cpu";
  if (
    /^\/gpu-(nvidia|amd|intel)\//.test(id) ||
    /^\/(nvidiagpu|atigpu|intelgpu)\//.test(id)
  )
    return "gpu";
  const img =
    typeof node.ImageURL === "string" ? node.ImageURL.toLowerCase() : "";
  if (img.includes("cpu")) return "cpu";
  if (
    img.includes("nvidia") ||
    img.includes("ati") ||
    img.includes("amd") ||
    img.includes("gpu")
  )
    return "gpu";
  return null;
}

function sensorType(node: LhmNode, parentText: string): string {
  if (typeof node.Type === "string") return node.Type.toLowerCase();
  const id =
    typeof node.SensorId === "string" ? node.SensorId.toLowerCase() : "";
  const m = /\/(temperature|load)\//.exec(id);
  if (m?.[1]) return m[1];
  // Old LHM builds: sensors are grouped under "Temperatures" / "Load" nodes.
  const p = parentText.toLowerCase();
  if (p.startsWith("temperature")) return "temperature";
  if (p.startsWith("load")) return "load";
  return "";
}

/** Extract CPU/GPU readings from LibreHardwareMonitor's /data.json tree. */
export function parseLhm(root: unknown): LhmReadings {
  const cpuTemps: Array<{ name: string; v: number }> = [];
  const gpuTemps: Array<{ name: string; v: number }> = [];
  const gpuLoads: Array<{ name: string; v: number }> = [];

  const walk = (
    node: unknown,
    kind: HwKind,
    parentText: string,
    depth: number,
  ): void => {
    if (!node || typeof node !== "object" || depth > 16) return;
    const n = node as LhmNode;
    const k = hwKindOf(n) ?? kind;
    const text = typeof n.Text === "string" ? n.Text : "";
    const children = Array.isArray(n.Children) ? n.Children : [];
    if (children.length === 0 && k) {
      const type = sensorType(n, parentText);
      const v = lhmNumber(n.Value);
      if (v !== null) {
        const name = text.toLowerCase();
        if (type === "temperature" && k === "cpu") cpuTemps.push({ name, v });
        else if (type === "temperature" && k === "gpu")
          gpuTemps.push({ name, v });
        else if (type === "load" && k === "gpu") gpuLoads.push({ name, v });
      }
    }
    for (const c of children) walk(c, k, text, depth + 1);
  };
  walk(root, null, "", 0);

  const pick = (
    list: Array<{ name: string; v: number }>,
    prefs: string[],
  ): number | null => {
    for (const p of prefs) {
      const hit = list.find((s) => s.name.includes(p));
      if (hit) return hit.v;
    }
    return list[0]?.v ?? null;
  };

  return {
    cpuTemp: celsius(
      pick(cpuTemps, ["package", "tctl", "tdie", "core average", "core max"]),
    ),
    gpuTemp: celsius(pick(gpuTemps, ["gpu core", "core", "hot spot"])),
    gpu: pct(pick(gpuLoads, ["gpu core", "d3d 3d", "core"])),
  };
}

export interface Sampler {
  sample(): Promise<Metrics>;
}

export function createSampler(opts: SamplerOptions = {}): Sampler {
  const env = opts.env ?? process.env;
  const platform = opts.platform ?? process.platform;
  const now = opts.now ?? (() => performance.now());
  const cpus = opts.cpus ?? (() => os.cpus());
  const totalmem = opts.totalmem ?? (() => os.totalmem());
  const freemem = opts.freemem ?? (() => os.freemem());
  const fetchImpl = opts.fetch ?? globalThis.fetch;
  const intervals = { ...DEFAULT_INTERVALS, ...opts.intervals };
  const firstWait = opts.firstSampleWaitMs ?? 1500;
  const lhmTimeout = opts.lhmTimeoutMs ?? 800;
  const lhmEnabled = env.PULSEPAD_LHM === "1";
  const port = lhmEnabled ? lhmPort(env) : null;

  let siPromise: Promise<SiLike | null> | null = null;
  const getSi = (): Promise<SiLike | null> => {
    if (!siPromise) {
      const src = opts.si;
      siPromise = (async () => {
        try {
          if (typeof src === "function") return await src();
          if (src) return src;
          const mod = (await import("systeminformation")) as unknown as {
            default?: SiLike;
          } & SiLike;
          return mod.default ?? mod;
        } catch {
          return null;
        }
      })();
    }
    return siPromise;
  };

  // ---- CPU (delta of os.cpus() times since previous sample) ----
  const readCpu = (): { idle: number; total: number } | null => {
    try {
      const list = cpus();
      if (!list.length) return null;
      let idle = 0;
      let total = 0;
      for (const c of list) {
        const s = sumTimes(c.times);
        idle += s.idle;
        total += s.total;
      }
      return { idle, total };
    } catch {
      return null;
    }
  };
  let prevCpu = readCpu();
  let lastCpuPct: number | null = null;

  // ---- Slow, cached metrics ----
  const cache: Metrics = { ...NULL_METRICS };
  let native: LhmReadings | undefined;
  const lhm: LhmReadings = { cpuTemp: null, gpuTemp: null, gpu: null };
  const lastRun: Partial<Record<SlowKey, number>> = {};
  const inflight: Partial<Record<SlowKey, Promise<void>>> = {};
  let prevNet: { rx: number; tx: number; t: number } | null = null;

  const refreshers: Record<SlowKey, () => Promise<void>> = {
    net: async () => {
      const si = await getSi();
      if (!si) return;
      const stats = await si.networkStats("*");
      const t = now();
      let rx = 0;
      let tx = 0;
      let any = false;
      for (const s of stats) {
        const r = finite(s.rx_bytes);
        const w = finite(s.tx_bytes);
        if (r === null || w === null) continue;
        rx += r;
        tx += w;
        any = true;
      }
      if (!any) {
        cache.down = cache.up = null;
        prevNet = null;
        return;
      }
      if (prevNet && t > prevNet.t && rx >= prevNet.rx && tx >= prevNet.tx) {
        const dt = (t - prevNet.t) / 1000;
        cache.down = Math.round((rx - prevNet.rx) / dt);
        cache.up = Math.round((tx - prevNet.tx) / dt);
      }
      // Counter reset (interface change): keep the last rate, re-baseline.
      prevNet = { rx, tx, t };
    },
    gpu: async () => {
      if (native?.gpu != null && native.gpuTemp != null) return;
      const si = await getSi();
      if (!si) return;
      const g = await si.graphics();
      const ctrls = g.controllers ?? [];
      // Prefer a controller that actually reports utilization (discrete GPU).
      const withUtil = ctrls.find((c) => finite(c.utilizationGpu) !== null);
      const withTemp = ctrls.find((c) => celsius(c.temperatureGpu) !== null);
      cache.gpu = pct(withUtil?.utilizationGpu);
      cache.gpuTemp = celsius(withTemp?.temperatureGpu);
    },
    temp: async () => {
      if (native?.cpuTemp != null) return;
      const si = await getSi();
      if (!si) return;
      const t = await si.cpuTemperature();
      cache.cpuTemp =
        celsius(t.main) ??
        celsius(t.max) ??
        celsius(t.cores?.length ? Math.max(...t.cores) : null);
    },
    disk: async () => {
      const si = await getSi();
      if (!si) return;
      const list = await si.fsSize();
      const sysDrive = (
        platform === "win32" ? (env.SystemDrive ?? "C:") : "/"
      ).toUpperCase();
      const norm = (s: string | undefined): string =>
        (s ?? "").replace(/[\\/]+$/, "").toUpperCase() || "/";
      const target =
        list.find(
          (d) => norm(d.mount) === sysDrive || norm(d.fs) === sysDrive,
        ) ?? list.find((d) => finite(d.size) !== null && (d.size ?? 0) > 0);
      if (!target) {
        cache.disk = null;
        return;
      }
      const size = finite(target.size);
      const used = finite(target.used);
      cache.disk =
        size && used !== null ? pct((used / size) * 100) : pct(target.use);
    },
    lhm: async () => {
      if (port === null || typeof fetchImpl !== "function") return;
      try {
        const res = await fetchImpl(`http://127.0.0.1:${port}/data.json`, {
          signal: AbortSignal.timeout(lhmTimeout),
          redirect: "error",
        });
        if (!res.ok) throw new Error(`LHM HTTP ${res.status}`);
        Object.assign(lhm, parseLhm(await res.json()));
      } catch {
        lhm.cpuTemp = lhm.gpuTemp = lhm.gpu = null;
      }
    },
  };

  const kick = (key: SlowKey, t: number): Promise<void> | undefined => {
    if (key === "lhm" && port === null) return undefined;
    if (inflight[key]) return inflight[key];
    const last = lastRun[key];
    if (last !== undefined && t - last < intervals[key]) return undefined;
    lastRun[key] = t;
    const p = refreshers[key]()
      .catch(() => {
        // Sensor missing or command failed: leave the metric null/stale-free.
        if (key === "net") cache.down = cache.up = null;
        if (key === "gpu") cache.gpu = cache.gpuTemp = null;
        if (key === "temp") cache.cpuTemp = null;
        if (key === "disk") cache.disk = null;
      })
      .finally(() => {
        delete inflight[key];
      });
    inflight[key] = p;
    return p;
  };

  let first = true;

  return {
    async sample(): Promise<Metrics> {
      native = opts.native?.();
      const t = now();
      const pending: Promise<void>[] = [];
      for (const key of Object.keys(intervals) as SlowKey[]) {
        const p = kick(key, t);
        if (p) pending.push(p);
      }
      if (first) {
        first = false;
        // Give slow sources one bounded chance so the first frame is populated.
        let timer: NodeJS.Timeout | undefined;
        await Promise.race([
          Promise.allSettled(pending),
          new Promise<void>((r) => {
            timer = setTimeout(r, firstWait);
            timer.unref?.();
          }),
        ]);
        if (timer) clearTimeout(timer);
      }

      const cur = readCpu();
      if (cur && prevCpu) {
        const dTotal = cur.total - prevCpu.total;
        const dIdle = cur.idle - prevCpu.idle;
        if (dTotal > 0) lastCpuPct = pct((1 - dIdle / dTotal) * 100);
      }
      if (cur) prevCpu = cur;

      let ramTotal: number | null = null;
      let ramUsed: number | null = null;
      try {
        ramTotal = finite(totalmem());
        const free = finite(freemem());
        if (ramTotal !== null && ramTotal > 0 && free !== null)
          ramUsed = Math.max(0, ramTotal - free);
      } catch {
        // leave null
      }

      return {
        cpu: lastCpuPct,
        ram:
          ramTotal && ramUsed !== null ? pct((ramUsed / ramTotal) * 100) : null,
        ramUsed,
        ramTotal: ramTotal && ramTotal > 0 ? ramTotal : null,
        down: cache.down,
        up: cache.up,
        gpu: native?.gpu ?? lhm.gpu ?? cache.gpu,
        cpuTemp: native?.cpuTemp ?? lhm.cpuTemp ?? cache.cpuTemp,
        gpuTemp: native?.gpuTemp ?? lhm.gpuTemp ?? cache.gpuTemp,
        disk: cache.disk,
      };
    },
  };
}

let defaultSampler: Sampler | null = null;

/** Sample current system metrics using a shared, lazily created sampler. */
export async function sample(): Promise<Metrics> {
  defaultSampler ??= createSampler();
  return defaultSampler.sample();
}
