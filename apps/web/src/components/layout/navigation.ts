import {
  ChartColumn,
  FileText,
  House,
  LayoutDashboard,
  Radio,
  Settings,
  type LucideIcon,
} from 'lucide-react';

export interface NavItem {
  label: string;
  href: string;
  icon: LucideIcon;
  /** What the phone tab bar shows instead. */
  tab?: { label: string; icon: LucideIcon };
}

const ANALYTICS: NavItem = { label: 'Analytics', href: '/analytics', icon: ChartColumn };

/** The sections of the teacher app (docs/design/DESIGN-NOTES.md sections 4.2, 4.3 and 7). */
export const NAV_ITEMS: readonly NavItem[] = [
  {
    label: 'Overview',
    href: '/dashboard',
    icon: LayoutDashboard,
    tab: { label: 'Home', icon: House },
  },
  { label: 'Exams', href: '/exams', icon: FileText },
  { label: 'Sessions', href: '/sessions', icon: Radio },
  ANALYTICS,
  { label: 'Settings', href: '/settings', icon: Settings },
];

/** The section a page belongs to. */
export function activeItem(pathname: string): NavItem | undefined {
  if (/^\/sessions\/[^/]+\/(results|submissions)$/.test(pathname)) return ANALYTICS;
  return NAV_ITEMS.find(({ href }) => pathname === href || pathname.startsWith(`${href}/`));
}
