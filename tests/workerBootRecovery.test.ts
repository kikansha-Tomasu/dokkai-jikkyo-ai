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
        proc.emit('exit', null);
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
});
