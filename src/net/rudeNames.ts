/**
 * Nomi che non si possono usare davanti a sconosciuti: partite pubbliche e classifiche. Tra amici, in una stanza con il
 * codice, ognuno si chiama come vuole. Un filtro non è mai completo: ferma i casi comuni senza offendere chi si chiama
 * davvero Cazorla, Dick o Negri. Insulti leggeri («scemo») restano permessi.
 *
 * Ogni lettera vale anche ripetuta («cuuulo»), una doppia vuole almeno due lettere («cazzo», non «Cazorla»).
 */

/** Riconoscibili anche dentro una parola più lunga o spezzati da spazi e segni. */
const ANYWHERE = [
  // Italiano
  'cazzo(?!l)', 'cazzi(?!n)', 'cazzon', 'cazzut', 'cazzat', 'incazz', 'stronz', 'vaffan', 'fanculo', 'puttan', 'merda', 'merdos', 'minchia', 'minchion',
  'coglion', 'frocio', 'ricchion', 'mignott', 'pompinar', 'bocchinar', 'sborra', 'segaiol', 'rottinculo', 'nelculo', 'leccacul', 'inculat',
  'diculo', 'bastard', 'succhiamel', 'troiadi', 'stupratore', 'pedofil', 'mongoloid',
  // Bestemmie
  'porcodio', 'dioporc', 'diocane', 'diocani', 'diomerd', 'dioboia', 'porcamadonn', 'madonnatroia', 'porcogesu',
  // Inglese
  'fuck', 'motherfuk', 'bullshit', 'shithead', 'asshole', 'bitch(?!am|ar|ri)', 'nigger', 'nigga', 'faggot', 'cocksuck', 'dickhead', 'suckmy', 'blowjob', 'pornhub',
  'hitler', 'siegheil',
  // Altre lingue
  'gilipollas', 'pendejo', 'maricon', 'hijodeputa', 'connard', 'encule', 'putain', 'arschloch', 'fotze', 'wichser', 'caralho',
];

/** Da soli sono volgari, dentro un'altra parola no: «Arcuri», «Penelope», «Cassandra», «Analisa». */
const WHOLE = [
  'culo', 'culi', 'culone', 'figa', 'fighe', 'fica', 'fregna', 'troia', 'troie', 'zoccola', 'bagascia', 'pene', 'tette', 'sesso', 'pompino', 'pompini', 'scopare', 'scopami', 'froci',
  'merde', 'merdina', 'negro', 'negra', 'negraccio', 'terrone', 'terroni', 'handicappato', 'ritardato', 'stupro', 'nazi', 'nazista', 'nazisti', 'pedo', 'pornos?', 'porn',
  'shit', 'shitty', 'ass', 'arse', 'cock', 'cunt', 'cunts', 'pussy', 'whore', 'slut', 'sluts', 'penis', 'vagina', 'dildo', 'sex', 'sexy', 'anal', 'rape', 'rapist', 'fag', 'fags', 'retard', 'wanker', 'twat',
  'puta', 'puto', 'mierda', 'cabron', 'joder', 'pute', 'salope', 'hure', 'schlampe', 'scheisse', 'viado', 'porra',
];

/** Una lettera vale anche ripetuta; i segni delle espressioni restano come sono. */
const loose = (words: readonly string[]): string => words.map((w) => w.replace(/\?[=!]|([a-z])\1*(?!\?)/g, (s, c?: string) => (c ? `${c}{${s.length},}` : s))).join('|');
const INSIDE = new RegExp(loose(ANYWHERE));
/** Pezzi di nomi veri che ne formerebbero uno brutto: «Ridicolo», «Claudio Canetti», «Egidio». Niente «lookbehind»: gli iPhone più vecchi non lo leggono. */
const INNOCENT = /ridicul|(?:clau|gi|mi|vi|pi|ni)dio/g;
const ALONE = new RegExp(`^(?:${loose(WHOLE)})$`);

/** Lettere di altri alfabeti che si leggono come le nostre, e cifre e segni usati al loro posto. */
const TWINS: Record<string, string> = { а: 'a', с: 'c', е: 'e', о: 'o', р: 'p', х: 'x', у: 'y', к: 'k', т: 't', і: 'i', ѕ: 's', ı: 'i', ß: 'ss', ø: 'o', α: 'a', ο: 'o', ι: 'i' };
const LEET: Record<string, string> = { 0: 'o', 1: 'i', 3: 'e', 4: 'a', 5: 's', 7: 't', 8: 'b', '@': 'a', $: 's', '€': 'e', '!': 'i', '|': 'i' };

const swap = (s: string, map: Record<string, string>): string => [...s].map((c) => map[c] ?? c).join('');

/** Parole di un nome: anche quelle attaccate con le maiuscole («BrunoFica») e quelle scritte a lettere staccate («c u l o»). */
function words(s: string): string[] {
  const split = (x: string): string[] => x.toLowerCase().split(/[^a-z]+/).filter(Boolean);
  const plain = split(s);
  const spelled = plain.reduce((out, w) => (w.length > 1 ? `${out} ` : out + w), '').split(' ').filter((w) => w.length > 2);
  return [...plain, ...split(s.replace(/([a-z])([A-Z])/g, '$1 $2')), ...spelled];
}

export function rudeName(name: string): boolean {
  const base = [...name.normalize('NFKD').replace(/\p{M}/gu, '')].map((c) => {
    const twin = TWINS[c.toLowerCase()];
    return twin ? (c === c.toLowerCase() ? twin : twin.toUpperCase()) : c;
  }).join('');
  // Un asterisco nasconde di solito una vocale.
  const open = base.includes('*') ? [...'aeiou'].map((v) => base.replace(/\*/g, v)) : [base];
  return open.some((s) => {
    const digits = swap(s, LEET);
    const other = swap(s, { ...LEET, 1: 'l', '!': 'l', '|': 'l' });
    const all = [s, digits, other];
    if (all.some((x) => INSIDE.test(x.toLowerCase().replace(/[^a-z]/g, '').replace(INNOCENT, '-')))) return true;
    if (words(s).some((w) => ALONE.test(w))) return true;
    // Con le cifre lette come lettere, almeno metà della parola deve essere già scritta: «A55» è un telefono.
    return s.split(/\s+/).some((w) => w.replace(/[^a-z@$]/gi, '').length * 2 >= w.length
      && [swap(w, LEET), swap(w, { ...LEET, 1: 'l' })].some((x) => words(x).some((y) => ALONE.test(y))));
  });
}
