'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Activity, FileClock, SlidersHorizontal, Users, Briefcase } from 'lucide-react';
import { cx } from './ui';

const TABS = [
  { href: '/admin', label: 'Ringkasan', icon: Activity },
  { href: '/admin/jobs', label: 'Lowongan', icon: Briefcase },
  { href: '/admin/users', label: 'User', icon: Users },
  { href: '/admin/settings', label: 'Pengaturan', icon: SlidersHorizontal },
  { href: '/admin/audit', label: 'Audit', icon: FileClock },
];

export function AdminNav() {
  const pathname = usePathname();
  return (
    <div className="no-scrollbar -mx-4 mb-5 flex items-center gap-1 overflow-x-auto rounded-none border-y border-line bg-surface px-4 py-1 sm:mx-0 sm:mb-6 sm:flex-wrap sm:rounded-xl sm:border sm:px-1 sm:py-1">
      {TABS.map((t) => {
        const active = t.href === '/admin' ? pathname === '/admin' : pathname.startsWith(t.href);
        const Icon = t.icon;
        return (
          <Link
            key={t.href}
            href={t.href}
            className={cx(
              'inline-flex h-10 shrink-0 items-center gap-2 rounded-lg px-3 text-sm font-medium transition-all duration-150 sm:px-3.5',
              active
                ? 'bg-white text-primary shadow-card'
                : 'text-muted hover:text-ink',
            )}
            aria-current={active ? 'page' : undefined}
          >
            <Icon className="size-4" />
            {t.label}
          </Link>
        );
      })}
    </div>
  );
}
