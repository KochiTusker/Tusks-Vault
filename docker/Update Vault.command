#!/bin/bash
# macOS: double-click to update Tusk's Vault to the newest version and start it.
cd "$(dirname "$0")" && bash ./vault.sh update
status=$?
echo
read -r -p " Press Enter to close this window. " _
exit $status
