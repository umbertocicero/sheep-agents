import { afterEach, expect, it, vi } from 'vitest';
import { RoomObject } from '../server/worker';
import { NET } from '../src/net/protocol';

afterEach(() => vi.useRealTimers());

/** Un archivio di Cloudflare finto: ciò che resta scritto occupa spazio, e una sveglia dimenticata non si spegne mai. */
class Disk {
  data = new Map<string, unknown>();
  alarm = 0;
  storage = {
    get: async (k: string) => this.data.get(k),
    put: async (k: string, v: unknown) => void this.data.set(k, v),
    deleteAll: async () => this.data.clear(),
    setAlarm: async (at: number) => void (this.alarm = at),
  };
  blockConcurrencyWhile = <T>(f: () => Promise<T>): Promise<T> => f();
}

it('le stanze create e mai usate non lasciano niente, anche a memoria svuotata', async () => {
  vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
  const disks = Array.from({ length: 300 }, () => new Disk());
  type Args = ConstructorParameters<typeof RoomObject>;
  const wake = async (d: Disk): Promise<RoomObject> => {
    const o = new RoomObject(d as unknown as Args[0], {} as Args[1]);
    await Promise.resolve();
    return o;
  };
  for (const d of disks) {
    const r = await (await wake(d)).fetch(new Request('https://room/create/ABCDE?open'));
    expect(r.ok).toBe(true);
    expect(d.data.size).toBe(1);
  }
  expect(vi.getTimerCount()).toBe(0);
  for (let i = 0; i < 2; i++) {
    for (const d of disks) {
      if (!d.data.size) continue;
      vi.setSystemTime(d.alarm);
      await (await wake(d)).alarm();
    }
    vi.setSystemTime(Date.now() + NET.roomIdle * 1000);
  }
  expect(disks.filter((d) => d.data.size)).toEqual([]);
});
