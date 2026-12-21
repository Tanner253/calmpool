#!/bin/bash
# Builds the three link shims that let Rust's x86_64-pc-windows-gnu target link with the clang/lld
# inside the Lean toolchain on a Windows PC without MSVC. Run once from Git Bash.
set -e
cd "$(dirname "$0")"
T="$HOME/.elan/toolchains/leanprover--lean4---$(cut -d: -f2 ../../proofs/lean-toolchain)"
cp "$T/lib/clang/"*/lib/windows/libclang_rt.builtins-x86_64.a libgcc.a
cp "$T/lib/libunwind.a" libgcc_eh.a
D="$(mktemp -d)"
cp "$T/bin/llvm-ar.exe" "$D/llvm-dlltool.exe"
cp "$T/bin/"*.dll "$D/"
"$D/llvm-dlltool.exe" -m i386:x86-64 -d ntdll.def -l libntdll.a
rm -rf "$D"
echo "link shims ready"
