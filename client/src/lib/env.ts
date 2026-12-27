import { z } from 'zod';

const schema = z.object({
  VITE_API_URL: z.string().url(),
});

const parsed = schema.safeParse(import.meta.env);

if (!parsed.success) {
  throw new Error(
    'Missing or invalid VITE_API_URL. Copy client/.env.example to client/.env and restart the dev server.',
  );
}

export const env = parsed.data;