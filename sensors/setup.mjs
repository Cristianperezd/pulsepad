import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  cpSync,
  copyFileSync,
  mkdirSync,
  writeFileSync,
  rmSync,
} from "node:fs";
import { join, basename } from "node:path";
import { fileURLToPath } from "node:url";
import { unzipSync } from "fflate";
import packages from "./nuget.json" with { type: "json" };

const dir = fileURLToPath(new URL("./bin/windows/", import.meta.url));
const exe = join(dir, "Pulsepad.Sensors.exe");
const notices = join(dir, "docs", "licenses");
async function install() {
  mkdirSync(dir, { recursive: true });
  rmSync(exe, { force: true });
  cpSync(new URL("../docs/licenses/", import.meta.url), notices, {
    recursive: true,
  });
  copyFileSync(
    new URL("../THIRD_PARTY_NOTICES.md", import.meta.url),
    join(dir, "THIRD_PARTY_NOTICES.md"),
  );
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
      // Keep package notices beside the DLLs, never extract arbitrary paths.
      const notice = /^(?:license|third-party-notices)\.txt$/i;
      const files = unzipSync(data, {
        filter: (entry) => entry.name === file || notice.test(entry.name),
      });
      const dll = files[file];
      if (!dll) throw Error("Missing " + file);
      for (const [path, contents] of Object.entries(files)) {
        if (notice.test(path))
          writeFileSync(
            join(notices, name + "-" + version + "-" + path),
            contents,
          );
      }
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
