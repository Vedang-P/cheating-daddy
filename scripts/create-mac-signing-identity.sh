#!/bin/bash
# Creates a self-signed code signing certificate, "Cheating Daddy Local Signing", in your login keychain.
#
# `npm run package` signs the app with it when it exists. macOS remembers permissions such as Screen
# Recording and Microphone by who signed an app, so every rebuild signed with the same certificate keeps
# them. Without it the app is signed ad hoc, which macOS treats as a new app after every rebuild.
#
# Run it once per Mac. The private key is generated in memory and stored only in your login keychain,
# where codesign may use it without asking. Anything that can run codesign as you could sign an app as
# Cheating Daddy and so inherit its permissions; that is true of any developer signing certificate.
# Nobody else trusts this certificate, so it cannot be used to publish the app.
#
# To remove it: Keychain Access > login > My Certificates > delete "Cheating Daddy Local Signing".
set -euo pipefail

NAME="${MAC_SIGN_IDENTITY:-Cheating Daddy Local Signing}"
KEYCHAIN="$HOME/Library/Keychains/login.keychain-db"
# The system LibreSSL writes PKCS#12 files in a format macOS can import
OPENSSL=/usr/bin/openssl

# grep reads all the output (no -q), so pipefail can't turn an early exit into "not found"
if security find-identity -p codesigning "$KEYCHAIN" | grep -F "\"$NAME\"" >/dev/null; then
    echo "\"$NAME\" is already in your login keychain."
    exit 0
fi

CONFIG="[req]
distinguished_name = dn
prompt = no
[dn]
CN = $NAME
[ext]
basicConstraints = critical, CA:false
keyUsage = critical, digitalSignature
extendedKeyUsage = critical, codeSigning
subjectKeyIdentifier = hash"

# The key stays in memory and in pipes; only the encrypted bundle below is written, and it is emptied after import
KEY="$("$OPENSSL" genrsa 2048 2>/dev/null)"
CERT="$("$OPENSSL" req -new -x509 -sha256 -days 3650 -key <(printf '%s\n' "$KEY") -config <(printf '%s\n' "$CONFIG") -extensions ext)"
PASS="$("$OPENSSL" rand -hex 24)"
WORK="$(mktemp -d)"
BUNDLE="$WORK/identity.p12"
trap ': > "$BUNDLE"' EXIT

"$OPENSSL" pkcs12 -export -name "$NAME" -inkey <(printf '%s\n' "$KEY") -in <(printf '%s\n' "$CERT") -passout "pass:$PASS" -out "$BUNDLE"
unset KEY
security import "$BUNDLE" -k "$KEYCHAIN" -t agg -f pkcs12 -P "$PASS" -T /usr/bin/codesign >/dev/null
unset PASS

echo "Added \"$NAME\" to your login keychain:"
security find-identity -p codesigning "$KEYCHAIN" | grep -F "\"$NAME\""
