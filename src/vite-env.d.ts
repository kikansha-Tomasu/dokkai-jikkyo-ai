/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Origin or URL prefix to append `/api/...` to (e.g. https://api.example.test). */
  readonly VITE_API_BASE_URL?: string;
  /** Set to 'true' by static-host builds that have no bundled Express server. */
  readonly VITE_STATIC_HOST?: string;
  /** Vite base path for repository subpaths (e.g. /dokkai-jikkyo-ai/). */
  readonly VITE_BASE_PATH?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
