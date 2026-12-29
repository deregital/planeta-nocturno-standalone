import { type StageColor } from '@/lib/marketing/workboard';

/** Clases completas: Tailwind no encuentra las armadas por partes. */
export const STAGE_COLOR_CLASSES: Record<
  StageColor,
  { label: string; dot: string }
> = {
  slate: { label: 'Gris', dot: 'bg-slate-400' },
  blue: { label: 'Azul', dot: 'bg-blue-500' },
  cyan: { label: 'Celeste', dot: 'bg-cyan-500' },
  green: { label: 'Verde', dot: 'bg-green-500' },
  amber: {
    label: 'Amarillo',
    dot: 'bg-amber-400',
  },
  red: { label: 'Rojo', dot: 'bg-red-500' },
  pink: { label: 'Rosa', dot: 'bg-pink-500' },
  violet: {
    label: 'Violeta',
    dot: 'bg-violet-500',
  },
};
