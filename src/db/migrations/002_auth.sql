-- Login do painel + vínculo entre usuário e barbeiro.

ALTER TABLE barbers ADD COLUMN user_id INTEGER REFERENCES users (id) ON DELETE SET NULL;
CREATE UNIQUE INDEX idx_barbers_user ON barbers (user_id) WHERE user_id IS NOT NULL;

-- Sessões guardadas no banco (dá para revogar de verdade no logout).
-- O que fica salvo é o hash do token, nunca o token em claro.
CREATE TABLE sessions (
  token_hash TEXT    PRIMARY KEY,
  user_id    INTEGER NOT NULL REFERENCES users (id)   ON DELETE CASCADE,
  tenant_id  INTEGER NOT NULL REFERENCES tenants (id) ON DELETE CASCADE,
  created_at TEXT    NOT NULL DEFAULT (datetime('now')),
  expires_at TEXT    NOT NULL
);

CREATE INDEX idx_sessions_user ON sessions (user_id);
CREATE INDEX idx_sessions_expira ON sessions (expires_at);
