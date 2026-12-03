# TK BARBER · Backend

API de agendamento **multi-tenant** para barbearias (SaaS).
Node.js 24 + Fastify 5 + SQLite (better-sqlite3) + Zod.

## Como rodar

```bash
npm install
npm run db:reset     # cria o banco e carrega dados de exemplo
npm run dev          # sobe em http://127.0.0.1:3000 (reinicia ao salvar)
```

O frontend estático fica em `web/` e é servido na raiz.
A API vive em `/api/:slug`. A barbearia é escolhida por `?barbearia=slug`
(padrão: `tk-barber`), o que permite servir várias barbearias no mesmo app.

```bash
node test/smoke.mjs  # 19 verificações da API
```

## Estrutura

```
src/
  server.js                  Fastify, estáticos, health, erros
  config.js                  variáveis de ambiente e regras padrão
  errors.js                  AppError + validação Zod
  data.js                    consultas (repositório)
  core/
    tempo.js                 datas, minutos, fuso horário
    disponibilidade.js       regra de horários livres
  db/
    client.js                conexão WAL + transação IMMEDIATE
    migrate.js               runner de migrações
    migrations/001_init.sql  schema multi-tenant
    seed.js                  TK BARBER + Barbearia Aurora
    reset.js                 recria o banco (só dev)
  routes/
    public.js                API pública
web/                         frontend ligado à API (fetch)
data/tkbarber.db             banco local (ignorado no Git)
```

## Endpoints

| Método | Rota | Descrição |
|---|---|---|
| GET | `/health` | status do serviço |
| GET | `/api/:slug` | identidade pública (nome, tema, fuso) |
| GET | `/api/:slug/services` | catálogo de serviços |
| GET | `/api/:slug/barbers` | equipe + expediente semanal |
| GET | `/api/:slug/availability?date=&services=&barber=` | horários livres |
| POST | `/api/:slug/bookings` | cria agendamento (201) |
| GET | `/api/:slug/bookings/:code?phone=` | consulta |
| PATCH | `/api/:slug/bookings/:code` | remarca |
| POST | `/api/:slug/bookings/:code/cancel` | cancela |

### Criar agendamento

```json
POST /api/tk-barber/bookings
{
  "serviceIds": [1, 2],
  "barberId": "any",
  "date": "2026-12-04",
  "startMin": 600,
  "name": "Maria Silva",
  "phone": "(81) 99999-0000",
  "idempotencyKey": "uuid-opcional"
}
```

A resposta traz `code` (ex.: `TK-4821`), barbeiro atribuído, serviços,
duração, total em centavos e horários.

### Erros

| Status | Quando |
|---|---|
| 400 | JSON malformado |
| 403 | telefone não confere com o agendamento |
| 404 | barbearia/agendamento inexistente |
| 409 | horário já ocupado / agendamento inativo |
| 422 | validação (serviço de outra barbearia, telefone, data) |

## Decisões que valem saber

- **Concorrência**: criação/remarcação rodam em `BEGIN IMMEDIATE`. A checagem
  de conflito e a gravação acontecem na mesma transação — dois cliques
  simultâneos não furam a agenda.
- **Servidor manda**: preço e duração são recalculados a partir dos IDs; o
  cliente nunca decide quanto vai pagar.
- **Fuso**: horários são `minutos desde 00:00` + data `AAAA-MM-DD`. O "agora"
  é calculado no fuso da barbearia (`tenant.timezone`), não no do servidor.
- **Multi-tenant**: toda consulta filtra por `tenant_id`. Serviço/barbeiro de
  outra barbearia retorna 422.
- **Idempotência**: o mesmo `idempotencyKey` devolve o agendamento existente
  (200) em vez de duplicar.
- **Auditoria**: criação, remarcação e cancelamento gravam em `audit_log`.

## Limitações atuais (próximas fases)

- Sem login/painel administrativo (fase 4)
- Sem onboarding de nova barbearia (fase 5)
- Sem notificação WhatsApp/e-mail (fase 5) — o frontend tem o botão `wa.me`
- SQLite em arquivo único: para escala maior, migrar para Postgres

## Segurança antes de publicar

- [ ] Autenticação do painel com hash de senha (argon2/bcrypt) e sessão
- [ ] Rate limit nos endpoints públicos
- [ ] HTTPS + proxy reverso
- [ ] Backup automático do arquivo `.db`
- [ ] Remover `POST /bookings` sem CAPTCHA/honeypot se houver spam
