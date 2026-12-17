#!/bin/bash
# macOS: double-click to start Tusk's Vault (Docker) and open it in your browser.
cd "$(dirname "$0")" && bash ./vault.sh start
status=$?
echo
read -r -p " Press Enter to close this window. " _
exit $status
