# ⚽ Fútbol de los Miércoles

App **mobile-first (PWA)** para gestionar el fútbol 5 de los miércoles: anotarse,
selección de titulares/suplentes **por prioridad**, armado de equipos balanceado,
resultados, historial y **notificaciones push**. Toda la interfaz está en
**español rioplatense**.

Stack: **Next.js 15 exportado estático** (`./out`) + **API en un Cloudflare Worker con Hono**
(`worker.ts`), **Neon Postgres** con **Drizzle ORM**, sesiones **JWT HS256 con Web Crypto**
(Google OAuth + email/contraseña), **Web Push (VAPID)**, **Cron Triggers de Cloudflare**,
cobros con **Mercado Pago** y **Stripe**. Producción: <https://fulbomundial.com.ar>.

---

## 🚀 Puesta en marcha (local)

```bash
npm install
cp .env.example .dev.vars        # variables para `wrangler dev` (ver abajo)
npm run db:push                  # crea/actualiza las tablas en Neon
npm run db:seed                  # opcional: datos de ejemplo
npm run cf:preview               # build estático + Worker local en http://localhost:8787
```

`npm run dev` levanta solo el front de Next (sin API); para probar todo usá `cf:preview`.

### Calidad

```bash
npm run typecheck   # TypeScript estricto
npm test            # tests de lógica y seguridad (node:test, sin DB)
npm run check       # typecheck + tests + build + dry-run de wrangler (lo mismo que corre CI)
```

El CI (`.github/workflows/ci.yml`) corre `npm run check` en cada push y PR.

---

## 🔑 Variables de entorno

Todas están documentadas en [`.env.example`](./.env.example). En producción, las
**secretas** se cargan con `wrangler secret put NOMBRE` (o en el dashboard de Cloudflare →
Worker → Settings → Variables), y las públicas están en `vars` de `wrangler.jsonc`.

| Variable | Para qué |
|---|---|
| `DATABASE_URL` | Connection string de **Neon** (`?sslmode=require`). |
| `AUTH_SECRET` | **Obligatoria.** Firma las sesiones. `openssl rand -hex 32`. Si falta, se deriva una de `DATABASE_URL` y se loguea un error. |
| `AUTH_GOOGLE_ID` / `AUTH_GOOGLE_SECRET` | OAuth de Google. |
| `SUPERADMIN_EMAILS` | Emails extra con permisos de dueño (separados por coma). |
| `ADMIN_PASSWORD` | Panel legacy `/admin`. Mínimo 8 caracteres; **sin ella el panel queda cerrado**. |
| `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` / `VAPID_SUBJECT` / `NEXT_PUBLIC_VAPID_PUBLIC_KEY` | Web Push. |
| `CRON_SECRET` | Protege los endpoints HTTP de cron. |
| `MP_ACCESS_TOKEN` / `MP_WEBHOOK_SECRET` | Mercado Pago. El webhook además re-consulta cada pago en la API de MP y valida monto y plan. |
| `STRIPE_SECRET_KEY` / `STRIPE_WEBHOOK_SECRET` | Stripe. |
| `GEMINI_API_KEY` | Crónicas con IA (opcional; sin ella usa plantillas locales). |
| `RESEND_API_KEY` / `EMAIL_FROM` | Emails transaccionales. |

---

## 🛡️ Seguridad (resumen)

- **RPC** (`src/server/rpc.ts`): cada módulo tiene una política (`user`, `legacy-admin`,
  `superadmin`, `public`) que se aplica **antes** de ejecutar la acción; además cada acción
  valida su rol en el grupo. Los errores internos (SQL, red) no se devuelven al cliente.
- **Rate limiting** nativo de Cloudflare (`ratelimits` en `wrangler.jsonc`) en login,
  registro, acciones públicas y endpoints de IA.
- **Registro con contraseña**: no se puede reclamar un email ya vinculado a Google ni un
  email de dueño. Contraseñas PBKDF2-SHA256 con 100k iteraciones.
- **Google OAuth**: `state` atado a una cookie (anti login-CSRF) y solo emails verificados.
- **CSP** sin `unsafe-eval` (`public/_headers`).

---

## ⏰ Cron (Cloudflare Cron Triggers)

Definidos en `wrangler.jsonc` → `triggers.crons` y despachados por `runScheduledCron`
(`src/server/api-routes.ts`). Argentina es UTC−3 fijo.

| Tarea | Hora ART | Cron (UTC) |
|---|---|---|
| Abrir lista + avisar | Miér 23:00 | `0 2 * * 4` |
| Cerrar lista + lista final | Miér 12:00 | `0 15 * * 3` |
| Recordatorios (24 h antes, día del partido, votos post-partido, vencimiento PRO) | Todos los días 18:00 | `0 21 * * *` |

También existen como `GET /api/cron/*` con `Authorization: Bearer $CRON_SECRET` para
dispararlos a mano.

---

## 🗄️ Migraciones de base de datos

El esquema vive en `src/db/schema.ts` y los cambios se versionan como SQL en `./drizzle`:

1. Editá `src/db/schema.ts`.
2. `npm run db:generate -- --name descripcion_corta` → genera `drizzle/NNNN_descripcion_corta.sql`.
   Revisalo y commitealo junto con el cambio de código.
3. Al hacer push a `main`, el CI corre `npm run db:migrate` **antes** del deploy (necesita el secret
   `DATABASE_URL` en GitHub). Cada migración corre en una transacción; si falla, no se despliega.

Reglas: migraciones **aditivas** (agregar tablas/columnas con default) para que el código viejo siga
andando durante el deploy; para renombrar o borrar, hacerlo en dos pasos. `npm run db:check`
compara la base real con el esquema sin tocar nada. `db:push` queda solo para bases locales.

La migración `0000_baseline` es el esquema completo a diciembre 2026: en una base existente sin
historial solo se verifica y se marca como aplicada. Las migraciones anteriores están archivadas en
`docs/legacy-migrations/`.

---

## 🧠 Las dos reglas centrales (están centralizadas y comentadas)

- **Selección por prioridad** → [`src/lib/selection.ts`](./src/lib/selection.ts).
  Para jugar hay que anotarse, pero **no importa el orden de anotación**: al
  cerrar la lista juegan los `capacity` (10) anotados de **menor `priority_order`**
  (mayor prioridad). El resto son suplentes por la misma prioridad. Empates de
  orden (p.ej. JuanCe/Lucho, orden 8) se desempatan por hora de anotación.
- **Armado de equipos** → [`src/lib/teams.ts`](./src/lib/teams.ts). Algoritmo
  determinístico balanceado por estrellas, con un arquero por equipo y
  aleatoriedad controlada (genera varias candidatas y elige la más pareja).
  Modular para enchufar un LLM más adelante.

Tests de esta lógica: [`tests/logic.test.ts`](./tests/logic.test.ts) (`npm test`).

---

## 👑 Administración

- **Admin de grupo**: `/grupos/<slug>/admin` (rol `admin` en el grupo o creador).
- **Dueño de la plataforma**: `/superadmin` (emails en `SUPERADMIN_EMAILS`).
- **Panel legacy** `/admin`: redirige al admin del grupo fundador; el login con clave solo
  funciona si `ADMIN_PASSWORD` está configurada.

---

## 📦 Deploy (Cloudflare Workers, automático)

Cada push a `main` corre el workflow **CI / Deploy** (`.github/workflows/ci.yml`):
typecheck → tests → build → dry-run y, si todo pasa, `npm run cf:deploy` + smoke test contra
producción. Requiere dos secrets en GitHub (Settings → Secrets and variables → Actions):
`CLOUDFLARE_API_TOKEN` (plantilla "Edit Cloudflare Workers") y `CLOUDFLARE_ACCOUNT_ID`.
También se puede re-disparar a mano desde la pestaña Actions (*Run workflow*).

Deploy manual de emergencia: `npm run cf:deploy`. `keep_vars: true` evita que un deploy
borre variables cargadas a mano en el dashboard de Cloudflare.

El Worker sirve los assets estáticos de `./out` y la API bajo `/api/*` en
`fulbomundial.com.ar` y `www.fulbomundial.com.ar` (ver `routes` en `wrangler.jsonc` y
[`DEPLOY_DOMAIN_SETUP.md`](./DEPLOY_DOMAIN_SETUP.md)). Los cambios de schema se aplican con migraciones (ver abajo).

---

## 🧱 Modelo de datos

`players`, `matches`, `signups`, `teams`, `results`, `push_subscriptions`,
`attendance_log` (ver [`src/db/schema.ts`](./src/db/schema.ts)). Las estadísticas
G/E/P **se derivan por consulta** de `teams` + `results` (no se hardcodean) —
ver `getStandings()` en [`src/lib/queries.ts`](./src/lib/queries.ts).

---

## 📝 Supuestos tomados (one-shot)

- **Histórico inicial = los de `priority_order` ≤ 10** (incluye a ambos del orden
  8). El admin lo edita libremente.
- **JuanCe y Lucho** comparten orden 8; el desempate efectivo es por hora de
  anotación. El admin puede separarlos con ▲▼.
- **Invitados** se guardan como filas de `players` con `is_guest = true`: suman
  para el armado de equipos y el resultado, pero **no** aparecen en el historial
  (la tabla los excluye), salvo que el admin les saque la marca de invitado.
- **Vínculo Google** por **email** que carga el admin (no hay autoservicio para
  evitar suplantaciones; el admin tiene la última palabra).
- El estado del partido pasa a `finished` al cargar el resultado.
