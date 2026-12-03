#!/bin/sh
# Regenerates the logo from logo/assets.py and fails if any copy in public/ differs.
S="$(cd "$(dirname "$0")/.." && pwd)"; T=$(mktemp -d)
cp "$S"/logo/*.py "$S"/logo/*.ttf "$S"/logo/*.woff2 "$T"/ && (cd "$T" && python3 assets.py >/dev/null) || exit 2
rc=0; for f in mark.svg favicon.svg logo.svg logo-reverse.svg; do cmp -s "$T/$f" "$S/public/$f" && echo "ok $f" || { echo "DRIFT public/$f"; rc=1; }; done
rm -r "$T"; exit $rc
