-- Login por nome de usuário dentro de cada barbearia.
--
-- O e-mail continua na tabela users (NOT NULL), mas passa a ser opcional na
-- prática: quando o barbeiro não informa e-mail, a API grava um endereço
-- interno único. Quem manda no login é o username do vínculo (membership),
-- que só precisa ser único dentro da barbearia.

ALTER TABLE memberships ADD COLUMN username TEXT COLLATE NOCASE;

-- Backfill: o nome exibido vira o nome de usuário inicial.
UPDATE memberships
   SET username = (SELECT u.name FROM users u WHERE u.id = memberships.user_id);

-- Se duas pessoas da mesma barbearia já tinham o mesmo nome, desempata pelo id.
UPDATE memberships
   SET username = username || ' (' || id || ')'
 WHERE id IN (
   SELECT m.id
     FROM memberships m
    WHERE EXISTS (
      SELECT 1
        FROM memberships x
       WHERE x.tenant_id = m.tenant_id
         AND lower(x.username) = lower(m.username)
         AND x.id < m.id
    )
 );

CREATE UNIQUE INDEX idx_memberships_tenant_username
  ON memberships (tenant_id, username);
