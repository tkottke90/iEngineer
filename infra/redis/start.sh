#!/bin/sh
# Starts Redis with its ACL users, built from the environment so no password lives in the repo
# (Docs/Specs/session-bindings.md §6, Docs/Specs/client-redis-credentials.md):
#   iengineer-server  everything; the server's REDIS_URL uses it. Required.
#   iracing-client    a shared racing-client user for the simulator and other development tools, created only when
#                     REDIS_CLIENT_PASSWORD is set. Leave it unset in production: racing PCs get their own
#                     client-<id> users from the server at sign-in, with the same rules.
# The client rules allow what a racing PC does: XADD telemetry and events, SETEX its presence, read the live stream's
# backlog, SUBSCRIBE camera:command, PUBLISH camera:ack, and its OBS channels (any client's, for this shared user). Nothing under hub:*, so a client cannot write session
# membership, checkpoints or race state, and cannot send camera commands.
# The default user is off: a connection without a user gets nothing.
set -eu
: "${REDIS_SERVER_PASSWORD:?set REDIS_SERVER_PASSWORD}"
REDIS_CLIENT_PASSWORD="${REDIS_CLIENT_PASSWORD:-}"
case "$REDIS_SERVER_PASSWORD$REDIS_CLIENT_PASSWORD" in
  *[[:space:]]*) echo 'Redis passwords must not contain whitespace' >&2; exit 1 ;;
esac

umask 077
cat > /tmp/users.acl <<ACL
user default off
user iengineer-server on >${REDIS_SERVER_PASSWORD} ~* &* +@all
ACL
# The rules on this line must equal CLIENT_ACL_RULES in apps/server/src/entities/client-credentials.ts (a test checks).
if [ -n "$REDIS_CLIENT_PASSWORD" ]; then
  cat >> /tmp/users.acl <<ACL
user iracing-client on >${REDIS_CLIENT_PASSWORD} resetkeys resetchannels -@all +ping +auth +hello +client|setinfo +client|setname ~iracing:* +xadd +setex +set +xpending (+subscribe +unsubscribe &camera:command &obs:command:*) (+publish &camera:ack &obs:state:* &obs:ack:*)
ACL
fi

# 1000 connections: a racing PC holds about 5 (publisher, presence, camera listener and acks, checks) and the server
# about 10, so this fits roughly 200 clients.
exec redis-server --appendonly yes --protected-mode no --aclfile /tmp/users.acl --maxclients 1000
