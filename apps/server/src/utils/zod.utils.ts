import z from 'zod';

export const jsonCodec = <T extends z.core.$ZodType>(schema: T) =>
  z.codec(z.string(), schema, {
    decode: (raw, ctx) => {
      try {
        return JSON.parse(raw);
      } catch (err) {
        ctx.issues.push({
          code: 'invalid_format',
          format: 'json',
          input: raw,
          message: (err as Error).message,
        });
        return z.NEVER;
      }
    },
    encode: (value) => JSON.stringify(value),
  });
