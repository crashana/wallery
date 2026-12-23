/** The kinds of light a room can have; the frontend knows what they look like. */
export const LIGHTING = [
  'daylight', 'noon', 'soft', 'dawn', 'golden', 'storm', 'dusk', 'moonlight', 'spotlights', 'streetlamps', 'neon', 'darkroom',
] as const;

/** And what its walls can be made of. */
export const FINISHES = [
  'plaster', 'warm', 'grey', 'charcoal', 'green', 'blue', 'red', 'concrete', 'board', 'brick', 'whitebrick', 'travertine', 'oak', 'walnut', 'steel',
] as const;
