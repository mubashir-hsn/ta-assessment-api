import dotenv from 'dotenv';
dotenv.config();

export const config = {
  port: parseInt(process.env.PORT || '3000', 10),
  nodeEnv: process.env.NODE_ENV || 'development',

  db: {
    host: process.env.DB_HOST || 'localhost',
    port: parseInt(process.env.DB_PORT || '5432', 10),
    user: process.env.DB_USER || 'postgres',
    password: process.env.DB_PASSWORD || 'postgres',
    database: process.env.DB_NAME || 'ta_assessment',
  },

  redis: {
    host: process.env.REDIS_HOST || 'localhost',
    port: parseInt(process.env.REDIS_PORT || '6379', 10),
  },

  jwt: {
    secret: process.env.JWT_SECRET || 'dev-secret-change-in-prod',
    expiresIn: parseInt(process.env.JWT_EXPIRES_IN_SECONDS || '7200', 10), // 2 hours in seconds
    refreshExpiresIn: parseInt(process.env.JWT_REFRESH_EXPIRES_IN_SECONDS || '604800', 10), // 7 days
  },

  rateLimit: {
    windowMs: 15 * 60 * 1000,
    maxGeneral: 100,
    maxSubmission: 5, // much tighter for submissions — the abuse surface
  },

  // allowlisted URL schemes for work_link validation
  allowedSchemes: ['http:', 'https:'],
};
