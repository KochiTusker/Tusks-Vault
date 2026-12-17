#!/bin/bash
# macOS: double-click to choose your lore folder and Obsidian vault for Tusk's Vault.
cd "$(dirname "$0")" && bash ./vault.sh choose-folders
status=$?
echo
read -r -p " Press Enter to close this window. " _
exit $status
