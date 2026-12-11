import { z } from 'zod';
import { LoggerConfigSchema } from '@tkottke90/logger';

const ApiConfig = z.object({
  port: z.number().positive(),
  host: z.string().default('127.0.0.1')
})

const ConfigSchema = z.object({
  api: ApiConfig,
  logging: LoggerConfigSchema
})

export default ConfigSchema;