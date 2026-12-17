#!/bin/sh
# Starts Redis with two users (Docs/Specs/session-bindings.md §6), built from the environment so no password lives in
# the repo:
#   iengineer-server  everything; the server's REDIS_URL uses it.
#   iracing-client    what a racing PC does: XADD telemetry and events, SETEX its presence, read the live stream's
#                     backlog, SUBSCRIBE camera:command and PUBLISH camera:ack. Nothing under hub:*, so a client cannot
#                     write session membership, checkpoints or race state, and cannot send camera commands.
# The default user is off: a connection without a user gets nothing.
set -eu
: "${REDIS_SERVER_PASSWORD:?set REDIS_SERVER_PASSWORD}"
: "${REDIS_CLIENT_PASSWORD:?set REDIS_CLIENT_PASSWORD}"
case "$REDIS_SERVER_PASSWORD$REDIS_CLIENT_PASSWORD" in
  *[[:space:]]*) echo 'Redis passwords must not contain whitespace' >&2; exit 1 ;;
esac

umask 077
cat > /tmp/users.acl <<ACL
user default off
user iengineer-server on >${REDIS_SERVER_PASSWORD} ~* &* +@all
user iracing-client on >${REDIS_CLIENT_PASSWORD} resetkeys resetchannels -@all +ping +auth +hello +client|setinfo +client|setname ~iracing:* +xadd +setex +set +xpending (+subscribe +unsubscribe &camera:command) (+publish &camera:ack)
ACL

# 1000 connections: a racing PC holds about 5 (publisher, presence, camera listener and acks, checks) and the server
# about 10, so this fits roughly 200 clients.
exec redis-server --appendonly yes --protected-mode no --aclfile /tmp/users.acl --maxclients 1000
