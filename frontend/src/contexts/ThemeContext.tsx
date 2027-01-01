import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { Moon, Sun } from 'lucide-react';
import { cn } from '../utils/cn';

export type DashboardThemeMode = 'light' | 'dark';

const STORAGE_KEY = 'swiftpay_dashboard_theme';

interface ThemeContextValue {
  mode: DashboardThemeMode;
  isDark: boolean;
  toggleTheme: () => void;
  setTheme: (next: DashboardThemeMode) => void;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

function readInitialTheme(): DashboardThemeMode {
  if (typeof window === 'undefined') return 'light';
  try {
    const saved = window.localStorage.getItem(STORAGE_KEY);
    if (saved === 'dark' || saved === 'light') return saved;
  } catch {
    // Ignore storage access errors
  }
  return 'light';
}

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const [mode, setMode] = useState<DashboardThemeMode>(() => readInitialTheme());

  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_KEY, mode);
    } catch {
      // Ignore storage errors
    }
  }, [mode]);

  const setTheme = useCallback((next: DashboardThemeMode) => {
    setMode(next);
  }, []);

  const toggleTheme = useCallback(() => {
    setMode((prev) => (prev === 'dark' ? 'light' : 'dark'));
  }, []);

  const value = useMemo<ThemeContextValue>(
    () => ({
      mode,
      isDark: mode === 'dark',
      toggleTheme,
      setTheme,
    }),
    [mode, setTheme, toggleTheme]
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useDashboardTheme(): ThemeContextValue {
  const ctx = useContext(ThemeContext);
  if (!ctx) {
    throw new Error('useDashboardTheme must be used inside ThemeProvider');
  }
  return ctx;
}

/**
 * Compact 44x24 pill light/dark mode toggle for the website dashboard header.
 */
export function CompactThemeToggle({ className }: { className?: string }) {
  const { isDark, toggleTheme } = useDashboardTheme();

  return (
    <button
      type="button"
      role="switch"
      aria-checked={isDark}
      aria-label={isDark ? 'Switch dashboard to light mode' : 'Switch dashboard to dark mode'}
      title={isDark ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
      onClick={toggleTheme}
      className={cn(
        'relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border transition-colors duration-200 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2474E8]',
        isDark
          ? 'bg-[#1E293B] border-[#334155]'
          : 'bg-[#EAF2FF] border-[#CBD5E1]',
        className
      )}
    >
      <span className="sr-only">{isDark ? 'Dark mode enabled' : 'Light mode enabled'}</span>
      <span
        aria-hidden="true"
        className={cn(
          'pointer-events-none flex h-[18px] w-[18px] items-center justify-center rounded-full shadow-xs transition-transform duration-200',
          isDark
            ? 'translate-x-[22px] bg-[#2474E8] text-white'
            : 'translate-x-[2px] bg-white text-[#D97706]'
        )}
      >
        {isDark ? <Moon className="h-2.5 w-2.5" /> : <Sun className="h-2.5 w-2.5" />}
      </span>
    </button>
  );
}
