#!/bin/bash
# macOS: double-click to stop Tusk's Vault (everything you made is kept).
cd "$(dirname "$0")" && bash ./vault.sh stop
status=$?
echo
read -r -p " Press Enter to close this window. " _
exit $status
