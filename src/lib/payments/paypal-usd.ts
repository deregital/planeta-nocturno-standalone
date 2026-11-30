/**
 * PayPal no cobra en pesos: el total se pasa a dólares con la cotización que
 * carga el admin (pesos por dólar), redondeando para arriba al centavo para
 * no cobrar de menos. Lo usan el checkout (para mostrarlo) y el servidor
 * (para crear la orden), así el comprador ve lo mismo que le cobran.
 */
export function arsToUsd(ars: number, usdRate: number): number {
  if (!(usdRate > 0)) throw new Error('Cotización inválida');
  // En centavos enteros: 1500 / 1200 en flotante da 1.2499999.
  const arsCents = Math.round(ars * 100);
  const rateCents = Math.round(usdRate * 100);
  return Math.ceil((arsCents * 100) / rateCents) / 100;
}

/** "US$ 25,40", como lo ve el comprador. */
export function formatUsd(usd: number): string {
  return usd.toLocaleString('es-AR', {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

/** El monto como lo pide la API de PayPal: "25.40". */
export function usdForPayPal(usd: number): string {
  return usd.toFixed(2);
}
