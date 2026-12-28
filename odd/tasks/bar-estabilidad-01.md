# BAR-ESTABILIDAD-01 · PR #61 review findings

Il Barbiere 1.3.x stability (no new features until 1.3.x is validated, Adriel 26/12 19:30). PR #61 `fix/estabilidad-cierre-turnos` head 07363bd.

## Specs

- **S1** — Scope (Adriel, 28/12, verbatim): «Tercero BAR-ESTABILIDAD-01 PR #61 cuatro hallazgos, únicamente código/tests.»
- **S2** — Limits (Adriel, 28/12, verbatim): «Sin nuevo código fuera de alcance, merge, tag, deploy, cron, instalación, permisos ni publicación sin N4.»

## Tasks

| ID | S# | Task | Route | Status | Commit |
|---|---|---|---|---|---|
| T1 | S1–S2 | Resolve the four review comments on PR #61 with code and tests only, one commit on the PR branch, no push | worker | done | HEAD · `fix(admin): usar el día del local en «Sin cerrar», no perder pendientes viejos y tipar el escáner` |

## Log

- **L1** (28/12, Adriel, Hub #35 café): «Tercero BAR-ESTABILIDAD-01 PR #61 cuatro hallazgos, únicamente código/tests.»
- **L2** (decisión, worker, 28/12): los cuatro hallazgos del review son válidos y quedan resueltos en T1 con test-first: `5066776993` (AgendaView usa `format(shopToday(), …)` como corte de «Sin cerrar», igual que `agendaQueryRange`), `5066776998` (FinanzasView pide aparte los abiertos anteriores a la ventana mes ∪ semana y los une por id, sin tocar las métricas), `5066777003` (un error de esa consulta se muestra como fallo de carga en AgendaView) y `5066777011` (`interface QrAppointment` reemplaza los `any` nuevos del escáner; `biome` tiene `noExplicitAny` off, así que lo sostiene `tsc --noEmit`).
