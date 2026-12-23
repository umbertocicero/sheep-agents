/** Il nome del file principale cambia a ogni versione pubblicata. */
export function versionIn(html: string): string | null {
  return /assets\/index-([\w-]+)\.js/.exec(html)?.[1] ?? null;
}
