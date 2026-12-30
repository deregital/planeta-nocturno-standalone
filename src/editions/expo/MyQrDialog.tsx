'use client';

import { MyContactQr } from '@/components/contacts/MyContactQrDialog';
import { Dialog, DialogContent } from '@/components/ui/dialog';
import { type ContactCardData } from '@/lib/contacts/vcard';

export default function MyQrDialog({
  card,
  onOpenChange,
}: {
  card: ContactCardData;
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent className='sm:max-w-sm'>
        <MyContactQr card={card} />
      </DialogContent>
    </Dialog>
  );
}
