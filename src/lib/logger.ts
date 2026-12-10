import pino, { DestinationStream, Logger, LoggerOptions } from 'pino';
import { safeErrSerializer } from './safe-error';

/*
 * The one logger for the app, the worker and fastify.
 * - errors are logged with `logger.error({ err }, 'message')`
 * - `redact` is a second layer for credentials passed in log objects under well-known keys
 * - never put values, objects or errors inside the message text; the message text is never redacted
 *     BAD:   logger.info(`created user ${JSON.stringify(details)}`); // details.password is logged as-is
 *     RISKY: logger.info({ details }, 'created user');               // only keys in SENSITIVE_KEYS are redacted
 *     GOOD:  logger.info({ username: details.username }, 'created user');
 */

const SENSITIVE_KEYS = ['password', 'authorization', 'Authorization', 'cookie', 'Cookie', 'set-cookie',
  'access_token', 'token', 'sessionToken', 'cookieToken', 'client_secret'];

// pino redact paths: matches keys up to 2 levels deep
export const REDACT_PATHS = SENSITIVE_KEYS.flatMap(key => [key, `*.${key}`, `*.*.${key}`]);

const isDevelopment = () => ['dev', 'development'].includes(process.env.NODE_ENV ?? '');

const DEFAULT_LEVEL = 'info';
export const VALID_LEVELS = [...Object.keys(pino.levels.values), 'silent'];

export function createLogger(destination?: DestinationStream): Logger {
  const requestedLevel = process.env.LOG_LEVEL?.trim().toLowerCase() || DEFAULT_LEVEL;
  const isValidLevel = VALID_LEVELS.includes(requestedLevel);

  const options: LoggerOptions = {
    level: isValidLevel ? requestedLevel : DEFAULT_LEVEL,
    timestamp: pino.stdTimeFunctions.isoTime,
    serializers: { err: safeErrSerializer },
    redact: { paths: REDACT_PATHS, censor: '*******' },
  };

  if (!destination && isDevelopment()) {
    options.transport = { target: 'pino-pretty' };
  }

  const logger = destination ? pino(options, destination) : pino(options);
  if (!isValidLevel) {
    logger.warn(
      { logLevel: process.env.LOG_LEVEL, validLevels: VALID_LEVELS },
      'invalid LOG_LEVEL, falling back to info'
    );
  }
  return logger;
}

const logger = createLogger();
export default logger;
