'use client';

import { Word } from '@/components/instance/Word';
import { UserForm, type UserData } from '@/components/admin/config/UserForm';
import OrganizerLinks from '@/components/admin/organizer/OrganizerLinks';
import { Separator } from '@/components/ui/separator';
import { useProfileForm } from '@/features/profile/useProfileForm';
import { type UserLinkView } from '@/lib/links/user-links';

export default function ProfileClient({
  initialData,
  links,
}: {
  initialData: Omit<UserData, 'password'>;
  links: {
    mercadopago?: string | null;
    links: UserLinkView[];
  };
}) {
  const { formProps } = useProfileForm(initialData);

  return (
    <div className='flex flex-col gap-4 p-4'>
      <div className='flex flex-wrap items-center gap-4'>
        <h1 className='text-3xl font-bold text-accent'>
          <Word of='profile' capital />
        </h1>
        <div className='flex items-center justify-center mx-2 h-6'>
          <Separator orientation='vertical' className='border-accent border' />
        </div>
        <OrganizerLinks
          mode='self'
          mercadopago={links.mercadopago}
          links={links.links}
        />
      </div>
      <div className='max-w-2xl mx-auto w-full'>
        <UserForm {...formProps} />
      </div>
    </div>
  );
}
