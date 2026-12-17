<?php
declare(strict_types=1);
// OAuth 2.1 authorization server for MCP clients (Claude and others), as the MCP specification requires.
//
// A client finds us through /.well-known/*, sends the user to /oauth/authorize (Google sign-in + consent)
// and exchanges the code at /oauth/token. Public clients with PKCE only; there are no client secrets.
// A client identifies itself either by an https URL of its metadata document, or by /oauth/register.
require_once __DIR__ . '/auth.php';

// Never show internals (or a token in a stack trace) to the client.
set_exception_handler(static function (Throwable $e): void {
    error_log('oauth/mcp: ' . get_class($e) . ': ' . $e->getMessage() . ' at ' . $e->getFile() . ':' . $e->getLine());
    if (!headers_sent()) {
        http_response_code(500);
        header('Content-Type: application/json; charset=utf-8');
    }
    echo '{"error":"server_error"}';
});

const OAUTH_SCOPE = 'diagrams';
const OAUTH_CODE_TTL = 300;
const OAUTH_ACCESS_TTL = 3600;
const OAUTH_REFRESH_TTL = 60 * 86400;

function app_url(): string { return rtrim(app_config('APP_URL'), '/'); }
function mcp_url(): string { return app_url() . '/mcp'; }

function oauth_json(int $code, array $body): never {
    http_response_code($code);
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store');
    echo json_encode($body, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    exit;
}

function oauth_error(int $code, string $error, string $description): never {
    oauth_json($code, ['error' => $error, 'error_description' => $description]);
}

/* ---------- Discovery ---------- */

function oauth_resource_metadata(): never {
    oauth_json(200, [
        'resource' => mcp_url(),
        'resource_name' => 'FlowArchitect',
        'authorization_servers' => [app_url()],
        'scopes_supported' => [OAUTH_SCOPE],
        'bearer_methods_supported' => ['header'],
    ]);
}

function oauth_server_metadata(): never {
    oauth_json(200, [
        'issuer' => app_url(),
        'authorization_endpoint' => app_url() . '/oauth/authorize',
        'token_endpoint' => app_url() . '/oauth/token',
        'registration_endpoint' => app_url() . '/oauth/register',
        'response_types_supported' => ['code'],
        'grant_types_supported' => ['authorization_code', 'refresh_token'],
        'code_challenge_methods_supported' => ['S256'],
        'token_endpoint_auth_methods_supported' => ['none'],
        'scopes_supported' => [OAUTH_SCOPE],
        'client_id_metadata_document_supported' => true,
        'authorization_response_iss_parameter_supported' => true,
    ]);
}

/* ---------- Clients ---------- */

function is_loopback_uri(string $uri): bool {
    return (bool)preg_match('#^http://(localhost|127\.0\.0\.1|\[::1\])(:\d+)?(/|\?|$)#i', $uri);
}

/** https anywhere, http only to the user's own computer. */
function valid_redirect_uri(mixed $uri): bool {
    if (!is_string($uri) || strlen($uri) > 2000 || preg_match('/[\x00-\x20\x7f#\\\\]/', $uri)) return false;
    $p = parse_url($uri);
    if (!$p || empty($p['host']) || isset($p['user']) || isset($p['pass'])) return false;
    return strtolower($p['scheme'] ?? '') === 'https' || is_loopback_uri($uri);
}

/** Exact match; a loopback address may use any port (RFC 8252: native apps listen on a random one). */
function redirect_uri_allowed(string $uri, array $registered): bool {
    if (!valid_redirect_uri($uri)) return false;
    $portless = static fn(string $u): string => preg_replace('#^(http://(?:\[::1\]|[^/:?]+)):\d+#i', '$1', $u);
    foreach ($registered as $r) {
        if (!valid_redirect_uri($r)) continue;
        if ($r === $uri || (is_loopback_uri($uri) && is_loopback_uri($r) && $portless($r) === $portless($uri))) return true;
    }
    return false;
}

function client_display_name(mixed $name, string $fallback): string {
    $name = is_string($name) ? trim((string)preg_replace('/[\p{C}\s]+/u', ' ', $name)) : '';
    return $name !== '' ? mb_substr($name, 0, 100) : $fallback;
}

/** POST /oauth/register – Dynamic Client Registration (RFC 7591), for clients without a metadata document. */
function oauth_register(): never {
    if ($_SERVER['REQUEST_METHOD'] !== 'POST') oauth_error(405, 'invalid_request', 'Use POST');
    $b = json_decode((string)file_get_contents('php://input', false, null, 0, 65536), true);
    $uris = is_array($b) ? ($b['redirect_uris'] ?? null) : null;
    if (!is_array($uris) || !$uris || count($uris) > 10) oauth_error(400, 'invalid_redirect_uri', 'redirect_uris must list 1-10 addresses');
    $uris = array_values($uris);
    foreach ($uris as $u) {
        if (!valid_redirect_uri($u)) oauth_error(400, 'invalid_redirect_uri', 'Redirect URIs must use https, or http on localhost');
    }
    $id = 'fa_' . b64url(random_bytes(18));
    $name = client_display_name($b['client_name'] ?? null, 'MCP klient');
    // Anyone can register, so drop registrations nobody has used for a month.
    db()->exec('DELETE FROM oauth_clients WHERE created_at < NOW() - INTERVAL 30 DAY
                AND client_id NOT IN (SELECT client_id FROM oauth_grants)');
    db()->prepare('INSERT INTO oauth_clients (client_id, name, redirect_uris) VALUES (?, ?, ?)')
        ->execute([$id, $name, json_encode($uris, JSON_UNESCAPED_SLASHES | JSON_THROW_ON_ERROR)]);
    oauth_json(201, [
        'client_id' => $id,
        'client_id_issued_at' => time(),
        'client_name' => $name,
        'redirect_uris' => $uris,
        'grant_types' => ['authorization_code', 'refresh_token'],
        'response_types' => ['code'],
        'token_endpoint_auth_method' => 'none',
        'scope' => OAUTH_SCOPE,
    ]);
}

/** Client as ['name', 'redirect_uris'], or null when it is unknown. */
function oauth_client(string $id): ?array {
    if (str_starts_with($id, 'https://')) return oauth_fetch_client($id);
    $st = db()->prepare('SELECT name, redirect_uris FROM oauth_clients WHERE client_id = ?');
    $st->execute([$id]);
    $row = $st->fetch();
    return $row ? ['name' => $row['name'], 'redirect_uris' => json_decode($row['redirect_uris'], true)] : null;
}

/**
 * Client ID Metadata Document: the client_id is the URL of a JSON file describing the client.
 * The URL comes from outside, so only public addresses are contacted (no SSRF into the hosting's
 * network): the checked IP is pinned for the request and redirects are not followed.
 */
function oauth_fetch_client(string $url): ?array {
    $p = parse_url($url);
    if (strlen($url) > 1000 || preg_match('/[\x00-\x20\x7f#\\\\]/', $url) || !$p || empty($p['host']) || isset($p['user']) || isset($p['pass'])
        || ($p['path'] ?? '/') === '/' || ($p['port'] ?? 443) !== 443) return null;
    $host = $p['host'];
    $ips = filter_var($host, FILTER_VALIDATE_IP) ? [] : (gethostbynamel($host) ?: []);
    if (!$ips) return null;
    foreach ($ips as $ip) {
        // 100.64.0.0/10 (carrier NAT, Tailscale) and multicast are not covered by the filter flags.
        $n = ip2long($ip);
        if (!filter_var($ip, FILTER_VALIDATE_IP, FILTER_FLAG_IPV4 | FILTER_FLAG_NO_PRIV_RANGE | FILTER_FLAG_NO_RES_RANGE)
            || ($n >> 22) === (ip2long('100.64.0.0') >> 22) || ($n >> 28) === 14) return null;
    }
    $body = '';
    $ch = curl_init($url);
    curl_setopt_array($ch, [
        CURLOPT_PROTOCOLS => CURLPROTO_HTTPS,
        CURLOPT_PROXY => '',
        CURLOPT_RESOLVE => ["$host:443:{$ips[0]}"],
        CURLOPT_FOLLOWLOCATION => false,
        CURLOPT_TIMEOUT => 8,
        CURLOPT_HTTPHEADER => ['Accept: application/json'],
        CURLOPT_USERAGENT => 'FlowArchitect',
        CURLOPT_WRITEFUNCTION => static function ($ch, string $chunk) use (&$body): int {
            $body .= $chunk;
            return strlen($body) > 65536 ? 0 : strlen($chunk);   // 0 aborts the transfer
        },
    ]);
    $ok = curl_exec($ch) && curl_getinfo($ch, CURLINFO_RESPONSE_CODE) === 200;
    $doc = $ok ? json_decode($body, true) : null;
    if (!is_array($doc) || ($doc['client_id'] ?? null) !== $url || !is_array($doc['redirect_uris'] ?? null)) return null;
    return ['name' => client_display_name($doc['client_name'] ?? null, $host), 'redirect_uris' => $doc['redirect_uris']];
}

/* ---------- Authorization ---------- */

/** Back to the client with a code or an error. */
function oauth_redirect(string $uri, ?string $state, array $params): never {
    $params += ['iss' => app_url()];
    if ($state !== null) $params['state'] = $state;
    header('Cache-Control: no-store');
    header('Location: ' . $uri . (str_contains($uri, '?') ? '&' : '?') . http_build_query($params), true, 302);
    exit;
}

/** The resource a client asks a token for must be this MCP server. */
function oauth_check_resource(mixed $resource): bool {
    return $resource === null || (is_string($resource) && in_array(strtolower(rtrim($resource, '/')), [strtolower(mcp_url()), strtolower(app_url())], true));
}

function oauth_authorize(): never {
    $user = require_login_page();   // after sign-in the user comes back to the same address

    if ($_SERVER['REQUEST_METHOD'] === 'POST') {
        // The request was checked when the consent page was shown; its random id also protects against CSRF.
        $id = (string)($_POST['request'] ?? '');
        $r = $_SESSION['consent'][$id] ?? null;
        unset($_SESSION['consent'][$id]);
        if (!$r || $r['user_id'] !== $user['id']) oauth_page('Žádost o připojení vypršela', '<p>Spusťte připojení v aplikaci znovu.</p>', 400);
        if (($_POST['decision'] ?? '') !== 'allow') oauth_redirect($r['redirect_uri'], $r['state'], ['error' => 'access_denied']);
        $code = b64url(random_bytes(32));
        db()->prepare('DELETE FROM oauth_grants WHERE GREATEST(code_expires, refresh_expires) < ?')->execute([time()]);
        db()->prepare('INSERT INTO oauth_grants (user_id, client_id, client_name, redirect_uri, code_challenge, code_hash, code_expires)
                       VALUES (?, ?, ?, ?, ?, ?, ?)')
            ->execute([$user['id'], $r['client_id'], $r['client_name'], $r['redirect_uri'], $r['challenge'], hash('sha256', $code), time() + OAUTH_CODE_TTL]);
        oauth_redirect($r['redirect_uri'], $r['state'], ['code' => $code]);
    }

    $q = array_filter($_GET, 'is_string');
    $clientId = $q['client_id'] ?? '';
    $client = $clientId !== '' ? oauth_client($clientId) : null;
    if (!$client) oauth_page('Neznámá aplikace', '<p>Aplikaci, která se chce připojit, se nepodařilo ověřit. Zkuste ji připojit znovu.</p>', 400);
    $uri = $q['redirect_uri'] ?? '';
    // Never redirect to an address that the client has not registered.
    if (!redirect_uri_allowed($uri, $client['redirect_uris'])) {
        oauth_page('Neplatná adresa pro návrat', '<p>Aplikace žádá o návrat na adresu, kterou nemá zaregistrovanou.</p>', 400);
    }
    $state = $q['state'] ?? null;
    $fail = static fn(string $e, string $d) => oauth_redirect($uri, $state, ['error' => $e, 'error_description' => $d]);
    if (($q['response_type'] ?? '') !== 'code') $fail('unsupported_response_type', 'Only response_type=code is supported');
    if (($q['code_challenge_method'] ?? '') !== 'S256' || !preg_match('/^[A-Za-z0-9_-]{43}$/', $q['code_challenge'] ?? '')) {
        $fail('invalid_request', 'PKCE with S256 is required');
    }
    if (!oauth_check_resource($_GET['resource'] ?? null)) $fail('invalid_target', 'Unknown resource');

    $id = b64url(random_bytes(24));
    $_SESSION['consent'] = array_slice($_SESSION['consent'] ?? [], -4, null, true) + [$id => [
        'user_id' => $user['id'], 'client_id' => $clientId, 'client_name' => $client['name'],
        'redirect_uri' => $uri, 'state' => $state, 'challenge' => $q['code_challenge'],
    ]];
    $h = static fn(string $s): string => htmlspecialchars($s, ENT_QUOTES);
    $source = str_starts_with($clientId, 'https://') ? ' (' . parse_url($clientId, PHP_URL_HOST) . ')' : '';
    $where = is_loopback_uri($uri)
        ? '<p class="warn">Aplikace běží na tomto počítači. Povolte ji jen tehdy, když jste připojení právě sami spustili.</p>'
        : '<p>Po povolení budete přesměrováni na <strong>' . $h((string)parse_url($uri, PHP_URL_HOST)) . '</strong>.</p>';
    oauth_page('Připojit aplikaci ' . $client['name'] . $source . '?',
        '<p>Název aplikace uvádí ona sama. Vaším jménem (' . $h($user['email']) . ') bude moci:</p>
         <ul><li>vypsat vaše diagramy a zakládat nové</li><li>číst, upravovat a komentovat diagramy, jejichž odkaz zná</li><li>mazat diagramy, které jste založili</li></ul>'
        . $where .
        '<form method="post" action="/oauth/authorize"><input type="hidden" name="request" value="' . $id . '">
         <button name="decision" value="deny">Odmítnout</button><button class="primary" name="decision" value="allow">Povolit</button></form>
         <p class="foot">Připojení můžete kdykoli zrušit ve svém menu › Připojit AI.</p>');
}

/** Small standalone page; $body is trusted HTML. */
function oauth_page(string $title, string $body, int $code = 200): never {
    http_response_code($code);
    header('Content-Type: text/html; charset=utf-8');
    header('Cache-Control: no-store');
    header("Content-Security-Policy: default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'");
    header('Referrer-Policy: no-referrer');
    $t = htmlspecialchars($title, ENT_QUOTES);
    echo <<<HTML
    <!DOCTYPE html>
    <html lang="cs"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>$t – FlowArchitect</title>
    <style>
      * { box-sizing: border-box; }
      body { margin: 0; min-height: 100vh; display: flex; align-items: center; justify-content: center; color: #18181b; background: #f5f5f5;
        font: 13px/1.5 "Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; }
      main { width: 400px; margin: 16px; padding: 28px; background: #fff; border: 1px solid #e4e4e7; border-radius: 14px; box-shadow: 0 8px 24px rgba(0,0,0,.08); }
      h1 { margin: 0 0 12px; font-size: 17px; overflow-wrap: anywhere; }
      p, ul { margin: 0 0 12px; } ul { padding-left: 20px; }
      .warn { padding: 9px 12px; border-radius: 8px; background: #fffbeb; color: #92400e; }
      form { display: flex; gap: 8px; margin-top: 18px; }
      button { flex: 1; height: 38px; border: 1px solid #d4d4d8; border-radius: 8px; background: #fff; font: inherit; font-weight: 500; cursor: pointer; }
      .primary { border-color: #0d99ff; background: #0d99ff; color: #fff; }
      .foot { margin: 14px 0 0; font-size: 12px; color: #71717a; }
    </style></head><body><main><h1>$t</h1>$body</main></body></html>
    HTML;
    exit;
}

/* ---------- Tokens ---------- */

/** POST /oauth/token – exchanges a code or a refresh token for a new pair of tokens. */
function oauth_token(): never {
    if ($_SERVER['REQUEST_METHOD'] !== 'POST') oauth_error(405, 'invalid_request', 'Use POST');
    $p = array_filter($_POST, 'is_string');
    if (!oauth_check_resource($_POST['resource'] ?? null)) oauth_error(400, 'invalid_target', 'Unknown resource');
    $clientId = $p['client_id'] ?? '';
    $now = time();
    $pdo = db();
    $find = static function (string $column, string $secret) use ($pdo): array {
        $st = $pdo->prepare("SELECT * FROM oauth_grants WHERE $column = ? FOR UPDATE");
        $st->execute([hash('sha256', $secret)]);
        return $st->fetch() ?: [];
    };
    $reject = static function (string $why) use ($pdo): never {
        $pdo->commit();
        oauth_error(400, 'invalid_grant', $why);
    };

    $pdo->beginTransaction();
    switch ($p['grant_type'] ?? '') {
        case 'authorization_code':
            $g = $find('code_hash', $p['code'] ?? '');
            if (!$g || $g['client_id'] !== $clientId) $reject('Unknown authorization code');
            // A code works once. Presenting it again means it leaked, so the connection is dropped.
            $valid = !$g['access_hash'] && $g['code_expires'] >= $now && $g['redirect_uri'] === ($p['redirect_uri'] ?? '')
                && hash_equals($g['code_challenge'], b64url(hash('sha256', $p['code_verifier'] ?? '', true)));
            if (!$valid) {
                $pdo->prepare('DELETE FROM oauth_grants WHERE id = ?')->execute([$g['id']]);
                $reject('Authorization code is expired, already used or does not match');
            }
            break;
        case 'refresh_token':
            $token = $p['refresh_token'] ?? '';
            $g = $find('refresh_hash', $token);
            if (!$g) {
                // An already replaced token: a retry right after the exchange is harmless, later it is a sign of theft.
                $old = $find('prev_refresh_hash', $token);
                if ($old && $old['refreshed_at'] < $now - 60) $pdo->prepare('DELETE FROM oauth_grants WHERE id = ?')->execute([$old['id']]);
                $reject('Unknown refresh token');
            }
            if ($g['client_id'] !== $clientId || $g['refresh_expires'] < $now) $reject('Refresh token is expired or belongs to another client');
            break;
        default:
            $pdo->rollBack();
            oauth_error(400, 'unsupported_grant_type', 'Use authorization_code or refresh_token');
    }
    $access = b64url(random_bytes(32));
    $refresh = b64url(random_bytes(32));
    $pdo->prepare('UPDATE oauth_grants SET access_hash = ?, access_expires = ?, prev_refresh_hash = refresh_hash, refresh_hash = ?,
                   refresh_expires = ?, refreshed_at = ? WHERE id = ?')
        ->execute([hash('sha256', $access), $now + OAUTH_ACCESS_TTL, hash('sha256', $refresh), $now + OAUTH_REFRESH_TTL, $now, $g['id']]);
    $pdo->commit();
    oauth_json(200, ['access_token' => $access, 'token_type' => 'Bearer', 'expires_in' => OAUTH_ACCESS_TTL,
                     'refresh_token' => $refresh, 'scope' => OAUTH_SCOPE]);
}

/** User the request's Bearer token belongs to, as ['id','name','email'], or null. */
function oauth_bearer_user(): ?array {
    $header = $_SERVER['HTTP_AUTHORIZATION'] ?? $_SERVER['REDIRECT_HTTP_AUTHORIZATION'] ?? '';
    if (!preg_match('/^Bearer\s+([A-Za-z0-9_-]+)$/i', $header, $m)) return null;
    $st = db()->prepare('SELECT g.id AS grant_id, g.last_used_at, u.id, u.name, u.email FROM oauth_grants g JOIN users u ON u.id = g.user_id
                         WHERE g.access_hash = ? AND g.access_expires >= ?');
    $st->execute([hash('sha256', $m[1]), time()]);
    $row = $st->fetch();
    if (!$row) return null;
    if ($row['last_used_at'] < time() - 60) {
        db()->prepare('UPDATE oauth_grants SET last_used_at = ? WHERE id = ?')->execute([time(), $row['grant_id']]);
    }
    return ['id' => (int)$row['id'], 'name' => $row['name'], 'email' => $row['email']];
}

/* ---------- Connections shown to the user ---------- */

function oauth_connections(int $userId): array {
    $st = db()->prepare('SELECT id, client_name AS name, UNIX_TIMESTAMP(created_at) AS created, last_used_at AS used FROM oauth_grants
                         WHERE user_id = ? AND access_hash IS NOT NULL AND refresh_expires >= ? ORDER BY id DESC');
    $st->execute([$userId, time()]);
    return $st->fetchAll();
}

function oauth_disconnect(int $id, int $userId): void {
    db()->prepare('DELETE FROM oauth_grants WHERE id = ? AND user_id = ?')->execute([$id, $userId]);
}
