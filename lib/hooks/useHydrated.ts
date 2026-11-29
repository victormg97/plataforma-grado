import { useSyncExternalStore } from 'react';

const subscribe = () => () => {};

/**
 * false en el servidor y durante la hidratacion, true despues. Sirve para calcular
 * valores que dependen de la hora o zona horaria del navegador sin provocar el error
 * de hidratacion de React (#418): el servidor (UTC) y el navegador (America/Santiago)
 * no coinciden.
 */
export function useHydrated(): boolean {
  return useSyncExternalStore(subscribe, () => true, () => false);
}
