# GOVLAB Application — Development Foundation (Sprint 0)

**GOVLAB — IT Governance, Risk & Service Management Platform**  
Referensi penelitian: `../research/GOVLAB_RESEARCH_FOUNDATION.md`  
Spesifikasi desain final: `../design/`  
Standar engineering: `../implementation/SPRINT_0_ENGINEERING_STANDARDS.md`

---

## Status Saat Ini

Repositori ini berada pada **Sprint 0 — Development Foundation** (`feature/sprint-0-development-foundation`):
- Fondasi Next.js App Router + TypeScript strict mode + Tailwind CSS (`unslop` tokens) + Lucide Icons.
- Validasi environment berbasis Zod (`src/lib/config/env.ts`).
- Fondasi koneksi PostgreSQL & Prisma Client singleton (`prisma/schema.prisma`, `src/lib/database/prisma.ts`) — **belum ada migrasi atau seed data bisnis**.
- Endpoint kesehatan `GET /api/health` (liveness & readiness jujur terhadap status database).
- Fondasi *structured logging* (`pino` dengan *secret redaction*) dan *safe error envelope* dengan `correlationId`.
- Fondasi pengujian Vitest (unit test) dan Playwright (smoke test) serta workflow CI GitHub Actions.

---

## Prasyarat & Setup Lokal

1. **Runtime & Package Manager:** Bun `1.4.4+` (konsisten satu *package manager*, lockfile `bun.lock`).
2. **Salin konfigurasi environment:**
   ```bash
   cp .env.example .env.local
   ```
3. **Instalasi dependency:**
   ```bash
   bun install
   ```
4. **Menjalankan PostgreSQL lokal (opsional untuk health check terkoneksi):**
   ```bash
   docker compose up -d postgres
   ```
   Lalu isi `DATABASE_URL` pada `.env.local` (file `.env.local` tidak dilacak Git).
5. **Generate Prisma Client (tanpa migrasi pada Sprint 0):**
   ```bash
   bun run prisma:generate
   ```

---

## Daftar Perintah Utama

| Perintah | Fungsi |
|---|---|
| `bun run dev` | Menjalankan server pengembangan Next.js (`http://localhost:3000`) |
| `bun run build` | Membangun *production bundle* Next.js |
| `bun run start` | Menjalankan hasil *production build* |
| `bun run lint` | Menjalankan ESLint strict |
| `bun run typecheck` | Menjalankan TypeScript strict type-checking (`tsc --noEmit`) |
| `bun run test` | Menjalankan Vitest unit tests |
| `bun run test:coverage` | Menjalankan Vitest beserta laporan cakupan |
| `bun run test:e2e` | Menjalankan Playwright smoke tests |
| `bun run prisma:validate` | Memvalidasi `prisma/schema.prisma` |
| `bun run prisma:generate` | Menghasilkan Prisma Client |
