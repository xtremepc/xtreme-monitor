// xm-sensors (Mac): programma di supporto di Xtreme Monitor.
// Scrive su stdout una riga JSON iniziale {"hello":1,"version":…,"caps":[…]} e poi una riga ogni 2 s
// con la forma di SensorSnap (senza `missing`, che calcola sensors.js). Nessun privilegio richiesto.
// Fonti (interfacce private di macOS, caricate con dlsym: se mancano il valore si omette, mai inventato):
//   - temperature: IOHIDEventSystemClient (eventi di tipo temperatura, 15);
//   - uso della GPU: "Device Utilization %" di AGXAccelerator (IORegistry); riserva: residenza attiva IOReport;
//   - consumo della GPU (e della CPU, se il canale esiste): IOReport (libIOReport, nella cache di dyld);
//   - ventole e temperature GPU ("Tg…"): AppleSMC.
// Si chiude da solo quando stdin si chiude (l'app è terminata).
// Opzione --probe: stampa in chiaro cosa si legge su questo Mac (serve per il README).

import Foundation
import IOKit

let VERSION = "1.0.0"
let INTERVAL: TimeInterval = 2.0

// MARK: - Utilità

func dl(_ path: String) -> UnsafeMutableRawPointer? { dlopen(path, RTLD_NOW) }
func sym<T>(_ h: UnsafeMutableRawPointer?, _ name: String, _: T.Type) -> T? {
  guard let h = h, let p = dlsym(h, name) else { return nil }
  return unsafeBitCast(p, to: T.self)
}
// Attenzione: raw() non trattiene l'oggetto. Le costanti CF passate alle funzioni private sono globali
// (vivono per tutto il programma); gli altri oggetti restano in variabili usate dopo la chiamata.
func raw(_ o: AnyObject) -> UnsafeRawPointer { UnsafeRawPointer(Unmanaged.passUnretained(o).toOpaque()) }
func retained<T: AnyObject>(_ p: UnsafeRawPointer?, _: T.Type) -> T? {
  guard let p = p else { return nil }
  return Unmanaged<T>.fromOpaque(p).takeRetainedValue()
}
func unretained<T: AnyObject>(_ p: UnsafeRawPointer?, _: T.Type) -> T? {
  guard let p = p else { return nil }
  return Unmanaged<T>.fromOpaque(p).takeUnretainedValue()
}
func round1(_ v: Double) -> Double { (v * 10).rounded() / 10 }
// Valore o null JSON.
func orNull(_ v: Any?) -> Any { v ?? NSNull() }

// MARK: - Temperature da IOHID

typealias CRef = UnsafeRawPointer
typealias HIDClientCreate = @convention(c) (CRef?) -> CRef?
typealias HIDSetMatching = @convention(c) (CRef, CRef) -> Int32
typealias HIDCopyServices = @convention(c) (CRef) -> CRef?
typealias HIDCopyProperty = @convention(c) (CRef, CRef) -> CRef?
typealias HIDCopyEvent = @convention(c) (CRef, Int64, Int32, Int64) -> CRef?
typealias HIDGetFloat = @convention(c) (CRef, UInt32) -> Double

let kTempEvent: Int64 = 15
let kProduct = "Product" as CFString
let kMatching = ["PrimaryUsagePage": 0xff00, "PrimaryUsage": 5] as CFDictionary
let kGPUStats = "GPU Stats" as CFString
let kGPUPerf = "GPU Performance States" as CFString
let kEnergy = "Energy Model" as CFString
let kTempField: UInt32 = 15 << 16

final class HIDTemps {
  private var services: [(name: String, ref: AnyObject)] = []
  private let copyEvent: HIDCopyEvent?
  private let getFloat: HIDGetFloat?
  private var client: AnyObject?

  init() {
    let h = dl("/System/Library/Frameworks/IOKit.framework/IOKit")
    let create = sym(h, "IOHIDEventSystemClientCreate", HIDClientCreate.self)
    let setMatching = sym(h, "IOHIDEventSystemClientSetMatching", HIDSetMatching.self)
    let copyServices = sym(h, "IOHIDEventSystemClientCopyServices", HIDCopyServices.self)
    let copyProp = sym(h, "IOHIDServiceClientCopyProperty", HIDCopyProperty.self)
    copyEvent = sym(h, "IOHIDServiceClientCopyEvent", HIDCopyEvent.self)
    getFloat = sym(h, "IOHIDEventGetFloatValue", HIDGetFloat.self)
    guard let create = create, let setMatching = setMatching, let copyServices = copyServices,
          let copyProp = copyProp, copyEvent != nil, getFloat != nil,
          let c = retained(create(nil), AnyObject.self) else { return }
    client = c
    // Sensori di temperatura: PrimaryUsagePage 0xff00, PrimaryUsage 5.
    _ = setMatching(raw(c), raw(kMatching))
    guard let arr = retained(copyServices(raw(c)), CFArray.self) as [AnyObject]? else { return }
    for s in arr {
      let name = retained(copyProp(raw(s), raw(kProduct)), AnyObject.self) as? String
      services.append((name: name ?? "sensore", ref: s))
    }
  }

  var available: Bool { !services.isEmpty }

  // Etichetta e °C per ogni sensore che risponde con un valore plausibile.
  func read() -> [(label: String, c: Double)] {
    guard let copyEvent = copyEvent, let getFloat = getFloat else { return [] }
    var out: [(String, Double)] = []
    var seen: [String: Int] = [:]
    for s in services {
      guard let ev = retained(copyEvent(raw(s.ref), kTempEvent, 0, 0), AnyObject.self) else { continue }
      let v = withExtendedLifetime(ev) { getFloat(raw(ev), kTempField) }
      guard v.isFinite, v > 0, v < 150 else { continue }
      let n = (seen[s.name] ?? 0) + 1
      seen[s.name] = n
      out.append((n == 1 ? s.name : "\(s.name) #\(n)", round1(v)))
    }
    return out
  }
}

// Gruppo dal nome del sensore (euristica sui nomi Apple).
func groupOf(_ name: String) -> String {
  let n = name.lowercased()
  if n.contains("gas gauge") || n.contains("battery") { return "battery" }
  if n.contains("nand") || n.contains("ssd") { return "storage" }
  if n.contains("gpu") { return "gpu" }
  if n.contains("tdie") || n.contains("pacc") || n.contains("eacc") || n.contains("cpu") { return "cpu" }
  return "other"
}

// MARK: - IOReport (uso GPU, consumo CPU/GPU)

typealias IORCopyChannels = @convention(c) (CRef, CRef?, UInt64, UInt64, UInt64) -> CRef?
typealias IORMerge = @convention(c) (CRef, CRef, CRef?) -> Void
typealias IORCreateSub = @convention(c) (CRef?, CRef, UnsafeMutablePointer<Unmanaged<CFMutableDictionary>?>, UInt64, CRef?) -> CRef?
typealias IORCreateSamples = @convention(c) (CRef, CRef, CRef?) -> CRef?
typealias IORDelta = @convention(c) (CRef, CRef, CRef?) -> CRef?
typealias IORGetString = @convention(c) (CRef) -> CRef?
typealias IORStateCount = @convention(c) (CRef) -> Int32
typealias IORStateName = @convention(c) (CRef, Int32) -> CRef?
typealias IORStateRes = @convention(c) (CRef, Int32) -> Int64
typealias IORSimpleInt = @convention(c) (CRef, Int32) -> Int64

struct IORResult { var gpuLoadPct: Double?; var gpuPowerW: Double?; var cpuPowerW: Double? }

final class IOReport {
  private var sub: AnyObject?
  private var subbed: CFMutableDictionary?
  private var prev: AnyObject?
  private var prevTime = Date()
  private let createSamples: IORCreateSamples?
  private let delta: IORDelta?
  private let group, subgroup, chName, unit: IORGetString?
  private let stCount: IORStateCount?
  private let stName: IORStateName?
  private let stRes: IORStateRes?
  private let simpleInt: IORSimpleInt?

  init() {
    let h = dl("/usr/lib/libIOReport.dylib")
    let copyCh = sym(h, "IOReportCopyChannelsInGroup", IORCopyChannels.self)
    let merge = sym(h, "IOReportMergeChannels", IORMerge.self)
    let createSub = sym(h, "IOReportCreateSubscription", IORCreateSub.self)
    createSamples = sym(h, "IOReportCreateSamples", IORCreateSamples.self)
    delta = sym(h, "IOReportCreateSamplesDelta", IORDelta.self)
    group = sym(h, "IOReportChannelGetGroup", IORGetString.self)
    subgroup = sym(h, "IOReportChannelGetSubGroup", IORGetString.self)
    chName = sym(h, "IOReportChannelGetChannelName", IORGetString.self)
    unit = sym(h, "IOReportChannelGetUnitLabel", IORGetString.self)
    stCount = sym(h, "IOReportStateGetCount", IORStateCount.self)
    stName = sym(h, "IOReportStateGetNameForIndex", IORStateName.self)
    stRes = sym(h, "IOReportStateGetResidency", IORStateRes.self)
    simpleInt = sym(h, "IOReportSimpleGetIntegerValue", IORSimpleInt.self)
    guard let copyCh = copyCh, let merge = merge, let createSub = createSub, let createSamples = createSamples,
          delta != nil, group != nil, chName != nil, stCount != nil, stName != nil, stRes != nil, simpleInt != nil
    else { return }
    guard let gpu = retained(copyCh(raw(kGPUStats), raw(kGPUPerf), 0, 0, 0),
                             CFMutableDictionary.self) else { return }
    if let energy = retained(copyCh(raw(kEnergy), nil, 0, 0, 0), CFMutableDictionary.self) {
      merge(raw(gpu), raw(energy), nil)
    }
    var out: Unmanaged<CFMutableDictionary>?
    guard let s = retained(createSub(nil, raw(gpu), &out, 0, nil), AnyObject.self), let sd = out?.takeRetainedValue()
    else { return }
    sub = s
    subbed = sd
    prev = retained(createSamples(raw(s), raw(sd), nil), AnyObject.self)
    prevTime = Date()
  }

  var available: Bool { sub != nil && prev != nil }

  private func str(_ f: IORGetString?, _ ch: AnyObject) -> String {
    guard let f = f else { return "" }
    return (unretained(f(raw(ch)), CFString.self) as String?) ?? ""
  }

  // Canali del campione (per --probe e per la lettura).
  func channels(_ sample: AnyObject) -> [AnyObject] {
    guard let d = sample as? [String: Any], let arr = d["IOReportChannels"] as? [AnyObject] else { return [] }
    return arr
  }

  // Differenza tra l'ultimo campione e quello precedente.
  func read(probe: ((String) -> Void)? = nil) -> IORResult {
    var r = IORResult()
    guard let s = sub, let sd = subbed, let p = prev, let createSamples = createSamples, let delta = delta,
          let cur = retained(createSamples(raw(s), raw(sd), nil), AnyObject.self) else { return r }
    let now = Date()
    let dt = now.timeIntervalSince(prevTime)
    defer { prev = cur; prevTime = now }
    guard dt > 0.2, let d = retained(delta(raw(p), raw(cur), nil), AnyObject.self) else { return r }
    var cpuJ = 0.0, gpuJ: Double?, cpuSeen = false
    for ch in channels(d) {
      let g = str(group, ch), name = str(chName, ch)
      if g == "GPU Stats" && name == "GPUPH" {
        let n = stCount!(raw(ch))
        var total: Int64 = 0, active: Int64 = 0
        var states: [String] = []
        for i in 0..<n {
          let sn = (unretained(stName!(raw(ch), i), CFString.self) as String?) ?? ""
          let res = stRes!(raw(ch), i)
          states.append("\(sn)=\(res)")
          total += res
          if !["OFF", "IDLE", "DOWN"].contains(sn) { active += res }
        }
        probe?("ioreport GPUPH stati: \(states.joined(separator: " "))")
        if total > 0 { r.gpuLoadPct = round1(Double(active) * 100 / Double(total)) }
      } else if g == "Energy Model" {
        let v = Double(simpleInt!(raw(ch), 0))
        let u = str(unit, ch)
        let scale: Double? = ["mJ": 1e-3, "uJ": 1e-6, "nJ": 1e-9][u]
        probe?("ioreport energia \(name): \(v) \(u)")
        guard let k = scale else { continue }
        if name == "GPU Energy" { gpuJ = (gpuJ ?? 0) + v * k }
        else if name.hasSuffix("CPU Energy") { cpuJ += v * k; cpuSeen = true }
      }
    }
    if let j = gpuJ { r.gpuPowerW = round1(j / dt) }
    if cpuSeen { r.cpuPowerW = round1(cpuJ / dt) }
    return r
  }
}

// MARK: - GPU dall'IORegistry (nome, memoria in uso, utilizzo di riserva)

struct GPUReg { var name: String?; var utilPct: Double?; var memUsed: Double?; var cores: Int? }

func readGPURegistry() -> GPUReg {
  var r = GPUReg()
  let svc = IOServiceGetMatchingService(kIOMainPortDefault, IOServiceMatching("AGXAccelerator"))
  guard svc != 0 else { return r }
  defer { IOObjectRelease(svc) }
  func prop(_ k: String) -> Any? {
    IORegistryEntryCreateCFProperty(svc, k as CFString, kCFAllocatorDefault, 0)?.takeRetainedValue()
  }
  r.name = prop("model") as? String
  r.cores = (prop("gpu-core-count") as? NSNumber)?.intValue
  if let ps = prop("PerformanceStatistics") as? [String: Any] {
    if let u = ps["Device Utilization %"] as? NSNumber { r.utilPct = u.doubleValue }
    if let m = ps["In use system memory"] as? NSNumber { r.memUsed = m.doubleValue }
  }
  return r
}

// MARK: - SMC (ventole, temperature GPU "Tg…")

final class SMC {
  private var conn: io_connect_t = 0
  private var infoCache: [UInt32: (size: UInt32, type: UInt32)] = [:]

  init() {
    let svc = IOServiceGetMatchingService(kIOMainPortDefault, IOServiceMatching("AppleSMC"))
    guard svc != 0 else { return }
    defer { IOObjectRelease(svc) }
    if IOServiceOpen(svc, mach_task_self_, 0, &conn) != KERN_SUCCESS { conn = 0 }
  }
  deinit { if conn != 0 { IOServiceClose(conn) } }
  var available: Bool { conn != 0 }

  static func fourcc(_ s: String) -> UInt32 { s.utf8.reduce(0) { ($0 << 8) | UInt32($1) } }
  static func str(_ k: UInt32) -> String {
    String(bytes: [24, 16, 8, 0].map { UInt8((k >> $0) & 0xff) }, encoding: .ascii) ?? "????"
  }

  // Struttura SMCKeyData_t (80 byte): key@0, keyInfo.dataSize@28, dataType@32, result@40, data8@42, data32@44, bytes@48.
  private func call(_ input: [UInt8]) -> [UInt8]? {
    var inp = input, out = [UInt8](repeating: 0, count: 80)
    var size = 80
    let kr = IOConnectCallStructMethod(conn, 2, &inp, 80, &out, &size)
    guard kr == KERN_SUCCESS, out[40] == 0 else { return nil }
    return out
  }
  private func put32(_ b: inout [UInt8], _ off: Int, _ v: UInt32) {
    withUnsafeBytes(of: v.littleEndian) { for i in 0..<4 { b[off + i] = $0[i] } }
  }
  private func get32(_ b: [UInt8], _ off: Int) -> UInt32 {
    b[off..<off + 4].enumerated().reduce(0) { $0 | (UInt32($1.element) << (8 * UInt32($1.offset))) }
  }

  func info(_ key: UInt32) -> (size: UInt32, type: UInt32)? {
    if let c = infoCache[key] { return c }
    var b = [UInt8](repeating: 0, count: 80)
    put32(&b, 0, key); b[42] = 9
    guard let o = call(b) else { return nil }
    let r = (size: get32(o, 28), type: get32(o, 32))
    infoCache[key] = r
    return r
  }

  func readBytes(_ key: UInt32) -> (type: String, bytes: [UInt8])? {
    guard available, let i = info(key), i.size > 0, i.size <= 32 else { return nil }
    var b = [UInt8](repeating: 0, count: 80)
    put32(&b, 0, key); put32(&b, 28, i.size); b[42] = 5
    guard let o = call(b) else { return nil }
    return (SMC.str(i.type), Array(o[48..<48 + Int(i.size)]))
  }

  // Valore numerico per i tipi comuni; nil per tipi sconosciuti.
  func number(_ key: String) -> Double? {
    guard let (t, b) = readBytes(SMC.fourcc(key)) else { return nil }
    switch t {
    case "flt " where b.count == 4:
      return Double(Float(bitPattern: UInt32(b[0]) | UInt32(b[1]) << 8 | UInt32(b[2]) << 16 | UInt32(b[3]) << 24))
    case "fpe2" where b.count == 2: return Double((UInt16(b[0]) << 8) | UInt16(b[1])) / 4
    case "sp78" where b.count == 2: return Double(Int16(bitPattern: (UInt16(b[0]) << 8) | UInt16(b[1]))) / 256
    case "ui8 " where b.count == 1: return Double(b[0])
    case "ui16" where b.count == 2: return Double((UInt16(b[0]) << 8) | UInt16(b[1]))
    case "ui32" where b.count == 4: return Double(b.reduce(UInt32(0)) { ($0 << 8) | UInt32($1) })
    default: return nil
    }
  }

  // Elenco di tutte le chiavi (una volta all'avvio).
  func allKeys() -> [String] {
    guard let n = number("#KEY"), n > 0, n < 20000 else { return [] }
    var keys: [String] = []
    for i in 0..<UInt32(n) {
      var b = [UInt8](repeating: 0, count: 80)
      b[42] = 8; put32(&b, 44, i)
      if let o = call(b) { keys.append(SMC.str(get32(o, 0))) }
    }
    return keys
  }
}

// MARK: - Istantanea

final class Sensors {
  let hid = HIDTemps()
  let ior = IOReport()
  let smc = SMC()
  var gpuKeys: [String] = []
  var fanCount = 0
  var reg = readGPURegistry()

  init() {
    if smc.available {
      fanCount = Int(smc.number("FNum") ?? 0)
      // Temperature della GPU: chiavi SMC "Tg…" con valore plausibile (convenzione Apple: T = temperatura, g = GPU).
      gpuKeys = smc.allKeys().filter { $0.hasPrefix("Tg") }.filter { k in
        guard let v = smc.number(k) else { return false }
        return v > 5 && v < 130
      }
    }
  }

  var caps: [String] {
    var c: [String] = []
    if hid.available { c.append("temps") }
    if ior.available { c.append("ioreport") }
    if reg.name != nil { c.append("gpu_registry") }
    if smc.available { c.append("smc") }
    if !gpuKeys.isEmpty { c.append("gpu_temp") }
    if fanCount > 0 { c.append("fans") }
    return c
  }

  func snapshot(probe: ((String) -> Void)? = nil) -> [String: Any] {
    let nul = NSNull()
    let temps = hid.read()
    var tempList: [[String: Any]] = temps.map { ["group": groupOf($0.label), "label": $0.label, "c": $0.c] }
    // Temperature GPU da SMC (se l'IOHID non ne ha con "GPU" nel nome).
    var gpuTemps = temps.filter { groupOf($0.label) == "gpu" }.map { $0.c }
    for k in gpuKeys {
      if let v = smc.number(k), v > 5, v < 130 {
        gpuTemps.append(round1(v))
        tempList.append(["group": "gpu", "label": "GPU \(k)", "c": round1(v)])
      }
    }
    let cpuTemps = temps.filter { groupOf($0.label) == "cpu" }.map { $0.c }
    let io = ior.read(probe: probe)
    reg = readGPURegistry()

    var fans: [[String: Any]] = []
    for i in 0..<fanCount {
      if let rpm = smc.number("F\(i)Ac"), rpm >= 0, rpm < 20000 {
        fans.append(["label": "Fan \(i + 1)", "rpm": rpm.rounded()])
      }
    }

    var gpus: [[String: Any]] = []
    if reg.name != nil || io.gpuLoadPct != nil {
      gpus.append([
        "name": orNull(reg.name), "vendor": "Apple",
        // Uso: "Device Utilization %" del driver (lo stesso che usa Monitoraggio Attività); se manca,
        // la residenza attiva di IOReport (stati non OFF/IDLE), che conta anche la GPU accesa ma quasi ferma.
        "loadPct": orNull(reg.utilPct ?? io.gpuLoadPct),
        "tempC": orNull(gpuTemps.max()),
        "memUsed": orNull(reg.memUsed), "memTotal": nul, // memoria unificata: nessun totale dedicato
        "clockMHz": nul, "fanRpm": nul,
        "powerW": orNull(io.gpuPowerW),
      ])
    }
    let disks: [[String: Any]] = temps.filter { groupOf($0.label) == "storage" }
      .map { ["name": $0.label, "tempC": $0.c, "healthPct": nul] }

    return [
      "source": "mac",
      // CPU: la temperatura più alta tra i sensori del gruppo cpu.
      "cpu": ["tempC": orNull(cpuTemps.max()), "powerW": orNull(io.cpuPowerW), "clocksMHz": [Double]()],
      "gpus": gpus, "temps": tempList, "fans": fans, "disksHealth": disks,
    ]
  }
}

func emit(_ obj: [String: Any]) {
  guard let data = try? JSONSerialization.data(withJSONObject: obj, options: [.sortedKeys]),
        let s = String(data: data, encoding: .utf8) else { return }
  FileHandle.standardOutput.write((s + "\n").data(using: .utf8)!)
}

// MARK: - Avvio

setvbuf(stdout, nil, _IOLBF, 0)
let sensors = Sensors()

if CommandLine.arguments.contains("--probe") {
  print("caps: \(sensors.caps)")
  print("IOHID sensori: \(sensors.hid.read().map { "\($0.label)=\($0.c) [\(groupOf($0.label))]" })")
  print("GPU registry: \(sensors.reg)")
  print("SMC: disponibile=\(sensors.smc.available) FNum=\(sensors.fanCount) chiavi GPU=\(sensors.gpuKeys)")
  if sensors.smc.available {
    let tk = sensors.smc.allKeys().filter { $0.hasPrefix("T") }
    print("SMC chiavi T* (\(tk.count)): \(tk.prefix(80).joined(separator: " "))")
  }
  Thread.sleep(forTimeInterval: INTERVAL)
  _ = sensors.snapshot(probe: { print($0) })
  exit(0)
}

// Quando l'app chiude stdin (o muore) il programma termina.
Thread.detachNewThread {
  while FileHandle.standardInput.availableData.count > 0 {}
  exit(0)
}

emit(["hello": 1, "version": VERSION, "caps": sensors.caps])
autoreleasepool { _ = sensors.ior.read() } // primo campione di riferimento
// Il thread principale non ha run loop: senza autoreleasepool gli oggetti di JSONSerialization non verrebbero mai liberati.
while true {
  Thread.sleep(forTimeInterval: INTERVAL)
  autoreleasepool { emit(sensors.snapshot()) }
}
