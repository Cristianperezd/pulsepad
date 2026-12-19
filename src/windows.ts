import { spawn, type ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname } from "node:path";
import { createInterface } from "node:readline";
import type { LhmReadings } from "./metrics.js";

const exe = fileURLToPath(
  new URL("../sensors/bin/windows/Pulsepad.Sensors.exe", import.meta.url),
);
export function parseReading(line: string): LhmReadings | undefined {
  try {
    const obj = JSON.parse(line);
    const number = (n: unknown, min: number, max: number) =>
      typeof n === "number" && Number.isFinite(n) && n >= min && n <= max
        ? n
        : null;
    return {
      cpuTemp: number(obj.cpuTemp, 0.1, 149.9),
      gpuTemp: number(obj.gpuTemp, 0.1, 149.9),
      gpu: number(obj.gpu, 0, 100),
    };
  } catch {
    return undefined;
  }
}

export function windowsReader(advanced: boolean) {
  let child: ChildProcess | undefined;
  let retryAt = 0,
    updated = 0;
  let latest: LhmReadings | undefined;
  const supported =
    process.platform === "win32" &&
    process.arch === "x64" &&
    process.env.PULSEPAD_NATIVE !== "0";
  const installed = supported && existsSync(exe);
  if (supported && !installed)
    console.warn("Sensor helper missing. Run npm run sensors:setup to retry.");
  function start() {
    if (!installed || child || Date.now() < retryAt) return;
    if (advanced)
      console.log("Requesting sensor access for Pulsepad.Sensors.exe only…");
    const proc = spawn(exe, advanced ? ["--advanced"] : [], {
      cwd: dirname(exe),
      windowsHide: true,
      stdio: ["pipe", "pipe", "inherit"],
    });
    child = proc;
    proc.on("error", () => console.warn("Could not start sensor reader"));
    proc.on("close", () => {
      if (child !== proc) return;
      child = undefined;
      latest = undefined;
      // Never repeat a UAC prompt automatically.
      retryAt = advanced ? Infinity : Date.now() + 60000;
      console.warn("Sensor reader stopped. Using standard metrics.");
    });
    createInterface({ input: proc.stdout }).on("line", (line) => {
      if (child !== proc) return;
      const next = parseReading(line);
      if (!next) return;
      if (!latest)
        console.log(
          "Windows sensors connected. CPU temperature " +
            (next.cpuTemp == null ? "unavailable" : next.cpuTemp + " °C"),
        );
      latest = next;
      updated = Date.now();
    });
  }
  return {
    begin() {
      if (advanced) start();
    },
    read() {
      if (!advanced) start();
      return Date.now() - updated < 7000 ? latest : undefined;
    },
    idle() {
      if (!advanced && child) {
        child.stdin?.end();
        child = undefined;
        latest = undefined;
      }
    },
  };
}
