'use client';

import { format } from 'date-fns';
import { es } from 'date-fns/locale';
import { Loader2 } from 'lucide-react';
import { type Route } from 'next';
import Image from 'next/image';
import Link from 'next/link';
import posthog from 'posthog-js';
import {
  useActionState,
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react';

import { PHONE_COUNTRY_LABELS as esPhoneLocale } from '@/lib/phone-labels';
import {
  handlePurchase,
  type PurchaseActionState,
} from '@/app/(client)/checkout/action';
import {
  type CheckoutPaymentOption,
  PaymentMethodPicker,
  UsdAmountNote,
} from '@/app/(client)/checkout/payment-method-picker';
import FormInputGender from '@/components/checkout/FormInputGender';
import { HoldCountdown } from '@/components/checkout/HoldCountdown';
import FormInputInstagram from '@/components/checkout/FormInputInstagram';
import FormInputMail from '@/components/checkout/FormInputMail';
import OrganizerCodeOTP from '@/components/checkout/OrganizerCodeOTP';
import { TicketGroupTable } from '@/components/checkout/TicketGroupTable';
import GoBack from '@/components/common/GoBack';
import InputDateWithLabel from '@/components/common/InputDateWithLabel';
import InputWithLabel from '@/components/common/InputWithLabel';
import PhoneInputWithLabel from '@/components/common/PhoneInputWithLabel';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Separator } from '@/components/ui/separator';
import { ACCEPT_TERMS_FIELD } from '@/lib/legal';
import { calculateTotalPriceFromData } from '@/lib/utils';
import { type RouterOutputs } from '@/server/routers/app';
import { type EmittedTicketInput } from '@/server/schemas/emitted-tickets';
import { trpc } from '@/server/trpc/client';
import 'react-phone-number-input/style.css';

export default function CheckoutClient({
  ticketGroup,
  lastPurchase,
  paymentOptions,
  serverNow,
}: {
  ticketGroup: RouterOutputs['ticketGroup']['getById'];
  lastPurchase?: EmittedTicketInput;
  paymentOptions: CheckoutPaymentOption[];
  serverNow: number;
}) {
  const [holdExpired, setHoldExpired] = useState(false);
  const [state, action, isPending] = useActionState(
    async (prevState: PurchaseActionState, formData: FormData) => {
      try {
        return await handlePurchase(prevState, formData);
      } catch (error) {
        // Sin señal el pedido ni sale: antes caía en "Algo salió mal" y al
        // reintentar se perdía lo cargado.
        if (error instanceof TypeError) {
          return {
            ticketsInput: prevState.ticketsInput,
            errors: [
              'No pudimos conectarnos. Revisá tu conexión y volvé a tocar el botón.',
            ],
            formData: Object.fromEntries(
              [...formData.entries()].map(([key, value]) => [
                key,
                value.toString(),
              ]),
            ),
          };
        }
        throw error;
      }
    },
    { ticketsInput: [] },
  );

  const formRef = useRef<HTMLFormElement>(null);
  const generalErrors = Array.isArray(state.errors) ? state.errors : [];
  const acceptTermsError =
    state.errors && !Array.isArray(state.errors)
      ? state.errors[ACCEPT_TERMS_FIELD]
      : undefined;

  // El error de un campo podía quedar fuera de pantalla y parecía que el botón
  // no hacía nada: llevar al primer campo con error, o al aviso general.
  useEffect(() => {
    if (!state.errors) return;
    const form = formRef.current;
    if (!form) return;
    let target: HTMLElement | null = null;
    if (Array.isArray(state.errors)) {
      target = form.querySelector('[data-checkout-alert]');
    } else {
      const firstKey = Object.keys(state.errors)[0];
      if (firstKey) {
        target =
          document.getElementById(firstKey) ??
          form.querySelector<HTMLElement>(`[name="${CSS.escape(firstKey)}"]`);
        while (target && target.offsetParent === null) {
          target = target.parentElement;
        }
      }
    }
    target?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    if (target instanceof HTMLInputElement)
      target.focus({ preventScroll: true });
  }, [state]);

  // Leer el código del organizador del ticketGroup si existe
  const organizerCodeFromTicketGroup = ticketGroup.organizerCode;
  const organizerIdFromTicketGroup = ticketGroup.organizerId;

  const [organizerCode, setOrganizerCode] = useState<string>(
    organizerCodeFromTicketGroup?.toUpperCase().slice(0, 6) || '',
  );
  const [debouncedOrganizerCode, setDebouncedOrganizerCode] = useState<string>(
    organizerCodeFromTicketGroup?.toUpperCase().slice(0, 6) || '',
  );
  const [organizerId, setOrganizerId] = useState<string | null>(
    organizerIdFromTicketGroup,
  );
  const [organizerCodeError, setOrganizerCodeError] = useState<
    string | undefined
  >();
  const [isValidatingCode, setIsValidatingCode] = useState(false);

  // Obtener los IDs de los ticketTypes que se están comprando
  const ticketTypeIds = ticketGroup.ticketTypePerGroups.map(
    (tpg) => tpg.ticketType.id,
  );

  const validateOrganizerCode = trpc.events.validateOrganizerCode.useQuery(
    {
      eventId: ticketGroup.eventId,
      code: debouncedOrganizerCode,
      ticketTypeIds,
    },
    {
      enabled: debouncedOrganizerCode.length === 6,
      retry: false,
    },
  );

  const debounceTimeoutRef = useRef<NodeJS.Timeout | null>(null);

  const handleOrganizerCodeChange = useCallback((code: string) => {
    const upperCode = code.toUpperCase();
    setOrganizerCode(upperCode);
    setOrganizerCodeError(undefined);
    setOrganizerId(null);
    setIsValidatingCode(upperCode.length === 6);

    if (debounceTimeoutRef.current) {
      clearTimeout(debounceTimeoutRef.current);
    }

    if (upperCode.length === 6) {
      debounceTimeoutRef.current = setTimeout(() => {
        setDebouncedOrganizerCode(upperCode);
      }, 500);
    } else {
      setDebouncedOrganizerCode('');
    }
  }, []);

  useEffect(() => {
    if (validateOrganizerCode.data) {
      setIsValidatingCode(false);
      if (validateOrganizerCode.data.valid) {
        setOrganizerId(validateOrganizerCode.data.organizerId);
        setOrganizerCodeError(undefined);
      } else {
        setOrganizerId(null);
        if (debouncedOrganizerCode.length === 6) {
          setOrganizerCodeError(
            'El código de organizador no es válido o no está asociado a este evento o a los tipos de tickets seleccionados',
          );
        }
      }
    }
  }, [validateOrganizerCode.data, debouncedOrganizerCode.length]);

  // Actualizar el estado de validación cuando comienza el query
  useEffect(() => {
    if (
      validateOrganizerCode.isLoading &&
      debouncedOrganizerCode.length === 6
    ) {
      setIsValidatingCode(true);
    }
  }, [validateOrganizerCode.isLoading, debouncedOrganizerCode.length]);

  // Initialize debounced code from ticketGroup if present
  useEffect(() => {
    if (
      organizerCodeFromTicketGroup &&
      organizerCodeFromTicketGroup.length === 6
    ) {
      const upperCode = organizerCodeFromTicketGroup.toUpperCase().slice(0, 6);
      setDebouncedOrganizerCode(upperCode);
      setOrganizerCode(upperCode);
    }
  }, [organizerCodeFromTicketGroup]);

  const [phoneNumbers, setPhoneNumbers] = useState<Record<string, string>>(
    (): Record<string, string> => {
      if (
        lastPurchase?.phoneNumber &&
        ticketGroup.ticketTypePerGroups.length > 0
      ) {
        const firstTicketType =
          ticketGroup.ticketTypePerGroups[0].ticketType.id;
        const firstTicketKey = `phoneNumber_${firstTicketType}-0`;
        return {
          [firstTicketKey]: lastPurchase.phoneNumber,
          'phoneNumber_all-tickets': lastPurchase.phoneNumber,
        };
      }
      return {};
    },
  );

  // Initialize phone numbers from state if available
  useEffect(() => {
    if (state.formData) {
      const newPhoneNumbers: Record<string, string> = {};
      Object.entries(state.formData).forEach(([key, value]) => {
        if (key.startsWith('phoneNumber_')) {
          newPhoneNumbers[key] = value;
        }
      });
      setPhoneNumbers(newPhoneNumbers);
    }
  }, [state.formData]);

  const handlePhoneNumberChange = (key: string, value: string) => {
    setPhoneNumbers((prev) => ({
      ...prev,
      [key]: value,
    }));
  };

  const formattedDate = ticketGroup.event.startingDate
    ? format(
        new Date(ticketGroup.event.startingDate),
        "EEEE d 'de' MMMM 'de' yyyy - 'Inicio' HH:mm 'hs'",
        { locale: es },
      )
    : null;

  const discountPercentage =
    validateOrganizerCode.data?.valid &&
    validateOrganizerCode.data.discountPercentage !== undefined
      ? validateOrganizerCode.data.discountPercentage
      : null;

  const subtotalPrice = ticketGroup.ticketTypePerGroups.reduce(
    (total, ticketType) => {
      return total + ticketType.amount * (ticketType.ticketType.price ?? 0);
    },
    0,
  );

  const totalPrice = calculateTotalPriceFromData({
    subtotalPrice,
    serviceFee: ticketGroup.event.serviceFee,
    discountPercentage,
  });

  const holdExpiresAt =
    ticketGroup.holdExpiresAt && !ticketGroup.paymentMethod
      ? ticketGroup.holdExpiresAt
      : null;
  const eventRoute = `/event/${ticketGroup.event.slug}` as Route;

  const isSingleFreeTicket =
    ticketGroup.ticketTypePerGroups.length === 1 &&
    ticketGroup.ticketTypePerGroups[0].amount === 1 &&
    ticketGroup.ticketTypePerGroups[0].ticketType.category === 'FREE';

  const handleCheckoutSubmit = () => {
    posthog.capture('checkout_submitted', {
      event_id: ticketGroup.eventId,
      // Cruza con `purchase_completed`, que en pagos se manda sin persona.
      ticket_group_id: ticketGroup.id,
      ticket_count: ticketGroup.ticketTypePerGroups.reduce(
        (count, ticketType) => count + ticketType.amount,
        0,
      ),
      ticket_type_count: ticketGroup.ticketTypePerGroups.length,
      total_price: totalPrice,
      is_free: totalPrice === 0,
      payment_method:
        totalPrice === 0
          ? null
          : (formRef.current?.querySelector<HTMLInputElement>(
              'input[name=paymentMethod]:checked',
            )?.value ??
            paymentOptions[0]?.method ??
            null),
    });
  };

  return (
    <div className='flex flex-col justify-center items-center gap-6 pb-16 mx-4 sm:mx-8 my-6'>
      <div className='hidden sm:flex justify-baseline w-full'>
        <GoBack />
      </div>
      <div className='flex flex-col md:flex-row justify-between items-center w-full sm:w-xl md:w-2xl'>
        <div className='flex flex-col'>
          <p className='text-2xl'>{ticketGroup.event.name}</p>
          {formattedDate && (
            <p className='text-lg font-medium text-accent'>
              {formattedDate.charAt(0).toUpperCase() + formattedDate.slice(1)}
            </p>
          )}
        </div>
        <div className='hidden md:flex w-24 h-24 rounded-md overflow-hidden'>
          <Image
            src={ticketGroup.event.coverImageUrl}
            alt='Portada del evento'
            width={96}
            height={96}
            className='w-full h-full object-contain'
          />
        </div>
      </div>

      {!isSingleFreeTicket && (
        <TicketGroupTable
          ticketGroup={ticketGroup}
          discountPercentage={
            validateOrganizerCode.data?.valid
              ? validateOrganizerCode.data.discountPercentage
              : null
          }
        />
      )}

      {holdExpiresAt && (
        <HoldCountdown
          expiresAt={holdExpiresAt}
          serverNow={serverNow}
          task='completar tus datos'
          backHref={eventRoute}
          onExpire={() => setHoldExpired(true)}
          className='w-full sm:w-xl md:w-2xl'
        />
      )}

      <form
        ref={formRef}
        action={action}
        onSubmit={handleCheckoutSubmit}
        className='flex flex-col px-4 w-full sm:w-xl md:w-2xl'
      >
        {ticketGroup.event.extraTicketData ? (
          ticketGroup.ticketTypePerGroups.map((ticket, ticketTypeIndex) => {
            return Array.from({ length: ticket.amount }).map(
              (_, indexAmount) => {
                const isFirstTicket =
                  ticketTypeIndex === 0 && indexAmount === 0;

                return (
                  <div
                    key={ticket.ticketType.id + '-' + indexAmount}
                    className='flex flex-col gap-4'
                  >
                    {(ticketGroup.ticketTypePerGroups.length !== 1 ||
                      ticket.amount !== 1) && (
                      <p className='text-3xl font-extralight py-2'>
                        Ticket {ticket.ticketType.name} {indexAmount + 1}
                      </p>
                    )}
                    <InputWithLabel
                      name={`fullName_${ticket.ticketType.id}-${indexAmount}`}
                      id={`fullName_${ticket.ticketType.id}-${indexAmount}`}
                      label='Nombre y apellido'
                      required
                      defaultValue={
                        state.formData?.[
                          `fullName_${ticket.ticketType.id}-${indexAmount}`
                        ] ??
                        (isFirstTicket ? lastPurchase?.fullName : undefined)
                      }
                      error={
                        typeof state.errors === 'object' &&
                        state.errors !== null
                          ? (state.errors as Record<string, string>)[
                              `fullName_${ticket.ticketType.id}-${indexAmount}`
                            ]
                          : undefined
                      }
                    />
                    <FormInputMail
                      state={state}
                      tag={`mail_${ticket.ticketType.id}-${indexAmount}`}
                      defaultValue={
                        isFirstTicket ? lastPurchase?.mail : undefined
                      }
                    />
                    <InputWithLabel
                      name={`dni_${ticket.ticketType.id}-${indexAmount}`}
                      id={`dni_${ticket.ticketType.id}-${indexAmount}`}
                      label='DNI/Pasaporte'
                      type='text'
                      required
                      defaultValue={
                        state.formData?.[
                          `dni_${ticket.ticketType.id}-${indexAmount}`
                        ] ?? (isFirstTicket ? lastPurchase?.dni : undefined)
                      }
                      error={
                        typeof state.errors === 'object' &&
                        state.errors !== null
                          ? (state.errors as Record<string, string>)[
                              `dni_${ticket.ticketType.id}-${indexAmount}`
                            ]
                          : undefined
                      }
                    />

                    <div className='flex flex-col gap-1'>
                      <PhoneInputWithLabel
                        label='Número de teléfono'
                        name={`phoneNumber_${ticket.ticketType.id}-${indexAmount}`}
                        id={`phoneNumber_${ticket.ticketType.id}-${indexAmount}`}
                        labels={esPhoneLocale}
                        defaultCountry='AR'
                        className='**:data-[slot="input"]:border-stroke'
                        inputComponent={Input}
                        value={
                          phoneNumbers[
                            `phoneNumber_${ticket.ticketType.id}-${indexAmount}`
                          ]
                        }
                        onChange={(v) => {
                          if (v)
                            handlePhoneNumberChange(
                              `phoneNumber_${ticket.ticketType.id}-${indexAmount}`,
                              v?.toString(),
                            );
                        }}
                        required
                        error={
                          typeof state.errors === 'object' &&
                          state.errors !== null
                            ? (state.errors as Record<string, string>)[
                                `phoneNumber_${ticket.ticketType.id}-${indexAmount}`
                              ]
                            : undefined
                        }
                      />
                    </div>
                    <input
                      hidden
                      name={`phoneNumber_${ticket.ticketType.id}-${indexAmount}`}
                      value={
                        phoneNumbers[
                          `phoneNumber_${ticket.ticketType.id}-${indexAmount}`
                        ] ?? ''
                      }
                      onChange={() => {}}
                    />
                    <InputDateWithLabel
                      name={`birthDate_${ticket.ticketType.id}-${indexAmount}`}
                      id={`birthDate_${ticket.ticketType.id}-${indexAmount}`}
                      label='Fecha de nacimiento'
                      dateType='date'
                      required
                      max={format(new Date(), 'yyyy-MM-dd')}
                      suppressHydrationWarning
                      defaultValue={
                        state.formData?.[
                          `birthDate_${ticket.ticketType.id}-${indexAmount}`
                        ] ??
                        (isFirstTicket && lastPurchase?.birthDate
                          ? typeof lastPurchase.birthDate === 'string'
                            ? lastPurchase.birthDate
                            : format(lastPurchase.birthDate, 'yyyy-MM-dd')
                          : undefined)
                      }
                      error={
                        typeof state.errors === 'object' &&
                        state.errors !== null
                          ? (state.errors as Record<string, string>)[
                              `birthDate_${ticket.ticketType.id}-${indexAmount}`
                            ]
                          : undefined
                      }
                    />
                    <FormInputGender
                      state={state}
                      tag={`gender_${ticket.ticketType.id}-${indexAmount}`}
                      defaultValue={
                        isFirstTicket ? lastPurchase?.gender : undefined
                      }
                    />
                    <FormInputInstagram
                      state={state}
                      tag={`instagram_${ticket.ticketType.id}-${indexAmount}`}
                      defaultValue={
                        isFirstTicket ? lastPurchase?.instagram : undefined
                      }
                    />
                    <input
                      type='hidden'
                      name={`ticketTypeId_${ticket.ticketType.id}-${indexAmount}`}
                      value={ticket.ticketType.id}
                    />
                    <input
                      type='hidden'
                      name={`ticketGroupId_${ticket.ticketType.id}-${indexAmount}`}
                      value={ticket.ticketGroupId}
                    />
                    {(indexAmount < ticket.amount - 1 ||
                      ticketTypeIndex <
                        ticketGroup.ticketTypePerGroups.length - 1) && (
                      <Separator className='my-6 bg-accent-dark/70' />
                    )}
                  </div>
                );
              },
            );
          })
        ) : (
          <div key='all-tickets' className='flex flex-col gap-4'>
            <p className='text-3xl font-extralight py-2'>Ingresá tus datos</p>
            <InputWithLabel
              name={`fullName_all-tickets`}
              id={`fullName_all-tickets`}
              label='Nombre y apellido'
              required
              defaultValue={
                state.formData?.[`fullName_all-tickets`] ??
                lastPurchase?.fullName
              }
              error={
                typeof state.errors === 'object' && state.errors !== null
                  ? (state.errors as Record<string, string>)[
                      `fullName_all-tickets`
                    ]
                  : undefined
              }
            />
            <FormInputMail
              state={state}
              tag={`mail_all-tickets`}
              defaultValue={lastPurchase?.mail}
            />
            <InputWithLabel
              name={`dni_all-tickets`}
              id={`dni_all-tickets`}
              label='DNI/Pasaporte'
              type='text'
              required
              defaultValue={
                state.formData?.[`dni_all-tickets`] ?? lastPurchase?.dni
              }
              error={
                typeof state.errors === 'object' && state.errors !== null
                  ? (state.errors as Record<string, string>)[`dni_all-tickets`]
                  : undefined
              }
            />

            <div className='flex flex-col gap-1'>
              <PhoneInputWithLabel
                label='Número de teléfono'
                name={`phoneNumber_all-tickets`}
                id={`phoneNumber_all-tickets`}
                labels={esPhoneLocale}
                defaultCountry='AR'
                className='**:data-[slot="input"]:border-stroke'
                inputComponent={Input}
                value={phoneNumbers[`phoneNumber_all-tickets`]}
                onChange={(v) => {
                  if (v)
                    handlePhoneNumberChange(
                      `phoneNumber_all-tickets`,
                      v?.toString(),
                    );
                }}
                required
                error={
                  typeof state.errors === 'object' && state.errors !== null
                    ? (state.errors as Record<string, string>)[
                        `phoneNumber_all-tickets`
                      ]
                    : undefined
                }
              />
            </div>
            <input
              hidden
              name={`phoneNumber_all-tickets`}
              value={phoneNumbers[`phoneNumber_all-tickets`] ?? ''}
              onChange={() => {}}
            />
            <InputDateWithLabel
              name={`birthDate_all-tickets`}
              id={`birthDate_all-tickets`}
              label='Fecha de nacimiento'
              dateType='date'
              required
              max={format(new Date(), 'yyyy-MM-dd')}
              suppressHydrationWarning
              defaultValue={
                state.formData?.[`birthDate_all-tickets`] ??
                (lastPurchase?.birthDate
                  ? typeof lastPurchase.birthDate === 'string'
                    ? lastPurchase.birthDate
                    : format(lastPurchase.birthDate, 'yyyy-MM-dd')
                  : undefined)
              }
              error={
                typeof state.errors === 'object' && state.errors !== null
                  ? (state.errors as Record<string, string>)[
                      `birthDate_all-tickets`
                    ]
                  : undefined
              }
            />
            <FormInputGender
              state={state}
              tag={`gender_all-tickets`}
              defaultValue={lastPurchase?.gender}
            />
            <FormInputInstagram
              state={state}
              tag={`instagram_all-tickets`}
              defaultValue={lastPurchase?.instagram}
            />
            <input
              type='hidden'
              name={`ticketTypeId_all-tickets`}
              value={ticketGroup.ticketTypePerGroups[0].ticketType.id}
            />
            <input
              type='hidden'
              name={`ticketGroupId_all-tickets`}
              value={ticketGroup.id}
            />
          </div>
        )}
        <Separator className='my-4' />
        {ticketGroup.event.hasSimpleInvitation && (
          <InputWithLabel
            name={'invitedBySimple'}
            id={'invitedBySimple'}
            label='Invita'
            type='text'
            placeholder='Ej. Juan Perez'
            error={
              typeof state.errors === 'object' && state.errors !== null
                ? (state.errors as Record<string, string>)['invitedBySimple']
                : undefined
            }
            className='[&>input]:border-dashed'
          />
        )}
        {ticketGroup.event.eventQuestions.length > 0 && (
          <>
            <Separator className='my-2' />
            <div className='flex flex-col gap-4'>
              {ticketGroup.event.eventQuestions.map((question) => (
                <InputWithLabel
                  key={question.id}
                  name={`question_${question.id}`}
                  id={`question_${question.id}`}
                  label={question.text}
                  type='text'
                  required={question.isRequired}
                  defaultValue={
                    state.formData?.[`question_${question.id}`] ?? ''
                  }
                  error={
                    typeof state.errors === 'object' && state.errors !== null
                      ? (state.errors as Record<string, string>)[
                          `question_${question.id}`
                        ]
                      : undefined
                  }
                />
              ))}
            </div>
          </>
        )}
        {(ticketGroup.event.inviteCondition === 'TRADITIONAL' ||
          (ticketGroup.event.inviteCondition === 'INVITATION' &&
            organizerCodeFromTicketGroup)) && (
          <>
            <Separator className='my-2' />
            <OrganizerCodeOTP
              value={organizerCode}
              onChange={handleOrganizerCodeChange}
              disabled={ticketGroup.event.inviteCondition === 'INVITATION'}
              isValidating={isValidatingCode || validateOrganizerCode.isLoading}
              organizerName={
                validateOrganizerCode.data?.valid
                  ? validateOrganizerCode.data.organizerName
                  : null
              }
              discountPercentage={
                validateOrganizerCode.data?.valid
                  ? validateOrganizerCode.data.discountPercentage
                  : null
              }
              error={
                organizerCodeError ||
                (typeof state.errors === 'object' && state.errors !== null
                  ? (state.errors as Record<string, string>)['invitedBy']
                  : undefined)
              }
              label={
                organizerCodeFromTicketGroup
                  ? 'Código del organizador'
                  : 'Ingrese el código del organizador (opcional)'
              }
              id='organizerCode'
              required={false}
            />
          </>
        )}

        <input hidden name='invitedBy' value={organizerId || ''} readOnly />
        <input hidden name='eventId' defaultValue={ticketGroup.eventId} />
        <input hidden name='ticketGroupId' defaultValue={ticketGroup.id} />
        {totalPrice > 0 && paymentOptions.length > 1 && (
          <PaymentMethodPicker
            options={paymentOptions}
            defaultValue={state.formData?.paymentMethod}
            totalPrice={totalPrice}
          />
        )}
        {/* Con un solo medio no hay elección, pero si cobra en dólares se avisa. */}
        {paymentOptions.length === 1 && (
          <UsdAmountNote option={paymentOptions[0]} totalPrice={totalPrice} />
        )}
        <div className='mt-6 flex flex-col gap-1'>
          <div className='flex items-start gap-3'>
            {/* Nativa a propósito: el reset del form tras un error la deja
                como estaba (defaultChecked), igual que el resto de los campos. */}
            <input
              type='checkbox'
              id={ACCEPT_TERMS_FIELD}
              name={ACCEPT_TERMS_FIELD}
              required
              defaultChecked={state.formData?.[ACCEPT_TERMS_FIELD] === 'on'}
              aria-invalid={Boolean(acceptTermsError)}
              aria-describedby={
                acceptTermsError ? `${ACCEPT_TERMS_FIELD}-error` : undefined
              }
              className='mt-0.5 size-5 shrink-0 cursor-pointer accent-accent'
            />
            <label
              htmlFor={ACCEPT_TERMS_FIELD}
              className='min-w-0 text-sm leading-snug text-accent-dark'
            >
              Acepto los{' '}
              <Link
                href='/terminos'
                target='_blank'
                className='font-medium underline'
              >
                Términos y condiciones
              </Link>{' '}
              y la{' '}
              <Link
                href='/privacidad'
                target='_blank'
                className='font-medium underline'
              >
                Política de privacidad
              </Link>
              .
            </label>
          </div>
          {acceptTermsError && (
            <p
              id={`${ACCEPT_TERMS_FIELD}-error`}
              className='pl-8 text-xs font-bold text-red-500'
            >
              {acceptTermsError}
            </p>
          )}
        </div>
        {generalErrors.length > 0 && !isPending && (
          <div
            role='alert'
            data-checkout-alert
            className='mt-6 rounded-md border border-red-300 bg-red-50 p-3 text-sm font-medium text-red-600'
          >
            {generalErrors.map((message) => (
              <p key={message}>{message}</p>
            ))}
            {state.reservationExpired && (
              <Link
                href={
                  (state.eventSlug ? `/event/${state.eventSlug}` : '/') as Route
                }
                className='mt-2 inline-block font-bold underline'
              >
                Volver a elegir tickets
              </Link>
            )}
          </div>
        )}
        <Button
          type='submit'
          size='lg'
          variant='accent'
          className='rounded-full sm:text-2xl text-xl font-bold py-6 mt-8'
          disabled={isPending || state.reservationExpired || holdExpired}
        >
          <span>
            {isPending ? (
              <Loader2 className='size-8 animate-spin' />
            ) : totalPrice === 0 ? (
              'ADQUIRIR'
            ) : (
              'COMPRAR'
            )}
          </span>
        </Button>
      </form>
    </div>
  );
}
