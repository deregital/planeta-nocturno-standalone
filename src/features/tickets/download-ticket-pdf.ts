import { toast } from 'sonner';

import { downloadTicket } from '@/app/(backoffice)/admin/event/[slug]/actions';

/** Baja el PDF de un ticket. Avisa si falla y devuelve si pudo. */
export async function downloadTicketPdf(ticket: {
  id: string;
  fullName: string;
}) {
  const toastId = `downloading-ticket-${ticket.id}`;
  toast.loading('Descargando ticket...', { id: toastId });
  try {
    const { base64 } = await downloadTicket(ticket.id);
    const bytes = Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
    const url = URL.createObjectURL(
      new Blob([bytes], { type: 'application/pdf' }),
    );
    const link = document.createElement('a');
    link.href = url;
    link.download = `Ticket-${ticket.fullName}.pdf`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
    return true;
  } catch {
    toast.error('Error al descargar ticket');
    return false;
  } finally {
    toast.dismiss(toastId);
  }
}
