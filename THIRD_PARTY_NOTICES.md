# Third-party notices

Pulsepad's original code is MIT-licensed. Dependencies retain their own licenses. The repository contains source and setup instructions. During setup npm and NuGet packages are downloaded from their respective registries.

## Windows sensor reader

The reader loads unmodified DLLs. The table links to the sources identified by the pinned packages. The [Mozilla Public License 2.0](docs/licenses/MPL-2.0.txt) applies to the MPL components below.

| Component | Version | Attribution and source | License |
| --- | --- | --- | --- |
| LibreHardwareMonitorLib | 0.9.7-pre795 | [LibreHardwareMonitor contributors](https://github.com/LibreHardwareMonitor/LibreHardwareMonitor/tree/825536d1f9fbee053c1bd93a3f43dc3d562bcf88) | MPL-2.0 |
| BlackSharp.Core | 1.3.3 | [Florian K.](https://github.com/Blacktempel/BlackSharp/tree/b6b5d1b9c3f859bfcbd3e2082b29b2a2ed008b94) | MPL-2.0 |
| BlackSharp.Driver, including the HAWK Windows driver | 1.0.0 | [Florian K.](https://github.com/Blacktempel/BlackSharp.Driver/tree/93be4756c4918f81dd69fa23a112a39d57f39133) | MPL-2.0 |
| BlackSharp.Hardware.Abstractions, Chipset, Localization, Memory and Storage | 1.0.0 | [Florian K.](https://github.com/Blacktempel/BlackSharp.Hardware/tree/8aa8767c6ba6ae57b966498a82d048848ea8e448) | MPL-2.0 |
| HIDSharp | 2.6.4 | [James F. Bellinger, 2010–2025](https://software.seekye.com/hidsharp) | [Apache-2.0](docs/licenses/HIDSharp.txt) |
| System.Buffers, System.Memory, System.Numerics.Vectors, System.Runtime.CompilerServices.Unsafe | 4.6.1, 4.6.3, 4.6.1, 6.1.2 | [.NET Foundation and contributors](https://github.com/dotnet/maintenance-packages) | [MIT](docs/licenses/dotnet-MIT.txt) |
| System.CodeDom, System.Threading.AccessControl | 11.0.0 | [.NET Foundation and contributors](https://github.com/dotnet/dotnet) | [MIT](docs/licenses/dotnet-MIT.txt) |
| System.Security.AccessControl, System.Security.Principal.Windows | 6.0.0, 5.0.0 | [.NET Foundation and contributors](https://github.com/dotnet/runtime) | [MIT](docs/licenses/dotnet-MIT.txt) |

LibreHardwareMonitor's [upstream notices](docs/licenses/LibreHardwareMonitor-notices.txt) include [PawnIO.Modules](https://github.com/namazso/PawnIO.Modules) under LGPL-2.1 and the BSD notice for Aga.Controls. The latter is part of the upstream GUI, which Pulsepad does not install. The reader does not install the PawnIO driver.

The Windows setup also preserves license and third-party notice files found at the root of each verified NuGet archive. Keep these files with the DLLs if packaging the reader. Review source availability and redistribution terms before distributing binaries.

## JavaScript and tooling

The npm install retains the original package notices in each package directory. The repository's `package-lock.json` records versions and licenses, including indirect dependencies.

| Package | Attribution | License |
| --- | --- | --- |
| [fflate](https://www.npmjs.com/package/fflate) | Arjun Barrett | MIT |
| [qrcode](https://www.npmjs.com/package/qrcode) | Ryan Day | MIT |
| [systeminformation](https://www.npmjs.com/package/systeminformation) | Sebastian Hildebrandt | MIT |
| [ws](https://www.npmjs.com/package/ws) | Einar Otto Stangvik, Arnout Kazemier, Luigi Pinca and contributors | MIT |
| [tsx](https://www.npmjs.com/package/tsx) | Hiroki Osame | MIT |

Other development packages include Playwright and TypeScript (Apache-2.0), Prettier, esbuild and the type declarations (MIT). Retain package-specific notices when redistributing dependencies.
