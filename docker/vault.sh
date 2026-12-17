#!/usr/bin/env bash
# Tusk's Vault in Docker, for macOS and Linux.
#
#   ./docker/vault.sh start           build and start Vault, then open it in your browser
#   ./docker/vault.sh stop            stop it (everything you made is kept)
#   ./docker/vault.sh update          get the newest version, then start it
#   ./docker/vault.sh login-claude    sign in to Claude Code inside Vault
#   ./docker/vault.sh choose-folders  pick your lore folder and, if you use one, an Obsidian vault
#
# On a Mac, the .command files beside this script run these for you.
# It never deletes anything: your keys, settings and Claude Code login live in
# Docker volumes that only you can remove, and your lore stays in your folder.
# Written for bash 3.2, which is what macOS ships. The commands, messages and
# exit codes match vault.ps1 (Windows); change one, change both.

set -u
START_DIR=$(pwd)
# compose.yaml, .env and the git checkout all live one level above this file.
# Every command runs from there, so it does not matter where it was started.
HERE=$(cd "$(dirname "$0")" && pwd) || exit 1
ROOT=$(dirname "$HERE")
cd "$ROOT" || exit 1
OS=$(uname -s)

say()  { printf ' %s\n' "$*"; }
warn() { printf ' [note] %s\n' "$*"; }
die()  { printf ' [error] %s\n' "$*" >&2; exit 1; }

# ---- Settings: .env at the repo root, overridden by the environment ----------
# .env can hold API keys, so nothing here ever prints it.
env_get() {
  [ -f .env ] || return 0
  sed -n "s/^[[:space:]]*$1[[:space:]]*=[[:space:]]*//p" .env | tail -n 1 \
    | sed -e '/^["'"'"']/!s/[[:space:]][[:space:]]*#.*$//' -e 's/[[:space:]]*$//' -e 's/^"\(.*\)"$/\1/' -e "s/^'\(.*\)'\$/\1/"
}
# Replace this key's line and leave every other line exactly as it was.
env_set() {
  if [ -f .env ] && grep -q "^[[:space:]]*$1[[:space:]]*=" .env; then
    # Written beside .env and moved over it, so an interrupted write never
    # leaves .env half-written: it holds the user's keys.
    tmp=.env.tmp.$$
    # grep -v exits 1 when no line is left, which is a success here.
    { { grep -v "^[[:space:]]*$1[[:space:]]*=" .env > "$tmp" || [ $? -eq 1 ]; } && mv -f "$tmp" .env; } \
      || { rm -f "$tmp"; die "Could not write .env, so nothing was changed."; }
  fi
  # An editor may have left the last line without its newline.
  if [ -s .env ] && [ -n "$(tail -c 1 .env)" ]; then echo >> .env || die "Could not write .env."; fi
  printf '%s=%s\n' "$1" "$2" >> .env || die "Could not write .env."
}
setting() { # name default -> environment, else .env, else default
  eval "v=\${$1:-}"
  [ -n "$v" ] || v=$(env_get "$1")
  [ -n "$v" ] || v=$2
  printf '%s' "$v"
}

# ---- Docker ------------------------------------------------------------------
need_docker() {
  # Docker Compose cannot use a folder whose path holds a % sign.
  case $ROOT in *%*) die "The folder Vault is in has a % sign in its path:
           $ROOT
         Docker cannot use a folder with a % in its path. Rename or move the
         folder, then try again." ;; esac
  if ! command -v docker >/dev/null 2>&1; then
    die "Docker is not installed. Install Docker Desktop (https://www.docker.com/products/docker-desktop/), or Docker Engine with Compose on Linux, then try again."
  fi
  docker compose version >/dev/null 2>&1 \
    || die "Docker Compose is missing. Install the docker-compose-plugin package (or Docker Desktop), then try again."
  info=$(docker info 2>&1) && return 0
  case $info in
    *"permission denied"*)
      die "Docker refused your user. Run: sudo usermod -aG docker \"\$USER\"   then log out and back in, and try again." ;;
  esac
  die "Docker is not running. Start Docker Desktop, then try again."
}

running() { [ -n "$(docker compose ps -q vault 2>/dev/null)" ]; }

open_browser() {
  url=$1
  if [ "$OS" = Darwin ]; then
    open "$url" && return 0
  elif command -v xdg-open >/dev/null 2>&1; then
    xdg-open "$url" >/dev/null 2>&1 && return 0
  fi
  say "Open this address in your browser:"
  say "  $url"
}

# Whether the address answers at all; any HTTP answer counts.
answers() {
  if command -v curl >/dev/null 2>&1; then curl -s -o /dev/null --max-time 3 "$1"
  elif command -v wget >/dev/null 2>&1; then wget -q -O /dev/null -T 3 -t 1 "$1"
  else return 2; fi
}

# ---- Commands ----------------------------------------------------------------
cmd_start() {
  need_docker
  port=$(setting VAULT_PORT 3000)
  url="http://localhost:$port"
  # Docker publishes the port on 127.0.0.1 only; localhost may try ::1 first.
  probe="http://127.0.0.1:$port"

  say "Starting Tusk's Vault. The first build takes a few minutes; later starts take seconds..."
  docker compose up -d --build || die "Docker could not start Tusk's Vault. The message above says why."

  limit=$(setting VAULT_START_TIMEOUT 180)
  waited=0
  answers "$probe"; rc=$?
  if [ "$rc" -eq 2 ]; then
    warn "Cannot check whether Vault is ready (neither curl nor wget is installed); opening it anyway."
  else
    until answers "$probe"; do
      [ "$waited" -ge "$limit" ] && die "Tusk's Vault did not answer at $url. Run: docker compose logs vault"
      sleep 2; waited=$((waited + 2))
    done
  fi

  open_browser "$url"
  say ""
  say "READY - Tusk's Vault is running at $url"
  say "It keeps running in Docker until you stop it, and starts again with Docker."
}

cmd_stop() {
  need_docker
  docker compose stop || die "Docker could not stop Tusk's Vault."
  say "Tusk's Vault is stopped. Your keys, settings, lore and logins are kept."
}

cmd_update() {
  if [ -e .git ]; then
    command -v git >/dev/null 2>&1 || die "Git is not installed, so Vault cannot update itself. Install Git, or download the newest ZIP and unpack it over this folder."
    # Files of the user's own (notes, Thumbs.db) do not block an update:
    # git pull --ff-only already refuses if one would be overwritten.
    changed=$(git status --porcelain --untracked-files=no 2>/dev/null)
    if [ -n "$changed" ]; then
      printf ' [error] These files that belong to Vault have been edited, so nothing was updated:\n' >&2
      printf '%s\n' "$changed" | sed 's/^/           /' >&2
      printf '         Copy out anything you want to keep, then undo those edits (git checkout -- .) and try again.\n' >&2
      exit 1
    fi
    need_docker
    say "Getting the newest Tusk's Vault..."
    git pull --ff-only || die "The update did not complete. Nothing was changed."
  else
    die "This folder was not downloaded with Git. Download the newest ZIP from the Vault page, unpack it over this folder, then run Start."
  fi

  say "Rebuilding and starting Tusk's Vault..."
  docker compose up -d --build || die "Docker could not start Tusk's Vault. The message above says why."
  # Claude Code is not in the image; it lives in your own volume. After an
  # update this puts the newly tested version in place for anyone signed in.
  if docker compose exec -T vault sh -c 'command -v claude' >/dev/null 2>&1; then
    docker compose exec -T vault vault-fetch refresh \
      || warn "Could not bring Claude Code up to date. Run Login Claude to try again."
  fi
  say "Tusk's Vault is updated."
}

cmd_login_claude() {
  need_docker
  running || die "Start Tusk's Vault first."
  docker compose exec -it vault vault-fetch login claude || die "The sign-in did not finish."
  say "Then choose Claude Code in Vault's Settings."
}

# ---- Folders -----------------------------------------------------------------
# Inside Docker, Vault cannot open a folder window, so the folders stay on this
# computer and are mounted from LORE_DIR and OBSIDIAN_DIR in .env.
gui_picker() { # message -> chosen folder; nothing when cancelled
  [ "${VAULT_PICKER:-}" = typed ] && return 1
  if [ "$OS" = Darwin ] && command -v osascript >/dev/null 2>&1; then
    osascript -e "POSIX path of (choose folder with prompt \"$1\")" 2>/dev/null
  elif { [ -n "${DISPLAY:-}" ] || [ -n "${WAYLAND_DISPLAY:-}" ]; } && command -v zenity >/dev/null 2>&1; then
    zenity --file-selection --directory --title="$1" 2>/dev/null
  else
    return 1
  fi
  return 0
}

pick_folder() { # message optional(yes|no) -> chosen folder, nothing when skipped
  if [ "${VAULT_PICKER:-}" != typed ] && { [ "$OS" = Darwin ] || command -v zenity >/dev/null 2>&1; } \
     && { [ "$OS" = Darwin ] || [ -n "${DISPLAY:-}" ] || [ -n "${WAYLAND_DISPLAY:-}" ]; }; then
    if [ "$2" = yes ]; then
      printf ' %s Choose one now? [y/N] ' "$1" >&2
      read -r answer || answer=
      case $answer in y|Y|yes|YES) ;; *) return 0 ;; esac
    fi
    gui_picker "$1"
    return 0
  fi
  if [ "$2" = yes ]; then
    printf ' %s\n Type or paste its full path, or press Enter to skip.\n > ' "$1" >&2
  else
    printf ' %s\n Type or paste its full path, or press Enter to keep it as it is.\n > ' "$1" >&2
  fi
  read -r typed || typed=
  printf '%s' "$typed"
}

# A chosen folder as an absolute path with forward slashes, or an error.
clean_folder() {
  chosen=$(printf '%s' "$1" | sed -e 's/^[[:space:]]*//' -e 's/[[:space:]]*$//' -e 's/^"\(.*\)"$/\1/' -e "s/^'\(.*\)'\$/\1/")
  case $chosen in
    "~") chosen=$HOME ;;
    "~"/*) chosen=$HOME${chosen#"~"} ;;
    /*) ;;
    *) chosen=$START_DIR/${chosen#./} ;;
  esac
  [ -d "$chosen" ] || die "That folder does not exist: $chosen"
  (cd "$chosen" && pwd) || die "Could not open that folder: $chosen"
}

# Compose reads .env itself: a space-hash starts a comment and a dollar sign
# starts a substitution, so those paths are written in double quotes with
# backslash, double quote and dollar escaped (a folder name can hold an
# apostrophe, which single quotes cannot).
env_path_value() {
  case $1 in
    *" #"*|*'$'*) printf '"%s"' "$(printf '%s' "$1" | sed 's/[\\"$]/\\&/g')" ;;
    *) printf '%s' "$1" ;;
  esac
}

cmd_choose_folders() {
  say "Vault keeps its campaign notes in your lore folder, on this computer."
  say "Choose the folder to use (the default is a folder named Tusks-Lore beside the Vault folder)."
  lore=$(pick_folder "Choose your lore folder." no)
  changed=0
  if [ -n "$lore" ]; then
    lore=$(clean_folder "$lore") || exit 1
    env_set LORE_DIR "$(env_path_value "$lore")"
    say "Your lore folder is now: $lore"
    changed=1
  else
    say "Lore folder unchanged."
  fi

  obs=$(pick_folder "Do you use an Obsidian vault with Vault?" yes)
  if [ -n "$obs" ]; then
    obs=$(clean_folder "$obs") || exit 1
    [ -d "$obs/.obsidian" ] || warn "This does not look like an Obsidian vault (no .obsidian folder); using it anyway."
    env_set OBSIDIAN_DIR "$(env_path_value "$obs")"
    say "Your Obsidian vault is now: $obs"
    say "It is mounted read-only: nothing in Docker can change a note. In Vault's Settings, choose /srv/Obsidian as the vault."
    changed=1
  else
    say "Obsidian vault unchanged."
  fi

  if [ "$changed" -eq 0 ]; then say "Nothing changed."; return 0; fi
  if command -v docker >/dev/null 2>&1 && docker info >/dev/null 2>&1 && running; then
    say "Restarting Tusk's Vault so it can see the folders..."
    docker compose up -d || die "Docker could not restart Tusk's Vault. The message above says why."
  else
    say "Start Tusk's Vault to use them."
  fi
}

usage() { sed -n '4,8p' "$HERE/${0##*/}" | sed 's/^# \{0,1\}//'; }

case ${1:-} in
  start) cmd_start ;;
  stop) cmd_stop ;;
  update) cmd_update ;;
  login-claude) cmd_login_claude ;;
  choose-folders) cmd_choose_folders ;;
  ""|help|-h|--help) usage ;;
  *) usage; exit 2 ;;
esac
