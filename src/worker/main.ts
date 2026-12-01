import { config } from 'dotenv';

config();

import { ChtConfWorker } from './cht-conf-worker';
import { WorkerConfig, checkRedisConnection } from '../config/config-worker';
import logger from '../lib/logger';

(async () => {
  const { chtConfQueueName, redisConnection } = WorkerConfig;
  await checkRedisConnection();
  ChtConfWorker.processQueue(
    chtConfQueueName, 
    redisConnection
  );
  logger.info('🚀 CHT Conf Worker is listening');
})();
