'use client';

import { type ReactNode, createContext, useRef, useContext } from 'react';
import { useStore } from 'zustand';

import {
  createEventStore,
  type CreateEventStore,
} from '@/app/(backoffice)/admin/event/create/state';
import { useInstance } from '@/components/instance/InstanceProvider';
import { EDITIONS } from '@/editions/registry';

export type CreateEventStoreApi = ReturnType<typeof createEventStore>;

export const CreateEventStoreContext = createContext<
  CreateEventStoreApi | undefined
>(undefined);

export interface CreateEventStoreProviderProps {
  children: ReactNode;
}

export function CreateEventStoreProvider({
  children,
}: CreateEventStoreProviderProps) {
  const { edition } = useInstance();
  const storeRef = useRef<CreateEventStoreApi | null>(null);
  if (storeRef.current === null) {
    storeRef.current = createEventStore(EDITIONS[edition].newEvent);
  }

  return (
    <CreateEventStoreContext.Provider value={storeRef.current}>
      {children}
    </CreateEventStoreContext.Provider>
  );
}

export const useCreateEventStore = <T,>(
  selector: (store: CreateEventStore) => T,
): T => {
  const createEventStoreContext = useContext(CreateEventStoreContext);

  if (!createEventStoreContext) {
    throw new Error(
      `useCreateEventStore must be used within CreateEventStoreProvider`,
    );
  }

  return useStore(createEventStoreContext, selector);
};
