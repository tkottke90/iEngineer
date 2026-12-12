import { z } from 'zod';
import { LoggerConfigSchema } from '@tkottke90/logger';

export const ApiConfig = z.object({
  port: z.number().positive(),
  host: z.string()
}).default({
  port: 3000,
  host: '127.0.0.1'
})

export const LoggerConfig = LoggerConfigSchema.default({
  level: 'info',
  console: {
    enabled: true
  }
})

const ConfigSchema = z.object({
  api: ApiConfig,
  logging: LoggerConfig
})

export default ConfigSchema;

export type AppConfig = z.infer<typeof ConfigSchema>;