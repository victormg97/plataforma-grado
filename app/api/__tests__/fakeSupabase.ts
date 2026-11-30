import { vi } from 'vitest';

export type FakeCall = { table: string; op: 'insert' | 'update' | 'delete' | 'select'; payload?: unknown };

type TableResult = { data?: unknown; error?: { message: string } | null };

export type FakeOptions = {
  userId: string | null;
  /** Role returned for profiles queries (the same row is returned for any profiles select). */
  rol?: string;
  tables?: Record<string, TableResult>;
  rpc?: Record<string, TableResult>;
};

/**
 * Minimal chainable stand-in for the Supabase client: every builder method returns the builder,
 * and awaiting it (or calling single/maybeSingle) resolves to the configured table result.
 */
export function fakeSupabase(opts: FakeOptions) {
  const calls: FakeCall[] = [];
  const rpcCalls: { fn: string; args: unknown }[] = [];

  const tableResult = (table: string): TableResult => {
    if (table === 'profiles') {
      return {
        data: {
          id: opts.userId,
          rol: opts.rol ?? 'alumno',
          email: 'alumno@example.test',
          nombre: 'Nombre',
          apellido: 'Apellido',
          idioma: 'es',
        },
        error: null,
        ...(opts.tables?.profiles ?? {}),
      };
    }
    return { data: null, error: null, ...(opts.tables?.[table] ?? {}) };
  };

  const from = (table: string) => {
    let single = false;
    let op: FakeCall['op'] = 'select';
    const resolve = () => {
      const r = tableResult(table);
      const data = !single && r.data != null && !Array.isArray(r.data) ? [r.data] : r.data;
      return { data, error: r.error ?? null };
    };
    const builder: Record<string, unknown> = {};
    const chain = () => builder;
    for (const m of ['select', 'eq', 'neq', 'in', 'order', 'limit', 'lt', 'gt', 'gte', 'lte', 'is']) {
      builder[m] = chain;
    }
    for (const m of ['insert', 'update', 'delete']) {
      builder[m] = (payload?: unknown) => {
        op = m as FakeCall['op'];
        calls.push({ table, op, payload });
        return builder;
      };
    }
    builder.single = () => {
      single = true;
      return Promise.resolve(resolve());
    };
    builder.maybeSingle = builder.single;
    builder.then = (onFulfilled: (v: unknown) => unknown, onRejected?: (e: unknown) => unknown) => {
      void op;
      return Promise.resolve(resolve()).then(onFulfilled, onRejected);
    };
    return builder;
  };

  const client = {
    auth: {
      getUser: async () => ({
        data: { user: opts.userId ? { id: opts.userId } : null },
      }),
    },
    from: vi.fn(from),
    rpc: vi.fn(async (fn: string, args: unknown) => {
      rpcCalls.push({ fn, args });
      const r = opts.rpc?.[fn];
      return r ? { data: r.data ?? null, error: r.error ?? null } : { data: null, error: { message: 'function does not exist' } };
    }),
  };

  return { client, calls, rpcCalls };
}
