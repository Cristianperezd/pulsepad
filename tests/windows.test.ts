import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { parseReading } from "../src/windows.js";
test("invalid native data never overrides valid fallback sensors", () => {
  assert.equal(parseReading("bad input"), undefined);
  assert.deepEqual(parseReading('{"gpu":101,"cpuTemp":"52","gpuTemp":0}'), {
    gpu: null,
    cpuTemp: null,
    gpuTemp: null,
  });
  assert.deepEqual(parseReading('{"gpu":0,"cpuTemp":45.3,"gpuTemp":41}'), {
    gpu: 0,
    cpuTemp: 45.3,
    gpuTemp: 41,
  });
});
test(
  "Windows sensor IPC works without elevation",
  {
    skip:
      process.platform !== "win32" ||
      process.arch !== "x64" ||
      process.env.PULSEPAD_NATIVE === "0",
  },
  () => {
    const line = execFileSync(
      "sensors/bin/windows/Pulsepad.Sensors.exe",
      ["--test-pipe"],
      { windowsHide: true, timeout: 25000, encoding: "utf8" },
    );
    assert.deepEqual(Object.keys(JSON.parse(line)).sort(), [
      "cpuTemp",
      "gpu",
      "gpuTemp",
    ]);
  },
);
