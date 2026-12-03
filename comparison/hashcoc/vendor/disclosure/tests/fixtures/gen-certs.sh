#!/usr/bin/env bash
# Regenerates the public test certificates (keys are discarded). Fabric CA attribute
# extension OID 1.2.3.4.5.6.7.8.1 carries raw JSON, as read by fabric-shim ClientIdentity.
set -euo pipefail
cd "$(dirname "$0")"; T=$(mktemp -d); trap 'rm -rf "$T"' EXIT
mkcert() { # org enrollment role
  local org=$1 cn=$2 role=$3
  [[ -f "$T/ca$org.key" ]] || { openssl ecparam -name prime256v1 -genkey -noout -out "$T/ca$org.key"
    openssl req -x509 -new -key "$T/ca$org.key" -days 3650 -out "$T/ca$org.pem" \
      -subj "/C=US/ST=North Carolina/L=Durham/O=org$org.example.com/CN=ca.org$org.example.com"; }
  openssl ecparam -name prime256v1 -genkey -noout -out "$T/$cn.key"
  openssl req -new -key "$T/$cn.key" -out "$T/$cn.csr" -subj "/C=US/ST=North Carolina/O=Hyperledger/OU=client/CN=$cn"
  local json="{\"attrs\":{\"hf.Affiliation\":\"\",\"hf.EnrollmentID\":\"$cn\",\"hf.Type\":\"client\",\"lwfa.role\":\"$role\"}}"
  printf '[fabric]\nbasicConstraints=critical,CA:FALSE\nkeyUsage=critical,digitalSignature\n1.2.3.4.5.6.7.8.1=DER:%s\n' "$(printf '%s' "$json" | od -An -tx1 | tr -d ' \n')" > "$T/$cn.ext"
  openssl x509 -req -in "$T/$cn.csr" -CA "$T/ca$org.pem" -CAkey "$T/ca$org.key" -CAcreateserial \
    -days 3650 -extfile "$T/$cn.ext" -extensions fabric -out "$cn.pem" 2>/dev/null
}
mkcert 3 reviewer1 IndependentReviewer
mkcert 1 investigator1 ForensicInvestigator
echo "certificates written"
