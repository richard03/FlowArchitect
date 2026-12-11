#!/bin/zsh
# Spustí PHP dev server na všech rozhraních (dostupné přes Tailscale)
cd "$(dirname "$0")"
exec php -S 0.0.0.0:8081 -t public public/router.php
