import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// Import the helper without loading the developer's real dotenv files.
process.env.API_SKIP_DOTENV = '1';
process.env.API_NO_LISTEN = '1';
const { isProductionEnv, loadEnvironmentFiles } = await import('../server/index.ts');

describe('dotenv isolation for NODE_ENV', () => {
  it('never lets .env.local turn an unset runtime into development', () => {
    const tmpDir = mkdtempSync(join(tmpdir(), 'dokkai-dotenv-'));
    const previousCwd = process.cwd();
    const previousNodeEnv = process.env.NODE_ENV;
    const previousSkipDotenv = process.env.API_SKIP_DOTENV;
    try {
      writeFileSync(join(tmpDir, '.env.local'), 'NODE_ENV=development\n');
      process.chdir(tmpDir);
      delete process.env.API_SKIP_DOTENV;

      delete process.env.NODE_ENV;
      loadEnvironmentFiles(undefined);
      expect(process.env.NODE_ENV).toBeUndefined();

      loadEnvironmentFiles('production');
      expect(process.env.NODE_ENV).toBe('production');

      loadEnvironmentFiles('');
      expect(process.env.NODE_ENV).toBe('');
      expect(isProductionEnv(process.env.NODE_ENV)).toBe(true);
    } finally {
      process.chdir(previousCwd);
      if (previousNodeEnv === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = previousNodeEnv;
      if (previousSkipDotenv === undefined) delete process.env.API_SKIP_DOTENV;
      else process.env.API_SKIP_DOTENV = previousSkipDotenv;
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
