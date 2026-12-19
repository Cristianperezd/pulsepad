// Built with the .NET Framework compiler included with Windows 11.
using System;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.IO.Pipes;
using System.Linq;
using System.Security.Principal;
using System.Threading;
using LibreHardwareMonitor.Hardware;
using LibreHardwareMonitor.KernelDriver;

class Program
{
    static string Value(IHardware hw, SensorType type, params string[] names)
    {
        if (hw != null)
            foreach (string name in names)
            {
                var sensor = hw.Sensors.FirstOrDefault(s => s.SensorType == type &&
                    s.Name == name && s.Value.HasValue && !float.IsNaN(s.Value.Value) &&
                    !float.IsInfinity(s.Value.Value));
                if (sensor != null) return sensor.Value.Value.ToString("0.0", CultureInfo.InvariantCulture);
            }
        return "null";
    }

    static void Monitor(TextWriter output, bool advanced, bool once)
    {
        HardwareDriver.Kind = advanced ? HardwareDriverKind.Hawk : HardwareDriverKind.PawnIo;
        var pc = new Computer { IsCpuEnabled = true, IsGpuEnabled = true };
        try
        {
            pc.Open();
            var cpu = pc.Hardware.FirstOrDefault(h => h.HardwareType == HardwareType.Cpu);
            var gpu = pc.Hardware.FirstOrDefault(h => h.HardwareType == HardwareType.GpuNvidia ||
                h.HardwareType == HardwareType.GpuAmd) ??
                pc.Hardware.FirstOrDefault(h => h.HardwareType == HardwareType.GpuIntel);
            do
            {
                if (cpu != null) cpu.Update();
                if (gpu != null) gpu.Update();
                output.WriteLine("{\"cpuTemp\":" + Value(cpu, SensorType.Temperature,
                    "CPU Package", "Core (Tctl/Tdie)", "Core (Tdie)", "CPU (Tctl/Tdie)", "Core Max", "Core Average") +
                    ",\"gpuTemp\":" + Value(gpu, SensorType.Temperature, "GPU Core", "GPU Temperature") +
                    ",\"gpu\":" + Value(gpu, SensorType.Load, "GPU Core", "D3D 3D") + "}");
                output.Flush();
                if (!once) Thread.Sleep(2000);
            } while (!once);
        }
        finally { pc.Close(); HardwareDriver.Close(); }
    }

    // Only the writer gets elevated. It accepts no commands or paths over IPC.
    static void Relay(bool elevate)
    {
        string id = Guid.NewGuid().ToString("N");
        using (var pipe = new NamedPipeServerStream("pulsepad-" + id, PipeDirection.In, 1,
            PipeTransmissionMode.Byte, PipeOptions.Asynchronous))
        {
            var start = new ProcessStartInfo(Process.GetCurrentProcess().MainModule.FileName,
                (elevate ? "--writer " : "--test-writer ") + id) {
                UseShellExecute = true, WindowStyle = ProcessWindowStyle.Hidden,
                Verb = elevate ? "runas" : "open", WorkingDirectory = AppDomain.CurrentDomain.BaseDirectory
            };
            using (var child = Process.Start(start))
            {
                var pending = pipe.BeginWaitForConnection(null, null);
                if (!pending.AsyncWaitHandle.WaitOne(12000)) throw new TimeoutException();
                pipe.EndWaitForConnection(pending);
                using (var reader = new StreamReader(pipe))
                {
                    string line;
                    while ((line = reader.ReadLine()) != null) Console.WriteLine(line);
                }
            }
        }
    }

    static int Main(string[] args)
    {
        try
        {
            // Node owns stdin. Close the relay even if the server is force-stopped.
            if (args.Length == 0 || (args.Length == 1 && args[0] == "--advanced"))
            {
                var watchdog = new Thread(() => { Console.ReadLine(); Environment.Exit(0); });
                watchdog.IsBackground = true;
                watchdog.Start();
            }
            if (args.Length == 0) Monitor(Console.Out, false, false);
            else if (args.Length == 1 && args[0] == "--once") Monitor(Console.Out, false, true);
            else if (args.Length == 1 && args[0] == "--advanced") Relay(true);
            else if (args.Length == 1 && args[0] == "--test-pipe") Relay(false);
            else if (args.Length == 2 && (args[0] == "--writer" || args[0] == "--test-writer"))
            {
                var id = Guid.ParseExact(args[1], "N");
                using (var pipe = new NamedPipeClientStream(".", "pulsepad-" + id.ToString("N"),
                    PipeDirection.Out, PipeOptions.None, TokenImpersonationLevel.Anonymous))
                {
                    pipe.Connect(5000);
                    using (var output = new StreamWriter(pipe))
                        Monitor(output, args[0] == "--writer", args[0] == "--test-writer");
                }
            }
            else return 2;
            return 0;
        }
        catch (IOException) { return 1; }
        catch (Exception e) { Console.Error.WriteLine(e.Message); return 1; }
    }
}
