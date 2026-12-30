import { CONTACT_EXPORT } from '@/features/contacts/contact-details';
import { type Contact } from '@/features/contacts/contact-format';
import { exportTableToXlsx } from '@/lib/utils-client';

/** El mismo Excel que baja la tabla de "Mis contactos". */
export function exportContactsToXlsx(contacts: Contact[]) {
  const columns = Object.values(CONTACT_EXPORT);
  exportTableToXlsx(
    columns.map((column) => column.header),
    contacts.map((contact) => columns.map((column) => column.value(contact))),
    'Mis contactos',
  );
}
