// Instruments '0'–'9' and 'a' match Banana Drum exactly (ids, stroke ids, order), so links are interchangeable.
// Instruments with uppercase ids are our own additions and are marked `ext`.
const surdo = (id, order, de, en, key, choke) => ({
  id, order, de, en, icon: `${key.toLowerCase()}-surdo`, color: 'purple', midi: { High: [50, 48], Mid: [47, 45], Low: [43, 41] }[key],
  strokes: [
    { id: '1', files: [`${key}_Surdo_Accent`], sym: 'o', de: 'offen', en: 'open', mute: true, cross: choke },
    { id: '2', files: [`${key}_Surdo_Muted`], sym: 'dot', de: 'gedämpft', en: 'muted', mute: true },
  ],
});
// gain: louder than the recording. The quiet tamborim is 21 dB below its accent and got lost in the group.
const st = (id, files, sym, de, en, more) => ({ id, files: [].concat(files), sym, de, en, ...more });

export const INSTRUMENTS = [
  { id: '0', order: 0, de: 'Agogô', en: 'Agogô', icon: 'agogo', color: 'yellow', midi: [68, 67], strokes: [
    st('1', 'Agogo_Low', 'dn', 'tief', 'low'), st('2', 'Agogo_High', 'up', 'hoch', 'high')] },
  { id: 'a', order: 1, de: '4er-Agogô', en: '4-bell agogô', icon: 'agogogogo', color: 'yellow', midi: [68, 68, 67, 67], strokes: [
    st('1', '4_Bell_Agogo_Low_Low', 'dn2', 'ganz tief', 'lowest'), st('2', '4_Bell_Agogo_Low', 'dn1', 'tief', 'low'),
    st('3', '4_Bell_Agogo_High', 'up1', 'hoch', 'high'), st('4', '4_Bell_Agogo_High_High', 'up2', 'ganz hoch', 'highest')] },
  { id: '1', order: 2, de: 'Chocalho', en: 'Chocalho', icon: 'chocalho', color: 'yellow', midi: [70, 70], strokes: [
    st('1', 'Chocalho_Accent', 'X', 'Akzent', 'accent'), st('2', 'Chocalho_Ghost', 'x', 'leise', 'ghost')] },
  { id: '2', order: 3, de: 'Tamborim', en: 'Tamborim', icon: 'tamborim', color: 'orange', midi: [76, 77], strokes: [
    st('1', 'Tamborim_Accent', 'X', 'Akzent', 'accent'), st('2', 'Tamborim_Ghost', 'x', 'leise', 'ghost', { gain: 2.8 })] },
  { id: '3', order: 4, de: 'Repinique', en: 'Repinique', icon: 'rep-with-stick', color: 'orange', midi: [60, 60, 65, 37, 65, 61, 62], strokes: [
    st('1', 'Repanique_Center', 'X', 'Mitte', 'center'), st('2', 'Repanique_Edge', 'x', 'Rand', 'edge'),
    st('3', 'Repanique_Rimshot', 'rise', 'Rimshot', 'rimshot'), st('4', 'Repanique_Rim', 'rim', 'Rim', 'rim'),
    st('5', 'Repanique_Buzz', 'buzz', 'Wirbel', 'buzz'), st('6', 'Repanique_Hand', 'o', 'Hand', 'hand'),
    st('7', 'Repanique_Slap', 'rays', 'Slap', 'slap')] },
  { id: '4', order: 5, de: 'Repinique (Whippy)', en: 'Repinique (whippy)', icon: 'rep-with-whippies', color: 'orange', midi: [60, 61], strokes: [
    st('1', 'Repanique_Whippy_Accent', 'X', 'Akzent', 'accent'), st('2', 'Repanique_Whippy_Ghost', 'x', 'leise', 'ghost')] },
  { id: '5', order: 6, de: 'Caixa', en: 'Caixa', icon: 'caixa', color: 'green', midi: [38, 38, 38, 40], strokes: [
    st('1', 'Caixa_Accent', 'X', 'Akzent', 'accent'), st('2', 'Caixa_Ghost', 'x', 'leise', 'ghost'),
    st('3', 'Caixa_Buzz', 'buzz', 'Wirbel', 'buzz'), st('4', 'Caixa_Rimshot', 'rise', 'Rimshot', 'rimshot')] },
  { id: '6', order: 7, de: 'Timbau', en: 'Timbau', icon: 'timbau', color: 'blue', midi: [63, 62, 64], strokes: [
    st('1', 'Timba_Open', 'o', 'offen', 'open'), st('2', 'Timba_Slap', 'rays', 'Slap', 'slap'), st('3', 'Timba_Bass', 'dot', 'Bass', 'bass')] },
  surdo('7', 8, 'Hohe Surdo', 'High surdo', 'High'),
  surdo('8', 9, 'Mittlere Surdo', 'Mid surdo', 'Mid', '9'),
  surdo('9', 10, 'Tiefe Surdo', 'Low surdo', 'Low', '8'),

  { id: 'A', ext: true, order: 2.1, de: 'Ganzá', en: 'Ganzá', icon: 'ganza', color: 'yellow', midi: [70, 70], strokes: [
    st('1', ['Ganza_Down', 'Ganza_Down_2'], 'dn', 'vor', 'down'), st('2', ['Ganza_Up', 'Ganza_Up_2'], 'up', 'zurück', 'up')] },
  { id: 'B', ext: true, order: 2.2, de: 'Pandeirola', en: 'Pandeirola', icon: 'pandeirola', color: 'yellow', midi: [54, 54], strokes: [
    st('1', 'Pandeirola_Hit', 'X', 'Schlag', 'hit'), st('2', ['Pandeirola_Shake', 'Pandeirola_Shake_2'], 'x', 'Shake', 'shake')] },
  { id: 'C', ext: true, order: 1.1, de: 'Cowbell', en: 'Cowbell', icon: 'cowbell', color: 'yellow', midi: [56, 56], strokes: [
    st('1', 'Cowbell_Open', 'o', 'offen', 'open', { mute: true }), st('2', 'Cowbell_Muted', 'dot', 'gedämpft', 'muted', { mute: true })] },
  { id: 'D', ext: true, order: 1.2, de: 'Clave', en: 'Clave', icon: 'clave', color: 'yellow', midi: [75], strokes: [st('1', 'Clave', 'X', 'Schlag', 'hit')] },
  { id: 'E', ext: true, order: 1.3, de: 'Triangel', en: 'Triangle', icon: 'triangle', color: 'yellow', midi: [81, 80], strokes: [
    st('1', 'Triangle_Open', 'o', 'offen', 'open', { mute: true }), st('2', 'Triangle_Muted', 'dot', 'gedämpft', 'muted', { mute: true })] },
  { id: 'F', ext: true, order: 7.1, de: 'Congas', en: 'Congas', icon: 'conga', color: 'blue', midi: [63, 63, 64, 62], strokes: [
    st('1', ['Conga_High', 'Conga_High_2'], 'up', 'hoch', 'high'), st('2', ['Conga_Mid', 'Conga_Mid_2'], 'o', 'mittel', 'mid'),
    st('3', ['Conga_Low', 'Conga_Low_2'], 'dn', 'tief', 'low'), st('4', 'Conga_Muted', 'dot', 'gedämpft', 'muted')] },
  { id: 'G', ext: true, order: -1, de: 'Apito (Pfeife)', en: 'Apito (whistle)', icon: 'apito', color: 'green', midi: [71, 72], strokes: [
    st('1', 'Apito_Short', 'x', 'kurz', 'short', { mute: true }), st('2', 'Apito_Long', 'X', 'lang', 'long', { mute: true })] },
  { id: 'H', ext: true, order: 2.3, de: 'Klatschen', en: 'Claps', icon: 'clap', color: 'orange', midi: [39, 39], strokes: [
    st('1', ['Clap', 'Clap_2'], 'X', 'Gruppe', 'group'), st('2', 'Clap_Solo', 'x', 'einzeln', 'solo')] },
].sort((a, b) => a.order - b.order);

export const byId = Object.fromEntries(INSTRUMENTS.map(i => [i.id, i]));
export const strokeOf = (inst, s) => byId[inst].strokes.find(x => x.id === s);

export const COLORS = {  // Banana Drum's colour families
  yellow: ['hsl(52 100% 70%)', 'hsl(55 100% 74%)', 'hsl(58 100% 78%)', 'hsl(61 100% 82%)'],
  orange: ['hsl(25 80% 63%)', 'hsl(27 84% 66%)', 'hsl(29 88% 69%)', 'hsl(31 92% 73%)'],
  green: ['hsl(182 63% 49%)', 'hsl(178 62% 55%)', 'hsl(174 61% 62%)', 'hsl(170 60% 69%)'],
  blue: ['hsl(200 97% 61%)', 'hsl(196 97% 64%)', 'hsl(192 97% 67%)', 'hsl(188 98% 70%)'],
  purple: ['hsl(268 61% 74%)', 'hsl(272 69% 78%)', 'hsl(276 77% 81%)', 'hsl(280 85% 85%)'],
};
