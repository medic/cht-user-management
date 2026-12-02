import { describe, expect, it } from 'vitest';

import type { JobSettings } from '../settings';
import { MemoryJobStore, type HierarchyJob } from './jobs';
import { JobRunner, type RunnerDeps } from './runner';

const settings: JobSettings = {
  maxSentinelBacklog: 7000,
  recheckSeconds: 900,
  ttlSeconds: 86_400,
  workDir: '/tmp/unused',
  archiveDir: '/tmp/unused',
  timeoutSeconds: 60,
  chtConfHeapMb: 256,
  maxRunningJobs: 1
};

const job = (instanceId: string, status: HierarchyJob['status'] = 'queued'): HierarchyJob => ({
  id: `${instanceId}-job`,
  kind: 'move',
  instanceId,
  createdBy: 'manager',
  request: {},
  branch: { placeId: 'place', placeName: 'Place', lineage: [] },
  status,
  attempts: 0,
  createdAt: '2026-12-01T08:00:00.000Z',
  updatedAt: '2026-12-01T08:00:00.000Z',
  ...(status === 'postponed' ? { postponed: { reason: 'instance_down' as const, nextCheckAt: '2099-01-01T00:00:00.000Z' } } : {})
});

// Runs no real job: each records that it started, then waits until finish() is called for its instance
class GatedRunner extends JobRunner {
  readonly started: string[] = [];
  private readonly gates = new Map<string, () => void>();

  constructor(
    private readonly jobs: MemoryJobStore,
    maxRunningJobs: number
  ) {
    super({ store: jobs, settings: { ...settings, maxRunningJobs } } as unknown as RunnerDeps);
  }

  override async run(job: HierarchyJob): Promise<HierarchyJob> {
    this.started.push(job.instanceId);
    await new Promise<void>((resolve) => this.gates.set(job.instanceId, resolve));
    return this.jobs.save({ ...job, status: 'done' });
  }

  finish(instanceId: string): void {
    this.gates.get(instanceId)!();
  }
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 10));

async function storeWith(...jobs: HierarchyJob[]): Promise<MemoryJobStore> {
  const store = new MemoryJobStore();
  for (const j of jobs) await store.save(j);
  return store;
}

describe('running jobs on several instances', () => {
  it('runs another instance’s job while a long one runs, up to MAX_RUNNING_JOBS', async () => {
    const runner = new GatedRunner(await storeWith(job('migori'), job('kisumu'), job('nairobi')), 2);

    const first = runner.tick();
    await settle();
    expect(runner.started).toEqual(['migori', 'kisumu']);

    // Kisumu's slot goes on to Nairobi while Migori still runs
    runner.finish('kisumu');
    await settle();
    expect(runner.started).toEqual(['migori', 'kisumu', 'nairobi']);

    runner.finish('nairobi');
    runner.finish('migori');
    await first;
  });

  it('leaves other instances waiting while a long job holds the only slot', async () => {
    const runner = new GatedRunner(await storeWith(job('migori'), job('kisumu')), 1);

    const first = runner.tick();
    await settle();
    // a later tick finds no slot free
    await runner.tick();
    expect(runner.started).toEqual(['migori']);

    runner.finish('migori');
    await settle();
    expect(runner.started).toEqual(['migori', 'kisumu']);
    runner.finish('kisumu');
    await first;
  });

  it('never runs two jobs of one instance at once, even across overlapping ticks', async () => {
    const store = await storeWith(job('migori'));
    await store.save({ ...job('migori'), id: 'migori-second' });
    const runner = new GatedRunner(store, 2);

    const first = runner.tick();
    await settle();
    await runner.tick();
    expect(runner.started).toEqual(['migori']);

    runner.finish('migori');
    await first;
  });

  it('passes over an instance with nothing due, so it doesn’t keep the slot from others', async () => {
    const runner = new GatedRunner(await storeWith(job('migori', 'postponed'), job('kisumu')), 1);

    const first = runner.tick();
    await settle();
    expect(runner.started).toEqual(['kisumu']);
    runner.finish('kisumu');
    await first;
  });
});
