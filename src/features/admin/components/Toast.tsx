'use client';

import { RefreshCw, X } from 'lucide-react';

/**
 * Aviso flotante del panel de staff (S3 / issue #46).
 *
 * Las escrituras del panel son optimistas: si el servidor rechaza el cambio,
 * el chip vuelve solo a su estado anterior. Sin este aviso el barbero cree que
 * cerró o cobró el turno. Se usa con `role="alert"` para que el mensaje se
 * anuncie de inmediato.
 */
export interface ToastState {
  message: string;
  onRetry?: () => void;
}

interface ToastProps {
  toast: ToastState;
  onDismiss: () => void;
}

export function Toast({ toast, onDismiss }: ToastProps) {
  return (
    <div
      role='alert'
      aria-live='assertive'
      className='fixed bottom-4 left-1/2 -translate-x-1/2 z-[60] w-[calc(100%-2rem)] max-w-md animate-in slide-in-from-bottom-2 duration-200'
    >
      <div className='flex items-start gap-3 rounded-2xl border border-red-500/40 bg-[#1a1113] px-4 py-3 shadow-2xl'>
        <p className='flex-1 text-xs font-bold text-red-300 leading-snug'>{toast.message}</p>
        {toast.onRetry && (
          <button
            type='button'
            onClick={toast.onRetry}
            className='flex-shrink-0 flex items-center gap-1 rounded-xl bg-white/10 border border-white/20 px-2.5 py-1 text-[10px] font-black uppercase tracking-wide text-white hover:bg-white/20 transition-colors'
          >
            <RefreshCw className='w-3 h-3' />
            Reintentar
          </button>
        )}
        <button
          type='button'
          onClick={onDismiss}
          aria-label='Cerrar aviso'
          className='flex-shrink-0 text-white/40 hover:text-white transition-colors'
        >
          <X className='w-4 h-4' />
        </button>
      </div>
    </div>
  );
}
