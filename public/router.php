<?php
// Router for PHP's built-in server: php -S 0.0.0.0:8081 -t public public/router.php
declare(strict_types=1);
require_once __DIR__ . '/../src/auth.php';

// Runs both locally (php -S behind `tailscale serve`) and on Apache hosting (via .htaccess).
$remote = $_SERVER['REMOTE_ADDR'] ?? '';
$isLocal = in_array($remote, ['127.0.0.1', '::1'], true);
$viaProxy = $isLocal && isset($_SERVER['HTTP_X_FORWARDED_FOR']);
$isHttps = (!empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off')           // Apache with TLS
    || ($_SERVER['HTTP_X_FORWARDED_PROTO'] ?? '') === 'https';                     // TLS ended by a proxy

// Everything except direct local requests goes to HTTPS: plain HTTP on the hosting, through
// `tailscale serve --http=80`, and direct hits on :8081 from other machines.
// Google sign-in and the secure session cookie need HTTPS.
if (!$isHttps && ($viaProxy || !$isLocal)) {
    $host = preg_replace('/:\d+$/', '', $_SERVER['HTTP_X_FORWARDED_HOST'] ?? $_SERVER['HTTP_HOST'] ?? '');
    // HTTPS certificate only covers the full MagicDNS name, so expand a short host name
    // with the tailnet domain from .env (TAILNET_DOMAIN, e.g. "example-tailnet.ts.net").
    $tailnet = trim(app_config('TAILNET_DOMAIN'), '.');
    if ($tailnet !== '' && !str_contains($host, '.')) $host .= '.' . $tailnet;
    $code = in_array($_SERVER['REQUEST_METHOD'], ['GET', 'HEAD'], true) ? 301 : 308;
    header('Location: https://' . $host . $_SERVER['REQUEST_URI'], true, $code);
    exit;
}

$path = parse_url($_SERVER['REQUEST_URI'], PHP_URL_PATH) ?: '/';

switch ($path) {
    case '/login':         require __DIR__ . '/../src/login_page.php'; exit;
    case '/auth/google':   auth_start();
    case '/auth/callback': auth_callback();
    case '/logout':
        if ($_SERVER['REQUEST_METHOD'] !== 'POST') { header('Location: /', true, 302); exit; }
        auth_logout();

    // MCP server for AI clients and the OAuth endpoints they sign in through.
    case '/mcp':             require __DIR__ . '/../src/mcp.php'; mcp_handle();
    case '/oauth/authorize': require __DIR__ . '/../src/oauth.php'; oauth_authorize();
    case '/oauth/token':     require __DIR__ . '/../src/oauth.php'; oauth_token();
    case '/oauth/register':  require __DIR__ . '/../src/oauth.php'; oauth_register();
    case '/.well-known/oauth-protected-resource':
    case '/.well-known/oauth-protected-resource/mcp':
        require __DIR__ . '/../src/oauth.php'; oauth_resource_metadata();
    case '/.well-known/oauth-authorization-server':
        require __DIR__ . '/../src/oauth.php'; oauth_server_metadata();
}

// Existing static files and PHP scripts (assets, api.php, health.php) are served directly.
if ($path !== '/' && is_file(__DIR__ . $path)) return false;

if ($path === '/' || $path === '/new') {
    require_login_page();
    header('Location: /d/' . new_slug(), true, 302);
    exit;
}

if (preg_match('#^/d/([A-Za-z0-9]{12})/?$#', $path)) {
    require_login_page();
    require __DIR__ . '/index.php';
    exit;
}

http_response_code(404);
header('Content-Type: text/plain; charset=utf-8');
echo "Stránka nenalezena\n";
