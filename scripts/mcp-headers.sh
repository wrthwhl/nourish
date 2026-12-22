#!/bin/sh
# Gives Claude Code the Mac's key for the connector, from the keychain. Used by .mcp.json.
key=$(security find-generic-password -s nourish-mac-key -w) || exit 1
printf '{"Authorization": "Bearer %s"}' "$key"
