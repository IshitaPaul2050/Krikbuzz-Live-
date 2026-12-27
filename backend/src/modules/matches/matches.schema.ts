import { z } from 'zod';

export const matchIdParamSchema = z.object({
  id: z.string().trim().min(1).max(64),
});

export const ballsQuerySchema = z.object({
  since: z.coerce.number().int().min(0).default(0),
});

export type MatchIdParams = z.infer<typeof matchIdParamSchema>;
export type BallsQuery = z.infer<typeof ballsQuerySchema>;
