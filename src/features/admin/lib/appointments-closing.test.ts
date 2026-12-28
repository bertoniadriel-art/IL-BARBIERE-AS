import { describe, expect, it } from 'vitest';

import { CLOSING_MESSAGES, UNCLOSED_STATUSES, isPastUnclosed } from './appointments-closing';

/**
 * S1 / issue #43 + S3 / issue #46 — reglas puras del cierre de turnos.
 *
 * - Un turno queda "sin cerrar" si su fecha ya pasó y sigue en pending/confirmed.
 * - Las escrituras que fallan muestran un mensaje en español.
 */

const TODAY = '2026-11-24';

function row(status: string, appointment_date: string) {
  return { status, appointment_date };
}

describe('isPastUnclosed — S1/#43', () => {
  it('cuenta como sin cerrar un confirmed de ayer', () => {
    expect(isPastUnclosed(row('confirmed', '2026-11-23'), TODAY)).toBe(true);
  });

  it('cuenta como sin cerrar un pending de ayer', () => {
    expect(isPastUnclosed(row('pending', '2026-11-23'), TODAY)).toBe(true);
  });

  it('cuenta como sin cerrar un turno de hace un mes', () => {
    expect(isPastUnclosed(row('confirmed', '2026-10-24'), TODAY)).toBe(true);
  });

  it('no cuenta un turno de hoy', () => {
    expect(isPastUnclosed(row('confirmed', TODAY), TODAY)).toBe(false);
  });

  it('no cuenta un turno futuro', () => {
    expect(isPastUnclosed(row('confirmed', '2026-11-25'), TODAY)).toBe(false);
  });

  it.each(['attended', 'debt', 'cancelled', 'blocked'])(
    'no cuenta un turno ya cerrado (%s)',
    (status) => {
      expect(isPastUnclosed(row(status, '2026-11-23'), TODAY)).toBe(false);
    }
  );

  it('declara los estados abiertos que usa el filtro de la sección', () => {
    expect([...UNCLOSED_STATUSES]).toEqual(['pending', 'confirmed']);
  });
});

describe('CLOSING_MESSAGES — S3/#46', () => {
  it('explica en español que falló el cierre del turno', () => {
    expect(CLOSING_MESSAGES.close).toBe(
      'No se pudo cerrar el turno. Revisá la conexión y probá de nuevo.'
    );
  });

  it('explica en español que falló el cobro', () => {
    expect(CLOSING_MESSAGES.charge).toBe(
      'No se pudo registrar el cobro. Revisá la conexión y probá de nuevo.'
    );
  });

  it('explica en español que falló la cancelación', () => {
    expect(CLOSING_MESSAGES.cancel).toBe(
      'No se pudo cancelar el turno. Revisá la conexión y probá de nuevo.'
    );
  });
});
