-- TK BARBER · schema multi-tenant (SQLite)
-- Regra de ouro: toda tabela de domínio carrega tenant_id.

CREATE TABLE tenants (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  slug          TEXT    NOT NULL UNIQUE,
  name          TEXT    NOT NULL,
  timezone      TEXT    NOT NULL DEFAULT 'America/Recife',
  phone         TEXT,
  address       TEXT,
  theme_json    TEXT    NOT NULL DEFAULT '{}',
  plan          TEXT    NOT NULL DEFAULT 'free'    CHECK (plan IN ('free','pro','business')),
  status        TEXT    NOT NULL DEFAULT 'active'  CHECK (status IN ('active','suspended','cancelled')),
  created_at    TEXT    NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX idx_tenants_status ON tenants (status);

-- Usuários do painel (dono / gerente / barbeiro)
CREATE TABLE users (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  email         TEXT    NOT NULL UNIQUE,
  password_hash TEXT    NOT NULL,
  name          TEXT    NOT NULL,
  created_at    TEXT    NOT NULL DEFAULT (datetime('now')),
  last_login_at TEXT
);

CREATE TABLE memberships (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id  INTEGER NOT NULL REFERENCES tenants (id) ON DELETE CASCADE,
  user_id    INTEGER NOT NULL REFERENCES users (id)   ON DELETE CASCADE,
  role       TEXT    NOT NULL DEFAULT 'owner' CHECK (role IN ('owner','manager','barber')),
  created_at TEXT    NOT NULL DEFAULT (datetime('now')),
  UNIQUE (tenant_id, user_id)
);

CREATE TABLE services (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id    INTEGER NOT NULL REFERENCES tenants (id) ON DELETE CASCADE,
  name         TEXT    NOT NULL,
  duration_min INTEGER NOT NULL CHECK (duration_min BETWEEN 5 AND 480),
  price_cents  INTEGER NOT NULL CHECK (price_cents >= 0),
  active       INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0,1)),
  sort_order   INTEGER NOT NULL DEFAULT 0,
  created_at   TEXT    NOT NULL DEFAULT (datetime('now')),
  UNIQUE (tenant_id, name)
);

CREATE INDEX idx_services_tenant ON services (tenant_id, active);

CREATE TABLE barbers (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id  INTEGER NOT NULL REFERENCES tenants (id) ON DELETE CASCADE,
  name       TEXT    NOT NULL,
  bio        TEXT,
  active     INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0,1)),
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT    NOT NULL DEFAULT (datetime('now')),
  UNIQUE (tenant_id, name)
);

CREATE INDEX idx_barbers_tenant ON barbers (tenant_id, active);

-- Expediente semanal: weekday 0 = domingo ... 6 = sábado
CREATE TABLE barber_hours (
  id        INTEGER PRIMARY KEY AUTOINCREMENT,
  barber_id INTEGER NOT NULL REFERENCES barbers (id) ON DELETE CASCADE,
  weekday   INTEGER NOT NULL CHECK (weekday BETWEEN 0 AND 6),
  open_min  INTEGER NOT NULL CHECK (open_min  BETWEEN 0 AND 1440),
  close_min INTEGER NOT NULL CHECK (close_min BETWEEN 0 AND 1440),
  CHECK (open_min < close_min),
  UNIQUE (barber_id, weekday)
);

CREATE TABLE barber_days_off (
  id        INTEGER PRIMARY KEY AUTOINCREMENT,
  barber_id INTEGER NOT NULL REFERENCES barbers (id) ON DELETE CASCADE,
  date      TEXT    NOT NULL,
  reason    TEXT,
  UNIQUE (barber_id, date)
);

CREATE TABLE customers (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id  INTEGER NOT NULL REFERENCES tenants (id) ON DELETE CASCADE,
  name       TEXT    NOT NULL,
  phone      TEXT    NOT NULL, -- somente dígitos
  created_at TEXT    NOT NULL DEFAULT (datetime('now')),
  UNIQUE (tenant_id, phone)
);

CREATE TABLE bookings (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id       INTEGER NOT NULL REFERENCES tenants (id) ON DELETE CASCADE,
  code            TEXT    NOT NULL,
  customer_id     INTEGER NOT NULL REFERENCES customers (id),
  barber_id       INTEGER NOT NULL REFERENCES barbers (id),
  date            TEXT    NOT NULL, -- YYYY-MM-DD
  start_min       INTEGER NOT NULL CHECK (start_min BETWEEN 0 AND 1440),
  end_min         INTEGER NOT NULL CHECK (end_min   BETWEEN 0 AND 1440),
  status          TEXT    NOT NULL DEFAULT 'confirmed'
                   CHECK (status IN ('confirmed','cancelled','completed','no_show')),
  total_cents     INTEGER NOT NULL DEFAULT 0,
  notes           TEXT,
  idempotency_key TEXT,
  created_at      TEXT    NOT NULL DEFAULT (datetime('now')),
  updated_at      TEXT    NOT NULL DEFAULT (datetime('now')),
  CHECK (start_min < end_min),
  UNIQUE (tenant_id, code)
);

CREATE INDEX idx_bookings_agenda   ON bookings (tenant_id, date, barber_id, start_min);
CREATE INDEX idx_bookings_customer ON bookings (tenant_id, customer_id);
CREATE UNIQUE INDEX idx_bookings_idempotency
  ON bookings (tenant_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;

CREATE TABLE booking_services (
  booking_id      INTEGER NOT NULL REFERENCES bookings (id) ON DELETE CASCADE,
  service_id      INTEGER NOT NULL REFERENCES services (id),
  name_snapshot   TEXT    NOT NULL,
  duration_min    INTEGER NOT NULL,
  price_cents     INTEGER NOT NULL,
  PRIMARY KEY (booking_id, service_id)
);

CREATE TABLE audit_log (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id    INTEGER REFERENCES tenants (id) ON DELETE SET NULL,
  actor        TEXT    NOT NULL DEFAULT 'system',
  action       TEXT    NOT NULL,
  entity       TEXT    NOT NULL,
  entity_id    TEXT,
  payload_json TEXT,
  created_at   TEXT    NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX idx_audit_tenant ON audit_log (tenant_id, created_at);
