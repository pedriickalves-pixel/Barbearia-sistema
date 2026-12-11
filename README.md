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
O cabeçalho do site tem o link **Acesso ao painel**, que leva ao painel
(`/admin/?barbearia=slug`): quem já tem sessão cai direto na agenda; quem não
tem vê a tela de login.

```bash
node test/smoke.mjs  # 22 verificações da API pública
node test/admin.mjs  # 65 verificações do painel (login, permissões, agenda, cadastros)
```

Os testes criam registros de exemplo. Rode `npm run db:reset` (com o servidor
parado) para voltar ao estado limpo de demonstração. O teste do painel lê o
SQLite local para conferir a auditoria; se o servidor usar outro banco, passe
`DB_PATH` também para o teste.

## Painel administrativo

Acesse **`/admin`** (redireciona para `/admin/`). O painel usa sessão em
cookie `httpOnly` + `SameSite=Lax`; o token é aleatório de 256 bits e o banco
guarda só o hash (SHA-256). As senhas usam **scrypt** (nativo do Node).

O login pede três campos: **barbearia** (slug), **usuário ou e-mail** e
**senha**. O usuário padrão de cada pessoa é o próprio nome, único dentro da
barbearia; o e-mail continua funcionando como alternativa. O barbeiro só
precisa de nome + senha — o e-mail é opcional no cadastro.

Logins de demonstração criados pelo seed:

| Barbearia | Usuário | E-mail (opcional) | Senha | Papel |
|---|---|---|---|---|
| TK BARBER | `Pedro Henrique` | `dono@tkbarber.com` | `tkbarber123` | dono |
| TK BARBER | `Tiago` | `tiago@tkbarber.com` | `tkbarber123` | barbeiro |
| Barbearia Aurora | `Dono Aurora` | `dono@aurora.com` | `aurora123` | dono |
| Barbearia Aurora | `Ana` | `ana@aurora.com` | `aurora123` | barbeiro |

No cabeçalho do painel, **Alterar senha** pede a senha atual e a nova; os
outros dispositivos conectados são desconectados.

O que dá para fazer:

- **Agenda**: agendamentos por período (hoje, 7, 30 ou 90 dias), status e
  barbeiro; telefone vira link de WhatsApp e dá para cancelar. Dono/gerente vê
  tudo; o barbeiro vê só a própria agenda.
- **Serviços**: criar, editar, ativar/desativar (não apaga de verdade —
  agendamentos antigos guardam o snapshot de nome/preço).
- **Agentes**: criar com nome, e-mail opcional e senha de acesso; editar,
  trocar a senha (em branco mantém) e ativar/desativar.
- **Horários**: grade semanal por barbeiro e folgas em datas específicas.
  O barbeiro logado só vê e edita o próprio expediente.
- **Negócio**: nome, slug (`/?barbearia=slug`), telefone, endereço, fuso e um
  editor completo de cores do tema (**fundo**, **cards**, **secundária**,
  **bordas**, **texto**, **texto suave**, **destaque**, **texto no destaque**,
  **hover**, **perigo** e **sucesso**),
  **logo** (PNG/JPG/WebP redimensionada no navegador para até 360 px e guardada
  como data URL no tema) e **termo para profissionais** (padrão “Profissional”;
  configure “Barbeiro”, “Terapeuta”, “Instrutor” etc.). Sem logo, o site mostra
  o nome da barbearia.

Permissões: `owner` e `manager` editam tudo; `barber` só o próprio
expediente/folgas. Toda escrita exige o cabeçalho `x-tk-admin: 1` (proteção
simples contra CSRF) e o `tenant_id` vem sempre da sessão, nunca do corpo.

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
    senha.js                 hash/verificação scrypt
    sessao.js                cookie, hash do token e sessão no banco
  db/
    client.js                conexão WAL + transação IMMEDIATE
    migrate.js               runner de migrações
    migrations/001_init.sql  schema multi-tenant
    migrations/002_auth.sql  sessões + vínculo usuário↔barbeiro
    migrations/003_login_usuario.sql  nome de usuário único por barbearia
    seed.js                  TK BARBER + Barbearia Aurora + logins demo
    reset.js                 recria o banco (só dev)
  routes/
    public.js                API pública
    admin.js                 login e API do painel
web/                         frontend ligado à API (fetch) + consulta por código
web/admin/                   painel (agenda, serviços, agentes, horários, negócio)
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
| GET | `/api/:slug/bookings/:code?phone=` | consulta por código (telefone opcional) |
| GET | `/api/:slug/bookings?phone=` | lista os agendamentos do telefone |
| PATCH | `/api/:slug/bookings/:code` | remarca |
| POST | `/api/:slug/bookings/:code/cancel` | cancela |

### Painel (`/api/admin`)

| Método | Rota | Quem |
|---|---|---|
| POST | `/login` | público (barbearia + usuário/e-mail + senha; rate limit por IP) |
| POST | `/logout` | sessão |
| GET | `/me` | sessão |
| POST | `/password` | sessão (exige a senha atual) |
| GET | `/bookings?from=&to=&status=&barberId=` | sessão (barbeiro: só a própria agenda) |
| POST | `/bookings/:id/cancel` | dono/gerente ou o barbeiro do agendamento |
| GET | `/services` | sessão |
| POST/PATCH/DELETE | `/services[/:id]` | dono/gerente |
| GET | `/barbers` | sessão |
| POST/PATCH/DELETE | `/barbers[/:id]` | dono/gerente |
| GET/PUT | `/barbers/:id/hours` | dono/gerente ou o próprio barbeiro |
| GET/POST/DELETE | `/barbers/:id/days-off[/:dayId]` | dono/gerente ou o próprio barbeiro |
| GET/PATCH | `/settings` | GET: sessão · PATCH: dono/gerente |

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
- **Consulta do cliente**: na tela inicial, o cliente busca pelo **código ou
  pelo WhatsApp** (um dos dois). Só o telefone lista todos os agendamentos
  daquele número; informar o telefone junto do código libera reagendar/cancelar.
  Isso é conveniência, não autenticação forte (o código tem 4 dígitos) — para
  produção, considere confirmar por OTP no WhatsApp.

## Limitações atuais (próximas fases)

- Sem onboarding de nova barbearia (fase 5)
- Sem recuperação de senha por e-mail; a troca exige a senha atual (fase 5)
- Sem notificação WhatsApp/e-mail (fase 5) — o frontend tem o botão `wa.me`
- SQLite em arquivo único: para escala maior, migrar para Postgres

## Segurança antes de publicar

- [x] Autenticação do painel com hash de senha (scrypt) e sessão revogável
- [ ] Trocar as senhas de demonstração e usar HTTPS + proxy reverso
- [ ] Rate limit nos endpoints públicos
- [ ] Backup automático do arquivo `.db`
- [ ] Remover `POST /bookings` sem CAPTCHA/honeypot se houver spam
