# Agenda diciembre — vista completa en panel de disponibilidad

Feature: selector de vista «Próximos 14 días / Diciembre completo» en el panel de disponibilidad de Il Barbiere OS. Cambio de vista; no cambia la agenda.

## Specs

- S1: "agregá al panel de disponibilidad un selector «Próximos 14 días / Diciembre completo»"
- S2: "que quede del 9 al 31 evitando poner los dias domingos" (supersedes "del 1 al 31/12"), "con la misma lectura de ocupación y respetando el barbero seleccionado"
- S3: "Mostrá los días cerrados como «Cerrado», no como «Vacío», y las franjas reservadas para VIP como no disponibles al público, sin mostrar nombres de clientes"
- S4: "Esto es un cambio de vista: usá las reglas de agenda vigentes y no abras ni bloquees días, ni muevas, crees o canceles turnos. Si una excepción autorizada todavía no figura en el sistema, registrala como discrepancia; no la corrijas dentro de este encargo."
- S5: "Verificá en una prueba aislada que en el celular se pueda llegar al 31/12 sin desplazamiento horizontal."
- S6: "Revisá por separado Santi y Fede, en especial el 21, 24, 26, 28 y 31."
- S7: "Dejá una captura con datos ficticios y el resultado de la prueba en el mismo issue. Sin deploy hasta mi revisión."

## Tasks

- T1: Selector de vista + ventana de días (S1, S2, S3) — AgendaView.tsx + agendaDays.ts — ruta: inline
- T2: Prueba aislada móvil hasta 31/12 sin scroll horizontal (S5) — ruta: inline (Playwright)
- T3: Revisión Santi y Fede 21/24/26/28/31 (S6) — ruta: inline (Playwright)
- T4: Captura con datos ficticios + resultado en issue #35, PR sin deploy (S4, S7) — ruta: inline

## Log

- L1 (usuario, 09/12/2026): "En la captura, «Disponibilidad próximos 14 días» llega al 22/12. Pedile una vista **Diciembre completo** dentro del mismo panel, sin cambiar la agenda. **Para Adrielia → AXON-B:** > En Il Barbiere OS, agregá al panel de disponibilidad un selector «Próximos 14 días / Diciembre completo». La segunda vista tiene que mostrar del 1 al 31/12, inclusive, con la misma lectura de ocupación y respetando el barbero seleccionado. Mostrá los días cerrados como «Cerrado», no como «Vacío», y las franjas reservadas para VIP como no disponibles al público, sin mostrar nombres de clientes. > Esto es un cambio de vista: usá las reglas de agenda vigentes y no abras ni bloquees días, ni muevas, crees o canceles turnos. Si una excepción autorizada todavía no figura en el sistema, registrala como discrepancia; no la corrijas dentro de este encargo. > Verificá en una prueba aislada que en el celular se pueda llegar al 31/12 sin desplazamiento horizontal. Revisá por separado Santi y Fede, en especial el 21, 24, 26, 28 y 31. Dejá una captura con datos ficticios y el resultado de la prueba en el mismo issue. Sin deploy hasta mi revisión."
- L2 (decisión, 09/12/2026): el encargo es para AXON-B pero este orquestador (el Gentleman) lo ejecuta inline en el mismo worktree; el worker fue rechazado por tamaño.- L3 (usuario, 09/12/2026): "que quede del 9 al 31 evitando poner los dias domingos" — viewWindow starts 2026-12-09; viewDates drops Sundays only in the December view; other closed days keep the «Cerrado» chip.
- L4 (usuario, 09/12/2026): "y que funcionesel boton la flcecha paora desplegarlo o no porque si no va acrubir toda la pantaal mobile" / "pero tu debes ejercer ese criterio" — collapse already worked (verified 42px closed / 632px open at 390px); pinned with availabilityBarToggle.test.tsx. Label changed from «Diciembre completo» to «Diciembre» because the view no longer starts on Dec 1.
