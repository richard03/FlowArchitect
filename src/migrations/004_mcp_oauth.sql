-- OAuth for MCP clients (see src/oauth.php). Codes and tokens are stored only as SHA-256 hashes.

-- Clients that registered themselves (Dynamic Client Registration).
CREATE TABLE IF NOT EXISTS oauth_clients (
    client_id     VARCHAR(64)  NOT NULL PRIMARY KEY,
    name          VARCHAR(255) NOT NULL,
    redirect_uris TEXT         NOT NULL,
    created_at    TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- One row = one connection a user approved: first the one-time code, then the current token pair.
-- Expiry times are unix timestamps.
CREATE TABLE IF NOT EXISTS oauth_grants (
    id              INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    user_id         INT UNSIGNED  NOT NULL,
    client_id       VARCHAR(1024) NOT NULL,
    client_name     VARCHAR(255)  NOT NULL,
    redirect_uri    VARCHAR(2048) NOT NULL,
    code_challenge  VARCHAR(128)  NOT NULL,
    code_hash       CHAR(64) NULL,
    code_expires    INT UNSIGNED NOT NULL DEFAULT 0,
    access_hash     CHAR(64) NULL,
    access_expires  INT UNSIGNED NOT NULL DEFAULT 0,
    refresh_hash    CHAR(64) NULL,
    refresh_expires INT UNSIGNED NOT NULL DEFAULT 0,
    prev_refresh_hash CHAR(64) NULL,
    refreshed_at    INT UNSIGNED NOT NULL DEFAULT 0,
    last_used_at    INT UNSIGNED NOT NULL DEFAULT 0,
    created_at      TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY uq_code (code_hash),
    UNIQUE KEY uq_access (access_hash),
    UNIQUE KEY uq_refresh (refresh_hash),
    KEY idx_prev_refresh (prev_refresh_hash),
    KEY idx_user (user_id),
    CONSTRAINT fk_oauth_grants_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
