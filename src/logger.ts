import pino from 'pino';
import { config } from './config';

export const logger = pino({
  level: config.nodeEnv === 'test' ? 'silent' : 'info',
  transport: config.nodeEnv === 'development'
    ? { target: 'pino/file', options: { destination: 1 } }
    : undefined,
  redact: ['req.headers.authorization', '*.password', '*.password_hash', '*.private_token'],
  serializers: {
    err: pino.stdSerializers.err,
  },
});
