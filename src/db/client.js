import fs from "node:fs";
import Database from "better-sqlite3";
import { config } from "../config.js";

fs.mkdirSync(config.dataDir, { recursive: true });

export const db = new Database(config.dbPath);

db.pragma("journal_mode = WAL");
db.pragma("foreign_keys = ON");
db.pragma("busy_timeout = 5000");
db.pragma("synchronous = NORMAL");

/**
 * Executa uma função dentro de uma transação IMMEDIATE (bloqueia escrita).
 * Em SQLite isso serializa a checagem de conflito + gravação, evitando
 * que dois clientes peguem o mesmo horário.
 */
export function transaction(fn) {
  return db.transaction(fn).immediate();
}

export function fecharBanco() {
  try {
    db.close();
  } catch {
    /* já fechado */
  }
}
