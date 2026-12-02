import axios from 'axios';
import { spawn } from 'child_process';
import { Worker, Job, DelayedError, ConnectionOptions, MinimalJob } from 'bullmq';
import { DateTime } from 'luxon';

import Auth from '../lib/authentication';
import { HierarchyAction } from '../lib/manage-hierarchy';
import logger from '../lib/logger';
import { env } from 'process';

export interface ChtConfJobData {
  sourceId: string;
  destinationId: string;
  action: HierarchyAction;
  sessionToken: string;
  instanceUrl: string;
}

export interface PostponeReason {
  reason: string;
}

export type JobResult = { success: boolean; message: string };

export class ChtConfWorker {
  private static readonly DELAY_IN_MILLIS = 4 * 60 * 60 * 1000;       // 4 hours
  private static readonly MAX_TIMEOUT_IN_MILLIS = 4 * 60 * 60 * 1000; // 4 hours
  private static readonly MAX_CONCURRENCY = 1;              // Limit concurrency to 1 job at a time
  private static readonly MAX_SENTINEL_BACKLOG = 7000;      // ensure we don't take down the server
  private static readonly DEFAULT_MAX_OLD_SPACE_MB = 1024;  // heap available to the cht-conf child process
  static worker: Worker;

  public static processQueue(queueName: string, connection: ConnectionOptions) {
    this.worker = new Worker(
      queueName,
      this.handleJob,
      {
        connection,
        concurrency: this.MAX_CONCURRENCY,
        settings: {
          backoffStrategy: this.handleRetryBackoff,
        }
      }
    );
  }

  public static async close() {
    const client = await this.worker?.client;
    if (client?.status !== 'end') {
      await this.worker?.close(true);
    }
  }

  private static handleJob = async (job: Job, processingToken?: string): Promise<boolean> => {
    const jobData: ChtConfJobData = job.data;

    // Ensure server availability
    const postponseReason = await this.shouldPostpone(jobData);
    if (postponseReason) {
      await this.postpone(job, postponseReason.reason, processingToken);
      throw new DelayedError();
    }

    const result = await this.processChtConfJob(job);
    if (!result.success) {
      const errorMessage = `Job ${job.id} failed with the following error: ${result.message}`;
      this.logWithTimestamp(job, errorMessage, 'error');
      throw new Error(errorMessage);
    }

    logger.info({ jobId: job.id }, 'Job completed successfully');
    return true;
  };

  private static handleRetryBackoff = (
    attemptsMade: number, type: string | undefined, err: Error | undefined, job: MinimalJob | undefined
  ): number => {
    const { retryTimeFormatted } = this.computeRetryTime();

    const fullMessage = `Job ${job?.id} will retry at ${retryTimeFormatted}.\
    Attempt Number: ${attemptsMade + 1}. Due to failure: ${type}: ${err?.message}`;

    this.logWithTimestamp(job, fullMessage);
    return this.DELAY_IN_MILLIS;
  };

  private static async shouldPostpone(jobData: ChtConfJobData): Promise<PostponeReason | undefined> {
    try {
      let threshold = this.MAX_SENTINEL_BACKLOG;
      if (env.MAX_SENTINEL_BACKLOG && Number.isInteger(env.MAX_SENTINEL_BACKLOG)) {
        threshold = parseInt(env.MAX_SENTINEL_BACKLOG);
      }

      const { instanceUrl } = jobData;
      const response = await ChtConfWorker.fetchMonitoringApi(instanceUrl);
      const sentinelBacklog = response.data.sentinel?.backlog;
      logger.info({ sentinelBacklog, threshold }, 'Sentinel backlog');

      return sentinelBacklog > threshold
        ? { reason: `Sentinel backlog too high at ${sentinelBacklog}` }
        : undefined;
    } catch (err: any) {
      const errorMessage = err.response?.data?.error?.message || err.response?.error || err?.message;
      logger.error({ err, reason: errorMessage }, 'Error fetching monitoring data');

      // Handle server unavailability (HTTP 500 errors)
      if (err.response?.status === 500) {
        logger.warn('Server error encountered, postponing job');
        return { reason: `Server error encountered: ${errorMessage}` };
      }
      return undefined;
    }
  }

  private static fetchMonitoringApi(instanceUrl: string) {
    return axios.get(`${instanceUrl}/api/v2/monitoring`);
  }

  private static async processChtConfJob(job: Job): Promise<JobResult> {
    try {
      const jobData: ChtConfJobData = job.data;

      if (!jobData.sessionToken) {
        return { success: false, message: 'Missing session token' };
      }

      const decodedToken = Auth.createWorkerSession(jobData.sessionToken);
      const token = decodedToken.sessionToken.replace('AuthSession=', '');

      const command = 'cht';
      const args = this.buildCommandArgs(jobData, token);

      this.logCommand(command, args);
      await this.executeCommand(command, args, job);

      return { success: true, message: `Job processing completed.` };
    } catch (error) {
      return { success: false, message: error as string };
    }
  }

  private static buildCommandArgs(data: ChtConfJobData, decodedToken: string): string[] {
    return [
      `--url=${data.instanceUrl}`,
      `--session-token=${decodedToken}`,
      '--force',
      getConfActionName(),
      'upload-docs',
      '--',
      ...getActionArgs(),
    ];

    function getConfActionName() {
      switch (data.action) {
      case 'delete':
        return 'delete-contacts';
      case 'merge':
        return 'merge-contacts';
      default:
        return 'move-contacts';
      }
    }

    function getActionArgs() {
      switch (data.action) {
      case 'delete':
        return [`--contacts=${data.sourceId}`, '--disable-users'];
      case 'merge':
        return [`--sources=${data.sourceId}`, `--destination=${data.destinationId}`, '--merge-primary-contacts', '--disable-users'];
      default:
        return [`--contacts=${data.sourceId}`, `--parent=${data.destinationId}`];
      }
    }
  }

  /*
  cht-conf large batches can exhaust the child process' heap
  */
  private static buildCommandEnv(): typeof env {
    const heapSizeInMb = parseInt(env.CHT_CONF_MAX_OLD_SPACE_MB || '') || this.DEFAULT_MAX_OLD_SPACE_MB;
    const nodeOptions = [env.NODE_OPTIONS, `--max-old-space-size=${heapSizeInMb}`]
      .filter(Boolean)
      .join(' ');
    return { ...env, NODE_OPTIONS: nodeOptions };
  }

  private static logCommand(command: string, args: string[]): void {
    const maskedArgs = args.map(arg => arg.startsWith('--session-token=') ? '--session-token=********' : arg);
    logger.info({ command: `${command} ${maskedArgs.join(' ')}` }, 'Executing command');
  }

  private static async executeCommand(command: string, args: string[], job: Job): Promise<void> {
    return new Promise((resolve, reject) => {
      const chtProcess = spawn(command, args, { env: this.buildCommandEnv() });
      let lastOutput = '';

      const timeout = setTimeout(() => {
        chtProcess.kill();
        reject(new Error('cht-conf timed out'));
      }, this.MAX_TIMEOUT_IN_MILLIS);

      chtProcess.stdout.on('data', data => {
        lastOutput = data.toString();
        this.logWithTimestamp(job, `cht-conf output: ${data.toString()}`);
      });

      chtProcess.stderr.on('data', error => {
        lastOutput = error.toString();
        this.logWithTimestamp(job, `cht-conf error: ${error.toString()}`);
      });

      chtProcess.on('close', (code, signal) => {
        clearTimeout(timeout);
        if (code === 0) {
          resolve();
          return;
        }
        reject(new Error(
          `CHT command exited with code ${code}${signal ? ` (signal ${signal})` : ''}. Last output: ${lastOutput}`
        ));
      });

      chtProcess.on('error', error => {
        clearTimeout(timeout);
        this.logWithTimestamp(job, `cht-conf process error: ${error.toString()}`);
        reject(error);
      });
    });
  }

  private static async postpone(job: Job, retryMessage: string, processingToken?: string): Promise<void> {
    const { retryTimeFormatted, retryTime } = this.computeRetryTime();
    this.logWithTimestamp(job, `Job ${job.id} postponed until ${retryTimeFormatted}. Reason: ${retryMessage}.`);
    await job.moveToDelayed(retryTime.toMillis(), processingToken);
  }

  private static computeRetryTime(): { retryTime: DateTime; retryTimeFormatted: string } {
    const retryTime = DateTime.now().plus({ milliseconds: this.DELAY_IN_MILLIS });
    const retryTimeFormatted = retryTime.toLocaleString(DateTime.TIME_SIMPLE);
    return { retryTime, retryTimeFormatted };
  }

  private static logWithTimestamp(job: Job | MinimalJob | undefined, message: string, level: 'info' | 'error' = 'info'): void {
    const timestamp = DateTime.now().toISO();
    job?.log(`[${timestamp}] ${message}`);
    logger[level]({ jobId: job?.id }, message);
  }
}
