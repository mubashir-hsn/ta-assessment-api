import app from './app';
import { config } from './config';
import { logger } from './logger';
import { startWorkers } from './jobs/producer';

const server = app.listen(config.port, () => {
  logger.info({ port: config.port, env: config.nodeEnv }, 'Server started');
});

if (config.nodeEnv !== 'test') {
  try {
    startWorkers();
  } catch (err) {
    logger.warn({ err }, 'Could not start background workers — Redis may not be available');
  }
}

process.on('SIGTERM', () => {
  logger.info('SIGTERM received, shutting down');
  server.close(() => process.exit(0));
});
