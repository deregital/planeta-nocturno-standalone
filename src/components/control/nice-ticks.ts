/** Marcas redondas para el eje: 0, 200, 400… hasta pasar el máximo. */
export function niceTicks(max: number, target = 4) {
  if (max <= 0) return [0, 1];
  const raw = max / target;
  const magnitude = 10 ** Math.floor(Math.log10(raw));
  const step =
    [1, 2, 2.5, 5, 10]
      .map((factor) => factor * magnitude)
      .find((candidate) => candidate >= raw) ?? 10 * magnitude;
  const roundStep = Math.max(1, Math.ceil(step));
  const ticks = [0];
  while (ticks[ticks.length - 1] < max) {
    ticks.push(ticks[ticks.length - 1] + roundStep);
  }
  return ticks;
}

/**
 * Marcas del eje de tiempo en horas en punto ("07:00", "08:00"…), salteando
 * de a 2 o más si no entran; en una noche corta, también las y media. Sin
 * ninguna, deja que el gráfico elija.
 */
export function hourTicks(points: string[], max = 5) {
  const at = (minutes: number) =>
    points.filter((point) => new Date(point).getUTCMinutes() % minutes === 0);
  const hours = at(60);
  const marks = hours.length >= 3 ? hours : at(30);
  if (marks.length < 2) return undefined;
  const every = Math.ceil(marks.length / max);
  return marks.filter((_, index) => index % every === 0);
}
