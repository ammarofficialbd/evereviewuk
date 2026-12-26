import * as Joi from 'joi';

export const validationSchema = Joi.object({
  NODE_ENV: Joi.string().valid('development', 'production', 'test').default('development'),
  PORT: Joi.number().default(3001),
  API_PREFIX: Joi.string().default('api/v1'),
  FRONTEND_URL: Joi.string().default('http://localhost:3000'),
  DATABASE_URL: Joi.string().uri({scheme:['mysql']}).custom((v,h)=>['localhost','127.0.0.1'].includes(new URL(v).hostname) ? v : h.error('any.invalid')).required(),
  JWT_ACCESS_SECRET: Joi.string().min(16).required(),
  JWT_ACCESS_EXPIRES_IN: Joi.string().default('15m'),
  JWT_REFRESH_SECRET: Joi.string().min(16).required(),
  JWT_REFRESH_EXPIRES_IN: Joi.string().default('7d'),
  GOOGLE_MAPS_API_KEY: Joi.string().allow('').optional(),
  SCRAPER_MAX_PAGES: Joi.number().integer().min(1).max(100).default(20),
  SCRAPER_MAX_DEPTH: Joi.number().integer().min(0).max(5).default(2),
  SCRAPER_TIMEOUT_MS: Joi.number().integer().min(3000).max(120000).default(25000),
  SCRAPER_CONCURRENCY: Joi.number().integer().min(1).max(10).default(2),
  SCRAPER_MAX_BODY_BYTES: Joi.number().integer().min(65536).max(10485760).default(2097152),
  QUEUE_DRIVER: Joi.string().valid('in_process', 'bullmq').default('in_process'),
  REDIS_HOST: Joi.string().default('localhost'),
  REDIS_PORT: Joi.number().default(6379),
  LOG_LEVEL: Joi.string().default('debug'),
});
