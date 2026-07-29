import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import compression from 'compression';
import rateLimit from 'express-rate-limit';
import pinoHttp from 'pino-http';
import fs from 'fs';
import path from 'path';
import YAML from 'yaml';
import swaggerUi from 'swagger-ui-express';
import { config } from './config';
import { logger } from './logger';
import { errorHandler } from './middleware/errorHandler';
import { requestId } from './middleware/requestId';
import candidateRoutes from './routes/candidate';
import reviewerRoutes from './routes/reviewer';

const app = express();

// core middleware
app.use(helmet());
app.use(cors());
app.use(compression());
app.use(express.json({ limit: '1mb' }));
app.use(requestId);

if (config.nodeEnv !== 'test') {
  app.use(pinoHttp({ logger, autoLogging: { ignore: (req) => (req as any).url === '/health' } }));
}

// rate limiting
const generalLimiter = rateLimit({
  windowMs: config.rateLimit.windowMs,
  max: config.rateLimit.maxGeneral,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: { code: 'RATE_LIMITED', message: 'Too many requests' } },
});

// tighter limit on submissions — this is the abuse surface
const submissionLimiter = rateLimit({
  windowMs: config.rateLimit.windowMs,
  max: config.rateLimit.maxSubmission,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => req.params.token || req.ip || 'unknown',
  message: { error: { code: 'RATE_LIMITED', message: 'Submission rate limit exceeded' } },
});

app.use('/api/', generalLimiter);
app.use('/api/v1/submissions/:token', submissionLimiter);

// swagger docs
try {
  const openapiPath = path.join(__dirname, '..', 'openapi.yaml');
  if (fs.existsSync(openapiPath)) {
    const spec = YAML.parse(fs.readFileSync(openapiPath, 'utf8'));
    app.use('/docs', swaggerUi.serve, swaggerUi.setup(spec));
  }
} catch {
  logger.warn('Could not load openapi.yaml for /docs');
}

// health check
app.get('/health', (_req, res) => {
  res.json({ status: 'ok', timestamp: new Date().toISOString() });
});

// routes
app.use('/api/v1', candidateRoutes);
app.use('/api/v1', reviewerRoutes);

// error handler must be last
app.use(errorHandler);

export default app;
