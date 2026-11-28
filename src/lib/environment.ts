/**
 * Build/runtime information for static hosts (GitHub Pages).
 *
 * A static build has no Express backend. When no external API base is
 * configured, the app must be explicit that it is a browser-only demo and must
 * not attempt server calls that would 404 on github.io.
 */

const configuredApiBase = (import.meta.env.VITE_API_BASE_URL ?? '')
  .trim()
  .replace(/\/+$/, '');

function isGitHubPagesHost(): boolean {
  if (typeof window === 'undefined') return false;
  const host = window.location.hostname.toLowerCase();
  return host === 'github.io' || host.endsWith('.github.io');
}

export const hasConfiguredApi = configuredApiBase.length > 0;

export const isStaticHost =
  import.meta.env.VITE_STATIC_HOST === 'true' || isGitHubPagesHost();

/** Static hosting without a configured backend: browser-only demo mode. */
export const isDemoOnlyStaticHost = isStaticHost && !hasConfiguredApi;

export const STATIC_DEMO_NOTICE =
  'GitHub Pages 版はデモモード（ブラウザ内のみ）です。実際の解析・AI音声・ライブ通話にはローカルサーバーが必要です。';

/** Resolve a server endpoint without hard-coding the origin in fetch callers. */
export function apiUrl(path: string): string {
  if (!path.startsWith('/api/')) {
    throw new Error(`Invalid API path: ${path}`);
  }
  return hasConfiguredApi ? `${configuredApiBase}${path}` : path;
}
