import { randomInt } from "node:crypto";
import { db } from "./db/client.js";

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

/* ---------- Auditoria ---------- */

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
    payload ? JSON.stringify(payload) : null,
  );
}
