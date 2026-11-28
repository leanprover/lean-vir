#!/usr/bin/env bash
#
# Copyright (c) 2026 Lean FRO LLC. All rights reserved.
# Released under Apache 2.0 license as described in the file LICENSE.
# Author: Emilio J. Gallego Arias

set -euo pipefail

cd "$(dirname "$0")/.."

version="${WASI_SDK_VERSION:-33}"
version_full="${WASI_SDK_VERSION_FULL:-33.0}"
host_os="${WASI_SDK_OS:-}"
host_arch="${WASI_SDK_ARCH:-}"

if [ -z "$host_os" ]; then
  case "$(uname -s)" in
    Linux) host_os=linux ;;
    Darwin) host_os=macos ;;
    *) echo "error: unsupported OS $(uname -s); set WASI_SDK_OS manually" >&2; exit 1 ;;
  esac
fi

if [ -z "$host_arch" ]; then
  case "$(uname -m)" in
    x86_64|amd64) host_arch=x86_64 ;;
    aarch64|arm64) host_arch=arm64 ;;
    riscv64) host_arch=riscv64 ;;
    *) echo "error: unsupported architecture $(uname -m); set WASI_SDK_ARCH manually" >&2; exit 1 ;;
  esac
fi

asset="wasi-sdk-${version_full}-${host_arch}-${host_os}.tar.gz"
url="https://github.com/WebAssembly/wasi-sdk/releases/download/wasi-sdk-${version}/${asset}"
cache_dir=".tools/cache"
install_dir=".tools/wasi-sdk-${version_full}-${host_arch}-${host_os}"
archive="${cache_dir}/${asset}"
expected_sha="${WASI_SDK_SHA256:-}"

if [ "$version" = "33" ] && [ "$version_full" = "33.0" ] && [ "$host_arch" = "x86_64" ] && [ "$host_os" = "linux" ]; then
  expected_sha="0ba8b5bfaeb2adf3f29bab5841d76cf5318ab8e1642ea195f88baba1abd47bce"
fi

mkdir -p "$cache_dir" .tools

download_tmp=""
extract_tmp=""
cleanup() {
  if [ -n "$download_tmp" ]; then rm -f "$download_tmp"; fi
  if [ -n "$extract_tmp" ]; then rm -rf "$extract_tmp"; fi
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

verify_archive() {
  if [ -n "$expected_sha" ]; then
    printf '%s  %s\n' "$expected_sha" "$1" | sha256sum --check --status
  else
    tar -tzf "$1" >/dev/null
  fi
}

if [ -z "$expected_sha" ]; then
  echo "warning: no SHA-256 configured for ${asset}" >&2
fi

if [ ! -f "$archive" ] || ! verify_archive "$archive"; then
  download_tmp="$(mktemp "$archive.tmp.XXXXXX")"
  echo "downloading $url"
  curl --fail --location --progress-bar "$url" --output "$download_tmp"
  if ! verify_archive "$download_tmp"; then
    echo "error: downloaded WASI SDK archive failed verification: $asset" >&2
    exit 1
  fi
  mv -f "$download_tmp" "$archive"
  download_tmp=""
fi

if [ ! -x "$install_dir/bin/clang" ]; then
  extract_tmp="$(mktemp -d .tools/.extract-wasi-sdk.XXXXXX)"
  tar -xzf "$archive" -C "$extract_tmp"
  extracted=("$extract_tmp"/*)
  if [ "${#extracted[@]}" -ne 1 ] || [ ! -x "${extracted[0]}/bin/clang" ]; then
    echo "error: downloaded WASI SDK does not contain a compiler: $asset" >&2
    exit 1
  fi
  rm -rf "$install_dir"
  mv "${extracted[0]}" "$install_dir"
fi

rm -f .tools/wasi-sdk
ln -s "$(basename "$install_dir")" .tools/wasi-sdk

echo "installed $install_dir"
echo "WASI_SDK_PATH=$PWD/.tools/wasi-sdk"
