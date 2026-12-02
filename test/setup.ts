import logger from '../src/lib/logger';

// Keep test output readable: the shared app logger writes nothing during tests.
// Run with LOG_LEVEL set (e.g. `LOG_LEVEL=debug npm test`) to see its output while debugging.
if (!process.env.LOG_LEVEL) {
  logger.level = 'silent';
}
