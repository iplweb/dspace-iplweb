// dspace-iplweb appearance: ready-made themes ("Gotowe zestawy"), each a
// layout scheme + palette + font set from schemes.ts. The designer applies
// one and the administrator tweaks it. Names are translation keys
// (appearance.preset.<id>.name / .description).

import { QUICK_PICKS, quickPickTheme } from './schemes';
import { Theme } from './theme.model';

export interface Preset {
  id: string;
  theme: Theme;
}

export const PRESETS: Preset[] = QUICK_PICKS.map((pick) => ({ id: pick.id, theme: quickPickTheme(pick) }));

export const presetById = (id: string): Preset | undefined => PRESETS.find((p) => p.id === id);
