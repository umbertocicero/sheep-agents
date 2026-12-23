/** Il database vero dei test: la stessa lingua SQL di quello di Cloudflare. */
declare module 'node:sqlite' {
  export class DatabaseSync {
    constructor(path: string);
    prepare(sql: string): { all(...args: (string | number | null)[]): Record<string, unknown>[] };
  }
}
