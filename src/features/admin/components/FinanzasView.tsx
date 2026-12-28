'use client';

import { registerPayment } from '@/features/admin/services/appointmentService';
import { supabase } from '@/shared/lib/supabase';
import { endOfMonth, endOfWeek, format, startOfMonth, startOfWeek } from 'date-fns';
import { es } from 'date-fns/locale';
import { useEffect, useMemo, useState } from 'react';
import { CLOSING_MESSAGES, UNCLOSED_STATUSES, isPastUnclosed } from '../lib/appointments-closing';
import { Toast, type ToastState } from './Toast';

interface AppointmentRow {
  id: string;
  status: string;
  final_price: number | null;
  deposit_paid: boolean;
  client_name: string | null;
  appointment_date: string;
  appointment_time: string;
}

interface FinanzasViewProps {
  barber: { id: string };
}

const ARS = new Intl.NumberFormat('es-AR', {
  style: 'currency',
  currency: 'ARS',
  maximumFractionDigits: 0,
});

function isPaid(row: AppointmentRow) {
  return row.status === 'attended';
}

function isSettled(row: AppointmentRow) {
  return row.status === 'attended' || row.status === 'debt';
}

export function FinanzasView({ barber }: FinanzasViewProps) {
  const [loading, setLoading] = useState(true);
  const [rows, setRows] = useState<AppointmentRow[]>([]);
  const [toast, setToast] = useState<ToastState | null>(null);

  useEffect(() => {
    async function fetchFinanzas() {
      try {
        setLoading(true);
        const today = new Date();
        // "Esta semana" can start before the month does (e.g. week starts
        // Mon 29/06 while the month is julio) — widen the fetch to the
        // union of month range and week range so it never silently drops
        // days from the previous/next month.
        const monthFrom = startOfMonth(today);
        const monthTo = endOfMonth(today);
        const weekFrom = startOfWeek(today, { weekStartsOn: 1 });
        const weekTo = endOfWeek(today, { weekStartsOn: 1 });
        const from = format(monthFrom < weekFrom ? monthFrom : weekFrom, 'yyyy-MM-dd');
        const to = format(monthTo > weekTo ? monthTo : weekTo, 'yyyy-MM-dd');

        const columns =
          'id, status, final_price, deposit_paid, client_name, appointment_date, appointment_time';
        const { data } = await supabase
          .from('appointments')
          .select(columns)
          .eq('barber_id', barber.id)
          .gte('appointment_date', from)
          .lte('appointment_date', to)
          .not('status', 'eq', 'cancelled');

        const windowRows = (data as AppointmentRow[]) ?? [];

        // S1/#43 — un turno abierto anterior a la ventana mes ∪ semana no
        // entraba nunca en «Sin cerrar». Se pide aparte, igual que la agenda, y
        // se une por id: un turno puede estar en las dos consultas cuando la
        // semana arranca en el mes anterior.
        const todayStr = format(today, 'yyyy-MM-dd');
        const { data: unclosed } = await supabase
          .from('appointments')
          .select(columns)
          .eq('barber_id', barber.id)
          .lt('appointment_date', todayStr)
          .in('status', [...UNCLOSED_STATUSES]);

        const merged = new Map(windowRows.map((row) => [row.id, row]));
        for (const row of (unclosed as AppointmentRow[]) ?? []) {
          if (!merged.has(row.id)) merged.set(row.id, row);
        }
        setRows([...merged.values()]);
      } finally {
        setLoading(false);
      }
    }
    fetchFinanzas();
  }, [barber.id]);

  const todayStr = format(new Date(), 'yyyy-MM-dd');
  const weekStart = format(startOfWeek(new Date(), { weekStartsOn: 1 }), 'yyyy-MM-dd');
  const weekEnd = format(endOfWeek(new Date(), { weekStartsOn: 1 }), 'yyyy-MM-dd');
  const monthStart = format(startOfMonth(new Date()), 'yyyy-MM-dd');
  const monthEnd = format(endOfMonth(new Date()), 'yyyy-MM-dd');

  const metrics = useMemo(() => {
    const sum = (filter: (r: AppointmentRow) => boolean) =>
      rows.filter((r) => isPaid(r) && filter(r)).reduce((acc, r) => acc + (r.final_price ?? 0), 0);
    const count = (filter: (r: AppointmentRow) => boolean) =>
      rows.filter((r) => isPaid(r) && filter(r)).length;

    return {
      today: {
        total: sum((r) => r.appointment_date === todayStr),
        count: count((r) => r.appointment_date === todayStr),
      },
      week: {
        total: sum((r) => r.appointment_date >= weekStart && r.appointment_date <= weekEnd),
        count: count((r) => r.appointment_date >= weekStart && r.appointment_date <= weekEnd),
      },
      month: {
        total: sum((r) => r.appointment_date >= monthStart && r.appointment_date <= monthEnd),
        count: count((r) => r.appointment_date >= monthStart && r.appointment_date <= monthEnd),
      },
    };
  }, [rows, todayStr, weekStart, weekEnd, monthStart, monthEnd]);

  async function handlePayment(id: string, type: 'paid' | 'debt') {
    setToast(null);
    const status = type === 'paid' ? 'attended' : 'debt';
    // Copia del estado previo: si el servidor rechaza la escritura, el chip
    // vuelve a su lugar y la fila reaparece en «Sin cerrar».
    const prev = rows;
    setRows(rows.map((r) => (r.id === id ? { ...r, status } : r)));
    const { error } = await registerPayment(id, type);
    if (error) {
      setRows(prev);
      // S3/#46 — antes el chip revertía solo y el barbero creía que cobró.
      setToast({ message: CLOSING_MESSAGES.charge, onRetry: () => handlePayment(id, type) });
    }
  }

  // S1/#43 — turnos de días pasados que quedaron abiertos. El informe
  // semanal los cuenta igual (pending/confirmed con fecha pasada); acá salen
  // de los mismos datos ya cargados para mes/semana, así que cobrarlos o
  // fiarlos usa exactamente la misma escritura que el resto de la pantalla.
  const unclosedRows = useMemo(
    () =>
      rows
        .filter((r) => isPastUnclosed(r, todayStr))
        .sort(
          (a, b) =>
            a.appointment_date.localeCompare(b.appointment_date) ||
            a.appointment_time.localeCompare(b.appointment_time)
        ),
    [rows, todayStr]
  );

  const todayRows = useMemo(
    () =>
      rows
        .filter((r) => r.appointment_date === todayStr)
        .sort((a, b) => a.appointment_time.localeCompare(b.appointment_time)),
    [rows, todayStr]
  );

  const metricCards = [
    {
      label: 'Hoy',
      sub: format(new Date(), "d 'de' MMMM", { locale: es }),
      total: metrics.today.total,
      count: metrics.today.count,
      border: 'border-neon-cyan/30',
      text: 'text-neon-cyan',
    },
    {
      label: 'Esta semana',
      sub: `${format(startOfWeek(new Date(), { weekStartsOn: 1 }), 'd MMM', { locale: es })} – ${format(endOfWeek(new Date(), { weekStartsOn: 1 }), 'd MMM', { locale: es })}`,
      total: metrics.week.total,
      count: metrics.week.count,
      border: 'border-neon-purple/30',
      text: 'text-neon-purple',
    },
    {
      label: 'Este mes',
      sub: format(new Date(), 'MMMM yyyy', { locale: es }),
      total: metrics.month.total,
      count: metrics.month.count,
      border: 'border-white/10',
      text: 'text-white',
    },
  ];

  return (
    <div>
      {/* Metric cards */}
      <div className='grid grid-cols-1 sm:grid-cols-3 gap-4 mb-10'>
        {metricCards.map((m) => (
          <div key={m.label} className={`glass-card rounded-2xl p-5 border ${m.border}`}>
            <p className='text-[10px] uppercase tracking-[0.2em] text-white/30 font-bold mb-0.5'>
              {m.label}
            </p>
            <p className='text-[10px] text-white/20 mb-3'>{m.sub}</p>
            <p className={`text-2xl font-black ${m.text} mb-1`}>
              {loading ? '—' : ARS.format(m.total)}
            </p>
            <p className='text-[10px] text-white/30'>
              {loading
                ? ''
                : `${m.count} turno${m.count !== 1 ? 's' : ''} cobrado${m.count !== 1 ? 's' : ''}`}
            </p>
          </div>
        ))}
      </div>

      {/* S1/#43 — turnos de días pasados que nunca se cerraron */}
      {!loading && unclosedRows.length > 0 && (
        <div className='mb-10 rounded-2xl border border-red-500/30 glass-card p-5'>
          <p className='text-[10px] font-black uppercase tracking-[0.2em] text-red-400 mb-3'>
            Sin cerrar ({unclosedRows.length})
          </p>
          <div className='flex flex-col gap-2'>
            {unclosedRows.map((row) => (
              <div
                key={row.id}
                className='flex items-center gap-3 py-2 px-3 rounded-xl bg-white/[0.03] border border-white/5'
              >
                <div className='min-w-0 flex-1'>
                  <p className='font-bold text-sm text-white truncate'>{row.client_name || '—'}</p>
                  <p className='text-[11px] text-white/40'>
                    {format(new Date(`${row.appointment_date}T00:00:00`), 'd MMM', {
                      locale: es,
                    })}{' '}
                    · {row.appointment_time?.slice(0, 5)} hs
                  </p>
                </div>
                {row.final_price != null && (
                  <span className='text-sm font-black text-white/40 flex-shrink-0'>
                    {ARS.format(row.final_price)}
                  </span>
                )}
                <div className='flex gap-2 flex-shrink-0'>
                  <button
                    type='button'
                    onClick={() => handlePayment(row.id, 'paid')}
                    className='text-[10px] font-bold px-3 py-1.5 rounded-xl bg-emerald-500/15 border border-emerald-500/30 text-emerald-400 hover:bg-emerald-500/25 transition-colors'
                  >
                    Cobrar
                  </button>
                  <button
                    type='button'
                    onClick={() => handlePayment(row.id, 'debt')}
                    className='text-[10px] font-bold px-3 py-1.5 rounded-xl bg-orange-500/10 border border-orange-500/25 text-orange-400 hover:bg-orange-500/20 transition-colors'
                  >
                    Fiar
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Today's detail */}
      <div className='mb-2 flex items-center gap-3'>
        <p className='text-[10px] font-black uppercase tracking-[0.2em] text-white/30'>
          Cobros de hoy
        </p>
        <div className='flex-1 h-px bg-white/5' />
      </div>

      {loading ? (
        <div className='py-10 text-center text-white/30 text-xs uppercase tracking-[0.3em]'>
          Cargando...
        </div>
      ) : todayRows.length === 0 ? (
        <div className='py-10 text-center text-white/20 text-sm'>Sin turnos hoy</div>
      ) : (
        <div className='flex flex-col gap-2'>
          {todayRows.map((row) => (
            <div
              key={row.id}
              className='flex items-center gap-3 py-3 px-4 rounded-2xl bg-white/[0.03] border border-white/5'
            >
              <span className='text-neon-cyan font-black tabular-nums text-sm w-12 text-right flex-shrink-0'>
                {row.appointment_time?.slice(0, 5)}
              </span>
              <p className='flex-1 font-bold text-sm text-white truncate'>
                {row.client_name || '—'}
              </p>
              {row.final_price != null && (
                <span
                  className={`text-sm font-black flex-shrink-0 ${isPaid(row) ? 'text-emerald-400' : 'text-white/40'}`}
                >
                  {ARS.format(row.final_price)}
                </span>
              )}

              {/* Status / action */}
              {row.status === 'attended' && (
                <span className='text-[10px] font-bold px-2.5 py-1 rounded-full border text-emerald-400 bg-emerald-400/10 border-emerald-400/30 flex-shrink-0'>
                  Cobrado ✓
                </span>
              )}
              {row.status === 'debt' && (
                <span className='text-[10px] font-bold px-2.5 py-1 rounded-full border text-orange-400 bg-orange-400/10 border-orange-400/30 flex-shrink-0'>
                  Fiado ⚠
                </span>
              )}
              {!isSettled(row) && (
                <div className='flex gap-2 flex-shrink-0'>
                  <button
                    type='button'
                    onClick={() => handlePayment(row.id, 'paid')}
                    className='text-[10px] font-bold px-3 py-1.5 rounded-xl bg-emerald-500/15 border border-emerald-500/30 text-emerald-400 hover:bg-emerald-500/25 transition-colors'
                  >
                    Cobrar
                  </button>
                  <button
                    type='button'
                    onClick={() => handlePayment(row.id, 'debt')}
                    className='text-[10px] font-bold px-3 py-1.5 rounded-xl bg-orange-500/10 border border-orange-500/25 text-orange-400 hover:bg-orange-500/20 transition-colors'
                  >
                    Fiar
                  </button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {/* S3/#46 — aviso visible de las escrituras que fallaron */}
      {toast && <Toast toast={toast} onDismiss={() => setToast(null)} />}
    </div>
  );
}
