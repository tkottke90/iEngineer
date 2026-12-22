#!/bin/sh

set -e

# --- Run the Migrations ---
node dist/scripts/db-gate.js

# --- Start the application
exec node dist/server.js
