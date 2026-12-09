import React, { useId, useState } from 'react';
import { Menu, X } from 'lucide-react';
import type { PipelineStatus, UserProfile } from '../lib/types';

export function PressoraLogo({
  className = '',
  invert = false,
}: {
  className?: string;
  invert?: boolean;
}) {
  return (
    <span className={`inline-flex items-center gap-2.5 select-none ${className}`}>
      <svg
        viewBox="0 0 38 38"
        fill="none"
        className="w-8 h-8 sm:w-9 sm:h-9 shrink-0"
        aria-hidden="true"
      >
        <rect
          x="1.5"
          y="1.5"
          width="35"
          height="35"
          rx="9"
          className={
            invert
              ? 'fill-[#232320] stroke-white/20'
              : 'fill-[#141413] dark:fill-[#232320] stroke-[#141413]/15 dark:stroke-white/15'
          }
          strokeWidth="1.2"
        />
        {/* Registration corner ticks */}
        <path
          d="M6.5 9.5v-3h3M28.5 6.5h3v3M6.5 28.5v3h3"
          stroke="#ECC269"
          strokeWidth="1.2"
          strokeLinecap="round"
        />
        {/* Stylized precision Press "P" cylinder & sheet */}
        <path
          d="M12.5 10.5h9.2a6.2 6.2 0 0 1 0 12.4h-4.7v5.6h-4.5V10.5Zm4.5 4.2v4h4.4a2 2 0 1 0 0-4H17Z"
          fill="#F5F5F3"
        />
        {/* Ink impression mark */}
        <circle cx="26.8" cy="26.8" r="3.4" fill="#D63D29" />
      </svg>
      <span
        className={`text-[19px] sm:text-[21px] font-extrabold tracking-[-0.04em] leading-none ${
          invert ? 'text-white' : 'text-[#141413] dark:text-[#F4F4F0]'
        }`}
      >
        pressora<span className="text-[#C82D1B] dark:text-[#FF6E59]">.</span>
      </span>
    </span>
  );
}

export function HeroIcon({ className = 'w-7 h-7' }: { className?: string }) {
  const visorMaskId = useId();
  return (
    <svg viewBox="0 0 48 48" fill="none" className={className} aria-hidden="true">
      <defs>
        <mask id={visorMaskId}>
          <rect width="48" height="48" fill="white" />
          <path
            d="M15.6 13.5c-.7.7-.9 2-.2 3 .4.5 1.1.6 1.5.2.3-.4.2-1 0-1.5-.2-.5-.1-1 .2-1.4.4-.5.1-1-.6-.8-.4.1-.7.2-.9.5Z"
            fill="black"
          />
        </mask>
      </defs>
      <circle cx="20.5" cy="14.5" r="6.2" stroke="currentColor" strokeWidth="1.9" />
      <ellipse
        cx="17.8"
        cy="14.9"
        rx="3.4"
        ry="4.3"
        fill="currentColor"
        mask={`url(#${visorMaskId})`}
      />
      <path
        d="M25.6 18.2h2.8a1.3 1.3 0 0 1 1.3 1.3v8.1l-4.1-2v-7.4Z"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinejoin="round"
      />
      <path d="M26.6 20.9h2M26.6 23h2" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
      <path
        d="M16.2 20.6c-.8 1.5-1.1 3.8-1.1 7.2v6.6"
        stroke="currentColor"
        strokeWidth="1.9"
        strokeLinecap="round"
      />
      <path d="M24.2 31.2v3.2" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" />
      <path
        d="M13.5 34.4a3.4 3.4 0 0 1 6.4 0M16.8 34.4a3.4 3.4 0 0 1 6.3 0"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
      />
      <rect
        x="13"
        y="34.4"
        width="11.8"
        height="2.6"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinejoin="round"
      />
      <path
        d="M18.4 21.6l4.6 6.8-2.4 1.5-4.4-6.3"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinejoin="round"
      />
      <path
        d="M22.4 28.8a1.5 1.5 0 0 1-.4 2.1 1.5 1.5 0 0 1-2.1-.4"
        stroke="currentColor"
        strokeWidth="1.7"
        strokeLinecap="round"
      />
      <path
        d="M21 20.8l14.5 7.4c-2 .7-3 1.9-3.2 3.5-1.9-.6-3.5.1-4.3 1.6-1.5-.9-3.1-.5-4.1.7l-3.3-4.6"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function DivisionBlueprintIcon({ slug, className = 'w-7 h-7' }: { slug: string; className?: string }) {
  if (slug === 'labels-stickers') {
    return (
      <svg viewBox="0 0 32 32" fill="none" className={className} aria-hidden="true">
        <rect x="4" y="6" width="24" height="20" rx="3" stroke="currentColor" strokeWidth="1.5" />
        <rect x="7" y="9" width="18" height="14" rx="1.5" stroke="currentColor" strokeWidth="1.1" strokeDasharray="2.5 2" />
        <path d="M22 6v5h6" stroke="currentColor" strokeWidth="1.3" />
      </svg>
    );
  }
  if (slug === 'race-event-numbers') {
    return (
      <svg viewBox="0 0 32 32" fill="none" className={className} aria-hidden="true">
        <rect x="3" y="6" width="26" height="20" rx="1.5" stroke="currentColor" strokeWidth="1.5" />
        <circle cx="7" cy="10" r="1.3" fill="currentColor" />
        <circle cx="25" cy="10" r="1.3" fill="currentColor" />
        <circle cx="7" cy="22" r="1.3" fill="currentColor" />
        <circle cx="25" cy="22" r="1.3" fill="currentColor" />
        <path d="M10 16h12M12 20h8" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
      </svg>
    );
  }
  if (slug === 'mtb-boards') {
    return (
      <svg viewBox="0 0 32 32" fill="none" className={className} aria-hidden="true">
        <path d="M6 5h20l2 9-4 13H8L4 14l2-9Z" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />
        <path d="M11 9h10M11 16h10" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
        <circle cx="9.5" cy="8.5" r="1" fill="currentColor" />
        <circle cx="22.5" cy="8.5" r="1" fill="currentColor" />
      </svg>
    );
  }
  if (slug === 'stamps') {
    return (
      <svg viewBox="0 0 32 32" fill="none" className={className} aria-hidden="true">
        <path d="M13 7a3 3 0 1 1 6 0c0 2-1.5 3.5-1.5 6h-3c0-2.5-1.5-4-1.5-6Z" stroke="currentColor" strokeWidth="1.5" />
        <rect x="6" y="13" width="20" height="7" rx="1.5" stroke="currentColor" strokeWidth="1.5" />
        <path d="M5 24h22" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
      </svg>
    );
  }
  if (slug === 'trophies') {
    return (
      <svg viewBox="0 0 32 32" fill="none" className={className} aria-hidden="true">
        <path d="M10 6h12l-2 15h-8L10 6Z" stroke="currentColor" strokeWidth="1.5" />
        <rect x="8" y="21" width="16" height="5" rx="1" stroke="currentColor" strokeWidth="1.5" />
        <path d="M13 11h6" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 32 32" fill="none" className={className} aria-hidden="true">
      <rect x="4" y="6" width="24" height="20" rx="1.5" stroke="currentColor" strokeWidth="1.5" />
      <path d="M9 12h14v8H9z" stroke="currentColor" strokeWidth="1.2" strokeDasharray="3 2" />
      <circle cx="7.5" cy="9.5" r="1" fill="currentColor" />
      <circle cx="24.5" cy="22.5" r="1" fill="currentColor" />
    </svg>
  );
}

export function PipelineStatusBadge({ status }: { status: PipelineStatus | string }) {
  const isCompleted = status === 'COMPLETED';
  const isArtwork = status === 'ARTWORK';
  const isQuote = status === 'QUOTE';
  return (
    <span
      className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[10px] font-mono-spec uppercase tracking-[0.16em] border whitespace-nowrap shrink-0 ${
        isCompleted || isArtwork || isQuote
          ? 'bg-[#FAF3E2] dark:bg-[#B47B18]/20 border-[#E5CF9E] dark:border-[#ECC269]/35 text-[#855E10] dark:text-[#ECC269]'
          : 'bg-[#FCECE9] dark:bg-[#D63D29]/20 border-[#F2C2BA] dark:border-[#FF8A78]/35 text-[#9E1F11] dark:text-[#FF8A78]'
      }`}
    >
      {status}
    </span>
  );
}

interface TopNavProps {
  user: Omit<UserProfile, 'passwordHash'> | null;
  currentPath: string;
  isDark: boolean;
  onToggleTheme: () => void;
  onNavigate: (path: string) => void;
  onLogout: () => void;
}

export function TopNav({
  user,
  currentPath,
  isDark,
  onToggleTheme,
  onNavigate,
  onLogout,
}: TopNavProps) {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const handleLink = (e: React.MouseEvent<HTMLAnchorElement>, path: string) => {
    setMobileMenuOpen(false);
    if (path.startsWith('/#')) {
      if (currentPath === '/') {
        e.preventDefault();
        const id = path.slice(2);
        document.getElementById(id)?.scrollIntoView({ behavior: 'smooth' });
        return;
      }
      e.preventDefault();
      onNavigate('/');
      setTimeout(() => {
        document.getElementById(path.slice(2))?.scrollIntoView({ behavior: 'smooth' });
      }, 120);
      return;
    }
    e.preventDefault();
    onNavigate(path);
  };

  return (
    <header className="sticky top-0 z-40 bg-[#F5F5F3]/90 dark:bg-[#111110]/90 backdrop-blur-md border-b border-[#141413]/8 dark:border-white/10 transition-colors">
      <div className="max-w-6xl mx-auto px-4 sm:px-5 h-16 sm:h-[72px] flex items-center justify-between gap-2 md:gap-6">
        <a
          href="/"
          onClick={(e) => handleLink(e, '/')}
          aria-label="Pressora Home"
          className="flex items-center whitespace-nowrap shrink-0 group py-1"
        >
          <PressoraLogo className="transition-transform duration-300 group-hover:scale-[1.02]" />
        </a>

        <nav
          aria-label="Primary Navigation"
          className="hidden md:flex items-center gap-1 bg-white/95 dark:bg-[#1B1B19]/95 border border-[#141413]/10 dark:border-white/12 rounded-full px-1.5 py-1 shadow-xs text-[13px] font-medium text-[#4A4A46] dark:text-[#B8B8B0]"
        >
          <a
            href="/"
            onClick={(e) => handleLink(e, '/')}
            className={`px-3.5 py-1.5 rounded-full transition-colors whitespace-nowrap shrink-0 ${
              currentPath === '/'
                ? 'bg-[#141413] dark:bg-[#D63D29] text-white font-semibold'
                : 'hover:text-[#141413] dark:hover:text-[#F4F4F0] hover:bg-[#141413]/5 dark:hover:bg-white/6'
            }`}
          >
            Home
          </a>
          <a
            href="/#divisions"
            onClick={(e) => handleLink(e, '/#divisions')}
            className="px-3.5 py-1.5 rounded-full hover:text-[#141413] dark:hover:text-[#F4F4F0] hover:bg-[#141413]/5 dark:hover:bg-white/6 transition-colors whitespace-nowrap shrink-0"
          >
            Divisions
          </a>
          <a
            href="/#calculator"
            onClick={(e) => handleLink(e, '/#calculator')}
            className="px-3.5 py-1.5 rounded-full hover:text-[#141413] dark:hover:text-[#F4F4F0] hover:bg-[#141413]/5 dark:hover:bg-white/6 transition-colors whitespace-nowrap shrink-0"
          >
            Calculator
          </a>
          <a
            href="/#gallery"
            onClick={(e) => handleLink(e, '/#gallery')}
            className="px-3.5 py-1.5 rounded-full hover:text-[#141413] dark:hover:text-[#F4F4F0] hover:bg-[#141413]/5 dark:hover:bg-white/6 transition-colors whitespace-nowrap shrink-0"
          >
            Work
          </a>
          {user && (
            <a
              href="/dashboard"
              onClick={(e) => handleLink(e, '/dashboard')}
              className={`px-3.5 py-1.5 rounded-full transition-colors whitespace-nowrap shrink-0 ${
                currentPath === '/dashboard'
                  ? 'bg-[#141413] dark:bg-[#D63D29] text-white font-semibold'
                  : 'hover:text-[#141413] dark:hover:text-[#F4F4F0] hover:bg-[#141413]/5 dark:hover:bg-white/6'
              }`}
            >
              Dashboard
            </a>
          )}
          {user?.role === 'admin' && (
            <a
              href="/admin"
              onClick={(e) => handleLink(e, '/admin')}
              className={`px-3.5 py-1.5 rounded-full transition-colors whitespace-nowrap shrink-0 ${
                currentPath === '/admin'
                  ? 'bg-[#141413] dark:bg-[#D63D29] text-white font-semibold'
                  : 'hover:text-[#141413] dark:hover:text-[#F4F4F0] hover:bg-[#141413]/5 dark:hover:bg-white/6'
              }`}
            >
              Production
            </a>
          )}
        </nav>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setMobileMenuOpen((open) => !open)}
            aria-label={mobileMenuOpen ? 'Close navigation menu' : 'Open navigation menu'}
            aria-expanded={mobileMenuOpen}
            aria-controls="mobile-primary-navigation"
            className="md:hidden h-9 w-9 inline-flex items-center justify-center rounded-full border border-[#141413]/15 dark:border-white/15 bg-white dark:bg-[#1B1B19] text-[#141413] dark:text-[#F4F4F0] cursor-pointer"
          >
            {mobileMenuOpen ? <X size={17} aria-hidden="true" /> : <Menu size={17} aria-hidden="true" />}
          </button>
          <button
            type="button"
            onClick={onToggleTheme}
            aria-label={isDark ? 'Switch to light mode' : 'Switch to dark mode'}
            aria-pressed={isDark}
            title={isDark ? 'Light mode' : 'Dark mode'}
            className="h-9 px-2.5 sm:px-3 rounded-full border border-[#141413]/15 dark:border-white/15 bg-white dark:bg-[#1B1B19] hover:border-[#C82D1B] dark:hover:border-[#FF6E59] text-[#141413] dark:text-[#F4F4F0] inline-flex items-center gap-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            {isDark ? (
              <svg viewBox="0 0 24 24" fill="none" className="w-4 h-4 text-[#ECC269]" aria-hidden="true">
                <circle cx="12" cy="12" r="4" stroke="currentColor" strokeWidth="1.8" />
                <path
                  d="M12 3v2M12 19v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M3 12h2M19 12h2M4.93 19.07l1.41-1.41M17.66 6.34l1.41-1.41"
                  stroke="currentColor"
                  strokeWidth="1.8"
                  strokeLinecap="round"
                />
              </svg>
            ) : (
              <svg viewBox="0 0 24 24" fill="none" className="w-4 h-4 text-[#C82D1B]" aria-hidden="true">
                <path
                  d="M20.354 15.354A9 9 0 0 1 8.646 3.646 9.003 9.003 0 0 0 12 21a9.003 9.003 0 0 0 8.354-5.646Z"
                  stroke="currentColor"
                  strokeWidth="1.8"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            )}
            <span className="hidden sm:inline">{isDark ? 'Light' : 'Dark'}</span>
          </button>

          {user ? (
            <button
              type="button"
              onClick={onLogout}
              className="px-3.5 sm:px-4 py-1.5 sm:py-2 rounded-full border border-[#141413]/15 dark:border-white/15 bg-white dark:bg-[#1B1B19] hover:border-[#C82D1B] dark:hover:border-[#FF6E59] text-[11px] sm:text-xs font-medium text-[#141413] dark:text-[#F4F4F0] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Sign Out
            </button>
          ) : (
            <a
              href="/auth"
              onClick={(e) => handleLink(e, '/auth')}
              className="px-4 py-2 rounded-full border border-[#141413]/15 dark:border-white/15 bg-white dark:bg-[#1B1B19] hover:border-[#C82D1B] hover:bg-[#C82D1B] hover:text-white dark:hover:bg-[#D63D29] text-[#141413] dark:text-[#F4F4F0] text-xs font-semibold transition-colors whitespace-nowrap shrink-0 shadow-xs"
            >
              Sign In ↗
            </a>
          )}
        </div>
      </div>
      <nav
        id="mobile-primary-navigation"
        aria-label="Mobile Primary Navigation"
        hidden={!mobileMenuOpen}
        className="md:hidden max-w-6xl mx-auto px-4 pb-3"
      >
        <div className="grid grid-cols-2 gap-2 rounded-2xl border border-[#141413]/10 dark:border-white/12 bg-white dark:bg-[#1B1B19] p-2 shadow-lg">
          {[
            { label: 'Home', path: '/' },
            { label: 'Divisions', path: '/#divisions' },
            { label: 'Calculator', path: '/#calculator' },
            { label: 'Work', path: '/#gallery' },
            ...(user
              ? [
                  {
                    label: user.role === 'admin' ? 'Production' : 'Dashboard',
                    path: user.role === 'admin' ? '/admin' : '/dashboard',
                  },
                ]
              : []),
          ].map((item) => (
            <a
              key={item.path}
              href={item.path}
              onClick={(e) => handleLink(e, item.path)}
              className="px-3 py-2.5 rounded-xl bg-[#F5F5F3] dark:bg-[#141412] text-sm font-medium text-[#141413] dark:text-[#F4F4F0] hover:bg-[#EAEAE6] dark:hover:bg-[#232320] transition-colors"
            >
              {item.label}
            </a>
          ))}
        </div>
      </nav>
    </header>
  );
}
