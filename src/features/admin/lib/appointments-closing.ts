import type { AppointmentStatus } from '@/shared/types';

/**
 * S1 / issue #43 — estados que todavía no cerraron el turno.
 *
 * Un turno en estos estados con `appointment_date < today` ya pasó y sigue
 * abierto: quedó invisible en Agenda (hoy → +14 días) y en Finanzas (solo hoy).
 */
export const UNCLOSED_STATUSES = ['pending', 'confirmed'] as const;

export interface CloseableRow {
  status: string;
  appointment_date: string;
}

/**
 * ¿Es un turno pasado que quedó sin cerrar?
 *
 * @param row   fila con `status` y `appointment_date` (`YYYY-MM-DD`)
 * @param today día de referencia (`YYYY-MM-DD`, hora local)
 */
export function isPastUnclosed(row: CloseableRow, today: string): boolean {
  return (
    (UNCLOSED_STATUSES as readonly string[]).includes(row.status) && row.appointment_date < today
  );
}

/** Mensajes visibles cuando una escritura del panel falla (S3 / issue #46). */
export const CLOSING_MESSAGES = {
  close: 'No se pudo cerrar el turno. Revisá la conexión y probá de nuevo.',
  charge: 'No se pudo registrar el cobro. Revisá la conexión y probá de nuevo.',
  cancel: 'No se pudo cancelar el turno. Revisá la conexión y probá de nuevo.',
} as const;
