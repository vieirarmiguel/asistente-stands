#!/bin/sh
# Falla si algún archivo privado está (o va a estar) en git: credenciales, tokens, perfil, memoria.
# Uso: scripts/check-private.sh            → revisa los archivos versionados (CI)
#      scripts/check-private.sh --staged   → revisa lo que vas a commitear (hook pre-commit)
PATTERN='(^|/)\.env($|\.)|(^|/)perfil[^/]*\.md$|(^|/)data/|\.enc$|\.pem$|\.key$|(^|/)memoria/'
ALLOW='(^|/)\.env\.example$|(^|/)perfil\.example\.md$'

if [ "$1" = "--staged" ]; then
  files=$(git diff --cached --name-only --diff-filter=ACMR)
else
  files=$(git ls-files)
fi

blocked=$(printf '%s\n' "$files" | grep -E "$PATTERN" | grep -Ev "$ALLOW")
if [ -n "$blocked" ]; then
  echo "✖ Archivos privados en git. Quítalos con: git rm --cached <archivo>"
  printf '  %s\n' $blocked
  exit 1
fi
echo "✔ Ningún archivo privado en git"
