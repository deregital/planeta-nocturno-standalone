'use client';

import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { NO_ASSIGNEE } from '@/lib/marketing/workboard';
import { cn } from '@/lib/utils';

export type Member = {
  id: string;
  name: string;
  active: boolean;
  isMe: boolean;
};

/** Responsable de uno o más contactos; null es "Sin responsable". */
export function AssigneeSelect({
  members,
  value,
  onChange,
  label,
  placeholder,
  disabled,
  className,
}: {
  members: readonly Member[];
  /** undefined: todavía no se eligió (muestra `placeholder`). */
  value: string | null | undefined;
  onChange: (assigneeId: string | null) => void;
  label: string;
  placeholder?: string;
  disabled?: boolean;
  className?: string;
}) {
  return (
    <Select
      value={value === undefined ? '' : (value ?? NO_ASSIGNEE)}
      onValueChange={(next) => onChange(next === NO_ASSIGNEE ? null : next)}
      disabled={disabled}
    >
      <SelectTrigger
        aria-label={label}
        className={cn('w-full min-w-0', className)}
      >
        <SelectValue placeholder={placeholder} />
      </SelectTrigger>
      <SelectContent>
        {members.map((member) => (
          <SelectItem
            key={member.id}
            value={member.id}
            disabled={!member.active}
          >
            <span className='truncate'>
              {member.isMe ? `${member.name} (yo)` : member.name}
            </span>
          </SelectItem>
        ))}
        <SelectItem value={NO_ASSIGNEE}>Sin responsable</SelectItem>
      </SelectContent>
    </Select>
  );
}
