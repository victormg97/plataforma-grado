import { z } from 'zod';

// zod v4 probes `new Function('')` to enable its JIT parser. Under a CSP without 'unsafe-eval'
// that probe logs a violation. jitless skips the probe; validation behavior is identical.
z.config({ jitless: true });
