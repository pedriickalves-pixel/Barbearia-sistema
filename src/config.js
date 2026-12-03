import path from "node:path";
import { fileURLToPath } from "node:url";

const raiz = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

export const config = {
  raiz,
  webDir: path.join(raiz, "web"),
  dataDir: process.env.DATA_DIR ?? path.join(raiz, "data"),
  dbPath: process.env.DB_PATH ?? path.join(process.env.DATA_DIR ?? path.join(raiz, "data"), "tkbarber.db"),
  host: process.env.HOST ?? "127.0.0.1",
  port: Number(process.env.PORT ?? 3000),
  timezonePadrao: process.env.TZ_PADRAO ?? "America/Recife",
  logLevel: process.env.LOG_LEVEL ?? "info",
  ambiente: process.env.NODE_ENV ?? "development",
  // regras de negócio padrão (depois podem virar colunas do tenant)
  antecedenciaMinimaMin: 0, // tempo mínimo para agendar hoje
  cancelamentoMinimoHoras: 0, // 0 = pode cancelar até o horário
};
