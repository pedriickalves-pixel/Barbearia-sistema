import { randomInt, randomUUID } from "node:crypto";
import { db, transaction } from "./db/client.js";
import { hashSenha } from "./core/senha.js";

/* ---------- Tenants ---------- */

export function buscarTenantPorSlug(slug) {
  return db.prepare("SELECT * FROM tenants WHERE slug = ?").get(slug) ?? null;
}

/* ---------- Catálogo ---------- */

export function listarServicos(tenantId) {
  return db
    .prepare(
      `SELECT id, name, duration_min AS durationMin, price_cents AS priceCents
         FROM services
        WHERE tenant_id = ? AND active = 1
        ORDER BY sort_order, id`,
    )
    .all(tenantId);
}

export function buscarServicos(tenantId, ids) {
  if (!ids.length) return [];
  const marcas = ids.map(() => "?").join(",");
  return db
    .prepare(
      `SELECT id, name, duration_min AS durationMin, price_cents AS priceCents
         FROM services
        WHERE tenant_id = ? AND active = 1 AND id IN (${marcas})`,
    )
    .all(tenantId, ...ids);
}

export function listarBarbeiros(tenantId) {
  return db
    .prepare(
      `SELECT id, name, bio, sort_order AS sortOrder
         FROM barbers
        WHERE tenant_id = ? AND active = 1
        ORDER BY sort_order, id`,
    )
    .all(tenantId);
}

/** Map<barberId, { [weekday]: { openMin, closeMin } }> */
export function expedientesPorBarbeiro(tenantId) {
  const linhas = db
    .prepare(
      `SELECT h.barber_id AS barberId, h.weekday,
              h.open_min AS openMin, h.close_min AS closeMin
         FROM barber_hours h
         JOIN barbers b ON b.id = h.barber_id
        WHERE b.tenant_id = ?`,
    )
    .all(tenantId);
  const mapa = new Map();
  for (const l of linhas) {
    if (!mapa.has(l.barberId)) mapa.set(l.barberId, {});
    mapa.get(l.barberId)[l.weekday] = { openMin: l.openMin, closeMin: l.closeMin };
  }
  return mapa;
}

export function folgasNaData(tenantId, data) {
  const linhas = db
    .prepare(
      `SELECT d.barber_id AS barberId
         FROM barber_days_off d
         JOIN barbers b ON b.id = d.barber_id
        WHERE b.tenant_id = ? AND d.date = ?`,
    )
    .all(tenantId, data);
  return new Set(linhas.map((l) => l.barberId));
}

export function agendamentosNaData(tenantId, data) {
  return db
    .prepare(
      `SELECT id, barber_id AS barberId, start_min AS startMin, end_min AS endMin
         FROM bookings
        WHERE tenant_id = ? AND date = ? AND status = 'confirmed'`,
    )
    .all(tenantId, data);
}

/* ---------- Clientes ---------- */

export function upsertCliente(tenantId, nome, telefone) {
  const existente = db
    .prepare("SELECT id, name FROM customers WHERE tenant_id = ? AND phone = ?")
    .get(tenantId, telefone);
  if (existente) {
    if (existente.name !== nome) {
      db.prepare("UPDATE customers SET name = ? WHERE id = ?").run(nome, existente.id);
    }
    return existente.id;
  }
  const info = db
    .prepare("INSERT INTO customers (tenant_id, name, phone) VALUES (?, ?, ?)")
    .run(tenantId, nome, telefone);
  return Number(info.lastInsertRowid);
}

/* ---------- Agendamentos ---------- */

export function gerarCodigo(tenantId) {
  const consulta = db.prepare("SELECT 1 FROM bookings WHERE tenant_id = ? AND code = ?");
  for (let i = 0; i < 30; i++) {
    const codigo = `TK-${randomInt(1000, 10000)}`;
    if (!consulta.get(tenantId, codigo)) return codigo;
  }
  return `TK-${Date.now().toString(36).toUpperCase()}`;
}

export function inserirAgendamento(dados) {
  const info = db
    .prepare(
      `INSERT INTO bookings
         (tenant_id, code, customer_id, barber_id, date, start_min, end_min,
          status, total_cents, notes, idempotency_key)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'confirmed', ?, ?, ?)`,
    )
    .run(
      dados.tenantId,
      dados.code,
      dados.customerId,
      dados.barberId,
      dados.date,
      dados.startMin,
      dados.endMin,
      dados.totalCents,
      dados.notes ?? null,
      dados.idempotencyKey ?? null,
    );
  return Number(info.lastInsertRowid);
}

export function inserirItens(bookingId, servicos) {
  const stmt = db.prepare(
    `INSERT INTO booking_services
       (booking_id, service_id, name_snapshot, duration_min, price_cents)
     VALUES (?, ?, ?, ?, ?)`,
  );
  for (const s of servicos) {
    stmt.run(bookingId, s.id, s.name, s.durationMin, s.priceCents);
  }
}

export function buscarAgendamento(tenantId, code) {
  const linha = db
    .prepare(
      `SELECT b.*, c.name AS customerName, c.phone AS customerPhone,
              br.name AS barberName
         FROM bookings b
         JOIN customers c ON c.id = b.customer_id
         JOIN barbers  br ON br.id = b.barber_id
        WHERE b.tenant_id = ? AND b.code = ?`,
    )
    .get(tenantId, code);
  if (!linha) return null;
  linha.services = db
    .prepare(
      `SELECT service_id AS id, name_snapshot AS name,
              duration_min AS durationMin, price_cents AS priceCents
         FROM booking_services
        WHERE booking_id = ?`,
    )
    .all(linha.id);
  return linha;
}

export function buscarPorIdempotencia(tenantId, chave) {
  return (
    db
      .prepare("SELECT code FROM bookings WHERE tenant_id = ? AND idempotency_key = ?")
      .get(tenantId, chave) ?? null
  );
}

/* ---------- Agenda do painel ---------- */

const CAMPOS_AGENDA = `b.id, b.code, b.date,
  b.start_min AS startMin, b.end_min AS endMin,
  b.status, b.total_cents AS totalCents, b.created_at AS createdAt,
  c.name AS customerName, c.phone AS customerPhone,
  br.id AS barberId, br.name AS barberName`;

function anexarServicos(linhas) {
  if (!linhas.length) return [];
  const ids = linhas.map((l) => l.id);
  const marcas = ids.map(() => "?").join(",");
  const itens = db
    .prepare(
      `SELECT booking_id AS bookingId, service_id AS id,
              name_snapshot AS name, duration_min AS durationMin,
              price_cents AS priceCents
         FROM booking_services
        WHERE booking_id IN (${marcas})
        ORDER BY rowid`,
    )
    .all(...ids);

  const porAgendamento = new Map(ids.map((id) => [id, []]));
  for (const { bookingId, ...servico } of itens) {
    porAgendamento.get(bookingId)?.push(servico);
  }
  return linhas.map((l) => ({ ...l, services: porAgendamento.get(l.id) ?? [] }));
}

export function listarAgendamentos(tenantId, { de, ate, status, barberId, limite = 200 }) {
  const filtros = ["b.tenant_id = ?", "b.date >= ?", "b.date <= ?"];
  const argumentos = [tenantId, de, ate];

  if (status && status !== "all") {
    filtros.push("b.status = ?");
    argumentos.push(status);
  }
  if (barberId) {
    filtros.push("b.barber_id = ?");
    argumentos.push(barberId);
  }
  argumentos.push(limite);

  const linhas = db
    .prepare(
      `SELECT ${CAMPOS_AGENDA}
         FROM bookings b
         JOIN customers c ON c.id = b.customer_id
         JOIN barbers  br ON br.id = b.barber_id
        WHERE ${filtros.join(" AND ")}
        ORDER BY b.date, b.start_min, b.id
        LIMIT ?`,
    )
    .all(...argumentos);

  return anexarServicos(linhas);
}

export function listarAgendamentosPorTelefone(tenantId, telefone, limite = 50) {
  return db
    .prepare(
      `SELECT b.*, c.name AS customerName, c.phone AS customerPhone,
              br.name AS barberName
         FROM bookings b
         JOIN customers c ON c.id = b.customer_id
         JOIN barbers  br ON br.id = b.barber_id
        WHERE b.tenant_id = ? AND c.phone = ?
        ORDER BY b.date DESC, b.start_min DESC
        LIMIT ?`,
    )
    .all(tenantId, telefone, limite)
    .map((linha) => ({
      ...linha,
      services: db
        .prepare(
          `SELECT service_id AS id, name_snapshot AS name,
                  duration_min AS durationMin, price_cents AS priceCents
             FROM booking_services
            WHERE booking_id = ?`,
        )
        .all(linha.id),
    }));
}

export function buscarAgendamentoPorId(tenantId, id) {
  const linha = db
    .prepare(
      `SELECT ${CAMPOS_AGENDA}
         FROM bookings b
         JOIN customers c ON c.id = b.customer_id
         JOIN barbers  br ON br.id = b.barber_id
        WHERE b.tenant_id = ? AND b.id = ?`,
    )
    .get(tenantId, id);
  if (!linha) return null;
  return anexarServicos([linha])[0];
}

/** Só cancela se ainda estiver confirmado; devolve false se já mudou. */
export function cancelarAgendamento(tenantId, id) {
  return (
    db
      .prepare(
        `UPDATE bookings
            SET status = 'cancelled', updated_at = datetime('now')
          WHERE tenant_id = ? AND id = ? AND status = 'confirmed'`,
      )
      .run(tenantId, id).changes > 0
  );
}

/* ---------- Auditoria ---------- */

// Nunca grave segredos no audit_log. A checagem é central para valer em
// qualquer rota, inclusive nas que passam o corpo inteiro da requisição.
const CAMPOS_SENSIVEIS = /^(password|senha|currentpassword|newpassword|passwordhash|token|secret|authorization|cookie)$/i;

export function sanitizarAuditoria(valor, profundidade = 0) {
  if (valor == null || typeof valor !== "object" || profundidade > 8) return valor;
  if (Array.isArray(valor)) {
    return valor.map((item) => sanitizarAuditoria(item, profundidade + 1));
  }
  const saida = {};
  for (const [chave, item] of Object.entries(valor)) {
    saida[chave] = CAMPOS_SENSIVEIS.test(chave)
      ? "[redigido]"
      : sanitizarAuditoria(item, profundidade + 1);
  }
  return saida;
}

export function auditar(tenantId, actor, action, entity, entityId, payload) {
  db.prepare(
    `INSERT INTO audit_log (tenant_id, actor, action, entity, entity_id, payload_json)
     VALUES (?, ?, ?, ?, ?, ?)`,
  ).run(
    tenantId,
    actor,
    action,
    entity,
    entityId == null ? null : String(entityId),
    payload ? JSON.stringify(sanitizarAuditoria(payload)) : null,
  );
}

/* =========================================================
   Painel administrativo
   Todas as funções recebem tenantId: é ele que define o dono
   do registro. Nunca confie em id vindo da tela sem checar.
   ========================================================= */

/* ---------- Usuários e vínculos ---------- */

export function buscarUsuarioPorEmail(email) {
  return (
    db
      .prepare(
        `SELECT id, name, email, password_hash AS passwordHash
           FROM users
          WHERE lower(email) = lower(?)`,
      )
      .get(email) ?? null
  );
}

export function listarMemberships(userId) {
  return db
    .prepare(
      `SELECT m.tenant_id AS tenantId, m.role,
              t.slug AS tenantSlug, t.name AS tenantName
         FROM memberships m
         JOIN tenants t ON t.id = m.tenant_id
        WHERE m.user_id = ? AND t.status = 'active'
        ORDER BY CASE m.role WHEN 'owner' THEN 0 WHEN 'manager' THEN 1 ELSE 2 END,
                 t.id`,
    )
    .all(userId);
}

export function barbeiroDoUsuario(tenantId, userId) {
  return (
    db
      .prepare("SELECT id, name FROM barbers WHERE tenant_id = ? AND user_id = ?")
      .get(tenantId, userId) ?? null
  );
}

export function buscarUsuarioPorId(id) {
  return (
    db
      .prepare(
        `SELECT id, name, email, password_hash AS passwordHash
           FROM users
          WHERE id = ?`,
      )
      .get(id) ?? null
  );
}

/**
 * Login por nome de usuário (ou e-mail) dentro de uma barbearia.
 * O username é único por tenant; o e-mail é o fallback para donos/gerentes.
 */
export function buscarLoginDoTenant(tenantSlug, identificador) {
  return (
    db
      .prepare(
        `SELECT u.id          AS userId,
                u.name        AS userName,
                u.email       AS email,
                u.password_hash AS passwordHash,
                m.role        AS role,
                m.username    AS username,
                t.id          AS tenantId,
                t.slug        AS tenantSlug,
                t.name        AS tenantName,
                t.timezone    AS timezone
           FROM memberships m
           JOIN users u   ON u.id = m.user_id
           JOIN tenants t ON t.id = m.tenant_id
          WHERE t.slug = ?
            AND t.status = 'active'
            AND (lower(m.username) = lower(?) OR lower(u.email) = lower(?))
          LIMIT 1`,
      )
      .get(tenantSlug, identificador, identificador) ?? null
  );
}

export function atualizarSenhaUsuario(userId, senhaHash) {
  return (
    db
      .prepare("UPDATE users SET password_hash = ? WHERE id = ?")
      .run(senhaHash, userId).changes > 0
  );
}

/* ---------- Serviços ---------- */

const CAMPOS_SERVICO = `id, name, duration_min AS durationMin,
  price_cents AS priceCents, active, sort_order AS sortOrder`;

export function listarServicosAdmin(tenantId) {
  return db
    .prepare(
      `SELECT ${CAMPOS_SERVICO}
         FROM services
        WHERE tenant_id = ?
        ORDER BY sort_order, id`,
    )
    .all(tenantId);
}

export function buscarServicoDoTenant(tenantId, id) {
  return (
    db
      .prepare(`SELECT ${CAMPOS_SERVICO} FROM services WHERE tenant_id = ? AND id = ?`)
      .get(tenantId, id) ?? null
  );
}

export function criarServico(tenantId, dados) {
  const { n } = db
    .prepare("SELECT COALESCE(MAX(sort_order), 0) + 1 AS n FROM services WHERE tenant_id = ?")
    .get(tenantId);
  const info = db
    .prepare(
      `INSERT INTO services (tenant_id, name, duration_min, price_cents, active, sort_order)
       VALUES (?, ?, ?, ?, ?, ?)`,
    )
    .run(
      tenantId,
      dados.name,
      dados.durationMin,
      dados.priceCents,
      dados.active === false ? 0 : 1,
      dados.sortOrder ?? n,
    );
  return buscarServicoDoTenant(tenantId, Number(info.lastInsertRowid));
}

export function atualizarServico(tenantId, id, dados) {
  const atual = buscarServicoDoTenant(tenantId, id);
  if (!atual) return null;
  const novo = { ...atual, ...dados };
  db.prepare(
    `UPDATE services
        SET name = ?, duration_min = ?, price_cents = ?, active = ?, sort_order = ?
      WHERE tenant_id = ? AND id = ?`,
  ).run(
    novo.name,
    novo.durationMin,
    novo.priceCents,
    novo.active ? 1 : 0,
    novo.sortOrder,
    tenantId,
    id,
  );
  return buscarServicoDoTenant(tenantId, id);
}

/* ---------- Barbeiros ---------- */

const CAMPOS_BARBEIRO = `b.id, b.name, b.bio, b.active, b.sort_order AS sortOrder,
  b.user_id AS userId, u.email AS email, m.username AS username`;
const ORIGEM_BARBEIRO = `barbers b
  LEFT JOIN users u ON u.id = b.user_id
  LEFT JOIN memberships m ON m.user_id = b.user_id AND m.tenant_id = b.tenant_id`;

const emailInterno = (tenantId) => `barbeiro-${tenantId}-${randomUUID()}@local.invalid`;

/** Cria o usuário de acesso do barbeiro e o vínculo (username = nome). */
function criarUsuarioDoBarbeiro(tenantId, dados) {
  const email = dados.email?.trim() || emailInterno(tenantId);
  const { lastInsertRowid } = db
    .prepare("INSERT INTO users (name, email, password_hash) VALUES (?, ?, ?)")
    .run(dados.name, email, hashSenha(dados.password));
  const userId = Number(lastInsertRowid);
  db.prepare(
    `INSERT INTO memberships (tenant_id, user_id, role, username)
     VALUES (?, ?, 'barber', ?)`,
  ).run(tenantId, userId, dados.name);
  return userId;
}

export function listarBarbeirosAdmin(tenantId) {
  return db
    .prepare(
      `SELECT ${CAMPOS_BARBEIRO}
         FROM ${ORIGEM_BARBEIRO}
        WHERE b.tenant_id = ?
        ORDER BY b.sort_order, b.id`,
    )
    .all(tenantId);
}

export function buscarBarbeiroDoTenant(tenantId, id) {
  return (
    db
      .prepare(
        `SELECT ${CAMPOS_BARBEIRO}
           FROM ${ORIGEM_BARBEIRO}
          WHERE b.tenant_id = ? AND b.id = ?`,
      )
      .get(tenantId, id) ?? null
  );
}

export function criarBarbeiro(tenantId, dados) {
  return transaction(() => {
    const { n } = db
      .prepare("SELECT COALESCE(MAX(sort_order), 0) + 1 AS n FROM barbers WHERE tenant_id = ?")
      .get(tenantId);
    const userId = dados.password ? criarUsuarioDoBarbeiro(tenantId, dados) : null;
    const info = db
      .prepare(
        `INSERT INTO barbers (tenant_id, name, bio, active, sort_order, user_id)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(
        tenantId,
        dados.name,
        dados.bio ?? null,
        dados.active === false ? 0 : 1,
        dados.sortOrder ?? n,
        userId,
      );
    return buscarBarbeiroDoTenant(tenantId, Number(info.lastInsertRowid));
  });
}

export function atualizarBarbeiro(tenantId, id, dados) {
  return transaction(() => {
    const atual = buscarBarbeiroDoTenant(tenantId, id);
    if (!atual) return null;
    const novo = { ...atual, ...dados };
    let userId = atual.userId;

    if (userId) {
      const usuario = buscarUsuarioPorId(userId);
      // E-mail em branco mantém o atual (o login principal é o nome).
      const email = dados.email ? dados.email.trim() : (usuario?.email ?? emailInterno(tenantId));
      db.prepare("UPDATE users SET name = ?, email = ? WHERE id = ?").run(novo.name, email, userId);
      if (dados.name && dados.name !== atual.name) {
        db.prepare(
          "UPDATE memberships SET username = ? WHERE tenant_id = ? AND user_id = ?",
        ).run(novo.name, tenantId, userId);
      }
      if (dados.password) {
        db.prepare("UPDATE users SET password_hash = ? WHERE id = ?").run(
          hashSenha(dados.password),
          userId,
        );
      }
    } else if (dados.password) {
      // Barbeiro antigo, sem login: cria o acesso agora.
      userId = criarUsuarioDoBarbeiro(tenantId, { ...dados, name: novo.name });
    }

    db.prepare(
      `UPDATE barbers
          SET name = ?, bio = ?, active = ?, sort_order = ?, user_id = ?
        WHERE tenant_id = ? AND id = ?`,
    ).run(novo.name, novo.bio ?? null, novo.active ? 1 : 0, novo.sortOrder, userId, tenantId, id);
    return buscarBarbeiroDoTenant(tenantId, id);
  });
}

/* ---------- Expediente semanal ---------- */

export function horariosDoBarbeiro(tenantId, barberId) {
  return db
    .prepare(
      `SELECT h.weekday, h.open_min AS openMin, h.close_min AS closeMin
         FROM barber_hours h
         JOIN barbers b ON b.id = h.barber_id
        WHERE b.tenant_id = ? AND h.barber_id = ?
        ORDER BY h.weekday`,
    )
    .all(tenantId, barberId);
}

export function substituirHorarios(barberId, lista) {
  const apagar = db.prepare("DELETE FROM barber_hours WHERE barber_id = ?");
  const inserir = db.prepare(
    `INSERT INTO barber_hours (barber_id, weekday, open_min, close_min)
     VALUES (?, ?, ?, ?)`,
  );
  apagar.run(barberId);
  for (const h of lista) {
    inserir.run(barberId, h.weekday, h.openMin, h.closeMin);
  }
}

/* ---------- Folgas ---------- */

export function listarFolgas(tenantId, barberId, de, ate) {
  return db
    .prepare(
      `SELECT d.id, d.date, d.reason
         FROM barber_days_off d
         JOIN barbers b ON b.id = d.barber_id
        WHERE b.tenant_id = ? AND d.barber_id = ?
          AND d.date >= ? AND d.date <= ?
        ORDER BY d.date`,
    )
    .all(tenantId, barberId, de, ate);
}

export function criarFolga(barberId, data, motivo) {
  const info = db
    .prepare("INSERT INTO barber_days_off (barber_id, date, reason) VALUES (?, ?, ?)")
    .run(barberId, data, motivo ?? null);
  return { id: Number(info.lastInsertRowid), date: data, reason: motivo ?? null };
}

export function apagarFolga(barberId, id) {
  return db
    .prepare("DELETE FROM barber_days_off WHERE barber_id = ? AND id = ?")
    .run(barberId, id).changes > 0;
}

/* ---------- Configurações da barbearia ---------- */

export function atualizarTenant(tenantId, dados) {
  const atual = db.prepare("SELECT * FROM tenants WHERE id = ?").get(tenantId);
  if (!atual) return null;
  const novo = { ...atual, ...dados };
  db.prepare(
    `UPDATE tenants
        SET name = ?, slug = ?, timezone = ?, phone = ?, address = ?, theme_json = ?
      WHERE id = ?`,
  ).run(
    novo.name,
    novo.slug,
    novo.timezone,
    novo.phone ?? null,
    novo.address ?? null,
    typeof novo.theme_json === "string" ? novo.theme_json : JSON.stringify(novo.theme_json ?? {}),
    tenantId,
  );
  return db.prepare("SELECT * FROM tenants WHERE id = ?").get(tenantId);
}
