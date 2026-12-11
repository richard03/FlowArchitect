<?php
declare(strict_types=1);
// Login page (rendered by router.php for /login).
require_once __DIR__ . '/auth.php';

auth_session();
$next = safe_next($_GET['next'] ?? '/');
if (current_user()) { header('Location: ' . $next, true, 302); exit; }
$error = $_SESSION['auth_error'] ?? null;
unset($_SESSION['auth_error']);
$configured = google_configured();
$h = static fn(string $s): string => htmlspecialchars($s, ENT_QUOTES);
?>
<!DOCTYPE html>
<html lang="cs">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Přihlášení – FlowArchitect</title>
<style>
  :root { --accent: #0d99ff; --border: #e4e4e7; --muted: #71717a; }
  * { box-sizing: border-box; }
  body {
    margin: 0; min-height: 100vh; display: flex; align-items: center; justify-content: center;
    font-family: "Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; color: #18181b;
    background: #f5f5f5 radial-gradient(#d4d4d8 1px, transparent 1px) 0 0 / 20px 20px;
  }
  .card {
    width: 360px; padding: 32px 28px 28px; background: #fff; border: 1px solid var(--border); border-radius: 14px;
    box-shadow: 0 1px 3px rgba(0,0,0,.06), 0 8px 24px rgba(0,0,0,.08); text-align: center;
  }
  .brand { display: inline-flex; align-items: center; gap: 8px; font-weight: 700; font-size: 18px; margin-bottom: 6px; }
  .logo { width: 22px; height: 22px; border-radius: 6px; background: linear-gradient(135deg, #0d99ff, #7c3aed); }
  p { margin: 0 0 22px; font-size: 13px; line-height: 1.5; color: var(--muted); }
  .google {
    display: flex; align-items: center; justify-content: center; gap: 10px; width: 100%; height: 42px;
    border: 1px solid #dadce0; border-radius: 8px; background: #fff; color: #1f1f1f;
    font-family: inherit; font-size: 14px; font-weight: 500; text-decoration: none; cursor: pointer;
  }
  .google:hover { background: #f8fafd; border-color: #c4c7c5; }
  .google svg { width: 18px; height: 18px; }
  .err { margin: 0 0 16px; padding: 9px 12px; border-radius: 8px; background: #fef2f2; color: #b91c1c; font-size: 13px; }
  .setup { text-align: left; font-size: 12px; line-height: 1.55; color: #52525b; background: #fafafa;
    border: 1px solid var(--border); border-radius: 8px; padding: 10px 12px; }
  code { font-size: 11px; background: #f4f4f5; padding: 1px 4px; border-radius: 4px; }
</style>
</head>
<body>
<div class="card">
  <div class="brand"><span class="logo"></span>FlowArchitect</div>
  <p>Přihlaste se svým Google účtem.<br>U komentářů pak bude vidět, kdo je napsal.</p>
  <?php if ($error): ?><div class="err"><?= $h($error) ?></div><?php endif; ?>
  <?php if ($configured): ?>
    <a class="google" href="/auth/google?next=<?= $h(rawurlencode($next)) ?>">
      <svg viewBox="0 0 48 48"><path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z"/><path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"/><path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z"/><path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z"/></svg>
      Přihlásit se přes Google
    </a>
  <?php else: ?>
    <div class="setup">
      <strong>Přihlášení přes Google zatím není nastavené.</strong><br>
      Doplňte <code>GOOGLE_CLIENT_ID</code> a <code>GOOGLE_CLIENT_SECRET</code> do souboru <code>.env</code>.
    </div>
  <?php endif; ?>
</div>
</body>
</html>
