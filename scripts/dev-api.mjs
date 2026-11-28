// Local development must opt in explicitly. An unset NODE_ENV is treated as
// production (fail-close) by server/index.ts, so the dev script sets it here
// instead of relying on a shell-specific inline `NODE_ENV=...` prefix.
// Explicit values are preserved (including an empty string) so this wrapper
// can never weaken a deliberate runtime configuration. `test` is the one
// exception: server/index.ts intentionally refuses to listen under it.
const configuredNodeEnv = process.env.NODE_ENV;
if (configuredNodeEnv === undefined) {
  process.env.NODE_ENV = 'development';
} else if (configuredNodeEnv.trim().toLowerCase() === 'test') {
  console.warn('[dev-api] NODE_ENV=test disables listening; using development for npm run dev.');
  process.env.NODE_ENV = 'development';
}
await import('../server/index.ts');
