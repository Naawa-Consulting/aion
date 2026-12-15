"use client";

import React, { useEffect, useState } from "react";
import clsx from "clsx";
import { useTheme } from "next-themes";
import { useTranslations } from "next-intl";
import { Moon, Sun } from "lucide-react";
import { CompanySwitcher } from "@/components/company-switcher";
import { UserMenu } from "@/components/user-menu";
import { IconButton } from "@/components/ui/icon-button";
import { useLocaleToggle } from "@/components/providers/locale-provider";

const ThemeToggle = () => {
  const { resolvedTheme, setTheme } = useTheme();
  const tShell = useTranslations("shell");
  // `resolvedTheme` is undefined on the server (and on the client's first render, before
  // next-themes reads localStorage) — rendering off it directly causes a real hydration
  // mismatch whenever the stored preference is "dark" (SSR always assumes light). Render a
  // theme-agnostic placeholder until mounted, then swap to the real icon.
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  const isDark = mounted && resolvedTheme === "dark";
  return (
    <IconButton aria-label={tShell("theme")} onClick={() => setTheme(isDark ? "light" : "dark")} className="h-9 w-9">
      {mounted ? isDark ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" /> : <Moon className="h-4 w-4 opacity-0" />}
    </IconButton>
  );
};

// Selector ES/EN segmentado (rediseño naawa): el idioma activo va relleno en Verde Marca.
export const LanguageToggle = () => {
  const { locale, setLocale } = useLocaleToggle();
  return (
    <div role="group" aria-label="Idioma / Language" className="flex gap-1">
      {(["es", "en"] as const).map((code) => {
        const active = locale === code;
        return (
          <button
            key={code}
            type="button"
            lang={code}
            aria-pressed={active}
            aria-label={code === "es" ? "Español" : "English"}
            onClick={() => setLocale(code)}
            className={clsx(
              "h-9 border px-2.5 text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2",
              active
                ? "border-accent bg-accent text-white dark:text-plane"
                : "border-line-2 bg-transparent text-ink-2 hover:bg-surface-2"
            )}
          >
            {code.toUpperCase()}
          </button>
        );
      })}
    </div>
  );
};

export function TopBar() {
  return (
    <header className="no-print z-30 flex min-h-[64px] flex-wrap items-center justify-between gap-3 border-b border-line bg-surface px-4 py-3 md:sticky md:top-0 md:px-10">
      <CompanySwitcher />
      <div className="ml-auto flex items-center gap-2">
        <LanguageToggle />
        <ThemeToggle />
        <UserMenu />
      </div>
    </header>
  );
}
