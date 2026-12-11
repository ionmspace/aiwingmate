CREATE TABLE IF NOT EXISTS draft_connector_tokens (
    token_hash TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
    resource TEXT NOT NULL,
    expires_at DOUBLE PRECISION NOT NULL
);
