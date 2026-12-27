import { describe, expect, it } from 'vitest';
import { runNetMatch } from '../src/lab/netMatch';
import { netProblems, summarizeNet } from '../src/lab/netSummary';

describe('stanza online con collegamenti cattivi', () => {
  it('le partite finiscono, senza più di un vincitore e senza lasciare indietro nessuno', () => {
    const all = Array.from({ length: 4 }, (_, i) => runNetMatch(i + 1, ['wifi', 'treno', 'lento', 'mobile', 'treno', 'treno']));
    expect(netProblems(all)).toEqual([]);
    expect(all.flatMap((m) => m.phones).reduce((n, p) => n + p.drops, 0)).toBeGreaterThan(5);
    const wifi = summarizeNet(all)[0];
    expect(wifi.link).toBe('wifi');
    expect(wifi.lag).toBeLessThan(0.15);
    // Con una rete buona la previsione del proprio movimento non sbaglia mai in modo visibile.
    expect(wifi.jumps).toBeLessThan(0.5);
  }, 60_000);

  it('chi vede in ritardo colpisce comunque ciò che ha nel mirino', () => {
    // Con 8 partite i colpi erano una trentina: bastava qualche messaggio in meno in rete per scendere sotto la soglia.
    const [slow] = summarizeNet(Array.from({ length: 16 }, (_, i) => runNetMatch(i + 1, ['lento', 'lento', 'lento', 'lento'])));
    expect(slow.lag).toBeGreaterThan(0.25);
    expect(slow.onTarget.value).toBeGreaterThan(0.85);
  }, 60_000);

  it('la stessa prova dà sempre lo stesso risultato', () => {
    expect(runNetMatch(3, ['wifi', 'treno'])).toEqual(runNetMatch(3, ['wifi', 'treno']));
  }, 60_000);
});
