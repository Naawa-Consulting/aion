"use client";

import React, { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import clsx from "clsx";
import { AnimatePresence, motion } from "framer-motion";
import { useTranslations } from "next-intl";
import { ChevronLeft, ChevronRight, LayoutDashboard, Menu, ShieldCheck, X } from "lucide-react";
import { Tooltip } from "@/components/ui/tooltip";
import { Modal } from "@/components/ui/modal";
import { Button } from "@/components/ui/button";
import { AionLogo, AionMark } from "@/components/brand/aion-logo";
import { useCanManageUsers, useIsPlatformAdmin } from "@/hooks/useCanEdit";
import { useGlobalStore } from "@/lib/store";
import type { PipelineContext } from "@/hooks/usePipelineContext";

// Rediseño con marca naawa (B-014): la navegación es un riel en Verde Marca. En escritorio
// arranca colapsado a 72px (solo el número de paso 01-05, ganando ancho para tablas) y se
// expande a 240px con nombres; en móvil (<md) es una barra verde con el logo y un menú
// desplegable cuyo botón muestra el módulo actual.

const PIPELINE = [
  { href: "/datasets", key: "datasets" as const, step: 1 },
  { href: "/transform", key: "transform" as const, step: 2 },
  { href: "/modeling", key: "modeling" as const, step: 3 },
  { href: "/analysis", key: "analysis" as const, step: 4 },
  { href: "/predict", key: "predict" as const, step: 5 },
];

const EXECUTIVE_LINK = { href: "/executive-summary", key: "executiveSummary" as const, Icon: LayoutDashboard };
const ADMIN_LINK = { href: "/admin", key: "admin" as const, Icon: ShieldCheck };

const COLLAPSE_KEY = "aion-sidebar-collapsed";

const INCOMPLETE_LABEL_KEY: Record<string, string> = {
  datasets: "incompleteDatasets",
  transform: "incompleteTransform",
  modeling: "incompleteModeling",
  analysis: "incompleteAnalysis",
  predict: "incompletePredict",
};

function incompleteSteps(ctx: PipelineContext): Partial<Record<string, boolean>> {
  if (!ctx.hasDataset) return {};
  return {
    datasets: !ctx.hasTimeVariable,
    transform: !ctx.hasCategorizedVariable,
    modeling: !ctx.hasHeroModel,
    analysis: ctx.hasHeroModel && ctx.economicsIncomplete,
    predict: ctx.hasHeroModel && !ctx.hasScenario,
  };
}

const pad = (step: number) => String(step).padStart(2, "0");

function isActivePath(pathname: string, href: string) {
  return pathname === href || pathname.startsWith(`${href}/`);
}

type NavEntry = {
  href: string;
  label: string;
  step?: number;
  Icon?: React.ComponentType<{ className?: string }>;
  incomplete?: boolean;
  incompleteLabel?: string;
};

function useNavEntries(pipelineContext: PipelineContext) {
  const t = useTranslations("nav");
  const tSidebar = useTranslations("sidebar");
  const isPlatformAdmin = useIsPlatformAdmin();
  const canManageUsers = useCanManageUsers();
  const incomplete = incompleteSteps(pipelineContext);

  const pipeline: NavEntry[] = PIPELINE.map((item) => ({
    href: item.href,
    label: t(item.key),
    step: item.step,
    incomplete: incomplete[item.key],
    incompleteLabel: incomplete[item.key] ? tSidebar(INCOMPLETE_LABEL_KEY[item.key]) : undefined,
  }));
  const secondary: NavEntry[] = [
    { href: EXECUTIVE_LINK.href, label: t(EXECUTIVE_LINK.key), Icon: EXECUTIVE_LINK.Icon },
    ...(isPlatformAdmin || canManageUsers
      ? [{ href: ADMIN_LINK.href, label: t(ADMIN_LINK.key), Icon: ADMIN_LINK.Icon }]
      : []),
  ];
  return { pipeline, secondary };
}

type RailLinkProps = {
  entry: NavEntry;
  collapsed: boolean;
  onBeforeNavigate: (href: string) => boolean;
};

function RailLink({ entry, collapsed, onBeforeNavigate }: RailLinkProps) {
  const pathname = usePathname();
  const active = isActivePath(pathname, entry.href);
  const { Icon } = entry;

  const link = (
    <Link
      href={entry.href}
      onClick={(event) => {
        if (onBeforeNavigate(entry.href)) event.preventDefault();
      }}
      aria-current={active ? "page" : undefined}
      aria-label={collapsed ? (entry.step ? `${pad(entry.step)} ${entry.label}` : entry.label) : undefined}
      className={clsx(
        "relative flex h-12 items-center gap-3 text-base transition-colors",
        "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-lime",
        collapsed ? "justify-center" : "px-5",
        active
          ? "border-l-2 border-lime bg-brand-deep font-semibold text-white"
          : "text-on-brand hover:bg-brand-hover"
      )}
    >
      {entry.step ? (
        <span
          className={clsx(
            "font-mono text-[13px]",
            collapsed && "text-sm",
            active ? "text-lime" : "text-lime-soft",
            !collapsed && "w-6"
          )}
        >
          {pad(entry.step)}
        </span>
      ) : (
        Icon && <Icon className="h-5 w-5 shrink-0" />
      )}
      {!collapsed && <span className="flex-1 truncate">{entry.label}</span>}
      {entry.incomplete && (
        <span
          className={clsx(
            "h-1.5 w-1.5 shrink-0 bg-lime-soft",
            collapsed ? "absolute right-3.5 top-2.5" : "mr-0"
          )}
          aria-hidden
        />
      )}
      {entry.incomplete && entry.incompleteLabel && <span className="sr-only">{entry.incompleteLabel}</span>}
    </Link>
  );

  if (!collapsed) return link;
  return (
    <Tooltip
      content={entry.incomplete && entry.incompleteLabel ? `${entry.label} — ${entry.incompleteLabel}` : entry.label}
      className="whitespace-normal"
      triggerClassName="block w-full"
    >
      {link}
    </Tooltip>
  );
}

function MobileMenuLink({
  entry,
  onBeforeNavigate,
  onNavigate,
}: {
  entry: NavEntry;
  onBeforeNavigate: (href: string) => boolean;
  onNavigate: () => void;
}) {
  const pathname = usePathname();
  const active = isActivePath(pathname, entry.href);
  return (
    <Link
      href={entry.href}
      onClick={(event) => {
        if (onBeforeNavigate(entry.href)) {
          event.preventDefault();
          return;
        }
        onNavigate();
      }}
      aria-current={active ? "page" : undefined}
      className={clsx(
        "flex h-12 items-center gap-3 text-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-lime",
        active ? "border-l-2 border-lime bg-brand-deep pl-3.5 pr-4 font-semibold text-white" : "px-4 text-on-brand"
      )}
    >
      {entry.step && (
        <span className={clsx("w-[22px] font-mono text-[13px]", active ? "text-lime" : "text-lime-soft")}>
          {pad(entry.step)}
        </span>
      )}
      <span className="flex-1">{entry.label}</span>
      {entry.incomplete && (
        <>
          <span className="h-1.5 w-1.5 bg-lime-soft" aria-hidden />
          {entry.incompleteLabel && <span className="sr-only">{entry.incompleteLabel}</span>}
        </>
      )}
    </Link>
  );
}

type SidebarProps = {
  mobileOpen: boolean;
  onMobileToggle: () => void;
  onMobileClose: () => void;
  pipelineContext: PipelineContext;
};

export function Sidebar({ mobileOpen, onMobileToggle, onMobileClose, pipelineContext }: SidebarProps) {
  // Riel colapsado por defecto (decisión del rediseño); la preferencia del usuario persiste.
  const [collapsed, setCollapsed] = useState(true);
  // La animación de ancho solo se habilita después de leer la preferencia guardada — si no, cada
  // carga de página con el riel expandido animaba 72→240px mostrando etiquetas cortadas.
  const [animateWidth, setAnimateWidth] = useState(false);
  const tSidebar = useTranslations("sidebar");
  const tCommon = useTranslations("common");
  const router = useRouter();
  const pathname = usePathname();
  const unsavedChangesActive = useGlobalStore((s) => s.unsavedChangesActive);
  const setUnsavedChangesActive = useGlobalStore((s) => s.setUnsavedChangesActive);
  const [pendingHref, setPendingHref] = useState<string | null>(null);
  const mobileBarRef = useRef<HTMLDivElement>(null);
  const mobileToggleRef = useRef<HTMLButtonElement>(null);
  const { pipeline, secondary } = useNavEntries(pipelineContext);

  // Fase 5/A04-R6: un solo interceptor compartido para todos los enlaces de navegación (riel +
  // menú móvil) — una página lo activa con el flag del store; en el resto siempre devuelve false.
  const handleBeforeNavigate = (href: string): boolean => {
    if (!unsavedChangesActive) return false;
    setPendingHref(href);
    return true;
  };

  const confirmNavigate = () => {
    if (!pendingHref) return;
    setUnsavedChangesActive(false);
    onMobileClose();
    router.push(pendingHref);
    setPendingHref(null);
  };

  useEffect(() => {
    const stored = window.localStorage.getItem(COLLAPSE_KEY);
    if (stored === "0") setCollapsed(false);
    const frame = requestAnimationFrame(() => setAnimateWidth(true));
    return () => cancelAnimationFrame(frame);
  }, []);

  // Menú móvil: es un desplegable (no un diálogo modal) — se cierra con Escape (devolviendo el
  // foco al botón que lo abrió) o con un clic fuera de la barra.
  useEffect(() => {
    if (!mobileOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        onMobileClose();
        mobileToggleRef.current?.focus();
      }
    };
    const onPointer = (e: MouseEvent) => {
      if (mobileBarRef.current && !mobileBarRef.current.contains(e.target as Node)) onMobileClose();
    };
    window.addEventListener("keydown", onKey);
    document.addEventListener("mousedown", onPointer);
    return () => {
      window.removeEventListener("keydown", onKey);
      document.removeEventListener("mousedown", onPointer);
    };
  }, [mobileOpen, onMobileClose]);

  function toggleCollapsed() {
    setCollapsed((prev) => {
      const next = !prev;
      window.localStorage.setItem(COLLAPSE_KEY, next ? "1" : "0");
      return next;
    });
  }

  const current = [...pipeline, ...secondary].find((entry) => isActivePath(pathname, entry.href));
  const currentLabel = current ? (current.step ? `${pad(current.step)} · ${current.label}` : current.label) : tSidebar("openMenu");

  return (
    <>
      {/* Escritorio: riel persistente en Verde Marca. */}
      <nav
        aria-label={tSidebar("modulesNav")}
        className={clsx(
          "no-print sticky top-0 hidden h-screen shrink-0 flex-col bg-brand py-6 md:flex",
          animateWidth && "transition-[width] duration-200",
          collapsed ? "w-[72px]" : "w-60"
        )}
      >
        <Link
          href="/datasets"
          className={clsx(
            "mb-7 flex items-end focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-lime",
            collapsed ? "justify-center" : "px-5"
          )}
          aria-label="aion"
        >
          {collapsed ? <AionMark size={28} tone="negative" /> : <AionLogo markSize={26} wordSize={34} tone="negative" />}
        </Link>
        {!collapsed && (
          <span className="px-5 pb-2 text-2xs font-medium uppercase tracking-label text-lime-soft">{tSidebar("flow")}</span>
        )}
        <div className="flex flex-col">
          {pipeline.map((entry) => (
            <RailLink key={entry.href} entry={entry} collapsed={collapsed} onBeforeNavigate={handleBeforeNavigate} />
          ))}
        </div>
        <div className="mx-4 my-4 h-px bg-brand-line" />
        <div className="flex flex-col">
          {secondary.map((entry) => (
            <RailLink key={entry.href} entry={entry} collapsed={collapsed} onBeforeNavigate={handleBeforeNavigate} />
          ))}
        </div>
        <button
          type="button"
          onClick={toggleCollapsed}
          aria-label={collapsed ? tSidebar("expand") : tSidebar("collapse")}
          aria-expanded={!collapsed}
          className={clsx(
            "mt-auto flex h-12 items-center text-lime-soft hover:bg-brand-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-lime",
            collapsed ? "justify-center" : "gap-2 px-5 text-sm"
          )}
        >
          {collapsed ? (
            <ChevronRight className="h-4 w-4" />
          ) : (
            <>
              <ChevronLeft className="h-4 w-4" />
              {tSidebar("collapse")}
            </>
          )}
        </button>
      </nav>

      {/* Móvil (<md): barra verde con logo + botón con el módulo actual que despliega el menú. */}
      <div ref={mobileBarRef} className="no-print relative z-40 md:hidden">
        <div className="flex h-14 items-center justify-between bg-brand pl-4 pr-2">
          <Link href="/datasets" aria-label="aion" className="focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-lime">
            <AionLogo markSize={24} wordSize={30} tone="negative" />
          </Link>
          <button
            ref={mobileToggleRef}
            type="button"
            onClick={onMobileToggle}
            aria-expanded={mobileOpen}
            aria-controls="aion-mobile-menu"
            className="flex h-11 items-center gap-2.5 border border-[#8FAF98] px-3 text-[15px] text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-lime"
          >
            <span className="max-w-[44vw] truncate">{currentLabel}</span>
            {mobileOpen ? <X className="h-[18px] w-[18px] text-lime-soft" /> : <Menu className="h-[18px] w-[18px] text-lime-soft" />}
          </button>
        </div>
        <AnimatePresence>
          {mobileOpen && (
            <motion.nav
              id="aion-mobile-menu"
              aria-label={tSidebar("modulesNav")}
              className="absolute inset-x-0 top-14 flex flex-col border-t border-brand-line bg-brand pb-4 pt-2"
              initial={{ opacity: 0, y: -6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ duration: 0.15, ease: "easeOut" }}
            >
              <span className="px-4 py-2 text-2xs font-medium uppercase tracking-label text-lime-soft">{tSidebar("flow")}</span>
              {pipeline.map((entry) => (
                <MobileMenuLink
                  key={entry.href}
                  entry={entry}
                  onBeforeNavigate={handleBeforeNavigate}
                  onNavigate={onMobileClose}
                />
              ))}
              <div className="mx-4 my-2 h-px bg-brand-line" />
              {secondary.map((entry) => (
                <MobileMenuLink
                  key={entry.href}
                  entry={entry}
                  onBeforeNavigate={handleBeforeNavigate}
                  onNavigate={onMobileClose}
                />
              ))}
            </motion.nav>
          )}
        </AnimatePresence>
      </div>

      <Modal open={pendingHref !== null} onClose={() => setPendingHref(null)} title={tCommon("unsavedChangesTitle")}>
        <p className="text-sm text-ink">{tCommon("unsavedChangesBody")}</p>
        <div className="mt-5 flex justify-end gap-2">
          <Button variant="ghost" onClick={() => setPendingHref(null)}>
            {tCommon("cancel")}
          </Button>
          <Button variant="danger" onClick={confirmNavigate}>
            {tCommon("unsavedChangesConfirm")}
          </Button>
        </div>
      </Modal>
    </>
  );
}
