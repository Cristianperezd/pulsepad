import { execFile } from "node:child_process";
import { readFileSync, existsSync } from "node:fs";
const keys = {
  playPause: 179,
  mute: 173,
  volumeUp: 175,
  volumeDown: 174,
  next: 176,
  previous: 177,
};
type Action = { id: string; label: string; icon: string; confirm?: boolean } & (
  | { type: "media"; key: keyof typeof keys }
  | { type: "app" | "command"; program: string; args?: string[] }
  | { type: "url"; url: string }
  | { type: "shortcut"; keys: string }
);
export function parseActions(input: unknown): Action[] {
  const ids = new Set();
  if (!Array.isArray(input) || !input.length || input.length > 12)
    throw Error("Configure 1 to 12 actions");
  for (const a of input) {
    if (
      !a ||
      typeof a.id !== "string" ||
      !/^[-a-z0-9_]{1,32}$/.test(a.id) ||
      ids.has(a.id) ||
      typeof a.label !== "string" ||
      !a.label.trim() ||
      typeof a.icon !== "string" ||
      (a.confirm !== undefined && typeof a.confirm !== "boolean")
    )
      throw Error("Invalid or duplicate action");
    ids.add(a.id);
    switch (a.type) {
      case "media":
        if (typeof a.key === "string" && Object.hasOwn(keys, a.key)) continue;
        break;
      case "shortcut":
        if (typeof a.keys === "string" && a.keys) continue;
        break;
      case "url":
        if (
          typeof a.url === "string" &&
          ["http:", "https:"].includes(new URL(a.url).protocol)
        )
          continue;
        break;
      case "command":
      case "app":
        if (
          typeof a.program === "string" &&
          a.program &&
          (a.args === undefined ||
            (Array.isArray(a.args) &&
              a.args.every((v: unknown) => typeof v === "string")))
        )
          continue;
        break;
    }
    throw Error("Invalid action: " + a.id);
  }
  return input;
}
export function loadActions() {
  const custom = existsSync("actions.json");
  if (!custom && process.platform !== "win32")
    return parseActions(
      ["GitHub", "MDN", "Node.js"].map((label, i) => ({
        label,
        id: "link" + i,
        icon: "link",
        type: "url",
        url: [
          "https://github.com",
          "https://developer.mozilla.org",
          "https://nodejs.org",
        ][i],
      })),
    );
  return parseActions(
    JSON.parse(
      readFileSync(
        custom ? "actions.json" : "actions.example.json",
        "utf8",
      ).replace(/^\uFEFF/, ""),
    ),
  );
}
export function execute(a: Action): Promise<void> {
  const run = (file: string, args: string[]) =>
    new Promise<void>((resolve, reject) => {
      const child = execFile(file, args, { windowsHide: true }, (err) =>
        err ? reject(err) : resolve(),
      );
      if (a.type === "app") child.once("spawn", () => resolve());
    });
  const ps = (script: string) =>
    run("powershell.exe", [
      "-NoProfile",
      "-NonInteractive",
      "-Command",
      "$ErrorActionPreference='Stop'; " + script,
    ]);
  if (a.type === "app" || a.type === "command")
    return run(a.program, a.args ?? []);
  if (a.type === "url")
    return process.platform === "win32"
      ? ps(
          "Start-Process -FilePath '" +
            new URL(a.url).href.replaceAll("'", "''") +
            "'",
        )
      : run(process.platform === "darwin" ? "open" : "xdg-open", [a.url]);
  if (process.platform !== "win32")
    return Promise.reject(Error("Windows only"));
  if (a.type === "shortcut")
    return ps(
      "(New-Object -ComObject WScript.Shell).SendKeys('" +
        a.keys.replaceAll("'", "''") +
        "')",
    );
  if (a.type !== "media") throw Error("Unknown action");
  const code = keys[a.key];
  return ps(
    `Add-Type -Namespace Pulse -Name Media -MemberDefinition '[System.Runtime.InteropServices.DllImport("user32.dll")] public static extern void keybd_event(byte key, byte scan, uint flags, System.UIntPtr extra);'; [Pulse.Media]::keybd_event(${code},0,1,[UIntPtr]::Zero); [Pulse.Media]::keybd_event(${code},0,3,[UIntPtr]::Zero)`,
  );
}
