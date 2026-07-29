import type { Knex } from 'knex';
import { config } from '../config';

const knexConfig: Record<string, Knex.Config> = {
  development: {
    client: 'pg',
    connection: {
      host: config.db.host,
      port: config.db.port,
      user: config.db.user,
      password: config.db.password,
      database: config.db.database,
    },
    migrations: {
      directory: __dirname + '/migrations',
      extension: 'ts',
    },
    pool: { min: 2, max: 10 },
  },

  test: {
    client: 'pg',
    connection: {
      host: config.db.host,
      port: config.db.port,
      user: config.db.user,
      password: config.db.password,
      database: config.db.database + '_test',
    },
    migrations: {
      directory: __dirname + '/migrations',
      extension: 'ts',
    },
    pool: { min: 2, max: 5 },
  },

  production: {
    client: 'pg',
    connection: {
      connectionString: process.env.DATABASE_URL,
      ssl: { rejectUnauthorized: false },
    },
    migrations: {
      directory: __dirname + '/migrations',
      extension: 'ts',
    },
    pool: { min: 2, max: 20 },
  },
};

export default knexConfig[config.nodeEnv] || knexConfig.development;
module.exports = knexConfig[config.nodeEnv] || knexConfig.development;
