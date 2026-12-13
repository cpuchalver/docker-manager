import type { ContainerSummary } from '../lib/api';
import { Badge } from './ui';

const LABEL: Record<ContainerSummary['state'], string> = {
  running: 'Actif',
  paused: 'En pause',
  restarting: 'Redémarre',
  exited: 'Arrêté',
  created: 'Créé',
  removing: 'Suppression',
  dead: 'Mort',
};
const TONE = {
  running: 'green',
  paused: 'amber',
  restarting: 'amber',
  exited: 'slate',
  created: 'blue',
  removing: 'amber',
  dead: 'red',
} as const;

export function ContainerState({ state }: { state: ContainerSummary['state'] }) {
  return <Badge tone={TONE[state] ?? 'slate'}>{LABEL[state] ?? state}</Badge>;
}
