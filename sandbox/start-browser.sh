#!/bin/bash
set -euo pipefail
store="$HOME/.pki/nssdb"
mkdir -p "$store" "$HOME/.playwright"
printf '\n' > /tmp/empty-password
certutil -d "sql:$store" -N -f /tmp/empty-password
certutil -d "sql:$store" -A -t C,, -n openshell -f /tmp/empty-password -i "$NODE_EXTRA_CA_CERTS"
cp /opt/declawter/browser.json "$HOME/.playwright/cli.config.json"
cd "$HOME"
exec playwright-cli open about:blank
