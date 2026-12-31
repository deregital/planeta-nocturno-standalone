'use client';

import { useContext } from 'react';

import { InstanceContext } from '@/components/instance/InstanceProvider';
import { EDITIONS } from '@/editions/registry';
import { capitalize, DEFAULT_WORDS, type Vocabulary } from '@/editions/words';

/** Palabras de la edition. Fuera de una plataforma (la central), las de siempre. */
export function useWords(): Vocabulary {
  const instance = useContext(InstanceContext);
  return instance ? EDITIONS[instance.edition].words : DEFAULT_WORDS;
}

/** Una palabra de la edition dentro de un texto. */
export function Word({
  of,
  capital = false,
}: {
  of: keyof Vocabulary;
  capital?: boolean;
}) {
  const word = useWords()[of];
  return capital ? capitalize(word) : word;
}
