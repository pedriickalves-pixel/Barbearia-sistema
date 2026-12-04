import { db, transaction } from "./client.js";
import { rodarMigracoes } from "./migrate.js";
import { hashSenha } from "../core/senha.js";

/**
 * Dados iniciais. Duas barbearias de exemplo para provar o isolamento
 * multi-tenant: a TK BARBER (do protótipo) e a Aurora.
 *
 * Cada barbearia tem um dono e cada barbeiro tem login próprio.
 * Senhas são de demonstração — troque antes de publicar.
 */
const SENHA_TK = "tkbarber123";
const SENHA_AURORA = "aurora123";

const barbearias = [
  {
    slug: "tk-barber",
    name: "TK BARBER",
    timezone: "America/Recife",
    phone: "(81) 99999-0000",
    address: "Recife · PE",
    theme: { accent: "#c8923a", accentInk: "#1a1408", bg: "#141311" },
    owner: { name: "Pedro Henrique", email: "dono@tkbarber.com", password: SENHA_TK },
    services: [
      { name: "Corte Clássico", durationMin: 40, priceCents: 4500, sortOrder: 1 },
      { name: "Barba na Toalha Quente", durationMin: 30, priceCents: 3500, sortOrder: 2 },
      { name: "Corte + Barba", durationMin: 65, priceCents: 7000, sortOrder: 3 },
      { name: "Acabamento / Pezinho", durationMin: 15, priceCents: 1500, sortOrder: 4 },
    ],
    barbers: [
      {
        name: "Tiago",
        bio: "Corte clássico e navalha",
        email: "tiago@tkbarber.com",
        password: SENHA_TK,
        open: 540,
        close: 1140,
        off: [0],
      },
      {
        name: "Kauê",
        bio: "Barba e degradê",
        email: "kaue@tkbarber.com",
        password: SENHA_TK,
        open: 600,
        close: 1200,
        off: [0, 1],
      },
      {
        name: "Rafa",
        bio: "Corte infantil e acabamento",
        email: "rafa@tkbarber.com",
        password: SENHA_TK,
        open: 540,
        close: 1080,
        off: [0, 3],
      },
    ],
  },
  {
    slug: "barbearia-aurora",
    name: "Barbearia Aurora",
    timezone: "America/Recife",
    phone: "(81) 98888-0000",
    address: "Olinda · PE",
    theme: { accent: "#4fa3a5", accentInk: "#0b1a1a", bg: "#101516" },
    owner: { name: "Dono Aurora", email: "dono@aurora.com", password: SENHA_AURORA },
    services: [
      { name: "Corte Social", durationMin: 30, priceCents: 4000, sortOrder: 1 },
      { name: "Barba", durationMin: 30, priceCents: 3000, sortOrder: 2 },
    ],
    barbers: [
      {
        name: "Ana",
        bio: "Cortes sociais e clássicos",
        email: "ana@aurora.com",
        password: SENHA_AURORA,
        open: 540,
        close: 1140,
        off: [0],
      },
    ],
  },
];

export function semear({ forcar = false } = {}) {
  const existentes = db.prepare("SELECT COUNT(*) AS total FROM tenants").get().total;
  if (existentes > 0 && !forcar) {
    console.log("[seed] banco já possui dados; nada a fazer (use forcar:true para duplicar).");
    return;
  }

  const inserirTenant = db.prepare(
    `INSERT INTO tenants (slug, name, timezone, phone, address, theme_json)
     VALUES (?, ?, ?, ?, ?, ?)`,
  );
  const inserirServico = db.prepare(
    `INSERT INTO services (tenant_id, name, duration_min, price_cents, sort_order)
     VALUES (?, ?, ?, ?, ?)`,
  );
  const inserirBarbeiro = db.prepare(
    `INSERT INTO barbers (tenant_id, name, bio, sort_order, user_id)
     VALUES (?, ?, ?, ?, ?)`,
  );
  const inserirExpediente = db.prepare(
    `INSERT INTO barber_hours (barber_id, weekday, open_min, close_min)
     VALUES (?, ?, ?, ?)`,
  );
  const inserirUsuario = db.prepare(
    `INSERT INTO users (name, email, password_hash) VALUES (?, ?, ?)`,
  );
  const inserirVinculo = db.prepare(
    `INSERT INTO memberships (tenant_id, user_id, role, username) VALUES (?, ?, ?, ?)`,
  );

  const credenciais = [];

  transaction(() => {
    for (const b of barbearias) {
      const { lastInsertRowid: tenantId } = inserirTenant.run(
        b.slug,
        b.name,
        b.timezone,
        b.phone,
        b.address,
        JSON.stringify(b.theme ?? {}),
      );

      // Dono da barbearia
      const dono = inserirUsuario.run(
        b.owner.name,
        b.owner.email,
        hashSenha(b.owner.password),
      );
      inserirVinculo.run(tenantId, dono.lastInsertRowid, "owner", b.owner.name);
      credenciais.push({
        tenant: b.name,
        email: b.owner.email,
        senha: b.owner.password,
        papel: "dono",
      });

      for (const s of b.services) {
        inserirServico.run(tenantId, s.name, s.durationMin, s.priceCents, s.sortOrder);
      }

      for (const [j, p] of b.barbers.entries()) {
        // Cada barbeiro pode entrar no painel e editar o próprio expediente.
        const usuario = inserirUsuario.run(p.name, p.email, hashSenha(p.password));
        inserirVinculo.run(tenantId, usuario.lastInsertRowid, "barber", p.name);

        const { lastInsertRowid: barberId } = inserirBarbeiro.run(
          tenantId,
          p.name,
          p.bio,
          j + 1,
          usuario.lastInsertRowid,
        );
        credenciais.push({
          tenant: b.name,
          email: p.email,
          senha: p.password,
          papel: "barbeiro",
        });

        for (let dia = 0; dia <= 6; dia++) {
          if (p.off.includes(dia)) continue;
          inserirExpediente.run(barberId, dia, p.open, p.close);
        }
      }

      console.log(
        `[seed] ${b.slug}: ${b.services.length} serviços, ${b.barbers.length} barbeiro(s)`,
      );
    }
  });

  const resumo = db
    .prepare(
      `SELECT t.slug,
              (SELECT COUNT(*) FROM services s WHERE s.tenant_id = t.id) AS servicos,
              (SELECT COUNT(*) FROM barbers b  WHERE b.tenant_id = t.id) AS barbeiros
         FROM tenants t ORDER BY t.id`,
    )
    .all();
  for (const r of resumo) {
    console.log(`[seed] ${r.slug} → ${r.servicos} serviços, ${r.barbeiros} barbeiros`);
  }

  console.log("[seed] logins do painel (/admin):");
  for (const c of credenciais) {
    console.log(`  ${c.tenant.padEnd(18)} ${c.email.padEnd(22)} ${c.senha.padEnd(12)} (${c.papel})`);
  }
}

if (process.argv[1] && process.argv[1].endsWith("seed.js")) {
  rodarMigracoes();
  semear();
  console.log("[seed] concluído.");
}
