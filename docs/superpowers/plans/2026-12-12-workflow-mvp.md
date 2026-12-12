# Workflow MVP Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Web app where a small company draws its own approval processes on a free canvas, runs tickets through them, and sees what is stuck.

**Architecture:** Three NestJS services (identity, workflow, worker) behind a Next.js web app that is the only public entry. Each service owns one PostgreSQL schema; services exchange events through a transactional outbox and BullMQ. The process engine and the diagram validator are pure functions in a shared package.

**Tech Stack:** TypeScript, pnpm workspace (through corepack), NestJS, `pg` with SQL migrations, BullMQ/Redis, zod, SeaweedFS (S3), Next.js App Router, React Flow (`@xyflow/react`), Vitest, Playwright, Docker Compose.

**Spec:** `docs/superpowers/specs/2026-12-12-workflow-mvp-design.md`

## Global Constraints

- All UI text and user-facing errors are Vietnamese. Usable from 360px; the diagram is editable from 1024px, view-only below.
- Tenant id always comes from the access token. Every business table has `tenant_id` and Row-Level Security, with `FORCE`.
- No service reads another service's schema; each has its own database role.
- The system never approves by itself. No email in the MVP.
- Access token 15 minutes; invite link 7 days, single use; reset link 24 hours; file link 5 minutes; file ≤ 20MB (PDF, image, Word, Excel); Excel ≤ 5,000 rows.
- Default calendar: Mon–Fri, 8:00–17:00, lunch 12:00–13:00, Asia/Ho_Chi_Minh; default step deadline 1 working day.
- History is append-only: the application role has no UPDATE or DELETE on it.
- Nest constructors use explicit `@Inject(Token)`, so code runs under tsx and Vitest without decorator metadata.

## Review Focus

1. Double tap or a slow network on *Đồng ý*: one transition, the second request returns the first result (Task 6).
2. A published diagram whose named approver was later locked: the substitute gets the task, in old versions too (Tasks 2, 10).
3. Vietnamese money typed as `24.500.000` or pasted with `đ`: stored as 24500000, never 24.5 (Task 7).
4. Two people editing one draft: the later save is refused with a clear message, not silently overwritten (Task 8).
5. Company B using a guessed ticket, file or template id of company A: 404 everywhere, including download and Excel (Tasks 6, 11).

## File Structure

```text
packages/engine/      pure: types, validate, engine, assignees, calendar, templates, money
packages/contracts/   zod schemas: events and shared request bodies
packages/platform/    Nest helpers: db+tenant tx, migrate, outbox, consumer, auth guard, errors
services/identity/    auth, company, users, departments, invites, lock
services/workflow/    org copy, templates, tickets, files, deadlines, reports, excel
services/worker/      notifications
apps/web/             Next.js UI and the /api proxy
infra/                compose files, postgres init, Dockerfiles, backup scripts
e2e/                  Playwright
```

---

## Milestone 1 – Khung

### Task 1: Workspace, infrastructure and platform package

**Files:** root `package.json`, `pnpm-workspace.yaml`, `tsconfig.base.json`, `vitest.config.ts`, `.env.example`, `.gitignore`, `infra/compose.dev.yml`, `infra/postgres/init.sql`; `packages/platform/src/{db,migrate,outbox,consumer,auth,errors,bootstrap}.ts`; test `packages/platform/test/platform.int.test.ts`

**Interfaces – Produces:**
- `class Db { tenant<T>(tenantId, fn:(c:PoolClient)=>Promise<T>):Promise<T>; system<T>(fn):Promise<T> }` – each opens a transaction and sets `app.tenant_id` or `app.system`
- `migrate(url:string, schema:string, dir:string):Promise<void>`
- `emit(c:PoolClient, event:{type:string, tenantId:string, payload:unknown}):Promise<void>`; `class OutboxRelay(db, queueName)`; `consume(db, queueName, handler:(c, event)=>Promise<void>)` – duplicates ignored by event id, 5 attempts
- `AuthGuard`, `@CurrentUser(): {userId, tenantId, role}`, `@Public()`; `AppError(status, code, message)`

- [ ] Tests first: tenant A's transaction cannot read or insert tenant B's row; no setting returns zero rows; a rolled-back transaction emits nothing; the same event delivered twice is handled once.
- [ ] Implement, run `pnpm test:int`, expect PASS. Commit.

### Task 2: Engine package

**Files:** `packages/engine/src/{types,validate,assignees,engine,calendar,money,templates,index}.ts`; tests beside them

**Interfaces – Produces:**
- `Definition { titleTemplate; fields: Field[]; nodes: FlowNode[]; edges: {id, from, handle, to}[] }`; `handle` is `'next'`, a button id, a branch id or `'else'`
- `validateDefinition(def): Issue[]` with `{code, message, nodeId?, fieldId?}`
- `start(def, data, ctx): Result`, `act(def, state, action, ctx): Result`, `reassign(...)`; `Result { state, history, opened }`; `ctx { org, creatorId, ownerId }`
- `addWorkingTime(cal, from:Date, {amount, unit}): Date`; `reminderTimes(cal, openedAt, dueAt)`
- `parseMoney(text): number|null`, `formatMoney(n)`; `buildTemplate(kind, people): Definition`

- [ ] Validator tests, one per rule in spec 4.1. Extra rule, found while planning: an *Tất cả* step may not fill an important field, otherwise the second person could change an amount the first already approved.
- [ ] Engine tests: the two amounts either side of 20 triệu; loop by *Đi tiếp* really re-runs; return with only a file added keeps the manager's approval; return with amount changed re-runs it; *Tất cả* keeps A's approval after B returns; nested return; creator is the approver → fallback chain; nobody left → error `NO_ASSIGNEE`; locked user → substitute, transitively; return and reject require a reason; withdraw refused after a step is done.
- [ ] Calendar tests: Friday 16:00 + 1 day = Monday 16:00; across lunch; holiday skipped; start outside hours.
- [ ] Implement, `pnpm test`, expect PASS. Commit.

### Task 3: Identity service

**Files:** `services/identity/migrations/001_init.sql`, `src/{main,auth,users,departments,company}.ts`; test `test/identity.int.test.ts`

**Interfaces – Produces:**
- Routes: `POST /auth/{register,login,refresh,logout,accept-invite,reset-password}`; `GET/PATCH /me`; `GET/POST /users`, `PATCH /users/:id`, `POST /users/:id/{invite-link,reset-link,lock,unlock}`; CRUD `/departments`; `GET/PUT /company/calendar`
- Events: `company.upserted`, `user.upserted`, `department.upserted`, `department.deleted`, `user.locked`, `user.unlocked`; upserts carry `version`

- [ ] Tests: register creates company + admin + event; duplicate email refused; wrong password limited after 10 tries in 15 minutes; refresh rotates, and reuse of an old token revokes the family; an invite works once; the last active admin cannot be demoted or locked; company B gets 404 for company A's user.
- [ ] Implement, run, commit.

### Task 4: Web shell

**Files:** `apps/web/src/app/api/[service]/[...path]/route.ts`, auth pages, `(app)/layout.tsx`, people/department/calendar pages, `src/ui/*`, `src/lib/api.ts`

- [ ] Proxy: HttpOnly cookies, refresh on expiry, Origin check on writes.
- [ ] Pages: register, login, accept invite, reset, people (copy invite link), departments, calendar.
- [ ] Check in a browser at 360px and 1280px. Commit.

## Milestone 2 – Chạy phiếu

### Task 5: Workflow service – org copy and templates

**Files:** `services/workflow/migrations/001_init.sql`, `src/{main,org,templates}.ts`; tests

**Interfaces – Produces:** `loadOrg(c): OrgSnapshot`; `GET/POST /templates`, `GET /templates/:id`, `PUT /templates/:id/draft` (with `revision`), `POST /templates/:id/{publish,pause,resume}`

- [ ] Tests: an older event version is ignored; publish refuses an invalid diagram with its issues; a published version cannot be changed; a stale `revision` gives 409.
- [ ] Implement, commit.

### Task 6: Tickets

**Files:** `services/workflow/src/{tickets,files,comments}.ts`; tests

**Interfaces – Produces:** `POST /tickets`, `PUT /tickets/:id/draft`, `POST /tickets/:id/{submit,act,withdraw,cancel,reassign,copy,comments,files}`, `GET /tickets`, `GET /tickets/:id`, `GET /home`, `GET /files/download?token=`; writes take `Idempotency-Key`

- [ ] Tests: the payment template end to end; two approvers at once → one 200, one 409 naming the first; same key twice → same result; non-participant gets 404; server rejects a field the step may not fill; codes are unique under parallel submits; file type and size limits.
- [ ] Implement, commit.

### Task 7: Ticket screens

- [ ] Home, new ticket, ticket detail (path, live diagram, files, comments, history, fixed action bar), ticket list, money and table inputs.
- [ ] Check the payment ticket at 360px in a browser. Commit.

## Milestone 3 – Tạo quy trình

### Task 8: Designer

- [ ] Three tabs: form, canvas, try and publish. Palette drag, drop on an edge inserts, prewired buttons, return edges dashed and hideable, undo/redo, auto-arrange, autosave with revision conflict, issues on nodes.
- [ ] Start from three templates with a people picker, or blank. Dry run uses the engine in the browser.
- [ ] Commit.

## Milestone 4 – Không để việc tắc

### Task 9: Deadlines and notifications

**Files:** `services/workflow/src/deadlines.ts`, `services/worker/**`

- [ ] Tests: each reminder is sent once even with two scanners; the actor is never notified; each row of spec 4.7 reaches the right person.
- [ ] Bell with unread count, 30-second refresh, tab title. Commit.

### Task 10: Stuck view and handover

- [ ] `GET /reports/stuck`; lock/unlock moves open tasks, owned processes and substitutes. Tests: old version uses the substitute; insufficient role needs a new owner; unlock does not return moved work. Commit.

## Milestone 5 – Sẵn sàng cho khách

### Task 11: Excel, print, production, e2e

- [ ] Excel export (tenant and visibility filtered, 5,000 rows, formula-injection safe), print page.
- [ ] Production compose with Dockerfiles, TLS proxy, daily backup kept 14 days, restore script; run a real restore test.
- [ ] Playwright: three templates on phone and desktop sizes.
- [ ] README in Vietnamese: run, deploy, operate. Commit.

### Task 12: Final review

- [ ] Independent review of the whole branch, fix what it finds, rerun every suite.
