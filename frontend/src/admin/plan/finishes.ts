import type { Finish } from '../../museum/plan.ts';

/** What walls can be made of. */
export const FINISHES: { id: Finish; name: string }[] = [
  { id: 'plaster', name: 'White plaster' },
  { id: 'warm', name: 'Warm plaster' },
  { id: 'grey', name: 'Light grey' },
  { id: 'charcoal', name: 'Charcoal' },
  { id: 'green', name: 'Forest green' },
  { id: 'blue', name: 'Midnight blue' },
  { id: 'red', name: 'Oxblood red' },
  { id: 'concrete', name: 'Concrete' },
  { id: 'board', name: 'Rough concrete' },
  { id: 'brick', name: 'Brick' },
  { id: 'whitebrick', name: 'White brick' },
  { id: 'travertine', name: 'Travertine' },
  { id: 'oak', name: 'Oak boards' },
  { id: 'walnut', name: 'Walnut' },
  { id: 'steel', name: 'Rusted steel' },
];
