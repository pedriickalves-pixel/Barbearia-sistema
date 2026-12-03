import Fastify, { LogController } from "fastify";
import fastifyStatic from "@fastify/static";
import fastifyCookie from "@fastify/cookie";
import { config } from "./config.js";
import { AppError } from "./errors.js";
import { fecharBanco } from "./db/client.js";
import { rodarMigracoes } from "./db/migrate.js";
import rotasPublicas from "./routes/public.js";
import rotasAdmin from "./routes/admin.js";

const app = Fastify({
  logger: {
    level: config.logLevel,
    transport:
      config.ambiente === "development"
        ? { target: "pino-pretty", options: { translateTime: "HH:MM:ss", ignore: "pid,hostname" } }
        : undefined,
  },
  // cada requisição não vira log (o /health e os estáticos poluiriam a saída)
  logController: new LogController({ disableRequestLogging: true }),
});

app.setErrorHandler((err, req, reply) => {
  if (err instanceof AppError) {
    return reply
      .code(err.status)
      .send({ error: err.code, message: err.message, details: err.details });
  }
  if (err.validation) {
    return reply.code(400).send({
      error: "bad_request",
      message: "Requisição inválida.",
      details: err.validation,
    });
  }
  if (err.statusCode && err.statusCode < 500) {
    return reply
      .code(err.statusCode)
      .send({ error: err.code ?? "bad_request", message: err.message });
  }
  req.log.error(err);
  return reply
    .code(500)
    .send({ error: "internal_error", message: "Erro interno no servidor." });
});

app.setNotFoundHandler((req, reply) => {
  if (req.url.startsWith("/api")) {
    return reply
      .code(404)
      .send({ error: "not_found", message: "Recurso não encontrado." });
  }
  return reply
    .code(404)
    .send({ error: "not_found", message: "Página não encontrada." });
});

// Cookies assinados? Não: cookie é httpOnly e o token é aleatório de 256 bits.
await app.register(fastifyCookie);

// Arquivos estáticos (frontend)
await app.register(fastifyStatic, { root: config.webDir, prefix: "/" });

// Painel: /admin (sem barra) redireciona para /admin/ para que os
// caminhos relativos (admin.css, admin.js) funcionem.
app.get("/admin", async (req, reply) => reply.redirect("/admin/", 302));
app.get("/admin/", async (req, reply) => reply.sendFile("admin/index.html"));

app.get("/health", async () => ({
  ok: true,
  service: "tkbarber",
  version: "0.1.0",
  time: new Date().toISOString(),
}));

// API pública multi-tenant
await app.register(rotasPublicas, { prefix: "/api" });

// API do painel (login + cadastros)
await app.register(rotasAdmin, { prefix: "/api/admin" });

rodarMigracoes();

const endereco = await app.listen({ host: config.host, port: config.port });
app.log.info(`TK BARBER no ar em ${endereco}`);
app.log.info(`API: ${endereco}/api/tk-barber`);

for (const sinal of ["SIGINT", "SIGTERM"]) {
  process.on(sinal, async () => {
    app.log.info("Encerrando…");
    await app.close();
    fecharBanco();
    process.exit(0);
  });
}
