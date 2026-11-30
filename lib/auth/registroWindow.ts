export const NEW_ACCOUNT_WINDOW_MS = 10 * 60 * 1000;

type RegistroUser = {
  created_at?: string | null;
  app_metadata?: Record<string, unknown> | null;
};

/**
 * A Google account may consume a registration link only if it was created within the window and
 * has not completed the flow yet. Older accounts (e.g. an existing admin or professor) must not
 * have their role rewritten.
 */
export function isEligibleForRegistro(
  user: RegistroUser,
  now: number = Date.now(),
  /** True when an invitation link already records this user in usuario_creado (fallback if the marker write failed). */
  enlaceYaConsumido: boolean = false,
): boolean {
  if (enlaceYaConsumido) return false;
  if (user.app_metadata?.registro_completo === true) return false;
  const createdAt = user.created_at ? new Date(user.created_at).getTime() : 0;
  if (!Number.isFinite(createdAt) || createdAt <= 0) return false;
  return now - createdAt < NEW_ACCOUNT_WINDOW_MS;
}