// Lets config.ts write process.env.NAME in full, which Next.js needs to inline the value.
declare namespace NodeJS {
  interface ProcessEnv {
    readonly NEXT_PUBLIC_APP_NAME?: string;
    readonly NEXT_PUBLIC_APP_URL?: string;
    readonly NEXT_PUBLIC_SOCKET_URL?: string;
    readonly NEXT_PUBLIC_SENTRY_DSN?: string;
    readonly API_ORIGIN?: string;
    readonly PROXY_SECRET?: string;
  }
}

// Next.js only declares *.module.css.
declare module '*.css';
