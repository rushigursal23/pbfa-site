#!/bin/sh
# Cloudflare Pages build: Build command  sh build.sh  ·  Build output directory  dist
set -e
rm -rf dist
mkdir dist
cp -r *.html robots.txt sitemap.xml site.webmanifest _headers _redirects assets admin dist/
echo "Website copied to dist/"
