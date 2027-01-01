'use client';

import dynamic from 'next/dynamic';
import { NuqsAdapter } from 'nuqs/adapters/next/app';
import { type ComponentProps } from 'react';

import { type SurveyAnswersTable } from '@/components/event/individual/SurveyAnswersTable';

const Table = dynamic(() =>
  import('@/components/event/individual/SurveyAnswersTable').then(
    (module) => module.SurveyAnswersTable,
  ),
);

/** Las respuestas del formulario, con la tabla de siempre, bajada si hace falta. */
export function EventAnswers(props: ComponentProps<typeof SurveyAnswersTable>) {
  return (
    <NuqsAdapter>
      <Table {...props} />
    </NuqsAdapter>
  );
}
