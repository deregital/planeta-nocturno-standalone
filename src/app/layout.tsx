import type { Metadata, Viewport } from 'next';

import '@/app/globals.css';
import { Analytics } from '@vercel/analytics/next';
import { DM_Sans } from 'next/font/google';
import { headers } from 'next/headers';

import MobileOverflowWatcher from '@/components/dev/MobileOverflowWatcher';
import { InstanceProvider } from '@/components/instance/InstanceProvider';
import { Toaster } from '@/components/ui/sonner';
import { TooltipProvider } from '@/components/ui/tooltip';
import {
  instanceAnalyticsKey,
  instanceContextDataAttributes,
} from '@/lib/analytics/instance-context';
import { getMultiTenantLandingConfig } from '@/lib/config/multi-tenant-landing';
import { getColors } from '@/lib/get-colors';
import { ROOT_LANDING_HEADER } from '@/lib/tenancy/host';
import { isControlRequest } from '@/server/control/is-control-request';
import { getCurrentRequestContext } from '@/server/instance/resolve-request-context';
import { TRPCReactProvider } from '@/server/trpc/client';

const dmSans = DM_Sans({
  variable: '--font-dm-sans',
  subsets: ['latin'],
});

// resizes-content: en Android el teclado achica la pantalla (y 100dvh), así un
// modal con scroll interno se puede recorrer en vez de quedar tapado.
export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  interactiveWidget: 'resizes-content',
};

export async function generateMetadata(): Promise<Metadata> {
  const requestHeaders = new Headers(await headers());

  if (requestHeaders.get(ROOT_LANDING_HEADER) === '1') {
    const landing = getMultiTenantLandingConfig();
    return { title: landing.name, description: landing.description };
  }

  if (isControlRequest(requestHeaders)) {
    return {
      title: 'Administración central',
      description: 'Gestión central de instancias y plataformas',
    };
  }

  const { instance } = await getCurrentRequestContext();

  return {
    title: instance.name,
    description:
      instance.description ?? 'Plataforma de eventos y venta de entradas',
    icons: instance.faviconUrl
      ? { icon: [{ url: instance.faviconUrl }] }
      : undefined,
  };
}

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const requestHeaders = new Headers(await headers());
  const rootLandingRequest = requestHeaders.get(ROOT_LANDING_HEADER) === '1';
  const controlRequest =
    !rootLandingRequest && isControlRequest(requestHeaders);
  const instance =
    controlRequest || rootLandingRequest
      ? null
      : (await getCurrentRequestContext()).instance;
  const analyticsAttributes = instanceContextDataAttributes({
    area: controlRequest
      ? 'control'
      : rootLandingRequest
        ? 'landing'
        : 'tenant',
    mode: instance && !instance.slug ? 'single-tenant' : 'multi-tenant',
    key: instance ? instanceAnalyticsKey(instance) : null,
    name: instance?.name ?? null,
  });
  const colors = getColors(instance?.hue ?? 200, instance?.saturation ?? 100);
  const colorVariables = {
    '--accent-dark-color': colors.accentDark,
    '--accent-color': colors.accentColor,
    '--button-color': colors.buttonColor,
    '--brand-color': colors.brandColor,
    '--accent-light-color': colors.accentLight,
    '--accent-ultra-light-color': colors.accentUltraLight,
    '--on-accent-color': colors.textOnAccent,
    '--stroke-color': colors.accentColor,
  } as React.CSSProperties;

  return (
    <html
      lang='es'
      className='notranslate'
      translate='no'
      style={colorVariables}
      {...analyticsAttributes}
    >
      <body className={`${dmSans.className} antialiased`}>
        {process.env.NODE_ENV === 'development' && <MobileOverflowWatcher />}
        {instance ? (
          <InstanceProvider
            instance={{
              name: instance.name,
              faviconUrl: instance.faviconUrl,
              publicUrl: instance.publicUrl,
              siteUrl: instance.siteUrl,
              hue: instance.hue,
              saturation: instance.saturation,
              edition: instance.edition,
            }}
          >
            <TRPCReactProvider>
              <TooltipProvider>{children}</TooltipProvider>
              <Toaster />
              <Analytics />
            </TRPCReactProvider>
          </InstanceProvider>
        ) : (
          <>
            <TooltipProvider>{children}</TooltipProvider>
            <Toaster />
            <Analytics />
          </>
        )}
      </body>
    </html>
  );
}
