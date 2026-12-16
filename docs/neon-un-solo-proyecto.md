# Mudanza a un solo proyecto de Neon

Hoy hay siete proyectos de Neon prendidos las 24 horas y cada uno paga su
cómputo. Las bases dentro de un mismo proyecto comparten uno solo, así que se
mudan todas las de producción a `nuestros-tickets` (us-east-2), que ya tiene 66.

| Se muda              | Tipo                    | Base de origen → destino                                   |
| -------------------- | ----------------------- | ---------------------------------------------------------- |
| `pluto`              | base propia de Pluto    | `neondb` → `pluto`                                         |
| `universo-egresas`   | multi-plataforma, `ue_` | `neondb` → `control_universoegresas`; productoras → `ue_…` |
| `zona-norte-tickets` | multi-plataforma, `zn_` | `neondb` → `control_zonanorte`; productoras → `zn_…`       |
| `vita-tickets`       | instalación de una sola | `neondb` → `vita_tickets`                                  |
| `egresas-tickets`    | instalación de una sola | `neondb` → `egresas_tickets` (está en us-east-1)           |

No se tocan: `pn-multitenant-1` (pruebas, queda aparte), y demo, diabla y
expodesfiles, que están en Prisma.

Lo que se pierde al juntar: un pico o una caída afecta a todas las plataformas,
volver atrás en el tiempo es para todo el proyecto, y una misma credencial
(`neondb_owner`) ve todas las bases.

## Herramienta

`scripts/neon-consolidate.ts` hace la parte delicada sin tipear SQL a mano:

```bash
npm run neon:consolidate -- plan     --platform zona-norte-tickets --main neondb \
  --main-target control_zonanorte --tenant-prefix zn_ --out zn.json
npm run neon:consolidate -- check    --plan zn.json   # no cambia nada
npm run neon:consolidate -- freeze   --plan zn.json   # origen en sólo lectura: empieza el corte
npm run neon:consolidate -- copy     --plan zn.json   # crea, copia, renombra y verifica
npm run neon:consolidate -- verify   --plan zn.json   # repetir la comparación cuando quieras
npm run neon:consolidate -- unfreeze --plan zn.json   # vuelta atrás
npm run neon:consolidate -- drop-target --plan zn.json --confirm zona-norte-tickets
```

- `plan` lee la tabla `tenants` del control y suma la base de cada productora,
  también las borradas cuya base sigue existiendo. Avisa si una productora
  apunta a una base que no está o si hay bases que nadie usa. El archivo se
  puede editar a mano antes de seguir. Sin `--tenant-prefix` el plan es de una
  sola base (Pluto, vita, egresas).
- `copy` se niega si el origen no está en sólo lectura (`--allow-writes` sólo
  para el ensayo) o si alguna base ya existe en el destino. Copia cada base con
  `pg_dump | pg_restore` en una sola transacción, cambia `tenants.database_name`
  al nombre nuevo y compara filas por tabla y secuencias contra el origen.
- `drop-target` borra del destino las bases del plan para reintentar una copia
  que falló. **Nunca después de cambiar las variables en Vercel.**

Variables, con direcciones directas (sin `-pooler`); el nombre de base de la
dirección no importa:

| Variable                                          | Valor                                                          |
| ------------------------------------------------- | -------------------------------------------------------------- |
| `SOURCE_DATABASE_URL`                             | proyecto de origen                                             |
| `TARGET_DATABASE_URL`                             | `nuestros-tickets`, o la rama de ensayo                        |
| `TARGET_NEON_API_KEY`, `TARGET_NEON_PROJECT_NAME` | crean las bases por la API, como la app (obligatorias en Neon) |
| `TARGET_NEON_BRANCH_ID`                           | sólo en el ensayo: la rama de prueba                           |
| `PG_BIN`                                          | carpeta de `pg_dump` 17 si no está en el PATH                  |

Se probó contra dos Postgres 17 locales: plataforma con control, productoras
activas y borradas, base huérfana, nombre que choca en el destino, conexión
abierta durante el corte y escrituras después de copiar.

## 1. Preparación (nada corta el servicio)

1. **Código:** desplegar esta rama. `TENANT_DATABASE_PREFIX` vacío no cambia
   nada.
2. **Prefijos en Vercel:** `ue_` en universo-egresas y `zn_` en
   zona-norte-tickets. Nuestros-tickets sin prefijo. Desde ahí, las productoras
   nuevas nacen con el nombre definitivo.
3. **Destino en Neon:** autoescalado de 0,25 a 2 CU (hoy el tope es 8, USD 0,85
   por hora si algo se dispara), historial para restaurar de 24 horas, rama
   `production` protegida.
4. **Regiones de Vercel:** anotar la región de funciones de cada proyecto
   (Settings → Functions). Todas tienen que terminar en `cle1`, la de la base.
5. **Respaldo:** un `pg_dump -Fc` de las 10 bases, guardado fuera de Neon.
6. **Pluto:** confirmar si guarda direcciones de base de las instalaciones. Si
   las guarda, también cambian en la tanda de cada una.

## 2. Ensayo (sin corte)

1. Crear una rama de `nuestros-tickets` en Neon con su propio cómputo.
2. Correr `plan`, `check` y `copy --allow-writes` de cada plataforma contra esa
   rama (`TARGET_DATABASE_URL` de la rama y `TARGET_NEON_BRANCH_ID`). Anotar
   cuánto tarda cada una.
3. Probar vita o egresas con un despliegue de prueba apuntado a la rama.
4. Borrar la rama.

## 3. Tandas

Días distintos, nunca en una noche con evento (mirar la agenda de Pluto). Se va
de menor a mayor riesgo:

| Tanda | Qué                              | Por qué ahí                             |
| ----- | -------------------------------- | --------------------------------------- |
| 1     | `pluto`                          | herramienta interna; si falla, no vende |
| 2     | `universo-egresas`, `zona-norte` | sin eventos próximos                    |
| 3     | `vita-tickets`                   | pocos eventos                           |
| 4     | `egresas-tickets`                | más tráfico y cambia de región: sola    |

Cada tanda, de 5 a 10 minutos de corte:

1. `check`. Si algo falla, no se empieza.
2. `freeze`. Desde acá el sitio se ve pero no vende.
3. `copy`. Si no termina en "igual al origen", `unfreeze` y se suspende.
4. Cambiar las variables en Vercel y redesplegar producción:
   - multi-plataforma: `CONTROL_DATABASE_URL` (la que imprime `copy`),
     `NEON_API_KEY` y `NEON_PROJECT_NAME` de `nuestros-tickets`;
   - una sola productora: `DATABASE_URL`;
   - Pluto: `PLUTO_DATABASE_URL`;
   - egresas: además, región de funciones a `cle1`.
5. Probar: portada, entrar como admin, emitir una entrada gratis en la
   productora de prueba, el escáner, y "Leer agenda" en Pluto.
6. Secretos de GitHub del workflow de migraciones (`PROD_CONTROL_DATABASE_URL_*`,
   `PROD_NEON_API_KEY_*`, `PROD_NEON_PROJECT_NAME_*` o `PROD_DATABASE_URL_*`) y
   correrlo una vez: no tiene que aplicar nada.
7. Revisar los pagos de Mercado Pago de la ventana del corte: las
   notificaciones que llegaron con el origen en sólo lectura fallaron y Mercado
   Pago las reintenta.

## 4. Vuelta atrás

- **Antes de cambiar las variables:** `unfreeze`, y `drop-target` si se quiere
  reintentar otro día.
- **Después de cambiar las variables:** volver las variables al origen,
  `unfreeze` y redesplegar. Lo escrito en el destino desde el cambio se pierde,
  así que se decide en la primera hora.
- **Después de borrar el origen:** sólo queda el último `pg_dump`.

## 5. Cierre

- El origen queda una semana en sólo lectura. Después, un último `pg_dump` y se
  borra el proyecto.
- La señal de que salió bien es el consumo diario de Neon: hoy unas 50 CU-hora
  por día, tiene que quedar entre 12 y 24 (USD 40–80 al mes contra ~160). Si el
  cómputo del destino pasa de 1 CU sostenido, mirar las conexiones ociosas antes
  de sumar la tanda siguiente.
