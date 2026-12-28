// Compila il programma di supporto dei sensori per la piattaforma corrente, in helpers/bin/ (non versionata).
//   Mac:     swiftc arm64 + x86_64 (macOS 12+), poi lipo → helpers/bin/xm-sensors (universale).
//   Windows: dotnet publish (net472) → helpers/bin/xm-sensors.exe con le DLL accanto.
// L'altra piattaforma viene saltata con un messaggio. Comandi sempre con array di argomenti, mai shell.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const binDir = path.join(root, 'helpers', 'bin');
fs.mkdirSync(binDir, { recursive: true });

const run = (cmd, args, opts = {}) => {
  console.log(`> ${cmd} ${args.join(' ')}`);
  execFileSync(cmd, args, { stdio: 'inherit', ...opts });
};

function buildMac() {
  const src = path.join(root, 'helpers', 'mac', 'sensors.swift');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'xm-sensors-'));
  try {
    const outs = [];
    for (const arch of ['arm64', 'x86_64']) {
      const out = path.join(tmp, `xm-sensors-${arch}`);
      run('swiftc', ['-O', '-target', `${arch}-apple-macos12`, src, '-o', out]);
      outs.push(out);
    }
    const dest = path.join(binDir, 'xm-sensors');
    run('lipo', ['-create', ...outs, '-output', dest]);
    fs.chmodSync(dest, 0o755);
    console.log(`programma Mac pronto: ${dest}`);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

function buildWin() {
  const proj = path.join(root, 'helpers', 'win', 'SensorHelper', 'SensorHelper.csproj');
  run('dotnet', ['publish', proj, '-c', 'Release', '-o', binDir], {
    env: { ...process.env, DOTNET_CLI_TELEMETRY_OPTOUT: '1', DOTNET_NOLOGO: '1' },
  });
  console.log(`programma Windows pronto: ${path.join(binDir, 'xm-sensors.exe')}`);
}

if (process.platform === 'darwin') {
  buildMac();
  console.log('programma Windows saltato: si compila su Windows (GitHub Actions).');
} else if (process.platform === 'win32') {
  buildWin();
  console.log('programma Mac saltato: si compila sul Mac.');
} else {
  console.log(`nessun programma di supporto per ${process.platform}: saltato.`);
}
