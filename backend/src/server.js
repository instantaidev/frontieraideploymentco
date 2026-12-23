// Process entry point: config -> Supabase client -> production startup checks -> listen on $PORT.

import { pathToFileURL } from 'node:url';
import { loadConfig, ConfigError } from './config.js';
import { createDb } from './db.js';
import { buildApp } from './app.js';
import { createLogger, errorClass, stackFrames } from './logger.js';

/**
 * AC-15(c): in production the configured GLOBAL_DAILY_CAP must equal the cap the database
 * enforces (public.global_daily_cap()). Throws on mismatch or if the DB cannot be read.
 */
export async function verifyGlobalCap(config, db) {
  const dbCap = await db.getGlobalCap();
  if (!Number.isInteger(dbCap) || dbCap !== config.globalDailyCap) {
    const err = new Error('GLOBAL_DAILY_CAP does not match the database');
    err.name = 'GlobalCapMismatch';
    throw err;
  }
  return dbCap;
}

/** SR-44: log the error class and stack frames only (no message, no request data), then exit. */
export function installCrashHandlers(logger, exit = (code) => process.exit(code)) {
  const onFatal = (err) => {
    logger.log({ severity: 'CRITICAL', event: 'crash', errorClass: errorClass(err), stack: stackFrames(err) });
    exit(1);
  };
  process.on('uncaughtException', onFatal);
  process.on('unhandledRejection', onFatal);
  return onFatal;
}

export async function main({ env = process.env, logger = createLogger(), exit = (c) => process.exit(c) } = {}) {
  installCrashHandlers(logger, exit);

  let config;
  try {
    config = loadConfig(env);
  } catch (err) {
    if (err instanceof ConfigError) {
      logger.log({ severity: 'CRITICAL', event: 'config_invalid', configErrors: err.names });
    } else {
      logger.log({ severity: 'CRITICAL', event: 'config_invalid', errorClass: errorClass(err) });
    }
    exit(1);
    return undefined;
  }

  const db = createDb(config.supabase);

  if (config.production) {
    try {
      await verifyGlobalCap(config, db);
    } catch (err) {
      logger.log({ severity: 'CRITICAL', event: 'startup_failed', errorClass: errorClass(err), dbCode: err?.code });
      await db.close().catch(() => {});
      exit(1);
      return undefined;
    }
  }

  const app = buildApp({ config, db, logger });
  await app.listen({ host: '0.0.0.0', port: config.port });
  logger.info({ event: 'listening', port: config.port, nodeEnv: config.nodeEnv, globalDailyCap: config.globalDailyCap });

  const shutdown = async () => {
    logger.info({ event: 'shutdown' });
    try {
      await app.close();
      await db.close();
    } finally {
      exit(0);
    }
  };
  process.once('SIGTERM', shutdown);
  process.once('SIGINT', shutdown);
  return app;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  main();
}
