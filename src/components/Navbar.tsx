'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';

const primaryLinks = [
  { href: '/', label: 'Resumo' },
  { href: '/horarios', label: 'Horário' },
  { href: '/regras', label: 'Problemas' },
  { href: '/alocacao', label: 'Salas' },
  { href: '/mudancas', label: 'Simulações' },
];

export function Navbar() {
  const pathname = usePathname();

  return (
    <header className="sticky top-0 z-30 border-b border-slate-200 bg-white/95 backdrop-blur">
      <div className="mx-auto flex min-h-16 max-w-7xl items-center gap-5 px-4 sm:px-6">
        <Link href="/" className="shrink-0 text-sm font-bold tracking-tight text-slate-950">
          Horários <span className="text-blue-700">ISCTE</span>
        </Link>

        <nav aria-label="Navegação principal" className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto py-2">
          {primaryLinks.map((link) => {
            const active = link.href === '/'
              ? pathname === '/'
              : pathname === link.href || pathname.startsWith(link.href + '/');

            return (
              <Link
                key={link.href}
                href={link.href}
                aria-current={active ? 'page' : undefined}
                className={'shrink-0 rounded-md px-3 py-2 text-sm transition ' +
                  (active
                    ? 'bg-slate-900 font-medium text-white'
                    : 'text-slate-600 hover:bg-slate-100 hover:text-slate-950')}
              >
                {link.label}
              </Link>
            );
          })}
          <Link
            href="/importar"
            aria-current={pathname === '/importar' ? 'page' : undefined}
            className={'ml-auto shrink-0 rounded-md border px-3 py-2 text-sm transition ' +
              (pathname === '/importar'
                ? 'border-blue-700 bg-blue-50 font-medium text-blue-800'
                : 'border-slate-200 text-slate-600 hover:bg-slate-50 hover:text-slate-950')}
          >
            Importar dados
          </Link>
        </nav>
      </div>
    </header>
  );
}
