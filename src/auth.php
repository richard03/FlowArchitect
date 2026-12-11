<?php
declare(strict_types=1);
// Google sign-in (OAuth 2.0 authorization code flow + PKCE) and session handling.
require_once __DIR__ . '/db.php';

const SESSION_DAYS = 30;

function auth_session(): void {
    if (session_status() === PHP_SESSION_ACTIVE) return;
    $life = SESSION_DAYS * 86400;
    ini_set('session.gc_maxlifetime', (string)$life);
    ini_set('session.use_strict_mode', '1');
    session_name('fa_session');
    session_set_cookie_params([
        'lifetime' => $life, 'path' => '/', 'secure' => true, 'httponly' => true, 'samesite' => 'Lax',
    ]);
    session_start();
}

function app_config(string $key): string {
    env_load(__DIR__ . '/../.env');
    return (string)($_ENV[$key] ?? '');
}

function google_configured(): bool {
    return app_config('GOOGLE_CLIENT_ID') !== '' && app_config('GOOGLE_CLIENT_SECRET') !== '';
}

/** Signed-in user as ['id','name','email'] or null. */
function current_user(): ?array {
    auth_session();
    return $_SESSION['user'] ?? null;
}

/** Only allow same-site relative paths as post-login targets. */
function safe_next(?string $next): string {
    $next = (string)$next;
    return preg_match('#^/(?![/\\\\])#', $next) ? $next : '/';
}

/** For HTML pages: send unauthenticated visitors to the login page. */
function require_login_page(): array {
    $u = current_user();
    if ($u) return $u;
    header('Location: /login?next=' . rawurlencode($_SERVER['REQUEST_URI'] ?? '/'), true, 302);
    exit;
}

function redirect_uri(): string {
    return rtrim(app_config('APP_URL'), '/') . '/auth/callback';
}

function b64url(string $s): string { return rtrim(strtr(base64_encode($s), '+/', '-_'), '='); }

/** Step 1: redirect to Google's consent screen. */
function auth_start(): never {
    auth_session();
    if (!google_configured()) auth_fail('Přihlášení přes Google zatím není nastavené.');
    $state = b64url(random_bytes(24));
    $verifier = b64url(random_bytes(48));
    $_SESSION['oauth'] = ['state' => $state, 'verifier' => $verifier, 'next' => safe_next($_GET['next'] ?? '/')];
    $q = http_build_query([
        'client_id' => app_config('GOOGLE_CLIENT_ID'),
        'redirect_uri' => redirect_uri(),
        'response_type' => 'code',
        'scope' => 'openid email profile',
        'state' => $state,
        'code_challenge' => b64url(hash('sha256', $verifier, true)),
        'code_challenge_method' => 'S256',
        'prompt' => 'select_account',
    ]);
    header('Location: https://accounts.google.com/o/oauth2/v2/auth?' . $q, true, 302);
    exit;
}

/** Step 2: Google redirects back with ?code; exchange it, verify the ID token, sign the user in. */
function auth_callback(): never {
    auth_session();
    $o = $_SESSION['oauth'] ?? null;
    unset($_SESSION['oauth']);
    if (!$o || !hash_equals($o['state'], (string)($_GET['state'] ?? ''))) auth_fail('Neplatný nebo prošlý požadavek na přihlášení.');
    if (isset($_GET['error'])) auth_fail('Přihlášení bylo zrušeno.');
    $code = (string)($_GET['code'] ?? '');
    if ($code === '') auth_fail('Google nevrátil autorizační kód.');

    $ch = curl_init('https://oauth2.googleapis.com/token');
    curl_setopt_array($ch, [
        CURLOPT_POST => true,
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_TIMEOUT => 15,
        CURLOPT_POSTFIELDS => http_build_query([
            'code' => $code,
            'client_id' => app_config('GOOGLE_CLIENT_ID'),
            'client_secret' => app_config('GOOGLE_CLIENT_SECRET'),
            'redirect_uri' => redirect_uri(),
            'grant_type' => 'authorization_code',
            'code_verifier' => $o['verifier'],
        ]),
    ]);
    $res = curl_exec($ch);
    $status = curl_getinfo($ch, CURLINFO_RESPONSE_CODE);
    $tok = is_string($res) ? json_decode($res, true) : null;
    if ($status !== 200 || empty($tok['id_token'])) {
        error_log('auth: token exchange failed: HTTP ' . $status . ' ' . (is_string($res) ? $res : curl_error($ch)));
        auth_fail('Nepodařilo se ověřit přihlášení u Googlu.');
    }

    // The ID token came straight from Google's token endpoint over TLS, so its claims can be
    // trusted without verifying the signature; still check audience, issuer and expiry.
    $parts = explode('.', $tok['id_token']);
    $claims = json_decode(base64_decode(strtr($parts[1] ?? '', '-_', '+/')), true);
    if (!is_array($claims)
        || ($claims['aud'] ?? '') !== app_config('GOOGLE_CLIENT_ID')
        || !in_array($claims['iss'] ?? '', ['accounts.google.com', 'https://accounts.google.com'], true)
        || ($claims['exp'] ?? 0) < time()
        || empty($claims['sub'])
        || empty($claims['email']) || empty($claims['email_verified'])) {
        auth_fail('Google účet se nepodařilo ověřit.');
    }

    $email = (string)$claims['email'];
    $name = trim((string)($claims['name'] ?? '')) ?: strstr($email, '@', true);
    db()->prepare(
        // VALUES(col) instead of the "AS new" row alias: MariaDB has no row alias.
        'INSERT INTO users (google_sub, email, name, picture, last_login_at) VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP)
         ON DUPLICATE KEY UPDATE email = VALUES(email), name = VALUES(name), picture = VALUES(picture), last_login_at = CURRENT_TIMESTAMP'
    )->execute([(string)$claims['sub'], $email, mb_substr($name, 0, 255), $claims['picture'] ?? null]);
    $st = db()->prepare('SELECT id, name, email FROM users WHERE google_sub = ?');
    $st->execute([(string)$claims['sub']]);
    $u = $st->fetch();

    session_regenerate_id(true);
    $_SESSION['user'] = ['id' => (int)$u['id'], 'name' => $u['name'], 'email' => $u['email']];
    header('Location: ' . safe_next($o['next']), true, 302);
    exit;
}

function auth_logout(): never {
    auth_session();
    $_SESSION = [];
    $p = session_get_cookie_params();
    setcookie(session_name(), '', ['expires' => time() - 3600] + array_intersect_key($p, array_flip(['path', 'domain', 'secure', 'httponly', 'samesite'])));
    session_destroy();
    header('Location: /login', true, 302);
    exit;
}

/** Back to the login page with a one-time error message (kept in the session, not the URL). */
function auth_fail(string $msg): never {
    $_SESSION['auth_error'] = $msg;
    header('Location: /login', true, 302);
    exit;
}
