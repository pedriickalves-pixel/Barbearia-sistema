import fs from "node:fs";

/**
 * Apaga o banco local e recria com migrações + seed.
 * Só para desenvolvimento: nunca aponte isto para produção.
 */
const { config } = await import("../config.js");
if (config.ambiente === "production") {
  console.error("[reset] recusado: NODE_ENV=production.");
  process.exit(1);
}

for (const sufixo of ["", "-wal", "-shm"]) {
  const arquivo = config.dbPath + sufixo;
  if (fs.existsSync(arquivo)) {
    fs.unlinkSync(arquivo);
    console.log(`[reset] removido ${arquivo}`);
  }
}

const { rodarMigracoes } = await import("./migrate.js");
const { semear } = await import("./seed.js");
const { fecharBanco } = await import("./client.js");

rodarMigracoes();
semear();
fecharBanco();
console.log("[reset] banco recriado com dados de exemplo.");
