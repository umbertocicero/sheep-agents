// Tipi minimi di ciò che Cloudflare dà alle prove: quelli completi si scontrano con i tipi del browser.
declare module 'cloudflare:test' {
  import type { Stub } from '../../server/worker';

  /** Toglie l'oggetto dalla memoria come fa Cloudflare dopo una pausa: aspetta le richieste in corso e tiene l'archivio. */
  export function evictDurableObject(stub: Stub): Promise<void>;
  /** Spegne tutti gli oggetti di colpo, come un guasto o una pubblicazione: i collegamenti cadono, l'archivio resta. */
  export function abortAllDurableObjects(): Promise<void>;
  /** Fa suonare adesso l'allarme in programma; falso se non ce n'è. */
  export function runDurableObjectAlarm(stub: Stub): Promise<boolean>;
  export function runInDurableObject<R>(stub: Stub, fn: (instance: unknown, state: {
    storage: { list(): Promise<Map<string, unknown>>; getAlarm(): Promise<number | null> };
  }) => Promise<R>): Promise<R>;
}
declare module 'cloudflare:workers' {
  export const env: import('../../server/worker').Env;
  /** Il server come lo chiama Cloudflare: ogni richiesta ha la sua vita e finisce. */
  export const exports: { default: { fetch(req: Request): Promise<Response> } };
}
