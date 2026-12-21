// Host (non-SBF) cargo builds: the difftest harness, the simulator, the core tests.
//   node tools/cargo-host.mjs <cargo args>      e.g.  node tools/cargo-host.mjs test --release
// On Linux and macOS this is plain cargo. On Windows without the MSVC build tools it targets
// x86_64-pc-windows-gnu and links with the clang and lld that ship inside the pinned Lean toolchain
// (the same ones lake uses), through the three shims in tools/winlink (see tools/winlink/setup.sh).
import { spawnSync, execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const env = { ...process.env };
if (process.platform === 'win32') {
  const elanLean = join(process.env.USERPROFILE || '', '.elan', 'bin', 'lean.exe');
  const prefix = execFileSync(existsSync(elanLean) ? elanLean : 'lean', ['--print-prefix'], { cwd: join(ROOT, 'proofs'), encoding: 'utf8' }).trim();
  env.CARGO_BUILD_TARGET = 'x86_64-pc-windows-gnu';
  env.CARGO_TARGET_X86_64_PC_WINDOWS_GNU_LINKER = join(prefix, 'bin', 'clang.exe');
  env.CARGO_TARGET_X86_64_PC_WINDOWS_GNU_RUSTFLAGS = ['-C', 'link-arg=-fuse-ld=lld', '-C', 'link-arg=--target=x86_64-w64-windows-gnu', '-C', `link-arg=-L${join(ROOT, 'tools', 'winlink').replace(/\\/g, '/')}`].join(' ');
}
const r = spawnSync('cargo', process.argv.slice(2), { cwd: ROOT, env, stdio: 'inherit', shell: false });
process.exit(r.status ?? 1);
