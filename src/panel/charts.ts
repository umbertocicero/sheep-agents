/** Pezzi del pannello: ogni testo passa da `textContent`, perché i dati arrivano da fuori. */

export function el<K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text = ''): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (className) e.className = className;
  if (text) e.textContent = text;
  return e;
}

export interface Series {
  name: string;
  /** Variabile CSS del colore. */
  color: string;
  values: number[];
}

export function card(title: string, note = '', wide = false): HTMLElement {
  const c = el('section', wide ? 'card wide' : 'card');
  c.append(el('h2', '', title));
  if (note) c.append(el('p', 'note', note));
  return c;
}

export const empty = (text: string): HTMLElement => el('p', 'empty', text);

export function table(head: string[], rows: string[][]): HTMLElement {
  const box = el('div', 'scroll');
  const t = el('table');
  const h = t.createTHead().insertRow();
  for (const x of head) h.append(el('th', '', x));
  const body = t.createTBody();
  for (const r of rows) {
    const tr = body.insertRow();
    for (const x of r) tr.insertCell().textContent = x;
  }
  box.append(t);
  return box;
}

/** Gli stessi numeri del grafico, da leggere. */
export function asTable(head: string[], rows: string[][]): HTMLElement {
  const d = el('details');
  d.append(el('summary', '', 'Mostra come tabella'), table(head, rows));
  return d;
}

const tip = (): HTMLElement => document.getElementById('tip')!;

function hover(target: HTMLElement, title: string, rows: { value: string; name: string; color?: string }[]): void {
  target.tabIndex = 0;
  target.setAttribute('aria-label', `${title}: ${rows.map((r) => `${r.name} ${r.value}`).join(', ')}`);
  const show = (): void => {
    const t = tip();
    t.replaceChildren(el('p', '', title), ...rows.map((r) => {
      const d = el('div');
      if (r.color) {
        const k = el('i');
        k.style.background = `var(${r.color})`;
        d.append(k);
      }
      d.append(el('b', '', r.value), r.name);
      return d;
    }));
    t.hidden = false;
    const a = target.getBoundingClientRect();
    const b = t.getBoundingClientRect();
    t.style.left = `${Math.max(8, Math.min(innerWidth - b.width - 8, a.left + a.width / 2 - b.width / 2))}px`;
    t.style.top = `${a.top - b.height - 8 > 8 ? a.top - b.height - 8 : a.bottom + 8}px`;
  };
  const hide = (): void => {
    tip().hidden = true;
  };
  target.addEventListener('pointerenter', show);
  target.addEventListener('focus', show);
  target.addEventListener('pointerleave', hide);
  target.addEventListener('blur', hide);
}

/** Passo della scala: 1, 2 o 5 per una potenza di dieci, mai sotto uno perché si contano cose intere. */
export function scale(max: number): { top: number; step: number } {
  const raw = Math.max(1, max) / 4;
  const p = 10 ** Math.floor(Math.log10(raw));
  const step = Math.max(1, [1, 2, 5, 10].map((k) => k * p).find((s) => s >= raw)!);
  return { step, top: Math.max(step, Math.ceil(max / step) * step) };
}

/** Colonne impilate. `labels` sono i nomi interi, `ticks` ciò che sta sotto l'asse ('' = niente). */
export function columns(labels: string[], ticks: string[], series: Series[]): HTMLElement[] {
  const total = labels.map((_, i) => series.reduce((n, s) => n + s.values[i], 0));
  const { top, step } = scale(Math.max(...total));
  const plot = el('div', 'plot');
  for (let v = 0; v <= top; v += step) {
    const g = el('div', 'grid');
    g.style.bottom = `${(v / top) * 100}%`;
    g.append(el('span', '', v.toLocaleString('it')));
    plot.append(g);
  }
  const cols = el('div', 'cols');
  labels.forEach((label, i) => {
    const c = el('div', 'col');
    // La prima serie sta in basso.
    for (const s of [...series].reverse()) {
      if (!s.values[i]) continue;
      const seg = el('i');
      seg.style.height = `${(s.values[i] / top) * 100}%`;
      seg.style.background = `var(${s.color})`;
      c.append(seg);
    }
    if (ticks[i]) c.append(el('span', '', ticks[i]));
    hover(c, label, series.map((s) => ({ value: s.values[i].toLocaleString('it'), name: s.name, color: s.color })));
    cols.append(c);
  });
  plot.append(cols);
  const out: HTMLElement[] = [];
  if (series.length > 1) {
    const l = el('div', 'legend');
    for (const s of series) {
      const k = el('span');
      const box = el('i');
      box.style.background = `var(${s.color})`;
      k.append(box, s.name);
      l.append(k);
    }
    out.push(l);
  }
  out.push(plot, asTable(['', ...series.map((s) => s.name)], labels.map((x, i) => [x, ...series.map((s) => s.values[i].toLocaleString('it'))])));
  return out;
}

/** Barre da 0 a 100%. */
export function bars(rows: { name: string; part: number; detail: string }[]): HTMLElement {
  const box = el('div', 'bars');
  for (const r of rows) {
    const row = el('div', 'bar');
    const track = el('div');
    const fill = el('i');
    fill.style.width = `${r.part * 100}%`;
    track.append(fill);
    const pct = `${Math.round(r.part * 100)}%`;
    row.append(el('span', '', r.name), track, el('b', '', pct));
    hover(row, r.name, [{ value: pct, name: r.detail }]);
    box.append(row);
  }
  return box;
}

/** Il pascolo visto dall'alto: più il riquadro è pieno, più casi ci sono caduti. */
export function field(counts: number[], cols: number, label: (col: number, row: number) => string, what: string): HTMLElement {
  const box = el('div', 'field');
  box.style.gridTemplateColumns = `repeat(${cols}, 1fr)`;
  const top = Math.max(1, ...counts);
  counts.forEach((n, i) => {
    const c = el('i');
    c.style.setProperty('--part', `${n ? 18 + (n / top) * 82 : 0}%`);
    if (n) c.textContent = String(n);
    if (n / top > 0.55) c.className = 'full';
    hover(c, label(i % cols, Math.floor(i / cols)), [{ value: String(n), name: what }]);
    box.append(c);
  });
  return box;
}
