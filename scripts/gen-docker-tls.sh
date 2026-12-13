#!/usr/bin/env bash
# Generates a CA, a Docker engine server certificate and a client certificate
# for Docker Manager, following https://docs.docker.com/engine/security/protect-access/
#
# Usage: scripts/gen-docker-tls.sh <output-dir> <engine-hostname> [engine-ip]
#   server/  -> copy to the Docker host, then start dockerd with:
#               --tlsverify --tlscacert=ca.pem --tlscert=server-cert.pem --tlskey=server-key.pem -H tcp://0.0.0.0:2376
#   client/  -> paste ca.pem, cert.pem, key.pem into Docker Manager when adding the server
set -euo pipefail

OUT=${1:?output dir}
HOSTNAME_=${2:?engine hostname}
IP=${3:-127.0.0.1}
DAYS=${DAYS:-825}

mkdir -p "$OUT"/{server,client}
cd "$OUT"
umask 077

openssl genrsa -out ca-key.pem 4096 2>/dev/null
openssl req -new -x509 -days "$DAYS" -key ca-key.pem -sha256 -subj "/CN=docker-manager-ca" -out ca.pem

openssl genrsa -out server/server-key.pem 4096 2>/dev/null
openssl req -new -key server/server-key.pem -subj "/CN=$HOSTNAME_" -out server.csr
printf 'subjectAltName = DNS:%s,IP:%s\nextendedKeyUsage = serverAuth\n' "$HOSTNAME_" "$IP" > server-ext.cnf
openssl x509 -req -days "$DAYS" -sha256 -in server.csr -CA ca.pem -CAkey ca-key.pem -CAcreateserial \
  -out server/server-cert.pem -extfile server-ext.cnf 2>/dev/null

openssl genrsa -out client/key.pem 4096 2>/dev/null
openssl req -new -key client/key.pem -subj "/CN=docker-manager" -out client.csr
printf 'extendedKeyUsage = clientAuth\n' > client-ext.cnf
openssl x509 -req -days "$DAYS" -sha256 -in client.csr -CA ca.pem -CAkey ca-key.pem -CAcreateserial \
  -out client/cert.pem -extfile client-ext.cnf 2>/dev/null

cp ca.pem server/ca.pem
cp ca.pem client/ca.pem
rm -f server.csr client.csr server-ext.cnf client-ext.cnf ca.srl
chmod 0444 server/*.pem client/*.pem ca.pem
chmod 0400 ca-key.pem server/server-key.pem client/key.pem
echo "Done. Keep $OUT/ca-key.pem offline: it can mint new client certificates."
