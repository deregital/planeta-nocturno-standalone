'use client';

import {
  BookUser,
  Calendar,
  CalendarCheck,
  ChartColumn,
  Database,
  Settings,
  Shield,
  SquareKanban,
  Ticket,
  Undo2,
  UserPen,
  Users,
} from 'lucide-react';
import { usePathname } from 'next/navigation';
import { useMemo } from 'react';

import { useWords } from '@/components/instance/Word';
import SideBarTile from '@/components/admin/SideBarTile';
import { usePermissions } from '@/components/rbac/PermissionsProvider';
import { WORKBOARD_PATH } from '@/lib/marketing/workboard';
import { getVisibleRoutes } from '@/lib/rbac/navigation';

const routeIcons: Record<string, React.ReactNode> = {
  '/organization': <CalendarCheck />,
  '/organization/contacts': <BookUser />,
  '/admin/event': <Calendar />,
  '/admin/estadisticas': <ChartColumn />,
  '/admin/database': <Database />,
  [WORKBOARD_PATH]: <SquareKanban />,
  '/admin/arrepentimientos': <Undo2 />,
  '/admin/users': <Users />,
  '/admin/ticketing': <Ticket />,
  '/profile': <UserPen />,
  '/admin/roles': <Shield />,
  '/admin/settings': <Settings />,
};

/** Rutas del menú visibles para el usuario actual según sus permisos. */
export function useNavRoutes() {
  const { permissions, navFlags } = usePermissions();
  const words = useWords();

  return useMemo(
    () =>
      getVisibleRoutes([...permissions], navFlags, words).map((route) => ({
        ...route,
        icon: routeIcons[route.href],
      })),
    [permissions, navFlags, words],
  );
}

export default function SideBar() {
  const pathname = usePathname();
  const routes = useNavRoutes();

  return (
    <aside className='hidden w-(--sidebar-width) md:flex flex-col py-3 min-h-full'>
      {routes.map((route) => (
        <SideBarTile
          key={route.href}
          href={route.href}
          icon={route.icon}
          title={route.title}
          isActive={pathname === route.href}
          show
        />
      ))}
    </aside>
  );
}
