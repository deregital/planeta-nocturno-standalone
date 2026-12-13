import 'server-only';

import { and, asc, eq, isNull } from 'drizzle-orm';
import { type z } from 'zod';

import { type Db } from '@/drizzle';

import { userLink } from '@/drizzle/schema';
import {
  MAX_USER_LINKS,
  type UserLinkView,
  userLinksInputSchema,
} from '@/lib/links/user-links';
import { fetchLinkPreview } from '@/server/services/linkPreview';

const linkColumns = {
  id: true,
  url: true,
  label: true,
  title: true,
  icon: true,
} as const;

/**
 * Enlaces del usuario en orden. A los que nunca se les buscó el ícono (los
 * Drive que pasaron de la columna vieja) se les busca ahora, una sola vez.
 */
export async function getUserLinks(
  db: Db,
  userId: string,
): Promise<UserLinkView[]> {
  const links = await db.query.userLink.findMany({
    where: eq(userLink.userId, userId),
    columns: { ...linkColumns, iconCheckedAt: true },
    orderBy: [asc(userLink.position), asc(userLink.createdAt)],
    limit: MAX_USER_LINKS,
  });

  const unchecked = links.filter((link) => link.iconCheckedAt === null);
  if (unchecked.length > 0) {
    const previews = await Promise.all(
      unchecked.map((link) => fetchLinkPreview(link.url)),
    );
    const checkedAt = new Date().toISOString();
    await Promise.all(
      unchecked.map((link, index) => {
        link.title = previews[index].title;
        link.icon = previews[index].icon;
        return db
          .update(userLink)
          .set({
            title: link.title,
            icon: link.icon,
            iconCheckedAt: checkedAt,
          })
          .where(and(eq(userLink.id, link.id), isNull(userLink.iconCheckedAt)));
      }),
    );
  }

  return links.map(({ iconCheckedAt: _checked, ...link }) => link);
}

/**
 * Reemplaza los enlaces del usuario por `input`, en ese orden. Sólo se busca
 * el ícono de los enlaces nuevos o sin ícono: los demás lo conservan.
 */
export async function replaceUserLinks(
  db: Db,
  userId: string,
  input: z.input<typeof userLinksInputSchema>,
): Promise<void> {
  const links = userLinksInputSchema.parse(input);

  const existing = await db.query.userLink.findMany({
    where: eq(userLink.userId, userId),
    columns: { url: true, title: true, icon: true, iconCheckedAt: true },
  });
  const known = new Map(
    existing
      // Uno que quedó sin ícono se vuelve a buscar: el sitio pudo haberlo
      // arreglado, o nosotros (antes se descartaban los de más de 32 KB).
      .filter((link) => link.iconCheckedAt !== null && link.icon !== null)
      .map((link) => [link.url, link]),
  );

  const previews = await Promise.all(
    links.map(async (link) => {
      const previous = known.get(link.url);
      if (previous) {
        return {
          title: previous.title,
          icon: previous.icon,
          iconCheckedAt: previous.iconCheckedAt,
        };
      }
      const preview = await fetchLinkPreview(link.url);
      return { ...preview, iconCheckedAt: new Date().toISOString() };
    }),
  );

  await db.transaction(async (tx) => {
    await tx.delete(userLink).where(eq(userLink.userId, userId));
    if (links.length === 0) return;
    await tx.insert(userLink).values(
      links.map((link, position) => ({
        userId,
        url: link.url,
        label: link.label ?? null,
        position,
        ...previews[position],
      })),
    );
  });
}
