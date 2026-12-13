import type { ZodType } from 'zod';
import { badRequest } from './errors.js';

/** Parses untrusted input with a zod schema, turning failures into a 400. */
export function parse<T>(schema: ZodType<T>, input: unknown): T {
  const r = schema.safeParse(input);
  if (!r.success) {
    const msg = r.error.issues.map((i) => (i.path.length ? `${i.path.join('.')}: ` : '') + i.message).join('; ');
    throw badRequest(msg);
  }
  return r.data;
}
