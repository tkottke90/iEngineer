import z from 'zod';
import { jsonCodec } from '../utils/zod.utils.js';

export const WebSocketEventBaseSchema = z
  .object({
    type: z.string(),
  })
  .loose();

export const WebsocketEventDataSchema = z.object({
  message: z.string().optional(),
  details: z.record(z.string(), z.any()).optional(),
});

export const WebsocketEventSchema = WebSocketEventBaseSchema.extend(WebsocketEventDataSchema.shape);

export type WebsocketEvent = z.infer<typeof WebsocketEventSchema>;

export const WebSocketEventMessageSchema = jsonCodec(WebsocketEventSchema);
