# Pulsepad

Turn a spare phone into a live PC monitor and a row of touch controls. Start Pulsepad on your computer and scan a QR code. The phone only needs a browser.

![Pulsepad showing CPU, GPU, memory, network traffic and three Windows actions](docs/live.gif)

[Landscape screenshot](docs/landscape.png) · [Portrait screenshot](docs/portrait.png) · [MIT license](LICENSE) · [Third-party notices](THIRD_PARTY_NOTICES.md)

## Two-minute setup

Use Node.js 24 or newer, Git and a trusted home network. Start from a regular desktop session with no administrator privileges.

```sh
git clone https://github.com/Cristianperezd/pulsepad.git
cd pulsepad
npm ci
npm run lan
```

1. On the **PC**, open [the pairing page](http://127.0.0.1:8787/pair).
2. Connect your phone to the same network and scan the QR code. Keep the terminal running.
3. Rotate the phone to switch layouts and tap the top-right button for fullscreen. For a permanent desk display, [keep Android awake while charging](#keep-android-awake-while-charging).

For a **PC-only preview**, run `npm start` instead and choose **Open on this PC** on the pairing page. Stop either server with Ctrl+C. Every restart generates a fresh token, so scan again.

Windows 11 is the primary target. The initial phone target is an OPPO CPH2065 running Android 12. The layout has been tested in desktop Chromium at phone sizes. Physical device testing is pending. Linux and macOS have experimental support with three URL buttons by default.

## Keep Android awake while charging

On an OPPO running ColorOS 12.1, try these steps. Menu labels vary by language and firmware.

1. Open **Settings → About device → Version**. Tap **Build number** (sometimes **Version number**) seven times and enter the phone PIN if prompted.
2. Open **Settings → System settings → Developer options**. Enable **Stay awake** or **Keep screen on while charging**. Leave USB debugging and OEM unlocking off.
3. Connect power, open Pulsepad in a regular browser tab and tap fullscreen. Wait longer than the normal screen timeout to check the setting. Unplugging restores normal timeout behavior.

This setting affects every app while charging. Use a dedicated phone, keep the screen lock enabled and lock it manually when unattended. For a desk setup, start with low brightness, landscape orientation and Do Not Disturb. Keep the device ventilated and use a charging limit if your firmware offers one.

Fullscreen alone does not prevent sleep. The browser's Screen Wake Lock API requires a secure context, which the default HTTP LAN address does not provide. No kiosk app is needed for the charging setting.

[OPPO developer options](https://support.oppo.com/en/answer/?aid=neu7554) · [Android Stay awake](https://developer.android.com/studio/debug/dev-options) · [Browser wake locks](https://developer.mozilla.org/en-US/docs/Web/API/Screen_Wake_Lock_API)

## Windows temperatures

On Windows x64, `npm ci` downloads pinned libraries from NuGet, verifies each SHA-256 digest and builds the sensor reader with the .NET Framework compiler included with Windows 11. No separate monitoring app, .NET SDK or sensor web server is required.

For CPU package temperature on systems that need low-level access, start Pulsepad from a **regular** terminal with this command instead of `npm run lan`.

```sh
npm run lan -- --sensors
```

Approve the Windows prompt for **Pulsepad.Sensors.exe** only if you trust this checkout and its dependencies. The locally built reader is unsigned. It uses [LibreHardwareMonitorLib](https://www.nuget.org/packages/LibreHardwareMonitorLib/0.9.7-pre795) (a pinned prerelease) and the [HAWK driver](https://github.com/Blacktempel/BlackSharp.Driver) to read hardware. Windows registers the driver as an on-demand service. Only the sensor writer runs elevated. It sends readings over a one-way pipe and stays active until the server exits. The server and all desktop actions keep your normal permissions.

Declining the prompt leaves standard metrics available. Coverage depends on hardware and Windows policy. Never disable Windows security features to enable a sensor. The default mode runs without a UAC prompt and stops the helper when the last client disconnects.

If setup was skipped or failed, stop Pulsepad and run `npm run sensors:setup`. Set `PULSEPAD_NATIVE=0` to disable the reader at runtime. Other platforms use systeminformation.

## What the numbers mean

- CPU and memory update about once per second while a client is connected. Memory shows used and total GiB.
- Network shows combined receive speed across interfaces, with upload underneath. The chart follows downloads. Virtual adapters can cause double counting.
- The Windows reader refreshes CPU temperature, GPU temperature and GPU load about every two seconds. The fallback checks CPU temperature every five seconds. A dash means the reading is unavailable or warming up.
- Disk shows space used on the system volume, refreshed every 30 seconds. Each graph keeps up to 60 samples in the browser.

Existing LibreHardwareMonitor users can still opt into the loopback HTTP fallback with `PULSEPAD_LHM=1` and `PULSEPAD_LHM_PORT` (default 8085). Native readings take priority. Missing fields fall back individually.

## Customize the buttons

Copy [actions.example.json](actions.example.json) to `actions.json`, edit the copy on the PC and restart. Git ignores the copy. Use 1–12 entries with unique lowercase IDs. Three buttons fit on a small landscape screen. More rows may require scrolling.

```json
[
  { "id": "music", "label": "Next track", "icon": "play", "type": "media", "key": "next" },
  { "id": "editor", "label": "Editor", "icon": "link", "type": "app", "program": "notepad.exe" },
  { "id": "lock", "label": "Lock PC", "icon": "link", "type": "command", "program": "rundll32.exe", "args": ["user32.dll,LockWorkStation"], "confirm": true }
]
```

| Type | Settings |
| --- | --- |
| media | Windows media key in `key`. Choose `playPause`, `mute`, `volumeUp`, `volumeDown`, `previous` or `next`. |
| shortcut | Windows WScript SendKeys string in `keys`, such as `^s` for Ctrl+S. Targets the foreground window. |
| app | Executable path in `program` and optional string array in `args`. Reports success on launch. |
| command | Same fields as app. Waits for the process to finish. For a script, supply its interpreter as the program and the script path as an argument. |
| url | HTTP or HTTPS address in `url`. Opens on the PC. |

Icons include `play`, `sound`, `calc`, `link`, `cpu`, `gpu`, `ram` and `down`. Optional `confirm: true` adds a browser prompt against accidental taps. This is a convenience, not an authorization check.

## Network and security

**Use only on a trusted LAN.** HTTP and WebSocket traffic is unencrypted. Anyone who intercepts the token or controls a paired phone can trigger every configured action. Avoid sensitive actions, secrets, elevated privileges, public Wi-Fi, port forwarding and public tunnels.

- The QR page and image are loopback-only. The browser removes the token from the URL fragment and stores it in local storage. Restart the server to revoke all clients.
- LAN mode binds to one private IPv4 address and loopback. Peers must be on the selected subnet. The server checks Host and Origin, authenticates the socket, and accepts only a configured action ID. Commands and arguments stay on the PC.
- If the QR points to a VPN or virtual adapter, set `$env:PULSEPAD_IP` to the PC's home-network IPv4 address in PowerShell before starting. Set `PORT` to change 8787.
- If the phone cannot connect, check guest Wi-Fi isolation and the Windows firewall. Only allow the chosen TCP port from your trusted subnet. Leave the firewall enabled.
- Fullscreen requires a tap. Plain LAN HTTP does not provide a secure context for browser wake locks or offline service workers.

## Development

```sh
npm run check
npm test
```

With a server running on the default port, run `node tests/panel.mjs` for the touch layout and fullscreen smoke test. It uses installed Microsoft Edge by default. Set `BROWSER_CHANNEL=chrome` for Google Chrome. The test does not trigger desktop actions.

Contributions are welcome. Include the OS, browser, phone viewport and missing sensor names when reporting issues. Keep QR codes, pairing links and private action files out of reports. Use Conventional Commits such as `feat(panel): add a clock`.
