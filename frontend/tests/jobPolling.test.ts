import { expect, test } from 'bun:test';
import { pollDuplicateScan, pollJob } from '../src/lib/jobPolling';
import type { Job } from '../src/lib/types';

const job = (status: Job['status']): Job => ({ id: 1, kind: 'scan', status, total: 0, processed: 0, message: null, error: null, created_at: '', updated_at: '' });

test('the duplicate check still running after 120 reads is handed off with its exact job id', async () => {
  const ids: number[] = [];
  const signal = new AbortController().signal;
  expect(await pollDuplicateScan(1, job('pending'), async id => { ids.push(id); return job('running'); }, signal,
    { wait: async ms => { expect(ms).toBe(500); } })).toEqual({ status: 'continuing' });
  expect(ids).toEqual(Array(120).fill(1));
  expect(await pollDuplicateScan(1, null, async () => job('done'), signal, { wait: async () => {} }))
    .toEqual({ status: 'done', job: job('done') });
});

test('duplicate status failure, missing answer, and a recorded error never report success', async () => {
  const signal = new AbortController().signal;
  const options = { polls: 1, wait: async () => {} };
  expect(await pollDuplicateScan(1, job('running'), async () => { throw new Error('offline'); }, signal, options))
    .toEqual({ status: 'unavailable' });
  expect(await pollDuplicateScan(1, job('running'), async () => null, signal, options)).toEqual({ status: 'unavailable' });
  expect(await pollDuplicateScan(1, job('running'), async () => ({ ...job('done'), id: 2 }), signal, options))
    .toEqual({ status: 'unavailable' });
  expect(await pollDuplicateScan(1, job('running'), async () => job('error'), signal, options))
    .toEqual({ status: 'error', job: job('error') });
});

test('leaving the duplicates view discards a late done result', async () => {
  const controller = new AbortController();
  const result = await pollDuplicateScan(1, job('pending'), async () => {
    controller.abort();
    return job('done');
  }, controller.signal, { wait: async () => {} });
  expect(result).toEqual({ status: 'cancelled' });
});

test('polling remains attached past 600 active responses and completes only at terminal status', async () => {
  let reads = 0;
  const seen: string[] = [];
  const result = await pollJob({
    jobId: 1, read: async () => job(++reads > 605 ? 'done' : 'running'),
    onJob: current => seen.push(current.status), onConnection: () => {},
    wait: async () => {},
  });
  expect(reads).toBe(606);
  expect(result?.status).toBe('done');
  expect(seen.at(-2)).toBe('running');
});

test('connection loss and missing status are retried without pretending the job is idle', async () => {
  let reads = 0;
  const states: string[] = [];
  const result = await pollJob({
    jobId: 1, read: async () => {
      reads++;
      if (reads === 1) throw new Error('offline');
      if (reads === 2) return null;
      return job(reads === 3 ? 'running' : 'error');
    },
    onJob: () => {}, onConnection: state => states.push(state), wait: async () => {},
  });
  expect(result?.status).toBe('error');
  expect(states).toContain('retrying');
  expect(reads).toBe(4);
});

test('unmount cancellation prevents late responses updating the UI', async () => {
  const controller = new AbortController();
  let resolve!: (job: Job) => void;
  const values: Job[] = [];
  const request = pollJob({
    jobId: 1, signal: controller.signal, read: () => new Promise(done => { resolve = done; }),
    onJob: current => values.push(current), onConnection: () => {}, wait: async () => {},
  });
  controller.abort();
  resolve(job('done'));
  expect(await request).toBeNull();
  expect(values).toEqual([]);
});

test('discovery reconnects to persisted active work and resolves an empty history', async () => {
  const ids: (number | undefined)[] = [];
  const result = await pollJob({
    read: async id => { ids.push(id); return job(ids.length === 1 ? 'running' : 'done'); },
    onJob: () => {}, onConnection: () => {}, wait: async () => {},
  });
  expect(ids).toEqual([undefined, 1]);
  expect(result?.status).toBe('done');
  expect(await pollJob({ read: async () => null, onJob: () => {}, onConnection: () => {} })).toBeNull();
});
