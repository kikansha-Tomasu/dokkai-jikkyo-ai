import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { spawnMock } = vi.hoisted(() => ({ spawnMock: vi.fn() }));
vi.mock('node:child_process', () => ({ spawn: spawnMock }));

const { ensureWorker } = await import('../server/localLlm.ts');

describe('local LLM worker boot recovery', () => {
  beforeEach(() => {
    spawnMock.mockReset();
    spawnMock.mockImplementation(() => {
      const proc = new EventEmitter() as EventEmitter & {
        stdout: PassThrough;
        stderr: PassThrough;
        stdin: { write: () => boolean };
        killed: boolean;
        kill: () => boolean;
      };
      proc.stdout = new PassThrough();
      proc.stderr = new PassThrough();
      proc.stdin = { write: () => true };
      proc.killed = false;
      proc.kill = () => {
        proc.killed = true;
        // Real child processes emit `exit` asynchronously, after kill() returns.
        // Mirroring that ordering is what the stale-exit guard relies on.
        queueMicrotask(() => proc.emit('exit', null));
        return true;
      };
      return proc;
    });
  });

  it('clears the cached rejected boot promise so a later request can respawn', async () => {
    vi.useFakeTimers();
    try {
      for (let attempt = 1; attempt <= 2; attempt += 1) {
        const boot = ensureWorker();
        // Attach the rejection handler before advancing timers: otherwise
        // Node reports an unhandled rejection during timer execution.
        const assertion = expect(boot).rejects.toThrow(/boot timed out/);
        await vi.advanceTimersByTimeAsync(30_000);
        await assertion;
        expect(spawnMock).toHaveBeenCalledTimes(attempt);
      }
    } finally {
      vi.useRealTimers();
    }
  });

  it('ignores a late exit/error from a timed-out worker after a replacement spawns', async () => {
    vi.useFakeTimers();
    try {
      const first = ensureWorker();
      const firstAssertion = expect(first).rejects.toThrow(/boot timed out/);
      const firstProc = spawnMock.mock.results[0].value as EventEmitter & {
        emit: (event: string, ...args: unknown[]) => boolean;
      };
      await vi.advanceTimersByTimeAsync(30_000);
      await firstAssertion;
      await Promise.resolve(); // let the killed worker's late exit land

      const second = ensureWorker();
      const secondProc = spawnMock.mock.results[1].value as EventEmitter & {
        emit: (event: string, ...args: unknown[]) => boolean;
        killed: boolean;
      };

      // Both late events belong to the first worker and must not clear the
      // replacement's cached proc/promise.
      firstProc.emit('exit', null);
      firstProc.emit('error', new Error('late stale error'));

      const reused = ensureWorker();
      expect(spawnMock).toHaveBeenCalledTimes(2);
      expect(reused).toBe(second);
      expect(secondProc.killed).toBe(false);

      const secondAssertion = expect(second).rejects.toThrow(/exited/);
      secondProc.emit('exit', 0);
      await secondAssertion;
    } finally {
      vi.useRealTimers();
    }
  });
});
