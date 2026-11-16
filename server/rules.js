export const ELEMENTS = Object.freeze(['fogo', 'planta', 'agua']);
const beats = { fogo: 'planta', planta: 'agua', agua: 'fogo' };

// Returns a player index or null (draw). Null choices represent a timeout.
export function resolveRound(a, b) {
  if (![a, b].every(x => x === null || ELEMENTS.includes(x))) throw new Error('Elemento inválido');
  if (a === b) return null;
  if (a === null) return 1;
  if (b === null) return 0;
  return beats[a] === b ? 0 : 1;
}
