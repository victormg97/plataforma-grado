'use client';

import { useCallback } from 'react';
import { useRouter, usePathname, useSearchParams } from 'next/navigation';
import dynamic from 'next/dynamic';
import { useUser } from '@/lib/hooks/useUser';

// FullCalendar es pesado: se carga solo en el cliente, fuera del JS inicial.
const CalendarioProfesor = dynamic(
  () => import('@/components/calendario/CalendarioProfesor').then((m) => m.CalendarioProfesor),
  { ssr: false, loading: () => <div className="h-[500px] animate-pulse rounded-[var(--radius-lg)] bg-[var(--color-bg-secondary)]" /> },
);

export default function ProfesorAgendaPage() {
  const { user } = useUser();
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const openHorarioId = searchParams.get('horario');

  const handleHorarioOpened = useCallback(() => {
    router.replace(pathname);
  }, [router, pathname]);

  if (!user) return null;

  return (
    <div className="pt-[var(--space-md)]">
      <CalendarioProfesor
        profesorId={user.id}
        openHorarioId={openHorarioId}
        onHorarioOpened={handleHorarioOpened}
      />
    </div>
  );
}
