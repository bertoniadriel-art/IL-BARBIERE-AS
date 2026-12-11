import { isPublicHolidayReservation } from '@/features/booking/services/publicBookingDates';
import { getAvailableTimesForBarber } from '@/shared/config/barbers';
import { slotEnd } from '@/shared/lib/slots';
import { supabase } from '@/shared/lib/supabase-client';
import type { AppointmentStatus } from '@/shared/types';

export type MoveError = { type: 'slot_occupied' } | Error;

/** Closing time on 24/12 and 31/12: the shift has to END by then (S5). */
const INTERNAL_CUTOFF = '15:00';

/**
 * Distinguishes a contract rejection from a database error, so consumers can
 * report the cutoff instead of a generic "slot occupied" message.
 */
function internalCutoffFailure(message: string): Error {
  const error = new Error(message);
  error.name = 'InternalCutoffError';
  return error;
}

/**
 * S5 — 24/12 y 31/12 están cerrados al público pero el staff carga sus propios
 * turnos por dentro, y esos turnos tienen que TERMINAR a las 15:00 (último
 * inicio 14:30 en 30 min, 14:00 en 60 min).
 *
 * El enforcement real es server-side: la policy RLS restrictiva de
 * src/features/database/migrations/2026-12-09_public_booking_closed_dates.sql.
 * Esto evita que el camino de escritura del cliente dispare un insert que el
 * servidor va a rechazar. Falla cerrado: sin duración conocida no se puede
 * probar que el turno entra, así que se rechaza.
 *
 * `slotEnd` suma minutos y nunca vuelve a 00:00, así que un turno de las 23:30
 * no se cuela por wrap de medianoche.
 */
export function internalCutoffError(
  appointmentDate: string,
  appointmentTime: string,
  durationMin: number | null | undefined
): Error | null {
  if (!isPublicHolidayReservation(appointmentDate)) return null;

  if (!isUsableDuration(durationMin)) {
    return internalCutoffFailure('Servicio inválido: no se puede validar la duración del turno.');
  }

  if (slotEnd(appointmentTime, durationMin) > INTERNAL_CUTOFF) {
    return internalCutoffFailure(
      'Los turnos del 24/12 y 31/12 tienen que terminar hasta las 15:00.'
    );
  }

  return null;
}

function isUsableDuration(durationMin: number | null | undefined): durationMin is number {
  return durationMin != null && Number.isFinite(durationMin) && durationMin > 0;
}

/**
 * Times a staff member may pick for `appointmentDate`.
 *
 * Ordinary dates return `baseTimes` untouched — the modals keep their historical
 * grid. On 24/12 and 31/12 the list comes from the barber's own window in
 * src/shared/config/barbers.ts (existing opening → 15:00) filtered by the real
 * service duration. Without a usable duration, or for a barber the config does
 * not know, the list is empty (fail closed).
 */
export function internalBookingTimes(
  barberName: string,
  appointmentDate: string,
  durationMin: number | null | undefined,
  baseTimes: string[]
): string[] {
  if (!isPublicHolidayReservation(appointmentDate)) return baseTimes;
  if (!isUsableDuration(durationMin)) return [];

  return getAvailableTimesForBarber(
    barberName,
    new Date(`${appointmentDate}T12:00`),
    baseTimes,
    durationMin
  );
}

export async function updateAppointmentStatus(
  id: string,
  status: AppointmentStatus
): Promise<{ error: Error | null }> {
  if (!supabase) return { error: new Error('Supabase no configurado') };
  const { error } = await supabase.from('appointments').update({ status }).eq('id', id);
  return { error: error ? new Error(error.message) : null };
}

// Confirma el turno y arma el link de WhatsApp para avisarle al cliente.
// El cliente no tiene forma de enterarse de que su turno pending pasó a
// confirmed si nadie le avisa — esto le da al barbero un link listo para
// enviar apenas confirma, en vez de depender de que se acuerde de escribirle.
export async function confirmAppointment(
  id: string
): Promise<{ error: Error | null; whatsappUrl: string | null }> {
  if (!supabase) return { error: new Error('Supabase no configurado'), whatsappUrl: null };

  const { error: updateError } = await supabase
    .from('appointments')
    .update({ status: 'confirmed' })
    .eq('id', id);

  if (updateError) {
    return { error: new Error(updateError.message), whatsappUrl: null };
  }

  const { data: raw } = await supabase
    .from('appointments')
    .select(
      'client_name, client_phone, appointment_date, appointment_time, qr_hash, barbers(name), services(name)'
    )
    .eq('id', id)
    .single();

  if (!raw?.client_phone) {
    // Turno confirmado igual; sin teléfono no hay a quién avisar.
    return { error: null, whatsappUrl: null };
  }

  const barberName = Array.isArray(raw.barbers) ? raw.barbers[0]?.name : raw.barbers?.name;
  const serviceName = Array.isArray(raw.services) ? raw.services[0]?.name : raw.services?.name;
  const [year, month, day] = raw.appointment_date.split('-');
  const formattedDate = `${day}-${month}-${year}`;

  const message = `*IL BARBIERE OS - TURNO CONFIRMADO* ✅\n\n👤 *Cliente:* ${raw.client_name ?? ''}\n✂️ *Servicio:* ${serviceName ?? 'Servicio'}\n📅 *Fecha:* ${formattedDate}\n⏰ *Hora:* ${raw.appointment_time?.slice(0, 5)} HS\n💈 *Barbero:* ${barberName ?? 'Sin asignar'}\n🎟️ *Código:* ${raw.qr_hash}\n\n_Te esperamos!_`;

  return {
    error: null,
    // Argentine mobiles on WhatsApp need the 549 prefix (country 54 + mobile 9)
    // before the 10-digit number. The DB stores the bare number (form asks for
    // it "sin 0 ni 15"), so without this prefix wa.me reports "el número no
    // existe" and the barber can't notify the client.
    whatsappUrl: `https://wa.me/549${raw.client_phone.replace(/\D/g, '')}?text=${encodeURIComponent(message)}`,
  };
}

export async function moveAppointment(
  id: string,
  barberId: string,
  newDate: string,
  newTime: string
): Promise<{ error: MoveError | null }> {
  if (!supabase) return { error: new Error('Supabase no configurado') };
  const { data, error } = await supabase
    .from('appointments')
    .update({ appointment_date: newDate, appointment_time: newTime })
    .eq('id', id)
    .eq('barber_id', barberId)
    .select('id');
  if (error) {
    return {
      error:
        (error as { code?: string }).code === '23505'
          ? { type: 'slot_occupied' }
          : new Error((error as { message?: string }).message ?? 'Error desconocido'),
    };
  }
  if (!data || data.length === 0) {
    return {
      error: new Error('No se pudo mover el turno. El turno no existe o no tenés permisos.'),
    };
  }
  return { error: null };
}

export async function registerPayment(
  id: string,
  type: 'paid' | 'debt'
): Promise<{ error: Error | null }> {
  if (!supabase) return { error: new Error('Supabase no configurado') };
  const { error } = await supabase
    .from('appointments')
    .update({ status: type === 'paid' ? 'attended' : 'debt' })
    .eq('id', id);
  return { error: error ? new Error(error.message) : null };
}

export async function createAppointment(payload: {
  barber_id: string;
  service_id: string;
  client_name: string;
  client_phone: string;
  appointment_date: string;
  appointment_time: string;
  final_price: number | null;
  deposit_paid: boolean;
}): Promise<{ error: Error | null; qr_hash: string | null }> {
  if (!supabase) return { error: new Error('Supabase no configurado'), qr_hash: null };

  // S5: la duración sale de la tabla services (nunca del llamador) y un
  // servicio inexistente falla cerrado.
  if (isPublicHolidayReservation(payload.appointment_date)) {
    const { data: serviceRow } = await supabase
      .from('services')
      .select('duration_min')
      .eq('id', payload.service_id)
      .single();

    const durationMin = (serviceRow as { duration_min?: number } | null)?.duration_min ?? null;
    const cutoffError = internalCutoffError(
      payload.appointment_date,
      payload.appointment_time,
      durationMin
    );
    if (cutoffError) return { error: cutoffError, qr_hash: null };
  }

  const qr_hash = `MANUAL-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
  const { error } = await supabase.from('appointments').insert({
    ...payload,
    status: 'confirmed',
    is_fixed_weekly: false,
    qr_hash,
  });
  return { error: error ? new Error(error.message) : null, qr_hash: error ? null : qr_hash };
}
