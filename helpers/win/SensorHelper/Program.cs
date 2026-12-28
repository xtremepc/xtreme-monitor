// xm-sensors.exe (Windows): programma di supporto di Xtreme Monitor.
// Scrive su stdout una riga JSON iniziale {"hello":1,"version":…,"caps":[…]} e poi una riga ogni 2 s
// con la forma di SensorSnap (senza `missing`, che calcola sensors.js). Ogni riga viene scaricata subito.
// Fonte: LibreHardwareMonitorLib (driver PawnIO se installato, mai WinRing0).
// Valori non letti → null, mai inventati. Si chiude quando stdin si chiude (l'app è terminata).
using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Security.Principal;
using System.Text;
using System.Threading;
using LibreHardwareMonitor.Hardware;
using Microsoft.Win32;

namespace XtremeMonitor.SensorHelper
{
    // Aggiorna tutti i componenti e i sottocomponenti a ogni giro.
    internal sealed class UpdateVisitor : IVisitor
    {
        public void VisitComputer(IComputer computer) => computer.Traverse(this);
        public void VisitHardware(IHardware hardware)
        {
            hardware.Update();
            foreach (IHardware sub in hardware.SubHardware) sub.Accept(this);
        }
        public void VisitSensor(ISensor sensor) { }
        public void VisitParameter(IParameter parameter) { }
    }

    internal static class Program
    {
        private const string Version = "1.0.0";
        private static readonly object OutLock = new object();
        private static Computer computer;

        private static int Main()
        {
            Console.OutputEncoding = new UTF8Encoding(false);
            // Quando l'app chiude stdin (o termina) il programma esce.
            var watcher = new Thread(() =>
            {
                try { while (Console.In.ReadLine() != null) { } } catch { }
                // Chiude LibreHardwareMonitor (rilascia driver e handle) prima di uscire.
                try { computer?.Close(); } catch { }
                Environment.Exit(0);
            }) { IsBackground = true };
            watcher.Start();

            computer = new Computer
            {
                IsCpuEnabled = true,
                IsGpuEnabled = true,
                IsStorageEnabled = true,
                IsMotherboardEnabled = true,
                IsBatteryEnabled = true,
            };
            try { computer.Open(); }
            catch (Exception e) { Console.Error.WriteLine("open: " + e.Message); }

            var caps = new List<string> { "cpu", "gpu", "storage", "motherboard", "battery" };
            if (PawnIoInstalled()) caps.Add("pawnio");
            if (IsElevated()) caps.Add("admin");
            Emit(Json.Obj(("hello", Json.Num(1)), ("version", Json.Str(Version)), ("caps", Json.Arr(caps.Select(Json.Str)))));

            var visitor = new UpdateVisitor();
            while (true)
            {
                try
                {
                    computer.Accept(visitor);
                    Emit(Snapshot(computer));
                }
                catch (Exception e)
                {
                    // un errore in un giro non ferma il programma: il successivo riprova
                    Console.Error.WriteLine("giro: " + e.Message);
                }
                Thread.Sleep(2000);
            }
        }

        private static void Emit(string line)
        {
            lock (OutLock)
            {
                Console.Out.Write(line + "\n");
                Console.Out.Flush();
            }
        }

        // PawnIO: servizio/driver registrato o programma installato (la stessa chiave che legge LibreHardwareMonitor).
        private static bool PawnIoInstalled()
        {
            string[] keys =
            {
                @"SYSTEM\CurrentControlSet\Services\PawnIO",
                @"SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\PawnIO",
            };
            foreach (string k in keys)
            {
                try
                {
                    using (RegistryKey baseKey = RegistryKey.OpenBaseKey(RegistryHive.LocalMachine, RegistryView.Registry64))
                    using (RegistryKey key = baseKey.OpenSubKey(k))
                    {
                        if (key != null) return true;
                    }
                }
                catch { }
            }
            return false;
        }

        private static bool IsElevated()
        {
            try
            {
                using (WindowsIdentity id = WindowsIdentity.GetCurrent())
                    return new WindowsPrincipal(id).IsInRole(WindowsBuiltInRole.Administrator);
            }
            catch { return false; }
        }

        // Tutti i componenti, sottocomponenti compresi (es. il chip SuperIO della scheda madre).
        private static IEnumerable<IHardware> All(IEnumerable<IHardware> list)
        {
            foreach (IHardware h in list)
            {
                yield return h;
                foreach (IHardware s in All(h.SubHardware)) yield return s;
            }
        }

        private static double? Val(ISensor s)
        {
            if (s == null || !s.Value.HasValue) return null;
            double v = s.Value.Value;
            return double.IsNaN(v) || double.IsInfinity(v) ? (double?)null : Math.Round(v, 1);
        }

        private static ISensor Find(IHardware h, SensorType type, params string[] names)
        {
            foreach (string n in names)
            {
                ISensor s = h.Sensors.FirstOrDefault(x => x.SensorType == type && Val(x).HasValue
                    && string.Equals(x.Name, n, StringComparison.OrdinalIgnoreCase));
                if (s != null) return s;
            }
            return null;
        }

        private static ISensor First(IHardware h, SensorType type) =>
            h.Sensors.FirstOrDefault(x => x.SensorType == type && Val(x).HasValue);

        private static bool IsGpu(HardwareType t) =>
            t == HardwareType.GpuNvidia || t == HardwareType.GpuAmd || t == HardwareType.GpuIntel;

        private static string GroupOf(IHardware h)
        {
            HardwareType t = h.HardwareType;
            if (t == HardwareType.Cpu) return "cpu";
            if (IsGpu(t)) return "gpu";
            if (t == HardwareType.Storage) return "storage";
            if (t == HardwareType.Battery) return "battery";
            if (t == HardwareType.Motherboard || t == HardwareType.SuperIO || t == HardwareType.EmbeddedController) return "motherboard";
            return "other";
        }

        // Memoria della GPU in byte: SmallData è in MB, Data in GB.
        private static double? MemBytes(IHardware h, params string[] names)
        {
            ISensor s = Find(h, SensorType.SmallData, names);
            if (s != null) return Val(s) * 1024 * 1024;
            s = Find(h, SensorType.Data, names);
            if (s != null) return Val(s) * 1024 * 1024 * 1024;
            return null;
        }

        private static string Snapshot(Computer computer)
        {
            List<IHardware> all = All(computer.Hardware).ToList();

            // CPU: temperatura del package (Intel) o Tctl/Tdie (AMD), altrimenti il core più caldo.
            double? cpuTemp = null, cpuPower = null;
            var clocks = new List<double>();
            foreach (IHardware h in all.Where(x => x.HardwareType == HardwareType.Cpu))
            {
                ISensor t = Find(h, SensorType.Temperature, "CPU Package", "Core (Tctl/Tdie)", "Core (Tctl)", "Core (Tdie)", "Core Max");
                double? tv = t != null ? Val(t)
                    // "Distance to TjMax" non è una temperatura: esclusa
                    : h.Sensors.Where(x => x.SensorType == SensorType.Temperature && Val(x).HasValue
                        && x.Name.IndexOf("Distance", StringComparison.OrdinalIgnoreCase) < 0).Select(Val).Max();
                if (tv.HasValue) cpuTemp = cpuTemp.HasValue ? Math.Max(cpuTemp.Value, tv.Value) : tv;
                double? pv = Val(Find(h, SensorType.Power, "CPU Package", "Package"));
                if (pv.HasValue) cpuPower = (cpuPower ?? 0) + pv.Value;
                clocks.AddRange(h.Sensors
                    .Where(x => x.SensorType == SensorType.Clock && x.Name.StartsWith("Core #", StringComparison.OrdinalIgnoreCase) && Val(x).HasValue)
                    .Select(x => Math.Round(Val(x).Value)));
            }

            var gpus = new List<string>();
            foreach (IHardware h in all.Where(x => IsGpu(x.HardwareType)))
            {
                string vendor = h.HardwareType == HardwareType.GpuNvidia ? "NVIDIA" : h.HardwareType == HardwareType.GpuAmd ? "AMD" : "Intel";
                ISensor load = Find(h, SensorType.Load, "GPU Core", "D3D 3D") ?? First(h, SensorType.Load);
                ISensor temp = Find(h, SensorType.Temperature, "GPU Core", "GPU Hot Spot") ?? First(h, SensorType.Temperature);
                ISensor clock = Find(h, SensorType.Clock, "GPU Core") ?? First(h, SensorType.Clock);
                ISensor fan = First(h, SensorType.Fan);
                ISensor power = Find(h, SensorType.Power, "GPU Package", "GPU Power", "GPU Core") ?? First(h, SensorType.Power);
                double? memUsed = MemBytes(h, "GPU Memory Used", "D3D Dedicated Memory Used");
                double? memTotal = MemBytes(h, "GPU Memory Total", "D3D Dedicated Memory Total");
                gpus.Add(Json.Obj(
                    ("name", Json.Str(h.Name)), ("vendor", Json.Str(vendor)),
                    ("loadPct", Json.Num(Val(load))), ("tempC", Json.Num(Val(temp))),
                    ("memUsed", Json.Num(memUsed.HasValue ? Math.Round(memUsed.Value) : (double?)null)),
                    ("memTotal", Json.Num(memTotal.HasValue ? Math.Round(memTotal.Value) : (double?)null)),
                    ("clockMHz", Json.Num(Val(clock))), ("fanRpm", Json.Num(Val(fan))), ("powerW", Json.Num(Val(power)))));
            }

            var temps = new List<string>();
            var fans = new List<string>();
            foreach (IHardware h in all)
            {
                foreach (ISensor s in h.Sensors.Where(x => Val(x).HasValue))
                {
                    if (s.SensorType == SensorType.Temperature)
                        temps.Add(Json.Obj(("group", Json.Str(GroupOf(h))), ("label", Json.Str(h.Name + " " + s.Name)), ("c", Json.Num(Val(s)))));
                    else if (s.SensorType == SensorType.Fan && !IsGpu(h.HardwareType))
                        fans.Add(Json.Obj(("label", Json.Str(s.Name)), ("rpm", Json.Num(Math.Round(Val(s).Value)))));
                }
            }

            // Dischi: temperatura e vita residua (SSD, "Remaining Life").
            var disks = new List<string>();
            foreach (IHardware h in all.Where(x => x.HardwareType == HardwareType.Storage))
            {
                ISensor t = Find(h, SensorType.Temperature, "Temperature", "Composite Temperature") ?? First(h, SensorType.Temperature);
                ISensor life = Find(h, SensorType.Level, "Remaining Life");
                disks.Add(Json.Obj(("name", Json.Str(h.Name)), ("tempC", Json.Num(Val(t))), ("healthPct", Json.Num(Val(life)))));
            }

            return Json.Obj(
                ("source", Json.Str("lhm")),
                ("cpu", Json.Obj(("tempC", Json.Num(cpuTemp)), ("powerW", Json.Num(cpuPower.HasValue ? Math.Round(cpuPower.Value, 1) : (double?)null)),
                    ("clocksMHz", Json.Arr(clocks.Select(c => Json.Num(c)))))),
                ("gpus", Json.Arr(gpus)), ("temps", Json.Arr(temps)), ("fans", Json.Arr(fans)), ("disksHealth", Json.Arr(disks)));
        }
    }

    // JSON minimo (net472 non ha System.Text.Json): numeri con il punto, testi con escape.
    internal static class Json
    {
        public static string Num(double? v) =>
            v.HasValue && !double.IsNaN(v.Value) && !double.IsInfinity(v.Value)
                ? v.Value.ToString("R", CultureInfo.InvariantCulture) : "null";

        public static string Str(string s)
        {
            if (s == null) return "null";
            var b = new StringBuilder("\"");
            foreach (char c in s)
            {
                switch (c)
                {
                    case '"': b.Append("\\\""); break;
                    case '\\': b.Append("\\\\"); break;
                    case '\n': b.Append("\\n"); break;
                    case '\r': b.Append("\\r"); break;
                    case '\t': b.Append("\\t"); break;
                    default:
                        if (c < 0x20) b.Append("\\u").Append(((int)c).ToString("x4"));
                        else b.Append(c);
                        break;
                }
            }
            return b.Append('"').ToString();
        }

        public static string Arr(IEnumerable<string> items) => "[" + string.Join(",", items) + "]";

        public static string Obj(params (string key, string value)[] fields) =>
            "{" + string.Join(",", fields.Select(f => Str(f.key) + ":" + f.value)) + "}";
    }
}
