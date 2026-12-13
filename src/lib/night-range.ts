/**
 * Los rangos de fechas de las pantallas viejas (la ficha del organizador y el
 * panel del admin) con la misma cuenta que /control, Estadísticas y Pluto: un
 * día del rango es una fecha de eventos, de las 06:00 de ese día a las 06:00
 * del siguiente, en Argentina (ver NIGHT_DAY_CUTOFF_HOURS). Así un evento del
 * 31/12 a las 23:00 es de diciembre en todas las pantallas.
 * Sin dependencias del servidor, para poder usarlo en el navegador.
 */
import { format } from 'date-fns';
import z from 'zod';

import { addDays, nightKeyOf, nightKeyStart } from '@/lib/night-stats';

const DAY_KEY = /^\d{4}-\d{2}-\d{2}$/;

/** Si `value` es un día YYYY-MM-DD que existe. */
export function isDayKey(value: string) {
  if (!DAY_KEY.test(value)) return false;
  const date = new Date(`${value}T12:00:00Z`);
  return (
    !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value
  );
}

/**
 * Un día del rango, como YYYY-MM-DD. Las pantallas lo mandan así; una fecha
 * (lo que mandaban antes, la medianoche UTC del día elegido) vale por su día
 * en UTC, para que una pestaña abierta antes de actualizar siga andando.
 */
export const dayKeyInput = z
  .union([z.string().refine(isDayKey, 'Día inválido'), z.date()])
  .transform((value) =>
    typeof value === 'string' ? value : value.toISOString().slice(0, 10),
  );

export const dayRangeInput = z.object({ from: dayKeyInput, to: dayKeyInput });

/**
 * Los extremos de un rango de días para buscar eventos por su inicio: desde
 * las 06:00 del primer día hasta antes de las 06:00 del día siguiente al
 * último (los dos en Argentina), inclusive.
 */
export function nightRangeBounds({ from, to }: { from: string; to: string }) {
  const [first, last] = from <= to ? [from, to] : [to, from];
  return {
    from: nightKeyStart(first),
    to: new Date(nightKeyStart(addDays(last, 1)).getTime() - 1),
  };
}

/**
 * La fecha de hoy (YYYY-MM-DD) con el mismo corte de las 06:00, para los
 * rangos por defecto: a las 03:00 del sábado todavía es la fecha del viernes.
 */
export function todayKey(now: Date = new Date()) {
  return nightKeyOf(now);
}

/** Resta meses a un día YYYY-MM-DD (el 31/3 menos un mes es el 28/2 o 29/2). */
export function subMonthsKey(day: string, months: number) {
  const [year, month, date] = day.split('-').map(Number);
  const target = new Date(Date.UTC(year, month - 1 - months, 1, 12));
  const lastDay = new Date(
    Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0, 12),
  ).getUTCDate();
  target.setUTCDate(Math.min(date, lastDay));
  return target.toISOString().slice(0, 10);
}

/** El día que muestra un calendario (medianoche local) como YYYY-MM-DD. */
export function dayKeyOfPicked(date: Date) {
  return format(date, 'yyyy-MM-dd');
}

/** Un día YYYY-MM-DD como la medianoche local que espera un calendario. */
export function pickedDateOf(day: string) {
  const [year, month, date] = day.split('-').map(Number);
  return new Date(year, month - 1, date);
}
