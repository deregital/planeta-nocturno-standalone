import SelectWithLabel from '@/components/common/SelectWithLabel';
import { EDITIONS } from '@/editions/registry';
import { EDITION_IDS } from '@/editions/types';

export default function TenantEditionField({
  defaultValue,
  error,
}: {
  defaultValue: string;
  error?: string;
}) {
  return (
    <div className='space-y-1'>
      <SelectWithLabel
        label='Edition'
        id='edition'
        name='edition'
        defaultValue={defaultValue}
        className='w-full'
        values={EDITION_IDS.map((id) => ({
          label: EDITIONS[id].name,
          value: id,
        }))}
        error={error}
        required
      />
      <p className='text-xs text-gray-500'>
        El tipo de plataforma. Por ahora sólo Expo cambia algo: los contactos de
        quien organiza.
      </p>
    </div>
  );
}
