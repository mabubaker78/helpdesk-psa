# Helpdesk/PSA

Helpdesk- und PSA-Anwendung als pnpm-Monorepo: API (`apps/api`, NestJS) und Web-Oberfläche (`apps/web`, React + Vite).

## Lokal starten

Die Einrichtung (`.env`, `pnpm install`, Migrationen, Seed) steht in `CLAUDE.md` unter „Befehle“. Danach reicht zum Starten:

1. Docker Desktop starten.
2. Datenbank und Redis starten:

   ```bash
   docker compose up -d
   ```

3. API und Web-Oberfläche starten:

   ```bash
   pnpm dev
   ```

4. Im Browser <http://localhost:5173> öffnen.
