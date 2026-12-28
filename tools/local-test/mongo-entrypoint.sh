#!/usr/bin/env bash
set -euo pipefail
mkdir -p /data/ifip-key
if [ ! -s /data/ifip-key/keyfile ]; then
  openssl rand -base64 756 > /data/ifip-key/keyfile
fi
chown mongodb:mongodb /data/ifip-key /data/ifip-key/keyfile
chmod 400 /data/ifip-key/keyfile
exec docker-entrypoint.sh mongod --replSet ifiptest --keyFile /data/ifip-key/keyfile --bind_ip_all
