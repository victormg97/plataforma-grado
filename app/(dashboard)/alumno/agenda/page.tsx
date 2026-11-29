'use client';

import dynamic from 'next/dynamic';

// FullCalendar es pesado: se carga solo en el cliente, fuera del JS inicial.
const CalendarioAlumno = dynamic(
  () => import('@/components/calendario/CalendarioAlumno').then((m) => m.CalendarioAlumno),
  { ssr: false, loading: () => <div className="h-[500px] animate-pulse rounded-[var(--radius-lg)] bg-[var(--color-bg-secondary)]" /> },
);

export default function AlumnoAgendaPage() {
  return (
    <div className="pt-[var(--space-md)]">
      <CalendarioAlumno />
    </div>
  );
}
