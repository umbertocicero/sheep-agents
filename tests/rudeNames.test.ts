import { describe, expect, it } from 'vitest';
import { BOT_NAMES } from '../src/game/botNames';
import { rudeName } from '../src/net/rudeNames';

describe('nomi sconvenienti', () => {
  it('riconosce parolacce, insulti e bestemmie, anche mascherati', () => {
    const bad = [
      'Cazzo', 'CAZZONE', 'cazzi tuoi', 'c4zz0', 'c.a.z.z.o', 'c a z z o', 'Caaazzo', 'càzzo', 'c*zzo', 'ca zzo', 'сazzo', 'ｃａｚｚｏ', 'Cazzo69', 'xXcazzoXx',
      'Stronzo', 'Str0nza', 'Vaffanculo', 'Testa di culo', 'testadiculo', 'culo', 'cu1o', 'c u l o', 'Culo88', 'BrunoFica', 'f1ga', 'Troia', 'Puttana', 'merda', 'm3rda', 'Smerda', 'Minchia',
      'Coglione', 'Frocio', 'negro', 'Porco Dio', 'porcodio', 'P0rc0 D10', 'Dio cane', 'Claudio cazzone', 'Porca Madonna', 'Bastardo', 'pene', 'Figlio di troia',
      'Fuck', 'f*ck', 'FuckYou', 'fuuuck', 'shit', 'sh1t', 'Bullshit', 'a$$', 'Big Ass', 'asshole', 'a55hole', 'Bitch', 'b1tch', 'Nigger', 'n1gg3r', 'Cunt', 'BigCock', 'Hitler', 'H1tler', 'Nazi', 'porn', 'Porno',
      'puta', 'Mierda', 'Cabrón', 'Arschloch', 'Putain',
    ];
    expect(bad.filter((n) => !rudeName(n))).toEqual([]);
  });

  it('lascia stare i nomi veri e gli scherzi innocui', () => {
    const fine = [
      ...BOT_NAMES, 'Anna', 'Anna 2', 'Umberto', 'Analisa', 'Anna Lisa', 'Cassandra', 'Penelope', 'Cazzola', 'Cazzaniga', 'Cazzullo', 'Cazzani', 'Cazorla', 'Negri', 'Montenegro', 'Dick', 'Dickens', 'Hancock',
      'Hitchcock', 'Peacock', 'Scunthorpe', 'Essex', 'Yoshito', 'Ishita', 'Shitara', 'Merdith', 'Basta', 'Bassani', 'Assunta', 'Sassari', 'Class', 'Ridiculous', 'Ridicolo', 'Vincolo', 'Arcuri', 'Ficarra', 'Figaro', 'Figo', 'Mascotte',
      'Troiano', 'Ignazio', 'Nazionale', 'Nazim', 'Peneo', 'Minchillo', 'Bocchino', 'Pompinio', 'Zoccolo', 'Scopa', 'Pisello', 'Cacca', 'Scemo', 'Pecora nera', 'Porcospino', 'Porco', 'Dio', 'Diocleziano', 'Dionisio', 'Claudio Cantini',
      'Madonna', 'Putin', 'Computer', 'Disputa', 'Therapist', 'Grape', 'Sussex', 'Titti', 'Luca', 'Giulia', 'Federico', 'Lucullo', 'A55', '455', '1234', 'R2D2', 'M4rco', 'L33t', 'Агент', '山田', '🐑', 'Claudio Canetti', 'Egidio Cane', 'Bit Champion', 'Ridiculo', 'Pedro', 'Torpedo',
      'Dracula', 'Masseria', 'Regina', 'Vagabondo', 'Sexton', 'Fuchs', 'Nigel', 'Nigeria', 'Nicola', 'Mitch', 'Cocco', 'Arsenio', 'Bernarda', 'Culotta', 'Ercole',
    ];
    expect(fine.filter(rudeName)).toEqual([]);
  });
});
