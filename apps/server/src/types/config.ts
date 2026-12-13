import { z } from 'zod';
import { LoggerConfigSchema } from '@tkottke90/logger';

export const ApiConfig = z.object({
  port: z.number().positive(),
  host: z.string()
}).default({
  port: 3000,
  host: '127.0.0.1'
})

export const AuthConfigSchema = z.object({
  open_id_config: z.url().optional(),
  client: z.string().optional(),
  secret: z.string().optional(),
  callbackUrl: z.url()
}).default({
  client: '',
  secret: '',
  callbackUrl: 'http://localhost:3000/api/v1/auth/code'
});

export const DatabaseConfigSchema = z.object({
  url: z.string(),
  name: z.string(),
  username: z.string(),
  password: z.string()
}).default({
  url: 'postgres://localhost:5432',
  name: 'iracing_engineer',
  username: '${DATABASE_USERNAME}',
  password: '${DATABASE_PASSWORD}',
})

export const LoggerConfig = LoggerConfigSchema.default({
  baseUrl: '',
  level: 'info',
  console: {
    enabled: true,
    level: 'info'
  },
  file: {
    log: {
      enabled: false,
      filename: 'log.jsonl',
      level: 'info'
    },
    error: {
      enabled: false,
      filename: 'log.jsonl',
      level: 'foobar'
    }
  }
})

const ConfigSchema = z.object({
  api: ApiConfig,
  auth: AuthConfigSchema,
  database: DatabaseConfigSchema,
  logging: LoggerConfig
})

export default ConfigSchema;

export type AppConfig = z.infer<typeof ConfigSchema>;