# Plan: editions

Un solo sistema (datos, API, pagos, puerta, mails) con varias ediciones. Cada edition define sus
módulos, palabras, menú, inicio y pantallas. Todas usan el mismo kit visual.

Estado: hechas, sin publicar, la etapa 1, la 2 en Expo y el rol expositor (Contactos, Escanear, Invitar,
Mi QR, Perfil y detalle del evento). Sigue el resto de la etapa 3.

## Decisiones

| Tema                          | Decisión                                                                         |
| ----------------------------- | -------------------------------------------------------------------------------- |
| Diseño                        | Kit compartido; pantallas, menú e inicio propios por edition                     |
| Editions                      | `todo`, `expo`, `fiestas`, `simplificado`, `egresados`                           |
| Plataformas actuales          | Quedan en `todo`: no cambia nada para nadie                                      |
| `todo`                        | Conserva las pantallas de hoy, con todos los módulos                             |
| `simplificado`                | Usa las pantallas de `fiestas` con menos módulos y otro inicio                   |
| Cambiar de edition            | Sólo desde la administración central. No toca los datos                          |
| Qué módulos trae cada edition | Lo necesario y nada de más. Ante la duda, apagado: sumarlo después no rompe nada |
| Excepciones por plataforma    | No hay. Quien necesite algo distinto usa `todo`                                  |
| Idioma de la interfaz         | "ticket", nunca "entrada", aunque el diseño diga lo contrario                    |

## Cómo queda en el código

```
src/editions/
  registry.ts          qué edition existe y qué trae
  types.ts             EditionId, ModuleId, Vocabulary, menú, inicio
  routing.ts           qué pantalla atiende cada URL
  expo/ fiestas/ …     definición y componentes propios de cada una
src/components/kit/    barra inferior, pase, tarjeta, lista, métrica, encabezado
src/features/<tema>/   lógica sin interfaz (hooks, reglas), compartida
src/app/(backoffice)/ed/<edition>/…   pantallas propias del panel
src/app/(client)/ed/<edition>/…       pantallas propias del público
```

### 1. Dónde se guarda

- Columna `edition` en `tenants` (base de control), con `todo` por defecto. Un valor desconocido se
  lee como `todo`.
- Variable opcional `INSTANCE_EDITION` para las instalaciones de una sola plataforma. No puede ir en
  `SINGLE_TENANT_ENV_KEYS`: cualquiera de esas claves activa ese modo.
- Sale por `ResolvedInstance` (servidor) y `PublicInstance` / `useInstance` (cliente).
- Se elige en el alta y la edición de plataformas de `/control`. La búsqueda de plataforma se guarda
  30 segundos en memoria, así que un cambio puede tardar eso en verse.

### 2. Módulos

Un módulo agrupa permisos: contactos, mesa de trabajo, base de datos, estadísticas, invitaciones,
sorteos, etc. Lo que puede hacer alguien es **su rol menos lo que la edition apaga**. Con eso se
apagan juntos el menú, las páginas y la API.

Dos cuidados que salen de cómo funciona hoy:

- **Permisos del rol y permisos efectivos van separados.** `canGrantPermissions` compara los permisos
  de quien edita con los del otro usuario. Si se recortan de un solo lado, un administrador deja de
  poder editar a sus propios usuarios. Esa comparación sigue usando los del rol, y el recorte se
  aplica en `getAccess` (`src/server/trpc.ts`) y `getCurrentAccess` (`src/server/rbac/guards.ts`).
- **Guardar un rol no puede borrar lo oculto.** El guardado reemplaza la lista completa. Los permisos
  de módulos apagados no se muestran, pero se conservan.

Lo que no depende de permisos se controla aparte: opciones del formulario de evento, páginas públicas
y valores por defecto (por ejemplo, `allowContactScan` prendido en Expo; hoy arranca apagado).

### 3. Pantallas

- El middleware ya reescribe `/admin` de la central hacia `/control`. Se usa lo mismo: si la edition
  tiene pantalla propia para una URL, va a `/ed/<edition>/…`; si no, a la de siempre.
- **La URL pública no cambia**, así que links, mails, QR y callbacks siguen igual.
- Las rutas con pantalla propia se declaran en el registro. `/ed/…` escrito a mano da 404.
- También hay que cubrir el modo de una sola plataforma, que hoy sale del middleware antes.
- Como las carpetas viven dentro de `(backoffice)` y `(client)`, heredan sesión y permisos. El layout
  elige el armazón: el actual para `todo`, barra inferior para el resto. Una pantalla todavía no
  rediseñada se ve dentro del armazón nuevo, sin dos menús mezclados.
- Los guards de `admin/layout.tsx` y `organization/layout.tsx` no se heredan: cada pantalla propia
  pide su permiso.

### 4. Menú e inicio por rol

`BACKOFFICE_ROUTES` pasa a ser el menú de `todo`. Cada edition trae el suyo, resuelto por permisos y
no por nombre de rol, porque los roles se pueden editar. `getLandingPath` recibe la edition. Hoy se
usa en el layout público, los guards y el acceso a contactos.

### 5. Palabras

Un diccionario tipado por edition (`organizer`, `organizerPlural`, `chief`, `group`, `event`, `buyer`,
`door`…) disponible en servidor y cliente. TypeScript obliga a completar todas. Se usa en el kit y las
pantallas nuevas desde el primer día; en lo compartido (mails, PDF, puerta, estadísticas) se
reemplaza al llegar a cada pantalla. No hace falta tocar `todo`.

### 6. Colores

El segundo color se calcula del principal en `getColors`; no se guarda. Hay que asegurar el contraste
del texto sobre los dos.

### Reglas

- Una edition no importa de otra, ni el código compartido de una edition
  (`editions/no-cross-edition-import`). `simplificado` es la excepción: hereda de
  `fiestas` en el registro.
- Nada de `if (edition === 'expo')` en componentes, routers ni servicios. Se pregunta por un módulo, una
  palabra o un valor del registro.
- La lógica se extrae a `src/features` cuando una segunda pantalla la necesita, no antes.
- Una pieza entra al kit cuando la usan dos editions, o si es del armazón.

## Etapas

Cada etapa es un PR o más y se puede publicar sola.

Los diseños muestran funciones que hoy no existen. Una pantalla se publica sin ellas: no se dibuja un
botón que no hace nada. Cada función nueva va en su propio PR.

| Función que está en los diseños y no en el sistema | Edition   | Etapa |
| -------------------------------------------------- | --------- | ----- |
| Marcar un contacto como "contactado"               | Expo      | 3     |
| Pase de varios días, con un ingreso por día        | Expo      | 3     |
| Informe de cierre                                  | Expo      | 3     |
| Pasar un ticket a otra persona                     | Fiestas   | 4     |
| Sumarse por link                                   | Egresados | 5     |
| Aprobación del representante                       | Egresados | 5     |
| Pedir más lugares                                  | Egresados | 5     |
| La fecha como entidad propia                       | Egresados | 5     |

### Etapa 1: base

Columna y migración de control, variable, registro, selector en la central, reescritura en el
middleware, 404 de `/ed`, regla de ESLint.

**Listo cuando:** todas las plataformas están en `todo` y se ven y funcionan igual. Pruebas de
resolución de instancia, middleware en los dos modos, y `npm run test:pr`.

### Prueba: Contactos de Expo

Una pantalla real antes de tocar permisos. Sólo la ve quien agenda contactos en una plataforma `expo`;
el resto del panel sigue con el armazón de siempre.

| Celular lento simulado, 200 contactos | Actual | Expo   |
| ------------------------------------- | ------ | ------ |
| Código que baja                       | 609 KB | 415 KB |
| Primer contacto visible (HTTP/2)      | 5,7 s  | 4,6 s  |

- `todo` baja 1 KB más y tarda unos 0,15 s más en Contactos (dentro de la variación entre corridas).
- Se separó la lógica de contactos (`src/features/contacts`) y las dos pantallas la comparten.
- El armazón de cada edition se elige en `src/editions/shells.tsx` y se baja aparte. El de `todo`
  todavía lo bajan todos: falta separarlo.
- Lo que se abre con un toque (Mi QR, detalle) se baja de antemano, para que ande sin señal.
- Las pantallas de un mismo rol conviene rediseñarlas juntas: mezcladas con las anteriores se nota.

Después se sumaron Escanear, Invitar y Mi QR, con la misma idea: la lógica se comparte
(`useContactScanner`, `useInvitationCodes`, `useQrDataUrl`, `organizerEventUrl`) y sólo cambia el diseño.

| Celular lento simulado, HTTP/2               | Actual      | Expo        |
| -------------------------------------------- | ----------- | ----------- |
| Invitar (antes Mis eventos): código que baja | 593 KB      | 418 KB      |
| Invitar: responde al toque                   | 5,9 a 6,6 s | 4,6 s       |
| Escanear: código que baja                    | 507 KB      | 500 KB      |
| Escanear: cámara andando                     | 5,8 s       | 5,5 a 6,3 s |

- Mi QR no es una ruta: se abre sobre la pantalla actual (`?mi-qr`) sin pedirle nada al servidor.
- Perfil es el quinto ítem de la barra: datos propios, links, otras secciones (si tiene) y cerrar
  sesión. No hay otro menú.
- El organizador de Expo no ve Base de datos: ni en el menú, ni por URL, ni en la API
  (`organizerDatabase` en el registro).
- Falta porque la función no existe: equipo del expositor, dictar la nota, informe de cierre.
- El detalle del evento (`/organization/event/[slug]`) abre en la lista de invitados. Al tocar uno se
  ve su ficha: teléfono, mail, DNI, reenviar y descargar el ticket. Según el evento suma Links (uno por
  tipo de ticket), Invitaciones y, para el jefe, Equipo. Baja 364 KB; el de siempre, 811.
- La lista sólo trae nombres. Los datos se piden al abrir una ficha o bajar el Excel.
- El reparto de invitaciones abre el diálogo de siempre, todavía con el diseño anterior.
- No pasaron del detalle anterior: el Excel de los códigos, los tickets del propio equipo que veía el
  jefe, y cambiar de organizador, escanear a mano o borrar un ticket (están en el panel de eventos).

### Etapa 2: módulos, menú y palabras

Mapa de permisos por módulo, permisos efectivos, editor de roles que conserva lo oculto, menú e inicio
por edition, diccionario.

**Listo cuando:** en una plataforma `expo` de prueba, un módulo apagado no aparece en el menú, su
página redirige y su API responde prohibido; al volver a `todo`, reaparece con los mismos permisos.

Hecho en Expo: apaga Mesa de Trabajo, sorteos y carpetas (`modulesOff` en el registro,
`src/lib/rbac/modules.ts`). Las otras editions siguen con todo hasta su etapa.

- Palabras en `src/editions/words.ts`; en pantalla, `useWords` o `<Word>`. Cambian el menú, la lista de
  expositores, el alta de eventos, las tablas del evento y Estadísticas. Siguen diciendo "organizador"
  los errores del servidor, el editor de roles, las planillas de Excel, los mails, la compra y el tipo
  de ticket "Organizador" (el código lo reconoce por ese nombre).
- Todos los expositores usan la barra nueva. Contactos y Escanear aparecen sólo si agendan contactos.
  Quien además maneja eventos sigue con el panel.
- Los eventos nuevos de Expo arrancan con "agendar contactos" prendido (`newEvent`).

### Etapa 3: kit y Expo (piloto)

Expo primero porque su parte central ya existe: contactos, notas, escaneo sin señal y QR propio.

1. Kit: armazón con barra inferior, encabezado, lista, métrica, pase.
2. Expositor: Contactos, Escanear, Invitar, Mi QR y equipo.
3. Organizador: Expositores, con cuántos trajo y cuántos agendó.
4. Visitante y acreditación.

Funciones nuevas: marcar "contactado", pase de varios días con un ingreso por día (hoy un ticket entra
una vez o sin límite) e informe de cierre. Las dos primeras cambian la base de cada plataforma y la
segunda toca la puerta, incluido el modo sin señal: van en PRs aparte.

**Listo cuando:** el recorrido expositor → visitante → acreditación tiene su test en
`tests/e2e/golden` y `test:mobile` pasa con una plataforma `expo`.

**Pausa para revisar:** con Expo en uso se decide si el kit y la reescritura sirven antes de seguir.

### Etapa 4: Fiestas y Simplificado

Inicio del dueño, crear evento, Mi venta, compra, mis tickets y puerta. La compra es la parte más
delicada: `checkout/client.tsx` mezcla lógica y diseño, así que primero se separa sin cambiar lo que se
ve, y recién después se rediseña. Función nueva: pasar un ticket a otra persona.

Simplificado sale al final, recortando módulos.

### Etapa 5: Egresados

Es la que más funciones nuevas pide: sumarse por link, aprobación del representante, pedir más lugares
y la fecha como entidad. Necesita su propio diseño de datos antes de empezar.

## Riesgos

| Riesgo                                     | Cómo se cubre                                         |
| ------------------------------------------ | ----------------------------------------------------- |
| Romper una plataforma en uso               | Todas arrancan en `todo`; se cambia de a una          |
| Cada edition suma pruebas y mantenimiento  | Kit común, y sólo las pantallas que de verdad cambian |
| Un arreglo llega a una edition y a otra no | Lógica en `src/features`, no copiada en las pantallas |
| Pantalla propia sin control de permisos    | Un test recorre las de `/ed` sin sesión y sin permiso |

## Por definir

| Pregunta                                                                     | Traba               |
| ---------------------------------------------------------------------------- | ------------------- |
| Cómo entran las carpetas en Fiestas                                          | Etapa 4             |
| Cómo se ve el panel en computadora (sólo hay diseños de celular)             | Etapa 3             |
| Qué estética lleva el kit: la de "Pantallas" o una de las "Tres direcciones" | Etapa 3             |
| Qué saca Simplificado                                                        | Final de la etapa 4 |
| Si cada curso es un evento o un grupo dentro de la fecha                     | Etapa 5             |
| El mail al sumarse al curso: el diseño lo promete, pero no lo pide           | Etapa 5             |

### Módulos

Decidido:

- **Mesa de Trabajo** queda sólo en `todo`: es una herramienta aparte y todavía está en desarrollo.
- **Simplificado** simplifica sobre todo la creación del evento; el resto no se achica tanto. Conserva
  Base de datos.
- **Base de datos** en Expo es para quien organiza la exposición, no para el expositor.

Falta ver cómo entran las **carpetas** en Fiestas.

| Módulo            | Expo                 | Fiestas   | Simplificado        | Egresados          |
| ----------------- | -------------------- | --------- | ------------------- | ------------------ |
| Venta de tickets  | Sí                   | Sí        | Sí                  | Sí                 |
| Invitaciones      | Sí                   | No        | No                  | Sí                 |
| Organizadores     | Sí (expositores)     | Sí (RRPP) | Sí (RRPP)           | Sí (egresados)     |
| Equipos y jefes   | Sí                   | Sí        | No                  | Sí (representante) |
| Agendar contactos | Sí                   | No        | No                  | No                 |
| Puerta            | Sí                   | Sí        | Sí                  | Sí                 |
| Estadísticas      | Sí                   | Sí        | Sólo las del inicio | Sí                 |
| Base de datos     | Sí (no el expositor) | Sí        | Sí                  | Sí                 |
| Mesa de Trabajo   | No                   | No        | No                  | No                 |
| Sorteos           | No                   | Sí        | No                  | No                 |
| Carpetas          | No                   | A definir | No                  | No                 |
