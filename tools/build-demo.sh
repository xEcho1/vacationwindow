#!/bin/sh
# Builds the static demo (made-up data, no server) into the given folder.
set -e
cd "$(dirname "$0")/.."; out=${1:-dist-demo}; mkdir -p "$out"
cp -r public/js public/fonts public/style.css "$out"/; cp demo/demo.js demo/index.html data-src/school-holidays.json "$out"/
