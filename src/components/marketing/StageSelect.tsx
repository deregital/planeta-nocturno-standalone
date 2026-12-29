'use client';

import { STAGE_COLOR_CLASSES } from '@/components/marketing/stage-colors';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { type StageColor } from '@/lib/marketing/workboard';
import { cn } from '@/lib/utils';

export function StageSelect({
  stages,
  value,
  onChange,
  placeholder = 'Elegí una etapa',
  label,
  disabled,
  className,
}: {
  stages: { id: string; name: string; color: StageColor }[];
  value: string;
  onChange: (stageId: string) => void;
  placeholder?: string;
  label: string;
  disabled?: boolean;
  className?: string;
}) {
  return (
    <Select value={value} onValueChange={onChange} disabled={disabled}>
      <SelectTrigger
        aria-label={label}
        className={cn('w-full min-w-0', className)}
      >
        <SelectValue placeholder={placeholder} />
      </SelectTrigger>
      <SelectContent>
        {stages.map((stage) => (
          <SelectItem key={stage.id} value={stage.id}>
            <span
              className={cn(
                'size-2.5 shrink-0 rounded-full',
                STAGE_COLOR_CLASSES[stage.color].dot,
              )}
            />
            <span className='truncate'>{stage.name}</span>
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
