import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync, rmSync } from "node:fs";
import { join, basename } from "node:path";
import { fileURLToPath } from "node:url";
import { unzipSync } from "fflate";
import packages from "./nuget.json" with { type: "json" };

const dir = fileURLToPath(new URL("./bin/windows/", import.meta.url));
const exe = join(dir, "Pulsepad.Sensors.exe");
async function install() {
  mkdirSync(dir, { recursive: true });
  rmSync(exe, { force: true });
  const pending = [...packages];
  async function worker() {
    while (pending.length) {
      const { name, version, file, sha256 } = pending.pop();
      const url = `https://api.nuget.org/v3-flatcontainer/${name}/${version}/${name}.${version}.nupkg`;
      const response = await fetch(url, { signal: AbortSignal.timeout(30000) });
      if (!response.ok) throw Error(name + " HTTP " + response.status);
      const data = new Uint8Array(await response.arrayBuffer());
      if (createHash("sha256").update(data).digest("hex") !== sha256)
        throw Error("Checksum mismatch for " + name);
      const dll = unzipSync(data, { filter: (entry) => entry.name === file })[
        file
      ];
      if (!dll) throw Error("Missing " + file);
      writeFileSync(join(dir, basename(file)), dll);
    }
  }
  await Promise.all(Array.from({ length: 4 }, worker));
  const csc = join(
    process.env.SystemRoot,
    "Microsoft.NET",
    "Framework64",
    "v4.0.30319",
    "csc.exe",
  );
  execFileSync(
    csc,
    [
      "/nologo",
      "/optimize+",
      "/platform:x64",
      "/target:exe",
      "/out:" + exe,
      "/reference:LibreHardwareMonitorLib.dll",
      fileURLToPath(new URL("./Program.cs", import.meta.url)),
    ],
    { cwd: dir, windowsHide: true, stdio: "inherit" },
  );
}
if (process.platform === "win32" && process.arch === "x64") {
  try {
    await install();
  } catch (e) {
    console.warn(
      "Windows sensors unavailable. Using standard metrics.",
      e.message,
    );
    if (process.argv.includes("--strict")) process.exitCode = 1;
  }
}
