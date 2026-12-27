import { addHours, isAfter, isBefore, isSameDay, isValid, parseISO, startOfDay } from 'date-fns';

/**
 * S2 / issue #44 — decisión de ventana del QR de check-in.
 *
 * Un QR de un turno es válido durante las 2 horas posteriores al inicio del
 * turno del mismo día. Pasado ese plazo (o para días anteriores) queda
 * "fuera de término": el staff puede cerrarlo igual con confirmación
 * explícita. Un QR desconocido, malformado o de un día futuro es inválido.
 */

export const QR_WINDOW_HOURS = 2;

export type EvaluacionQr = 'valido' | 'fuera_de_termino' | 'invalido';

export interface QrTurno {
  appointment_date?: string | null;
  appointment_time?: string | null;
}

function inicioTurno(turno: QrTurno | null | undefined): Date | null {
  const fecha = turno?.appointment_date;
  const hora = turno?.appointment_time;

  if (typeof fecha !== 'string' || typeof hora !== 'string' || !fecha || !hora) {
    return null;
  }

  const inicio = parseISO(`${fecha.slice(0, 10)}T${hora}`);
  return isValid(inicio) ? inicio : null;
}

export function evaluarQr(turno: QrTurno | null | undefined, now: Date): EvaluacionQr {
  const inicio = inicioTurno(turno);
  if (!inicio || !isValid(now)) return 'invalido';

  // Días anteriores: el turno ya pasó por completo.
  if (isBefore(inicio, startOfDay(now))) return 'fuera_de_termino';

  // Días futuros: el turno todavía no es de hoy.
  if (!isSameDay(inicio, now)) return 'invalido';

  return isAfter(now, addHours(inicio, QR_WINDOW_HOURS)) ? 'fuera_de_termino' : 'valido';
}
