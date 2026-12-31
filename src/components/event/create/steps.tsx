'use client';

import { useState } from 'react';

import { capitalize } from '@/editions/words';
import { useWords } from '@/components/instance/Word';
import { useCreateEventStore } from '@/app/(backoffice)/admin/event/create/provider';
import GoBack from '@/components/common/GoBack';
import { EventGeneralInformation } from '@/components/event/create/EventGeneralInformation';
import { EventInvitationTypeAction } from '@/components/event/create/EventInvitationTypeAction';
import PreviewEvent from '@/components/event/create/PreviewEvent';
import TicketTypeAction from '@/components/event/create/ticketType/TicketTypeAction';
import {
  Stepper,
  StepperContent,
  StepperIndicator,
  StepperItem,
  StepperNav,
  StepperPanel,
  StepperSeparator,
  StepperTitle,
  StepperTrigger,
} from '@/components/ui/stepper';
import { cn } from '@/lib/utils';

export function Steps() {
  const words = useWords();
  const [currentStep, setCurrentStep] = useState(1);
  const inviteCondition = useCreateEventStore(
    (state) => state.event.inviteCondition,
  );

  const goBack = () => setCurrentStep((prev) => prev - 1);
  const goNext = () => setCurrentStep((prev) => prev + 1);

  const steps: { title: string; component: React.ReactNode }[] = [
    {
      title: 'Información general',
      component: <EventGeneralInformation action='CREATE' next={goNext} />,
    },
    {
      title: 'Tickets',
      component: (
        <TicketTypeAction action='CREATE' back={goBack} next={goNext} />
      ),
    },
    ...(inviteCondition === 'SIMPLE'
      ? []
      : [
          {
            title: capitalize(words.organizers),
            component: (
              <EventInvitationTypeAction next={goNext} back={goBack} />
            ),
          },
        ]),
    {
      title: 'Revisión y publicación',
      component: <PreviewEvent back={goBack} />,
    },
  ];
  return (
    <>
      {currentStep === 1 && (
        <GoBack
          title='Volver al gestor de eventos'
          className='self-baseline mx-4 mt-4'
          route='/admin/event'
        />
      )}
      <h1 className='text-3xl font-bold hidden md:block mt-4'>Crear evento</h1>
      <Stepper
        value={currentStep}
        onValueChange={setCurrentStep}
        className='w-full max-w-5xl space-y-8 p-4'
      >
        <StepperNav>
          {steps.map((step, index) => (
            <StepperItem
              key={index}
              step={index + 1}
              className='relative flex-1 items-start'
            >
              <StepperTrigger
                asChild
                className='flex flex-col gap-2.5 items-center'
              >
                <StepperIndicator className='font-bold'>
                  {index + 1}
                </StepperIndicator>
                <StepperTitle className='text-center'>
                  {step.title}
                </StepperTitle>
              </StepperTrigger>
              {steps.length > index + 1 && (
                <StepperSeparator
                  className={cn(
                    'absolute top-3 inset-x-0 left-[calc(50%+0.875rem)] m-0',
                    'group-data-[orientation=horizontal]/stepper-nav:w-[calc(100%-2rem+0.225rem)]',
                    'group-data-[orientation=horizontal]/stepper-nav:flex-none group-data-[state=completed]/step:bg-accent',
                  )}
                />
              )}
            </StepperItem>
          ))}
        </StepperNav>

        <StepperPanel className='text-sm'>
          {steps.map((step, idx) => (
            <StepperContent
              className='w-full min-w-0 max-w-full'
              key={idx}
              value={idx + 1}
            >
              {step.component}
            </StepperContent>
          ))}
        </StepperPanel>
      </Stepper>
    </>
  );
}
