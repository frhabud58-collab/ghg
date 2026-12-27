import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import * as schema from './schema.ts';

declare global {
  var _postgresPool: Pool | undefined;
}

export const createPool = () => {
  if (!global._postgresPool) {
    global._postgresPool = new Pool({
      host: process.env['SQL_HOST'],
      user: process.env['SQL_USER'],
      password: process.env['SQL_PASSWORD'],
      database: process.env['SQL_DB_NAME'],
      max: 10,
      idleTimeoutMillis: 30000,
      connectionTimeoutMillis: 15000,
      keepAlive: true,
    });

    global._postgresPool.on('error', (err: Error & { code?: string }) => {
      const code = err?.code ?? '';
      const msg = err?.message ?? '';
      const isExpectedIdleDisconnect =
        code === '57P01' ||
        code === '57P02' ||
        code === '57P03' ||
        code === '08006' ||
        code === '08003' ||
        code === 'ECONNRESET' ||
        code === 'EPIPE' ||
        /terminating connection due to administrator command|Connection terminated unexpectedly/i.test(
          msg,
        );
      if (isExpectedIdleDisconnect) {
        // Cloud SQL scale-to-zero or maintenance closed an idle socket; pg.Pool replaces it on next query
        return;
      }
      console.error('SQL pool error:', msg || 'Unknown idle client error');
    });
  }
  return global._postgresPool;
};

export const pool = createPool();
export const db = drizzle(pool, { schema });
