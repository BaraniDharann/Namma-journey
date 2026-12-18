# Namma Journey — Complete Interview Guide

*Travel Booking Platform: technology, algorithms, system design, DSA, workflows, pros/cons, interview answers and scenario Q&A.*

> Every fact below was checked against this repository (`pom.xml`, `application.yml`, `src/main/java`, Flyway migrations `V1`–`V40`, `frontend/package.json`, docker-compose files). Where the older `HLD.md` is out of date (it says Spring Boot 3.4.1, 3 actors, manual driver assignment) this guide follows the **code**, not the HLD.

---

## Table of contents

1. [Project in 60 seconds](#1-project-in-60-seconds)
2. [Architecture at a glance](#2-architecture-at-a-glance)
3. [Technology deep-dive (What / Why / When / Where / How / Pros / Cons)](#3-technology-deep-dive)
4. [Algorithms and DSA used in the project](#4-algorithms-and-dsa)
5. [System-design topics and how this project applies them](#5-system-design-topics)
6. [Complete application workflows](#6-complete-workflows)
7. [Database design](#7-database-design)
8. [Security model](#8-security-model)
9. [Deployment, DevOps, observability, testing](#9-deployment-devops-observability-testing)
10. [How to explain the project in an interview](#10-explaining-the-project-in-an-interview)
11. [Interview keywords cheat-sheet](#11-keywords-cheat-sheet)
12. [Scenario-based questions and answers](#12-scenario-based-questions)
13. [Honest weaknesses and what you would improve](#13-weaknesses-and-improvements)

---

## 1. Project in 60 seconds

**Namma Journey** is an Indian ride and travel marketplace (live at `nammajourneys.site`). One platform, four kinds of users:

| Actor | What they do |
|---|---|
| **Customer (User)** | Books **City rides** (instant, "Ride Now", up to 100 km), **Trips** (dated outstation cars), **Packages** (temple/hill-station circuits) and **Bus tickets** (seat map, hold, pay). Tracks the driver live. Pays through Razorpay or cash. |
| **Driver** | Signs up with documents (Aadhaar / licence checks), goes online, receives ride **offers** by push, accepts, streams GPS, collects cash or confirms payment. |
| **Owner** | Fleet operator. Several owners are supported (multi-tenant, codes `NJO-0001`, `NJO-0002` ...). Manages cars, drivers, buses, routes, pricing, revenue, payouts. |
| **Admin** | Platform staff: approves owners and buses, handles payouts, sees the demand/supply heatmap. |

**What makes it technically interesting (the 6 things to remember):**

1. **Batch ride matching**: every 2 s each city's waiting rides and free drivers are paired with the **Hungarian algorithm** (min total pickup time), not "nearest driver wins".
2. **Geo-indexing**: Redis GEO sets per city + **Uber H3** hexagons for zones/heatmap + Haversine/OSRM for ETA.
3. **Correctness under concurrency**: Postgres **exclusion constraints** (no double-booked driver or bus seat), optimistic locking (`@Version`), `SKIP LOCKED`, Redis `SET NX PX` city locks.
4. **Reliability patterns**: **Transactional outbox** (email, refund jobs) → in-process or **SQS**, **idempotency keys** on booking and payment POSTs, Razorpay HMAC signature + webhook verification.
5. **Security depth**: JWT with a per-account **token_version** (revocable), BCrypt, role-based URL rules, **Postgres row-level security** per owner, **AES-256-GCM field encryption**, rate limiting with Bucket4j on Redis.
6. **Scales horizontally by design**: stateless API, Redis for shared state, RabbitMQ STOMP relay for WebSockets, in-memory fallbacks so a single box still works.

---

## 2. Architecture at a glance

```
                     Browser (React 18 SPA, Vite build)
                                │  HTTPS
                       ┌────────▼────────┐
                       │  Nginx (static  │  /api  → backend pool (ip_hash)
                       │  files + proxy) │  /ws   → WebSocket upgrade
                       └────────┬────────┘  /osrm → self-hosted OSRM
              ┌─────────────────┼─────────────────┐
        ┌─────▼─────┐     ┌─────▼─────┐     (N replicas, stateless)
        │ Spring    │     │ Spring    │
        │ Boot 3.4  │ ... │ Boot 3.4  │
        └─┬──┬──┬─┬─┘     └───────────┘
          │  │  │ └──────────► RabbitMQ (STOMP relay: WebSocket fan-out between replicas)
          │  │  └────────────► Redis 7  (cache, GEO sets, driver cards, ride queue, locks, rate limits)
          │  └───────────────► PostgreSQL 15 (system of record, Flyway, RLS, exclusion constraints)
          └──────────────────► External: Razorpay, Telegram Bot, Gmail SMTP, AWS SQS + S3,
                                OSRM (routing), Photon (geocoding), Google OAuth
```

**Layering inside the backend** (classic Spring):

```
Filters (RequestId → RateLimit → JWT → OwnerScope → Idempotency)
   → Controller (REST + DTO validation)
      → Service (@Transactional business rules)
         → Repository (Spring Data JPA)
            → Entity → PostgreSQL
```

Package map (`com.travelplatform`): `config`, `controller`, `dto`, `entity`, `repository`, `service` (+ `service/dispatch`, `service/bus`), `security`, `outbox`, `idempotency`, `ratelimit`, `observability`, `exception`.

---

## 3. Technology deep-dive

For each technology: **What · Why · When to use · Where in this project · How it works · Pros · Cons · Keywords**.

### 3.1 Java 17

- **What**: LTS version of Java. Records, sealed classes, switch expressions, text blocks, `HexFormat`.
- **Why**: Spring Boot 3 requires Java 17+. Long-term support, strong typing, mature JVM.
- **When**: Large backends needing type safety, concurrency, rich ecosystem.
- **Where**: Entire backend. Records for small immutable carriers, e.g. `AssignmentSolver.Edge(ride, driver, cost)`, `DriverPresenceService.Nearby`.
- **How**: Compiled by Maven (`maven-compiler-plugin`, Lombok annotation processor) to a JAR, run on Temurin JRE 17 in Docker.
- **Pros**: Fast after JIT warm-up, great tooling, virtual-thread-ready later (21).
- **Cons**: Higher memory than Go/Node; slower cold start; verbose.
- **Keywords**: LTS, JVM, JIT, GC, records, immutability.

### 3.2 Spring Boot 3.4 (Web, Data JPA, Security, Validation, WebSocket, Cache, Actuator, Mail)

- **What**: Opinionated framework with auto-configuration and embedded Tomcat.
- **Why**: Fastest way to a production-grade REST API with security, ORM, caching and metrics built in.
- **When**: CRUD-heavy business apps, microservices, monoliths.
- **Where**: Everything server-side. `TravelPlatformApplication` is the entry point.
- **How**: Inversion of Control / Dependency Injection builds beans; starters pull in sensible defaults; `application.yml` externalises config with `${ENV:default}` placeholders (12-factor).
- **Pros**: Productivity, huge ecosystem, battle-tested, great testing support.
- **Cons**: Startup time, "magic" can hide behaviour, memory footprint.
- **Why a modular monolith (not microservices)?** One team, one deployable, transactional consistency across booking + payment + dispatch. Split points exist (outbox workers, dispatch worker) if needed.
- **Keywords**: IoC, DI, auto-configuration, starters, embedded Tomcat, profiles, 12-factor config, actuator.

### 3.3 Spring Data JPA + Hibernate 6

- **What**: ORM mapping Java entities to tables; repositories generate queries.
- **Why**: Removes boilerplate SQL, gives transactions, dirty checking, optimistic locking.
- **Where**: 50 repositories, ~50 entities (`TravelBooking`, `Driver`, `BusTicket`, `Payment` ...).
- **How configured here** (see `application.yml`):
  - `ddl-auto: validate` — Flyway owns the schema; the app refuses to start if entities and DB disagree.
  - `open-in-view: false` — no lazy loading in the web layer, avoids hidden N+1 queries.
  - JDBC batching `batch_size: 25`, `order_inserts/updates`, `default_batch_fetch_size: 16` — fewer round-trips, softens N+1.
  - `@Version` on `TravelBooking`, `Payment`, `BusTicket`, `PackageBooking`, `Owner` — **optimistic locking**: two simultaneous updates → second fails with `OptimisticLockException` instead of silently overwriting.
- **Pros**: Productivity, portability, caching, locking support.
- **Cons**: N+1 queries, leaky abstraction, hard-to-see SQL, over-fetching. Mitigated with batch fetch, projections, native queries for hot paths (`SKIP LOCKED`).
- **Keywords**: ORM, entity lifecycle, dirty checking, N+1, lazy vs eager, `@Transactional`, optimistic vs pessimistic locking, first-level cache.

### 3.4 PostgreSQL 15

- **What**: Open-source relational DB with advanced features.
- **Why chosen**: ACID, **exclusion constraints**, **row-level security**, `SKIP LOCKED`, `NUMERIC` for money, partial indexes, `btree_gist`.
- **Where**: System of record for everything. Redis is only a working copy.
- **Special features used**
  | Feature | Migration | Purpose |
  |---|---|---|
  | `EXCLUDE USING gist (driver_id WITH =, daterange WITH &&)` | V5, V13 | A driver cannot have two overlapping active bookings — enforced by the DB, atomically. |
  | Same idea for cars | V27 | A car cannot be on two overlapping trips. |
  | Row-level security (`nj_owner_scope` role, `nj.owner_id` setting) | V28 | Each owner sees only their rows, even if a query forgets a filter. |
  | `NUMERIC` money | V8 | No floating-point rounding errors on payments. |
  | Idempotency table | V7 | Store request key → response. |
  | Outbox table | V18 | Reliable async jobs. |
  | Hot-path & partial indexes | V6, V19, V29 | Speed for driver-active, notification bell lists. |
- **Pros**: Correctness guarantees close to the data, rich SQL, reliable.
- **Cons**: Vertical scaling first; sharding is manual; single primary write node.
- **Keywords**: ACID, isolation levels, MVCC, exclusion constraint, GiST, RLS, `SKIP LOCKED`, `statement_timeout`, `lock_timeout`, partial index.

### 3.5 Flyway (database migrations)

- **What**: Version-controlled SQL migrations (`V1__baseline_schema.sql` ... `V40__razorpay_payment_links.sql`).
- **Why**: Reproducible schema across dev/CI/prod; no silent drift (the old `ddl-auto: update` was removed).
- **How**: Runs at startup; `validate-on-migrate: true` fails fast if an applied migration was edited; `baseline-on-migrate` adopts an existing DB; `init-sqls` lifts statement timeouts only during migration.
- **Rule**: never edit an applied migration — add a new `V<n>`.
- **Pros**: Auditable, repeatable, CI-friendly. **Cons**: Rollbacks are manual (write a forward fix).
- **Keywords**: schema versioning, baseline, checksum validation, forward-only migrations.

### 3.6 HikariCP (connection pool)

- **What**: Fastest JDBC pool, Spring Boot default.
- **Config here**: max 20, min idle 5, **`connection-timeout: 3000`** (fail fast with 503 instead of hanging Tomcat threads), `leak-detection-threshold: 60000`, per-connection `statement_timeout=15s`, `lock_timeout=5s`.
- **Why those numbers**: when the pool is exhausted, a 20 s wait piles up every Tomcat thread and the app looks hung; failing fast **sheds load** and appears in metrics.
- **Keywords**: connection pool sizing, backpressure, load shedding, fail-fast, leak detection.

### 3.7 Redis 7 (Lettuce client, `spring-data-redis`)

Redis plays **five different roles** here — great interview material:

| Role | How |
|---|---|
| **Cache** (Spring Cache, JSON values, prefix `travelplatform::`) | `@Cacheable` / `@CacheEvict`, per-cache TTLs in `CacheConfig` (pricing 12 h, packages 30 m, revenue 3–30 m, place search 24 h). Cache-aside. |
| **Geo index** | Per-city sets `geo:city:{id}` using `GEOADD` / `GEOSEARCH` → "nearest 30 drivers within 3 km". |
| **Working state for dispatch** | Driver cards `driver:{id}` (IDLE/OFFERED/BUSY), waiting-ride queue, declined drivers, offers by deadline. |
| **Distributed lock** | `SET lock:match:city:{id} NX PX 5000`, renewed each round, renew/release in a **Lua script** (compare-and-delete) so a server only releases its own lock. |
| **Rate-limit buckets** | `bucket4j-redis`, shared across replicas. |

- **Fallback**: `app.cache.type=caffeine` (or Redis down) → in-memory twins (`LocalDriverStateStore`, `LocalRideQueue`, `LocalCityLock`, `LocalBucketStore`). Correct for single instance; degraded (not broken) for many. A **circuit-breaker-like "mute for 60 s"** (`redisMutedUntil`) avoids hammering a dead Redis.
- **Pros**: Sub-millisecond, atomic ops, geo + TTL + Lua. **Cons**: Memory-bound, eventual consistency vs DB, needs persistence/HA planning.
- **Keywords**: cache-aside, TTL, eviction (LRU), GEO, `SET NX PX`, Redlock caveats, Lua atomicity, graceful degradation, hot key.

### 3.8 Caffeine (in-process cache)

- **Where**: Fallback cache, and `TokenVersionService` (per-account token version, 30 s TTL, max 100 k).
- **Why**: Avoid a DB hit on every authenticated request.
- **Trade-off**: other instances notice a bump after ≤ 30 s (explicit, accepted staleness).
- **Keywords**: W-TinyLFU, local vs distributed cache, TTL staleness.

### 3.9 Spring Security 6 + JWT (jjwt 0.12.3) + BCrypt

- **What**: Stateless authentication via signed tokens; role-based authorization.
- **Why**: Horizontal scaling without sticky sessions; mobile-friendly.
- **How**:
  1. Login (email+password, OTP, or Google ID token) → `JwtUtil.generateToken(userId, role, tokenVersion)` (HS256).
  2. `JwtAuthenticationFilter` parses the token, checks `TokenVersionService.isCurrent(...)`, sets `SecurityContext`.
  3. `SecurityConfig` URL rules: `/api/user/**`→`ROLE_USER`, `/api/driver/**`→`ROLE_DRIVER`, `/api/owner/**`→`ROLE_OWNER`, `/api/admin/**`→`ROLE_ADMIN`, `/api/auth/**` public; `/actuator/prometheus` needs a scrape token.
  4. CSRF disabled (no cookies/session; token in `Authorization` header).
  5. CORS from `app.cors.allowed-origins`.
- **Revocation (the clever part)**: JWTs are normally irrevocable. Here each account has `token_version`; the token carries it; password reset/logout **increments** it, so all older tokens (including a stolen one) die. `revoked_tokens` (V12) also exists.
- **BCrypt**: adaptive, salted hash for passwords.
- **Pros**: Stateless, scalable. **Cons**: Token size, revocation needs extra state (solved above), XSS risk if stored in `localStorage`.
- **Keywords**: stateless auth, HS256 vs RS256, claims, filter chain, RBAC, token versioning, BCrypt cost factor, CSRF, CORS.

### 3.10 OTP and Google OAuth

- **OTP**: 6-digit, 5-minute expiry, single-use, resend cooldown (`OTP_RESEND_COOLDOWN_SECONDS`), attempt counter (V9) against brute force. Delivered by email (Gmail SMTP) through the **outbox**.
- **Google Sign-In**: frontend uses `@react-oauth/google` to get an ID token; backend verifies it with `google-api-client` (`GoogleTokenVerifier`).
- **Keywords**: OTP brute-force protection, rate-limit per identity, OAuth2/OIDC ID token.

### 3.11 WebSocket / STOMP / SockJS + RabbitMQ relay

- **What**: Full-duplex real-time channel. STOMP is a messaging protocol on top; SockJS is a fallback for restrictive networks.
- **Where**: Endpoint `/ws/tracking`. Driver publishes GPS to `/app/location.update`; customers subscribe to `/topic/booking/{id}/location`. Ride **offers** are pushed to the driver the same way.
- **Auth**: `WebSocketAuthInterceptor` validates the JWT on STOMP `CONNECT` (and the token version).
- **Scaling**: default simple in-memory broker works for one instance. In production (`docker-compose.prod.yml`) `WEBSOCKET_BROKER=rabbitmq` uses RabbitMQ's STOMP plugin as an external broker relay so a driver on replica A reaches a passenger on replica B. (Alternative: a Redis relay, `LocationRelayConfig`.)
- **Fallback**: the driver app also **polls** `GET /api/driver/{id}/offer` every 20 s in case a push is lost.
- **Pros**: Low latency push. **Cons**: Stateful connections (sticky/ip_hash or broker), connection storms on deploy.
- **Keywords**: STOMP, pub/sub, broker relay, heartbeats, sticky sessions, push vs poll.

### 3.12 Transactional Outbox + AWS SQS

- **What**: Pattern to make "update DB **and** send a message/email" reliable without distributed transactions.
- **How here**: Business code inserts an `outbox_jobs` row **in the same DB transaction** as the change (`Outbox`, `OutboxStore`). `OutboxRelay` (`@Scheduled` every 2 s) claims due rows with `FOR UPDATE SKIP LOCKED` so any number of instances can run it. Transport is selectable: **in-process** (handlers like `EmailJobHandler`, `RefundJobHandler`) or **SQS** (`SqsOutboxTransport`, `SqsJobWorker`).
- **Failure model**: at-least-once delivery. In-process failures retry with exponential backoff (20 s, 40 s, 80 s … max 1 h) then become `DEAD` (logged at ERROR). With SQS, retries and the dead-letter queue are SQS's job. A batch has a deadline under the claim **lease**, so a hung SMTP connection cannot block refunds forever.
- **Consequence**: handlers must be **idempotent**.
- **Pros**: No lost emails/refunds; decouples slow external calls from user requests. **Cons**: Eventual, duplicates possible, a polling delay.
- **Keywords**: dual-write problem, outbox, at-least-once, idempotent consumer, DLQ, backoff, lease, `SKIP LOCKED`.

### 3.13 Idempotency keys

- **What**: Make a POST safe to repeat. Client sends `Idempotency-Key: <uuid>` per user action.
- **How** (`IdempotencyFilter`, `JdbcIdempotencyStore`): key scoped to account + method + path; first request runs and the 2xx response is stored; a repeat gets the stored response with `Idempotent-Replayed: true`; a repeat **while running** gets 409 + `Retry-After`; same key, different body → 422; failures free the key so users can fix and retry. Applied to: create booking, pay booking, package booking, **bus seat hold**.
- **Where on the frontend**: `utils/idempotency.js` generates the key per action.
- **Keywords**: Stripe-style idempotency, double-submit, exactly-once effect, request fingerprint (SHA-256 of body).

### 3.14 Razorpay (payments)

- **What**: Indian payment gateway (UPI, cards, netbanking).
- **Flow**: server creates an **order** with the amount fixed server-side → browser opens Razorpay Checkout → browser returns `payment_id + signature` → server verifies `HMAC_SHA256(key_secret, order_id|payment_id)` → payment marked paid. A **webhook** (`/api/payments/razorpay/webhook`) verifies `HMAC_SHA256(webhook_secret, rawBody)` over the **exact raw bytes**, so lost browser callbacks are still settled. Comparisons are **constant-time**. Payment links also exist (V40). Refunds go through the outbox (`RefundJobHandler`).
- **Money rules**: `NUMERIC` + `Money.paise()` (BigDecimal, `HALF_UP`), never `double`.
- **Trip advance**: 20 % paid online to hold a dated Trip, 30-minute hold, refundable until 24 h before (`TRIP_ADVANCE_*`).
- **Keywords**: order/payment/signature, webhook replay, HMAC, constant-time compare, reconciliation, idempotent webhook handling.

### 3.15 Telegram Bot

- **Where**: Driver/owner/rider notifications and the rider **Safe/Unsafe** check (no SMS). Owners can approve/reject/hold driver applications from a Telegram group. `TelegramClient`, `TelegramWebhookController`, `TelegramDispatchService`, `RiderTelegramLinkService`.
- **Why**: Free, instant, rich buttons; no SMS cost.
- **Cons**: User must link their Telegram; blocked chats handled by `TelegramChatBlockedEvent`.

### 3.16 Routing and geocoding: OSRM, Photon, (GraphHopper)

- **OSRM** (Open Source Routing Machine, MLD algorithm): road distance + duration for fares and ETAs; self-hosted in prod (`docs/guides/OSRM_SETUP.md`). Falls back to straight-line (Haversine) if it fails.
- **Photon (Komoot)**: place autocomplete, cached 24 h in Redis.
- **GraphHopper 8.0**: embedded routing dependency, disabled (config `application-routing.yml`).
- **Keywords**: Dijkstra, Contraction Hierarchies / Multi-Level Dijkstra (MLD), geocoding, graceful fallback.

### 3.17 Uber H3 (hexagonal geospatial index)

- **What**: Hierarchical hexagonal grid; each cell has a 64-bit id.
- **Where**: `ZoneGrid` at **resolution 8** (≈0.74 km² per cell). Each hexagon whose centre is inside an active zone maps to that zone; a pickup's zone = one cell computation + one map lookup, independent of zone count. Same cells key the **supply/demand heatmap** (`ZoneHeatmapService`).
- **Why hexagons**: every neighbour is equidistant (no corner-vs-edge ambiguity of squares); good for k-ring searches (`gridDisk`).
- **Fallback**: native library may fail to load → circle scan with Haversine.
- **Keywords**: geospatial indexing, geohash vs S2 vs H3, spatial partitioning, k-ring.

### 3.18 Resilience4j + Bucket4j

- **Resilience4j** (`ExternalHttpClients`): **circuit breaker** and **bulkhead** around external HTTP (OSRM, Photon, Razorpay, Telegram); metrics to Micrometer. `ServiceUnavailable` → HTTP 503.
- **Bucket4j** (token bucket): `RateLimitingFilter` limits by client IP (stricter on `/api/auth/**`). Buckets in Redis → limit is global across replicas. `ClientIpResolver` handles `X-Forwarded-For` behind Nginx.
- **Keywords**: circuit breaker states (closed/open/half-open), bulkhead isolation, token bucket vs leaky bucket vs sliding window, 429 + `Retry-After`.

### 3.19 AWS S3 + file storage

- `FileStorageService` / `StorageConfig`: `STORAGE_TYPE` = local disk, **db** (encrypted bytes in Postgres, `V22__stored_files`) or **S3**. Multi-replica deployments cannot share a local disk, so db/S3 is required.
- Images are shrunk in the browser (`shrinkImage.js`) and compressed server-side (~50 KB profile, ~150 KB trip photo, ~300 KB document).

### 3.20 Identity-document verification (Aadhaar / PAN)

- **Aadhaar Secure QR**: `AadhaarQrVerifier` / `AadhaarSecureQr` decode the QR (ZXing) and **verify UIDAI's digital signature** with the UIDAI certificate. `PDFBox` + JPEG2000 reads the e-Aadhaar PDF; `metadata-extractor` reads image EXIF for checks. `NameMatch` fuzzy-matches names.
- **Privacy**: ID numbers stored encrypted (AES-GCM) with a **keyed HMAC hash** (`IdNumberHash`, V37) so duplicates can be detected without decrypting.
- **Keywords**: digital signature verification, PKI, X.509, data minimisation, PII encryption.

### 3.21 Observability: Micrometer, Prometheus, Grafana, Actuator

- `/actuator/health` (liveness/readiness), `/actuator/prometheus` (guarded by a scrape token), request-id filter (`RequestIdFilter`) for log correlation. `monitoring/prometheus` and `monitoring/grafana` hold config and dashboards. Resilience4j and Hikari metrics included.
- **Golden signals**: latency, traffic, errors, saturation.

### 3.22 Frontend stack

| Tech | Why / where |
|---|---|
| **React 18** | Component UI, hooks (`useDriverDispatch`, `useLiveDriverLocation`, `usePayOnline`). |
| **Vite 5** | Fast dev server (HMR, proxies `/api` `/ws` `/uploads`), Rollup production build, code-splitting. |
| **React Router 6** | Role-based routes; **every page is `lazy()`-loaded** with `Suspense` → small first bundle. |
| **Context API** (`AuthContext`) | Holds auth state; no Redux needed for this size. |
| **Axios** (`utils/api.js`) | JWT interceptor, 30 s GET cache to dedupe calls. |
| **Tailwind CSS 4** | Utility-first styling via `@tailwindcss/vite`. |
| **Leaflet + react-leaflet** | Maps, live tracking, route display. |
| **@stomp/stompjs + sockjs-client** | Real-time. |
| **Three.js / react-three-fiber / drei, Framer Motion** | 3-D and motion on the landing page. |
| **jsPDF, xlsx, qrcode** | Ticket/report export, QR. |
| **Vitest** | Unit tests for utils (bus layouts, fares, idempotency ...). |
| **Playwright** | End-to-end browser tests (`playwright-tests/`). |

- **Pros**: Component reuse, rich ecosystem, fast builds. **Cons**: SPA SEO limits (landing page needs care), bundle weight from 3-D libs (mitigated by lazy loading), client-side token storage risks.
- **Keywords**: SPA, code splitting, lazy loading, memoisation, controlled components, hooks, virtual DOM reconciliation.

### 3.23 Docker, Nginx, Compose, CI/CD

- **Docker multi-container**: `postgres`, `redis`, `backend`, `frontend(nginx)`; prod overlay adds `rabbitmq`, `osrm`, `BACKEND_REPLICAS`. Named volumes, healthchecks, `depends_on: condition: service_healthy`.
- **Nginx**: serves static build, proxies `/api` and `/ws` (upgrade headers), **`ip_hash`** upstream for WebSocket affinity, security headers (`security-headers.conf`).
- **CI**: GitHub Actions (build + tests; nightly full-stack E2E with real Postgres + Redis, OTPs read from DB via `OTP_TEST_MODE`). `scripts/auto-deploy.sh`, `deploy.sh` for the EC2 host.
- **Load test**: `loadtest/k6`.
- **Graceful shutdown**: `timeout-per-shutdown-phase: 25s` (< Docker's 30 s SIGKILL).

---

## 4. Algorithms and DSA

### 4.1 Hungarian algorithm (Kuhn–Munkres) — optimal ride ↔ driver assignment

- **What**: Solves the **assignment problem**: given an n×m cost matrix, pick one cell per row/column so the total cost is minimal. Implemented with potentials and shortest augmenting paths, **O(n²·m)**.
- **Why**: "Each ride grabs its nearest driver" is greedy and leaves the next ride with a far-away driver. Batch optimisation lowers **total pickup time**.
- **Where**: `service/dispatch/AssignmentSolver.java`, called by `MatchingWorker` every 2 s per city.
- **How it fits** (per tick):
  1. Candidates per ride from Redis GEO (nearest 30 within the current radius), minus drivers who declined this ride.
  2. Keep drivers that are IDLE, active, City-mode, right vehicle/seats (one batched Redis read of "driver cards").
  3. ETA for the first 10 candidates (OSRM or Haversine at 20 km/h).
  4. **Cost = ETA − 2 × seconds waited + driver-quality penalties** (low accept rate, low rating) — so a ride that has waited longer is willing to take a farther driver (**anti-starvation**). ETA > 15 min is dropped.
  5. Solve; offer each ride to its matched driver.
- **Matching the most rides comes before cost**: a missing pair is priced far above any real total, so the minimum never leaves a ride unmatched that could have had a driver.
- **Complexity trick — rectangular matrix** with the smaller side as rows: a ride with 10 candidates does not blow up into a 10× bigger square.
- **Pros**: Globally optimal. **Cons**: Cubic-ish; heavy for thousands of rides → mitigated by the next two steps.
- **Keywords**: assignment problem, bipartite matching, min-cost perfect matching, potentials, augmenting path, Jonker–Volgenant, LAP.

### 4.2 Union-Find (Disjoint Set Union) — splitting the problem

- **What**: Data structure for grouping elements; `find` with path compression and `union`, near O(α(n)).
- **Where**: `AssignmentSolver` joins each ride and driver that share a candidate edge. Rides on opposite sides of a city never share a candidate → one huge problem **falls apart into many tiny independent ones** (most are a single ride).
- **Why**: Hungarian cost grows steeply with size; solving small components is far cheaper.
- **Keywords**: connected components, DSU, path compression, union by rank, divide and conquer.

### 4.3 Greedy fallback for surges

- Above `HUNGARIAN_MAX = 300` rides in one component: sort edges by cost (ties by ride then driver for **reproducibility**), take cheapest unused pair. **O(E log E)**, not optimal, but fast when speed matters more than the last few seconds.
- **Keywords**: greedy, approximation, trade-off optimality vs latency, graceful degradation.
- **Testing**: unit-tested against **brute force** for correctness (property-style tests).

### 4.4 Haversine distance

- **What**: Great-circle distance between two lat/lon points: `a = sin²(Δφ/2) + cos φ1 · cos φ2 · sin²(Δλ/2)`, `d = 2R·atan2(√a, √(1−a))`.
- **Where**: `ZoneGrid.haversineKm`, `HaversineEtaService`, local presence fallback. O(1).
- **Keywords**: spherical geometry, earth radius 6371 km, vs Euclidean, vs road distance (OSRM).

### 4.5 Geospatial indexing: Redis GEO (geohash + sorted set) and H3

- **Redis GEO**: lat/lon encoded into a 52-bit **geohash** score stored in a **sorted set (skip list)**; `GEOSEARCH` finds members within a radius in O(N+log M). One set per city keeps M small.
- **H3**: map point → cell (`latLngToCell`), cells in a radius (`gridDisk(k)`), cell ↔ zone lookup in a `HashMap<Long,Long>` → **O(1)** zone resolution. The map is built whole and **swapped in immutably** → lock-free readers.
- **Keywords**: spatial index, quadtree vs geohash vs H3, k-ring, hash map lookup, immutable snapshot.

### 4.6 Search-radius expansion (ring search)

- Rides widen the radius over time: **1 → 3 → 5 km after 0 / 20 / 40 s** (cities); towns use **3 → 8 → 15 → 25 km** with longer ETA allowance. After **120 s** with no driver → `NO_DRIVER` and the owner is notified. Offer expires after **15 s**; driver who declined is excluded for that ride.
- **Keywords**: expanding-ring search, timeouts, back-off, SLA.

### 4.7 Fare calculation

- **City ride**: `fare = max(minimumFare, base + perKm × km + perMinute × minutes)` per vehicle type (bike/auto/car) from road distance/time. **Return charge**: beyond 30 km the driver returns empty, so each extra km adds 50 % of the per-km rate. City rides ≤ 100 km, longer → Trip.
- **Trip**: per-km / per-hour pricing, owner-configurable, plus advance (20 %).
- **Bus**: `BusFares` segment fares between boarding/drop stops, GST and cancellation slabs (`BusCancellationPolicy`).
- Money always `BigDecimal`/`NUMERIC`, `HALF_UP` to paise.

### 4.8 Token bucket (rate limiting)

- Each key (IP) owns a bucket of capacity C refilled at rate R; a request consumes a token; empty → **429**. Allows bursts, bounds average rate. O(1) per request. Bucket4j stores buckets in Redis with atomic CAS so replicas share limits.
- Compare: fixed window (edge bursts), sliding window log (memory-heavy), leaky bucket (smooths, no bursts).

### 4.9 Exponential backoff

- Outbox retry: 20 s · 2ⁿ capped at 1 h, `DEAD` after `max-attempts`. Prevents thundering herd on a recovering SMTP/Razorpay.

### 4.10 Cryptographic algorithms

| Algorithm | Where | Why |
|---|---|---|
| **BCrypt** | passwords | slow, salted, adaptive |
| **HMAC-SHA256** | JWT (HS256), Razorpay signatures, keyed ID hash | integrity + authenticity |
| **AES-256-GCM** | `FieldEncryption` (payout UPI, ID numbers, stored files) | confidentiality + tamper detection; fresh 12-byte IV per value, 128-bit tag, `v1:` prefix for key rotation |
| **SHA-256** | idempotency request fingerprint | detect "same key, different body" |
| **RSA/X.509 signature verify** | Aadhaar Secure QR | prove UIDAI signed the data |
| **SecureRandom** | OTP, generated passwords | cryptographic randomness |

### 4.11 Concurrency primitives used (patterns, not just data structures)

| Primitive | Where |
|---|---|
| Exclusion constraint (GiST) | double booking of driver / car / bus seat |
| `@Version` optimistic lock | booking/payment state transitions |
| `SELECT ... FOR UPDATE SKIP LOCKED` | outbox claim |
| `trips.lockById` (pessimistic row lock) | serialise bus seat holds on one trip |
| Redis `SET NX PX` + Lua | one server owns a city's matching loop |
| **CAS** (compare-and-set) | driver `IDLE → OFFERED` before offering |
| `ConcurrentHashMap`, `AtomicLong` | local fallbacks, throttles |
| Fixed thread pool + `invokeAll` with deadline | outbox workers |

### 4.12 Other DSA you can legitimately point to

| Structure | Use |
|---|---|
| **HashMap / LinkedHashMap** | dedup edges (keep cheaper), id→index maps |
| **Priority/sorted order (sort + comparator)** | greedy edges, "oldest ride first" queue |
| **Sorted set (skip list) in Redis** | geo index, offers by deadline |
| **Queue (FIFO)** | `RideQueue` waiting rides |
| **Graph** | road network (OSRM), bipartite graph rides↔drivers |
| **2-D arrays** | cost matrix `long[][]`, bus **seat layouts** (2+1, 2+2, lower/upper deck) |
| **State machine** | booking: `PENDING→CONFIRMED→STARTED→COMPLETED/CANCELLED`; ride: `SEARCHING→OFFERED→MATCHED / NO_DRIVER`; driver: `IDLE/OFFERED/BUSY`; bus ticket: `HELD→PAID→...` |
| **Interval overlap** | date ranges for trips; `daterange &&` |
| **Binary-search-like thinking** | not used; don't claim it |

**Honest note for interviews**: the project is *applied* DSA (matching, geo, concurrency, rate limiting) rather than LeetCode-style. Be ready to also code: two-sum, LRU cache, interval merge, min-cost assignment (greedy vs Hungarian), token bucket, union-find — all of which map to something in this system.

---

## 5. System-design topics

For each: **concept → how this project applies it → trade-off**.

### 5.1 Monolith vs microservices
Modular monolith with clear packages (`bus`, `dispatch`, `outbox`). Single transaction across booking+payment, one deploy, easy local run. Split candidates later: dispatch worker, notification/outbox worker, bus module. *Trade-off*: simpler ops vs independent scaling.

### 5.2 Stateless services & horizontal scaling
No server session; JWT. Any replica serves any request (`BACKEND_REPLICAS`). Shared state in Postgres/Redis/RabbitMQ. Uploads in DB/S3, not local disk.

### 5.3 Load balancing
Nginx upstream with **`ip_hash`** (WebSocket affinity). Could move to ALB with sticky cookies.

### 5.4 Caching strategy
Cache-aside with TTLs and `@CacheEvict` on writes, `transactionAware()` so eviction happens **after commit**; null values not cached; client-side 30 s GET cache. *Problems discussed*: stale data, stampede, hot keys, invalidation difficulty ("two hard things").

### 5.5 Database scaling
Today: single primary, tuned pool, indexes. Next: read replicas for revenue/package reads, partition large append tables (location points, notifications), archive. Sharding by city/owner is a possible later step.

### 5.6 Consistency models
- **Strong**: bookings, payments, seat allocation (Postgres constraints).
- **Eventual**: Redis driver cards (reconciled every minute from Postgres), caches, token version (≤30 s), outbox emails.
- **Rule**: **Postgres is the record, Redis is a working copy**; a stale copy "costs at most a round, never a double booking".

### 5.7 Concurrency & race conditions (the heart of this project)
See §4.11. Three layers of defence: application check → optimistic lock → **database constraint**. "No amount of checking in Java closes the read-then-write gap; a constraint does."

### 5.8 Idempotency & exactly-once effects
§3.13. Plus Razorpay webhook + browser callback both may settle the same payment → handler is idempotent.

### 5.9 Distributed lock & leader election per shard
One server runs each city's matching loop (`SET NX PX 5000`, renew every round, Lua-checked release). A server takes at most `ceil(activeCities / liveServers) + 1` cities (heartbeat within 10 s). Dead server's cities taken over within ~5 s. **Fencing note**: even if two servers briefly overlap, the CAS + DB constraints keep results correct.

### 5.10 Event-driven / async processing
Outbox → SQS/in-process; `@Async` executor (4–16 threads, queue 100); scheduled jobs (`BusJobs` expire holds each minute, `NotificationPurgeJob`, `OwnerReviewReminderJob`, `AdvanceHoldSweeper`).

### 5.11 Real-time system design
Location every ~5 s; server-side throttle drops reports < 5 s apart (writes saved at scale); TTL key means a silent phone drops out of searches; per-city sets keep queries small; push + poll fallback.

### 5.12 Multi-tenancy
Owners are tenants. Layers: (1) queries filter by owner, (2) `OwnerScopeFilter` binds the owner for `/api/owner/**`, (3) `OwnerScopedDataSource` switches the connection to a **non-superuser role** and sets `nj.owner_id`, (4) **RLS policies** (`nj_owner_visible`). Connection reset before returning to the pool. Platform owner `NJO-0001` also sees platform rows.

### 5.13 Resilience
Circuit breaker, bulkhead, timeouts everywhere (JDBC 15 s, lock 5 s, Redis 2 s, SMTP 5–10 s), fail-fast pool, fallbacks (Haversine ETA, Caffeine, in-memory stores), graceful shutdown, health probes. **Principle**: reads degrade to stale/empty; writes fail loudly.

### 5.14 Observability
Metrics (Prometheus), health, request IDs in logs, Resilience4j/Hikari metrics, dashboards. Gaps: centralised logs, tracing (OpenTelemetry) — say so honestly.

### 5.15 Security architecture
§8. Defence in depth: edge (Nginx headers, rate limit) → app (JWT, RBAC) → data (RLS, encryption).

### 5.16 API design
REST under `/api`, DTO validation (`jakarta.validation`), consistent error envelope (`GlobalExceptionHandler`), proper status codes (400/401/403/404/409/422/429/503), idempotency header, pagination (`Pagination.jsx`), versioned health (`/api/v1/health`).

### 5.17 Capacity estimation (practise this)
Example: 5 000 online drivers × 1 report / 5 s = **1 000 writes/s** to Redis GEO — trivial for Redis, would be heavy for Postgres → that is why live location lives in Redis. Matching: 2 000 rides/round cap (`max-rides-per-round`), per-city union-find components keep each solve small.

### 5.18 CAP / PACELC
Postgres primary favours **C** (CP-like) for bookings. Redis cache path favours **A** with staleness. WebSocket pushes are best-effort with polling fallback.

### 5.19 Data privacy & compliance
PII encryption, keyed hashing for duplicate detection, **account closure** (wipe PII, keep history, blocked while trips/money open — `AccountClosureService`), Aadhaar handling minimised.

### 5.20 Design-for-failure drills
Redis down → in-memory; OSRM down → Haversine; SMTP slow → outbox; payment callback lost → webhook; server crash → lock expiry + queue rebuild from Postgres.

---

## 6. Complete workflows

### 6.1 Onboarding
- **Customer**: sign up (email+OTP or Google) → JWT → dashboard.
- **Owner**: self-signup (`OwnerSignupService`, `OwnerApplicationChecks`) → admin reviews/approves (`OwnerStatus`) → first login forces password change (`OWNER_SETUP` role) → adds cars/drivers/buses, bank/UPI (edits need password + email alert).
- **Driver** (two ways): owner creates (credentials emailed) **or** self-signup with documents → email confirm → automatic checks (`DriverApplicationChecks`, Aadhaar/PAN/licence via `IdentityDocumentChecker`) → **auto-approve** (`DriverAutoApprovalService`) unless owner presses Reject/Hold in Telegram; unverified signups purged after 48 h.

### 6.2 City ride ("Ride Now") — the flagship flow
```
User picks from/to → fare preview (OSRM distance, CityFareService; ≤100 km)
 → POST /api/user/{id}/bookings (Idempotency-Key)  [booking status SEARCHING]
 → committed → RideQueue.enqueue (after commit, AfterCommitDispatcher)
MatchingWorker.tick every 2 s, per city this server holds the lock for:
  1 expire offers past 15 s → ride back to waiting, driver IDLE, marked declined
  2 rides waiting > 2 min → NO_DRIVER, owner notified
  3 per ride: radius by wait time → nearest 30 (Redis GEO) → minus declined
       → batched driver-card read → ETA (OSRM) → cost
  4 AssignmentSolver (union-find → Hungarian ≤300 / greedy above)
  5 per pair: CAS driver IDLE→OFFERED → booking OFFERED (short tx)
       → markOffered → STOMP push OFFER to driver (+20 s polling fallback)
Driver Accept → DispatchService.markMatched (ride leaves queue, driver BUSY)
Driver Decline/timeout → DispatchService.release (record rejection, re-queue)
Customer cancel → remove from queue, withdraw held offer
Trip: fixed City-ride PIN at pickup → start → live GPS → end ride
Payment: Razorpay order/UPI or cash (driver confirms) → ledger entries, commission
Review + rider safety check (Telegram Safe/Unsafe)
```
Notifications: only the passenger, the driver and the driver's owner; platform owner NJO-0001 only when there is no driver.

### 6.3 Trip (dated outstation) and Package booking
Create booking → driver assigned (`findFirstFreeTripDriver`; exclusion constraint violation `23P01` → try next free driver; none → PENDING for owner to assign) → 20 % advance via Razorpay to confirm (30-min hold, `AdvanceHoldSweeper` releases) → start (not before trip date) with driver selfie → live tracking → complete → remaining payment → review. Packages: browse cached catalogue (`TravelPackageService`) → `PackageBookingService`.

### 6.4 Bus ticket (redBus-style)
```
Search (from/to/date) → BusSearchService (public, cached) → seat map (sold / female-only / available)
Hold: POST /api/bus/holds (Idempotency-Key)
   one transaction, trip row locked (lockById) → checks (limits, gender rule, price)
   → seats inserted HELD for hold-minutes + PENDING ticket
   → DB exclusion constraint = last line of defence
   (max 3 active unpaid holds per user)
Pay: Razorpay order → verify signature/webhook → seats CONFIRMED, ticket issued (PDF/QR)
BusJobs every minute: expire stale holds, settle captured-but-unsettled payments
Cancel: BusCancellationPolicy slabs → BusRefund via outbox → payout adjusted
Owner payout: BusPayoutService; Admin approves buses and payouts
Edge case handled: payment arrives after hold expired → if seats still free, confirm; else refund
```

### 6.5 Driver money
Cash trip → driver collects, platform commission becomes a **driver due** (`DriverDuesService`, `DriverLedgerService`); UPI/Razorpay trip → platform holds, owner/driver ledger credited (`OwnerLedgerService`); payouts and dues payments tracked (`V21`, `V24`). City-ride money goes to the owner of the car.

### 6.6 Owner fleet & City cars
Per-car mode City / Travel / Off, fixed driver pairing (V35), service areas (V32), zones from drivers' State→District→Town (V38), expenses and revenue reports (`ExpenseService`, `OwnerRevenue`).

### 6.7 Account closure
Delete = **close account**: wipe PII, keep history, blocked while trips/money open (V39).

---

## 7. Database design

Main tables by module (see Flyway files):

| Area | Tables (entities) |
|---|---|
| Identity | `users`, `drivers`, `owners`, `admins`, `otps`, `revoked_tokens`, `emergency_contacts`, verification checks, Aadhaar QR |
| Rides/Trips | `travel_bookings`, `payments`, `reviews`, `trip_driver_photos`, `booking_driver_rejections`, `cities` (zones), `city_fares`, `pricing_config`, `owner_trip_rates` |
| Packages | `travel_packages`, `package_bookings` |
| Fleet | `vehicles`, `vehicle_expenses`, `car_categories` |
| Bus | `buses`, `bus_seats`, `bus_routes`, `bus_route_stops/points/fares`, `bus_trips`, `bus_seat_allocations`, `bus_tickets`, `bus_ticket_passengers`, `bus_payments`, `bus_refunds`, `bus_owner_payouts`, `bus_reviews`, documents/photos |
| Money | `driver_ledger_entries`, `owner_ledger_entries`, `driver_dues_payments` |
| Platform | `notifications`, `outbox_jobs`, `idempotency_keys`, `ride_location_points`, `ride_safety_sessions/checks` |

Design choices to mention: UUID ids for customer-facing records, `BIGSERIAL` for internal; `NUMERIC` money; status enums + state machine; soft rules in constraints; indexes for hot paths (V6, V19, V29); partial/exclusion constraints; PII encrypted.

---

## 8. Security model

| Threat | Mitigation in this project |
|---|---|
| Credential stuffing / brute force | BCrypt, Bucket4j limit (stricter on `/api/auth`), OTP attempt counter, resend cooldown |
| Stolen JWT | Short-ish TTL + `token_version` bump on password reset/logout |
| Privilege escalation (user→owner) | URL RBAC + `@EnableMethodSecurity` + per-resource checks (`BookingAccessGuard`, `OwnerScope`) |
| IDOR (reading someone else's `/api/user/{id}`) | access guards such as `BookingAccessGuard`; owner data backstopped by **RLS** (verify the per-endpoint checks before claiming more) |
| Cross-tenant data leak | Postgres row-level security as a backstop |
| SQL injection | JPA parameter binding |
| XSS | React escaping, no raw HTML; security headers in Nginx |
| CSRF | stateless header token, no cookie session (CSRF disabled deliberately) |
| Forged payment | server-fixed order amount, HMAC verification, constant-time compare, webhook raw-body HMAC |
| Double charge / double booking | idempotency keys, optimistic locks, exclusion constraints |
| PII leak | AES-256-GCM, keyed hashes, key never defaulted, encrypted stored files |
| Upload abuse | size limits, server-side recompression, private image serving (`PrivateImage.jsx`) |
| Metrics exposure | `/actuator/prometheus` needs scrape token; other actuator endpoints restricted |
| Secrets | env vars / `.env` (spring-dotenv), not in code |

---

## 9. Deployment, DevOps, observability, testing

**Deployment decisions** (from project notes): site and API both on `nammajourneys.site` (API under `/api`); first AWS deploy = everything on **one EC2** (Postgres in a container), SQS outbox + S3 for files. `scripts/deploy.sh`, `auto-deploy.sh`, `server-setup.sh`, `setup-swap.sh` automate it. A `render.yaml` exists for Render.

| Compose file | Purpose |
|---|---|
| `docker-compose.yml` | postgres, redis, backend, frontend (single host) |
| `docker-compose.prod.yml` | overlay: N backend replicas, RabbitMQ STOMP, self-hosted OSRM, Nginx `ip_hash` |
| `docker-compose.deploy.yml` | server deployment variant |

**Testing pyramid**
- **Backend**: JUnit 5 + Spring Boot Test + Spring Security Test; ~160 test classes; pure-logic classes (`AssignmentSolver`, `CityFareService`, `ZoneGrid`, `RazorpaySignatures`, bus rules) are unit-tested without I/O; a Postgres test dependency for DB-constraint tests.
- **Frontend**: Vitest for utilities.
- **E2E**: Playwright suite; nightly GitHub Actions job boots real backend + Vite + Postgres + Redis.
- **Load**: k6 scripts + token minting (`loadtest/`).
- **Why E2E is not on every PR**: minutes long and a flaky network call would block unrelated PRs → nightly + manual, release-blocking.

**Observability stack**: Actuator → Micrometer → Prometheus → Grafana; request-id in logs; Hikari + Resilience4j + cache hit/miss metrics. Metrics to watch: `http_server_requests_seconds`, `hikaricp_connections_active`, `cache_gets_total`, `jvm_memory_used_bytes`.

---

## 10. Explaining the project in an interview

### 10.1 The 30-second pitch
> "Namma Journey is a full-stack ride and travel platform I built with Spring Boot, PostgreSQL, Redis and React. It supports instant city rides, dated outstation trips, packages and redBus-style bus ticketing for multiple fleet owners. The interesting engineering is in the dispatch engine — it batches waiting rides and free drivers every two seconds and uses the Hungarian algorithm to minimise total pickup time — and in correctness: database exclusion constraints, idempotency keys, a transactional outbox and Razorpay signature verification so we never double-book or lose a payment."

### 10.2 The 3-minute explanation (structure: Problem → Users → Architecture → Hard parts → Result)
1. **Problem**: Indian travellers need one place for city cabs, outstation cars, packages and buses; fleet owners need tools; drivers need offers.
2. **Users**: customer, driver, owner, admin.
3. **Architecture**: React SPA → Nginx → stateless Spring Boot replicas → Postgres (truth) + Redis (cache, geo, locks, queue) + RabbitMQ (WebSocket fan-out) + SQS/S3, Razorpay, Telegram, OSRM.
4. **Hard parts** (pick 3):
   - Matching (batch Hungarian + union-find + greedy fallback, anti-starvation, expanding radius).
   - Concurrency (exclusion constraints, CAS, per-city lock, optimistic lock).
   - Reliability (outbox, idempotency, webhook + callback, fallbacks).
   - Security (token versioning, RLS multi-tenancy, field encryption).
5. **Result/learning**: Postgres as the record, Redis as a working copy; every fast path has a safe fallback.

### 10.3 Structure for "tell me about a challenge"
Use **STAR**. Example — *double-booked drivers*:
- **S**: Two simultaneous bookings read "driver 1 is free" and both took driver 1.
- **T**: Make double-booking impossible.
- **A**: Realised the check-then-write gap can't be closed in Java; added a Postgres **exclusion constraint** (`btree_gist`) on driver + date range (V5/V13); catch SQLSTATE `23P01` and try the next free driver; cleaned existing clashes in the migration so the constraint could be added.
- **R**: Correct under concurrency regardless of code path (new booking, reassignment, owner assign, date edits).

### 10.4 Role-wise answer: "What was your contribution?"
Say what you personally built/owned (full-stack: REST APIs, dispatch, payments, bus module, owner dashboard, deployment). Be precise and be ready to open any file and explain it.

### 10.5 Questions to expect right after the pitch
"Why Postgres + Redis both?", "What if Redis dies?", "How do you avoid double payment?", "Why Hungarian instead of nearest driver?", "How did you scale WebSockets?", "How is JWT revoked?", "How do you test it?" — all answered in §12.

---

## 11. Keywords cheat-sheet

**Backend**: IoC/DI, auto-configuration, layered architecture, DTO, `@Transactional` (propagation, isolation, rollback rules), N+1, optimistic/pessimistic lock, `@Version`, filter chain, `OncePerRequestFilter`, `@Scheduled`, `@Async`, graceful shutdown, 12-factor.

**Data**: ACID, MVCC, isolation levels, exclusion constraint, GiST, RLS, `SKIP LOCKED`, partial index, covering index, `NUMERIC`, Flyway, connection pool, statement/lock timeout.

**Caching/Redis**: cache-aside, write-through, TTL, eviction, stampede, hot key, GEO/geohash, `SET NX PX`, Lua script, pub/sub, persistence (AOF/RDB).

**Distributed systems**: idempotency, exactly-once effect, at-least-once, outbox, dual-write, saga, DLQ, backoff + jitter, circuit breaker, bulkhead, leader election, fencing, CAP/PACELC, eventual consistency, sticky session, broker relay.

**Algorithms**: Hungarian / assignment problem, bipartite matching, union-find, greedy, Haversine, H3, ring search, token bucket, state machine, interval overlap.

**Security**: JWT, HS256, token versioning, BCrypt, RBAC, IDOR, CSRF, CORS, XSS, RLS, AES-GCM, HMAC, constant-time compare, PII, key rotation, webhook signature.

**Frontend**: SPA, code splitting, lazy loading, hooks, context, memoisation, HMR, bundle size, accessibility, error boundaries.

**DevOps**: Docker multi-stage, Compose, healthcheck, Nginx reverse proxy, `ip_hash`, CI/CD, blue-green/rolling, Prometheus, Grafana, k6, Playwright, swap/EC2.

---

## 12. Scenario-based questions and answers

### A. Dispatch and algorithms

**Q1. Why not assign each ride to its nearest driver?**
Greedy per-ride choice can starve the next ride: ride A takes the driver that was also the only close option for ride B. Batching every 2 s and minimising **total** cost (Hungarian) gives lower total pickup time. 2 s is short enough that riders don't notice, long enough to batch.

**Q2. Hungarian is O(n³). What if 5 000 rides arrive?**
Rides are grouped with union-find by shared candidate drivers; geographically separate rides never share candidates, so components are small. A component above 300 rides uses greedy (O(E log E)). Also a cap of 2 000 rides per round and per-ride candidate limits (nearest 30, first 10 scored).

**Q3. A rider has waited 90 s and the nearest driver is 12 min away. What happens?**
Cost = ETA − 2 × seconds waited, so waiting reduces cost and the ride becomes willing to take farther drivers (anti-starvation); radius has widened 1→3→5 km; ETA > 15 min is dropped; at 120 s the ride becomes `NO_DRIVER` and the owner is notified.

**Q4. Two servers run the matching loop. Could the same driver get two offers?**
Each city is run by one server at a time (Redis `SET NX PX` lock, renewed per round). If a lock lapses and two overlap briefly, correctness still holds: driver `IDLE→OFFERED` is a **compare-and-set**, the booking has `@Version`, and Postgres exclusion constraints reject overlaps. A stale Redis copy costs a round, never a double booking.

**Q5. What if a driver never answers?**
Offer deadline 15 s; `expire` step puts the ride back in the queue, driver to IDLE and marks them declined for that ride; acceptance-rate quality penalty lowers their future priority.

**Q6. Why H3 and Redis GEO both?**
Redis GEO answers "who is within r km of this point?" (dynamic points: drivers). H3 maps a point to a **zone** in O(1) (static polygons) and gives a stable grid for the heatmap. Different questions.

**Q7. How is ETA computed and what if OSRM is down?**
`EtaService` has OSRM (road) and Haversine at 20 km/h implementations. On OSRM failure the circuit breaker opens and we fall back to straight-line so dispatch keeps working, slightly less accurate.

### B. Concurrency and consistency

**Q8. Two users book the last bus seat at the same moment.**
Hold runs in one transaction with the trip row locked (`lockById`), so holds on a trip serialise; checks see earlier holds; seat allocation insert is protected by a DB exclusion constraint. The loser gets 409. Holds expire after N minutes and a minute-job releases them.

**Q9. User pays after the hold expired.**
If seats are still free they are confirmed (logged); if taken, the payment is refunded through the outbox. Never keep money without a ticket.

**Q10. Browser closes before the payment callback.**
Razorpay's **webhook** (HMAC over the raw body) settles it. Both callback and webhook paths are idempotent so whichever arrives first wins and the second is a no-op.

**Q11. User double-taps "Pay" / bad network retries.**
Client sends an `Idempotency-Key`; server stores the first 2xx response and replays it; concurrent duplicate gets 409 + `Retry-After`.

**Q12. Optimistic vs pessimistic locking — which where?**
Optimistic (`@Version`) for low-contention status updates on bookings/payments (retry on conflict). Pessimistic (`SELECT FOR UPDATE`, `SKIP LOCKED`) for hot, short critical sections (bus trip seat holds, outbox claim). Constraints for invariants that must **never** break.

**Q13. Explain your transaction boundaries when matching.**
Each matched pair is a short transaction (driver CAS + booking OFFERED). Redis writes and pushes happen **after commit** (`AfterCommitDispatcher`, `DriverStateUpdates`) so a rollback never leaves Redis claiming something that did not happen.

### C. Reliability and scale

**Q14. Redis goes down during peak.**
Cache reads fall through to the DB; Redis calls are muted for 60 s after failure to avoid hammering; presence, ride queue, driver cards, locks and rate limits switch to in-memory twins. Single instance stays correct; with many replicas it degrades (each sees only its drivers) but nothing corrupts, because Postgres remains the record.

**Q15. Postgres connection pool exhausted.**
`connection-timeout` is 3 s so requests fail fast with 503 rather than stacking threads; `statement_timeout` 15 s and `lock_timeout` 5 s stop runaway queries pinning connections; leak detection at 60 s; metrics alert on `hikaricp_connections_active`. Fix: find slow query / add index / raise pool carefully (Postgres has its own connection limit) / read replica.

**Q16. Email provider hangs.**
Emails are outbox jobs, not inline. SMTP has 5–10 s timeouts; workers run a batch in parallel with a deadline; retries use backoff; after max attempts a job is `DEAD` and logged. Refund jobs are not blocked behind emails.

**Q17. How do you scale from 1 to 10 servers?**
Already stateless. Steps: run replicas, shared Redis for cache/rate limit/locks, RabbitMQ for WebSocket fan-out, S3/DB for uploads, SQS for outbox, managed Postgres + read replicas. Cities are distributed across servers by the lock scheme (`ceil(cities/servers)+1`).

**Q18. How do WebSockets work across replicas?**
Simple broker is per-instance, so prod uses RabbitMQ STOMP broker relay (or Redis relay): a message published on replica A is routed via the broker to subscribers on replica B. Nginx `ip_hash` keeps a client on one replica. Driver app also polls as fallback.

**Q19. A deploy happens during active rides.**
25 s graceful shutdown drains requests; city locks expire in ≤5 s and another server rebuilds the queue from Postgres (SEARCHING/OFFERED bookings) so no ride is stranded; WebSocket clients reconnect (SockJS/STOMP reconnect).

**Q20. Database migration with a big table.**
Flyway runs with timeouts lifted (`init-sqls`); use additive, backward-compatible migrations (add nullable column → backfill → enforce); never edit applied migrations; for the exclusion constraint V5 the migration first **resolved existing conflicts** deterministically (STARTED > CONFIRMED > PENDING, earliest booker wins).

### D. Security

**Q21. How can you log a user out if JWT is stateless?**
`token_version` per account in the DB, embedded in the JWT. Password reset/logout increments it; the filter rejects tokens with an older version (cached 30 s per instance). That's the trade-off: a stolen token can live up to 30 s on other instances.

**Q22. Prevent one owner from reading another owner's data even if a developer forgets a WHERE clause?**
Postgres RLS: the request's connection is switched to the non-bypass role `nj_owner_scope` with `nj.owner_id` set, policies call `nj_owner_visible(owner_id)`; connection state is reset before returning to the pool. Public cached endpoints are intentionally **not** run under an owner scope.

**Q23. Why is CSRF disabled?**
CSRF exploits automatically attached credentials (cookies). We use an `Authorization: Bearer` header set by JS, so browsers don't attach it cross-site. (Trade-off: XSS could steal localStorage tokens; mitigated by React escaping + headers. Could move to httpOnly cookie + CSRF token.)

**Q24. How do you verify a Razorpay payment is real?**
Amount fixed server-side when creating the order; verify `HMAC_SHA256(secret, order_id|payment_id)` equals the signature (constant-time compare); webhook verified over raw bytes. Never trust the client's "paid" flag.

**Q25. How do you store Aadhaar/PAN safely?**
Verify (QR signature), encrypt with AES-256-GCM (random IV, tag), store a keyed HMAC for duplicate checks, never log, encryption key from env with no default (refuses to save if missing), allow account closure that wipes PII.

**Q26. Brute-forcing the OTP?**
6 digits = 1M possibilities, so: 5-minute expiry, attempt counter, resend cooldown, per-IP rate limit, single use.

### E. Design/behavioural twists

**Q27. How would you add surge pricing?**
Use the H3 heatmap's demand/supply per cell (already computed), derive a multiplier with caps, show it in the fare preview, lock it into the booking at creation time (store the multiplier on the booking so later changes don't alter it).

**Q28. How would you add ratings that influence matching?**
Already partly there: `DriverQualityService` adds penalty seconds for low acceptance and rating below a pivot (4.5) once a driver has ≥ 5 offers. Tune weights, add cancellation rate.

**Q29. How would you split into microservices?**
Extract in this order: notification/outbox worker (already queue-driven), dispatch (Redis-centric), bus module (own tables), payments. Keep the monolith for identity/booking until needed. Needs: service-to-service auth, per-service DB, sagas for booking+payment, tracing.

**Q30. Handling 10× traffic on search (bus)?**
Cache search results briefly (key = from/to/date), index trip tables on route+date, read replica, CDN for static; hold/pay path stays on the primary.

**Q31. Zero-downtime deployment?**
Run ≥2 replicas, rolling restart behind Nginx with health checks, backward-compatible migrations (expand→migrate→contract), graceful shutdown.

**Q32. What breaks first at scale?**
(1) Postgres write contention on hot rows/pool, (2) single Redis instance/memory, (3) OSRM CPU for ETAs (mitigated by only scoring 10 candidates and falling back to Haversine), (4) WebSocket connection count. Mitigations: indexes, replicas, Redis cluster/city-based sharding, OSRM replicas, broker scaling.

**Q33. Why not Kafka?**
Volume doesn't need it. SQS + outbox gives managed at-least-once with DLQ and zero ops. Kafka would make sense for event streaming/analytics or replay.

**Q34. Why not MongoDB?**
Bookings, payments, seats, ledgers need relational integrity and constraints; ACID transactions and exclusion constraints are central.

**Q35. Why a separate in-memory twin for every Redis store?**
Single-box deployments (first EC2 deploy) and local development shouldn't require Redis, and Redis outages shouldn't take the app down. Cost: two implementations kept in sync by interface and tests.

### F. Frontend questions

**Q36. How do you keep the initial bundle small?** Route-level `React.lazy` + `Suspense`, Vite manual chunks, images optimised (`optimize:destinations` script), heavy 3-D libs loaded only on landing.

**Q37. How do you handle auth on the client?** `AuthContext` + axios interceptor adds the JWT; role-guarded routes redirect to the right login with `returnTo` so users land back where they were.

**Q38. How does live tracking render?** `useLiveDriverLocation` subscribes via STOMP; `LiveTrackingMap` (Leaflet) moves the marker; driver side `useDriverLocationSender` publishes every ~5 s.

**Q39. How do you avoid duplicate API calls?** 30 s GET cache in `api.js` and idempotency keys for writes; tests in `api.test.js`, `apiCache.test.js`.

**Q40. State management choice?** Context for auth/session; local component state and custom hooks for the rest. Redux would add ceremony without need at this size.

### G. Quick "explain it" one-liners
- **Outbox**: "write the message in the same transaction as the data; a relay delivers later."
- **Idempotency**: "same key, same answer, side effect once."
- **Exclusion constraint**: "a unique constraint for ranges."
- **RLS**: "the database adds `WHERE owner = me` to every query for me."
- **Token versioning**: "a counter that kills all older JWTs."
- **Hungarian**: "cheapest one-to-one pairing of rides and drivers."
- **H3**: "the world as hexagons with ids."

---

## 13. Weaknesses and improvements

Be honest in interviews; it signals seniority.

| Gap | Improvement |
|---|---|
| Outdated docs (`HLD.md`, `ARCHITECTURE.md` describe an earlier, smaller system) | Regenerate from code; keep ADRs |
| JWT in client storage (XSS risk) | httpOnly, SameSite cookies + CSRF token; shorter access token + refresh token |
| HS256 shared secret | RS256/EdDSA with key rotation (`kid`) |
| Role checks mostly URL-based | More method-level `@PreAuthorize` and ownership checks |
| No centralised logs/tracing | Loki/ELK + OpenTelemetry |
| Single EC2, Postgres in a container | Managed RDS, backups, Multi-AZ, replicas |
| Redis single node | ElastiCache with replicas, or cluster; shard geo sets by city |
| Rate limit by IP only | Add per-account limits, WAF |
| Manual rollback of migrations | Expand/contract discipline, tested restores |
| Dispatch tuning by constants | Replay real data offline to tune weights; A/B test |
| Cache invalidation by name | Event-based invalidation, versioned keys |
| 3-D landing assets weight | Lazy-load / reduced-motion fallback |

---

## Appendix: key files to open in an interview

| Topic | File |
|---|---|
| Matching algorithm | `src/main/java/com/travelplatform/service/dispatch/AssignmentSolver.java`, `MatchingWorker.java` |
| Geo index | `service/DriverPresenceService.java`, `service/dispatch/ZoneGrid.java` |
| Fares | `service/CityFareService.java`, `service/bus/BusFares.java` |
| Bus holds | `service/bus/BusBookingService.java` |
| Idempotency | `idempotency/IdempotencyFilter.java` |
| Outbox | `outbox/OutboxRelay.java`, `OutboxStore.java`, `SqsOutboxTransport.java` |
| Security | `config/SecurityConfig.java`, `JwtAuthenticationFilter.java`, `security/TokenVersionService.java`, `FieldEncryption.java` |
| Multi-tenancy | `config/OwnerScopeFilter.java`, `V28__owner_row_level_security.sql` |
| Payments | `service/RazorpaySignatures.java`, `RazorpayPaymentService.java`, `controller/RazorpayWebhookController.java` |
| Double-booking constraint | `V5__prevent_driver_double_booking.sql`, `V13__ride_now_dispatch.sql` |
| Config | `src/main/resources/application.yml` |
| Deployment | `docker-compose.yml`, `docker-compose.prod.yml`, `frontend/nginx.conf` |
