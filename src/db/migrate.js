import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { db } from "./client.js";

const pastaMigracoes = path.join(path.dirname(fileURLToPath(import.meta.url)), "migrations");

export function rodarMigracoes() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS _migrations (
      id         TEXT PRIMARY KEY,
      applied_at TEXT NOT NULL DEFAULT (datetime('now'))
    )
  `);

  const aplicadas = new Set(db.prepare("SELECT id FROM _migrations").all().map((r) => r.id));
  const arquivos = fs
    .readdirSync(pastaMigracoes)
    .filter((f) => f.endsWith(".sql"))
    .sort();

  let novas = 0;
  for (const arquivo of arquivos) {
    if (aplicadas.has(arquivo)) continue;
    const sql = fs.readFileSync(path.join(pastaMigracoes, arquivo), "utf8");
    db.transaction(() => {
      db.exec(sql);
      db.prepare("INSERT INTO _migrations (id) VALUES (?)").run(arquivo);
    })();
    novas++;
    console.log(`[db] migração aplicada: ${arquivo}`);
  }
  return novas;
}

// Execução direta: npm run db:migrate
if (process.argv[1] && process.argv[1].endsWith("migrate.js")) {
  const n = rodarMigracoes();
  console.log(n ? `[db] ${n} migração(ões) aplicada(s).` : "[db] banco já está atualizado.");
}
