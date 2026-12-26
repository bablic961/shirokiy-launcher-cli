#!/usr/bin/env sh
# Shirokiy Launcher CLI - Linux / macOS One-Line Installer
# Usage:
#   curl -fsSL https://raw.githubusercontent.com/bablic961/shirokiy-launcher-cli/main/install.sh | sh

set -eu

REPO="bablic961/shirokiy-launcher-cli"
ASSET_NAME="shirokiy-launcher-cli-bundle.tar.gz"
DOWNLOAD_URL="https://github.com/${REPO}/releases/latest/download/${ASSET_NAME}"
INSTALL_DIR="${HOME}/.local/share/shirokiy-launcher-cli"
BIN_DIR="${HOME}/.local/bin"

printf '\n  SHIROKIY LAUNCHER CLI - Installer (Linux / macOS)\n'
printf '  Target: %s\n\n' "${INSTALL_DIR}"

# 1. Check Node.js >= 18
if ! command -v node >/dev/null 2>&1; then
  printf 'ERROR: Node.js (>= 18) is required but not found.\n' >&2
  printf 'Install it first:\n' >&2
  printf '  macOS:         brew install node\n' >&2
  printf '  Debian/Ubuntu: sudo apt update && sudo apt install -y nodejs npm\n' >&2
  printf '  Any OS (nvm):  curl -fsSL https://raw.githubusercontent.com/nvm-sh/nvm/v0.40.1/install.sh | bash\n' >&2
  exit 1
fi

NODE_MAJOR="$(node -p "process.versions.node.split('.')[0]")"
if [ "${NODE_MAJOR}" -lt 18 ]; then
  printf 'ERROR: Node.js >= 18 is required (found v%s).\n' "$(node -p "process.versions.node")" >&2
  exit 1
fi

TMP_ARCHIVE="$(mktemp "${TMPDIR:-/tmp}/shirokiy-mc.XXXXXX.tar.gz")"
cleanup() {
  rm -f "${TMP_ARCHIVE}"
}
trap cleanup EXIT

# 2. Download latest release bundle
printf '[1/3] Downloading latest release from GitHub...\n'
if command -v curl >/dev/null 2>&1; then
  curl -fsSL "${DOWNLOAD_URL}" -o "${TMP_ARCHIVE}"
elif command -v wget >/dev/null 2>&1; then
  wget -qO "${TMP_ARCHIVE}" "${DOWNLOAD_URL}"
else
  printf 'ERROR: curl or wget is required.\n' >&2
  exit 1
fi

# 3. Extract bundle
printf '[2/3] Extracting into %s...\n' "${INSTALL_DIR}"
mkdir -p "${INSTALL_DIR}" "${BIN_DIR}"
rm -rf "${INSTALL_DIR}/dist" "${INSTALL_DIR}/node_modules" "${INSTALL_DIR}/bin"
tar -xzf "${TMP_ARCHIVE}" -C "${INSTALL_DIR}"
chmod +x "${INSTALL_DIR}/bin/shirokiy-mc.js"

# 4. Link commands into ~/.local/bin
printf '[3/3] Linking commands into %s...\n' "${BIN_DIR}"
ln -sf "${INSTALL_DIR}/bin/shirokiy-mc.js" "${BIN_DIR}/shirokiy-mc"
ln -sf "${INSTALL_DIR}/bin/shirokiy-mc.js" "${BIN_DIR}/shirokiy-launcher"

case ":${PATH}:" in
  *":${BIN_DIR}:"*) ;;
  *)
    for rc in "${HOME}/.zshrc" "${HOME}/.bashrc"; do
      if [ -f "${rc}" ] && ! grep -q '\.local/bin' "${rc}" 2>/dev/null; then
        printf '\nexport PATH="$HOME/.local/bin:$PATH"\n' >> "${rc}"
      fi
    done
    printf '  Added %s to shell rc (restart terminal or run: export PATH="$HOME/.local/bin:$PATH").\n' "${BIN_DIR}"
    ;;
esac

VER_OUT="$("${BIN_DIR}/shirokiy-mc" --version)"
printf '\n  Installed: %s\n' "${VER_OUT}"
printf '  Commands:  shirokiy-mc  (alias: shirokiy-launcher)\n'
printf '  Run:       shirokiy-mc\n\n'
