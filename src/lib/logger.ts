import pino, { DestinationStream, Logger, LoggerOptions } from 'pino';
import { safeErrSerializer } from './safe-error';

/*
 * The one logger for the app, the worker and fastify.
 * - errors are logged with `logger.error({ err }, 'message')`
 * - `redact` is a second layer for credentials passed in log objects under well-known keys
 * - never put values, objects or errors inside the message text; the message text is never redacted
 *     BAD:  logger.info(`created user ${JSON.stringify(details)}`); //details.password is logged as-is
 *     GOOD: logger.info({ username: details.username }, 'created user');
 */

const SENSITIVE_KEYS = ['password', 'authorization', 'Authorization', 'cookie', 'Cookie', 
  'access_token', 'token', 'sessionToken'];

// pino redact paths: matches keys up to 2 levels deep
export const REDACT_PATHS = SENSITIVE_KEYS.flatMap(key => [key, `*.${key}`, `*.*.${key}`]);

const isDevelopment = () => ['dev', 'development'].includes(process.env.NODE_ENV ?? '');

export function createLogger(destination?: DestinationStream): Logger {
  const options: LoggerOptions = {
    level: process.env.LOG_LEVEL || 'info',
    timestamp: pino.stdTimeFunctions.isoTime,
    serializers: { err: safeErrSerializer },
    redact: { paths: REDACT_PATHS, censor: '*******' },
  };

  if (!destination && isDevelopment()) {
    options.transport = { target: 'pino-pretty' };
  }

  return destination ? pino(options, destination) : pino(options);
}

const logger = createLogger();
export default logger;
