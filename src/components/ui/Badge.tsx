import React from 'react';
import { cn } from '@/lib/utils';

type Tone = 'neutral' | 'success' | 'warning' | 'danger' | 'info' | 'accent';

const TONE_MAP: Record<Tone, string> = {
  neutral: 'bg-zinc-100 text-zinc-700 border-zinc-200',
  success: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  warning: 'bg-amber-50 text-amber-800 border-amber-200',
  danger: 'bg-rose-50 text-rose-800 border-rose-200',
  info: 'bg-sky-50 text-sky-800 border-sky-200',
  accent: 'bg-orange-50 text-orange-800 border-orange-200',
};

export function StatusBadge({
  children,
  tone = 'neutral',
  className,
}: {
  children: React.ReactNode;
  tone?: Tone;
  className?: string;
}) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-medium leading-5',
        TONE_MAP[tone],
        className
      )}
    >
      {children}
    </span>
  );
}

export function orderStatusTone(status: string): Tone {
  switch (status) {
    case 'completed':
    case 'collected':
    case 'paid':
    case 'approved':
    case 'active':
    case 'open':
    case 'in_stock':
      return 'success';
    case 'ready':
    case 'accepted':
      return 'info';
    case 'preparing':
    case 'busy':
    case 'trial':
    case 'low_stock':
    case 'awaiting_verification':
      return 'warning';
    case 'delayed':
    case 'cancelled':
    case 'rejected':
    case 'failed':
    case 'suspended':
    case 'paused':
    case 'sold_out':
    case 'disputed':
      return 'danger';
    default:
      return 'neutral';
  }
}
