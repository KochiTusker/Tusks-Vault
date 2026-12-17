#!/bin/bash
# macOS: double-click to sign in to Claude Code inside Tusk's Vault.
cd "$(dirname "$0")" && bash ./vault.sh login-claude
status=$?
echo
read -r -p " Press Enter to close this window. " _
exit $status
