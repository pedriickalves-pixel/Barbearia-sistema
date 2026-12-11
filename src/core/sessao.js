import { createHash, randomBytes } from "node:crypto";
import { db } from "../db/client.js";

export const COOKIE_SESSAO = "tk_sessao";
export const DIAS_SESSAO = 7;

export function hashToken(token) {
  return createHash("sha256").update(token).digest("hex");
}

/** Cria a sessão e devolve o token que vai no cookie. */
export function criarSessao(userId, tenantId) {
  db.prepare("DELETE FROM sessions WHERE expires_at <= datetime('now')").run();
  const token = randomBytes(32).toString("base64url");
  db.prepare(
    `INSERT INTO sessions (token_hash, user_id, tenant_id, expires_at)
     VALUES (?, ?, ?, datetime('now', ?))`,
  ).run(hashToken(token), userId, tenantId, `+${DIAS_SESSAO} days`);
  return token;
}

/**
 * Sessão válida + membership + tenant em uma consulta.
 * Se o usuário perdeu o vínculo com a barbearia, a sessão deixa de valer.
 */
export function buscarSessao(token) {
  if (!token) return null;
  const linha = db
    .prepare(
      `SELECT s.user_id    AS userId,
              s.tenant_id  AS tenantId,
              s.expires_at AS expiresAt,
              u.name       AS userName,
              u.email      AS email,
              m.role       AS role,
              t.slug       AS tenantSlug,
              t.name       AS tenantName,
              t.timezone   AS timezone
         FROM sessions s
         JOIN users u  ON u.id = s.user_id
         JOIN memberships m ON m.user_id = s.user_id AND m.tenant_id = s.tenant_id
         JOIN tenants t ON t.id = s.tenant_id
        WHERE s.token_hash = ? AND s.expires_at > datetime('now')
          AND t.status = 'active'`,
    )
    .get(hashToken(token));
  return linha ?? null;
}

export function apagarSessao(token) {
  if (!token) return;
  db.prepare("DELETE FROM sessions WHERE token_hash = ?").run(hashToken(token));
}

/** Troca de senha revoga os outros dispositivos, mantendo a sessão atual. */
export function apagarOutrasSessoes(userId, tokenAtual) {
  if (!tokenAtual) return;
  db.prepare("DELETE FROM sessions WHERE user_id = ? AND token_hash <> ?").run(
    userId,
    hashToken(tokenAtual),
  );
}

/** Usuário pode trocar de barbearia sem novo login (quando tem mais de um vínculo). */
export function trocarTenantDaSessao(token, tenantId) {
  if (!token) return false;
  const info = db
    .prepare("UPDATE sessions SET tenant_id = ? WHERE token_hash = ?")
    .run(tenantId, hashToken(token));
  return info.changes > 0;
}
