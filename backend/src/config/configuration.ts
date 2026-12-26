export default () => ({
  nodeEnv: process.env.NODE_ENV || 'development',
  port: parseInt(process.env.PORT || '3001', 10),
  apiPrefix: process.env.API_PREFIX || 'api/v1',
  frontendUrl: process.env.FRONTEND_URL || 'http://localhost:3000',
  database: {
    url: process.env.DATABASE_URL,
  },
  jwt: {
    accessSecret: process.env.JWT_ACCESS_SECRET || 'dev_access_secret_change_me_32_chars_min',
    accessExpiresIn: process.env.JWT_ACCESS_EXPIRES_IN || '15m',
    refreshSecret: process.env.JWT_REFRESH_SECRET || 'dev_refresh_secret_change_me_32_chars_min',
    refreshExpiresIn: process.env.JWT_REFRESH_EXPIRES_IN || '7d',
  },
  googleMaps: {
    apiKey: process.env.GOOGLE_MAPS_API_KEY || '',
  },
  scraper: {
    maxPages: parseInt(process.env.SCRAPER_MAX_PAGES || '20', 10),
    maxDepth: parseInt(process.env.SCRAPER_MAX_DEPTH || '2', 10),
    timeoutMs: parseInt(process.env.SCRAPER_TIMEOUT_MS || '25000', 10),
    concurrency: parseInt(process.env.SCRAPER_CONCURRENCY || '2', 10),
    maxBodyBytes: parseInt(process.env.SCRAPER_MAX_BODY_BYTES || '2097152', 10),
    userAgent:
      process.env.SCRAPER_USER_AGENT ||
      'EveryViewBot/1.0 (+https://evereview.app)',
  },
  queue: {
    driver: process.env.QUEUE_DRIVER || 'in_process',
    redisHost: process.env.REDIS_HOST || 'localhost',
    redisPort: parseInt(process.env.REDIS_PORT || '6379', 10),
  },
  logLevel: process.env.LOG_LEVEL || 'debug',
});
