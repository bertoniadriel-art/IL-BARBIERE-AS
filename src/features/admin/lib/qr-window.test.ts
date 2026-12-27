import { describe, expect, it } from 'vitest';

import { QR_WINDOW_HOURS, evaluarQr } from './qr-window';

/**
 * S2 / issue #44 — ventana de validez del QR de check-in.
 *
 * Reglas:
 * - dentro de la ventana (mismo día, hasta 2 h después del turno) → 'valido'
 * - mismo día pasadas las 2 h                       → 'fuera_de_termino'
 * - días anteriores                                 → 'fuera_de_termino'
 * - días futuros / datos inválidos / faltantes      → 'invalido'
 */

const NOW = new Date(2026, 5, 15, 12, 0, 0); // 2026-06-15 12:00 local

function turno(appointment_date: string, appointment_time: string) {
  return { appointment_date, appointment_time };
}

describe('evaluarQr — S2/#44', () => {
  it('expone la ventana documentada de 2 horas', () => {
    expect(QR_WINDOW_HOURS).toBe(2);
  });

  it('devuelve valido para un turno de hoy dentro de la ventana', () => {
    expect(evaluarQr(turno('2026-06-15', '11:30'), NOW)).toBe('valido');
  });

  it('devuelve valido en el borde exacto de las 2 horas', () => {
    expect(evaluarQr(turno('2026-06-15', '10:00'), NOW)).toBe('valido');
  });

  it('devuelve valido para un turno de hoy que todavía no empezó', () => {
    expect(evaluarQr(turno('2026-06-15', '18:00'), NOW)).toBe('valido');
  });

  it('devuelve fuera_de_termino para un turno de hoy pasadas las 2 horas', () => {
    expect(evaluarQr(turno('2026-06-15', '09:00'), NOW)).toBe('fuera_de_termino');
  });

  it('devuelve fuera_de_termino para un turno de ayer', () => {
    expect(evaluarQr(turno('2026-06-14', '18:30'), NOW)).toBe('fuera_de_termino');
  });

  it('devuelve invalido para un turno de un día futuro', () => {
    expect(evaluarQr(turno('2026-06-16', '10:00'), NOW)).toBe('invalido');
  });

  it('devuelve invalido para un turno nulo o sin datos', () => {
    expect(evaluarQr(null, NOW)).toBe('invalido');
    expect(evaluarQr(undefined, NOW)).toBe('invalido');
    expect(evaluarQr({}, NOW)).toBe('invalido');
    expect(evaluarQr(turno('', ''), NOW)).toBe('invalido');
  });

  it('devuelve invalido para una fecha u hora malformada', () => {
    expect(evaluarQr(turno('15/06/2026', '10:00'), NOW)).toBe('invalido');
    expect(evaluarQr(turno('2026-06-15', '25:99'), NOW)).toBe('invalido');
    expect(evaluarQr(turno('2026-06-15', 'diez'), NOW)).toBe('invalido');
  });
});
