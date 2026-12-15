"use client";

import React, { useCallback, useState } from "react";
import { MotionConfig } from "framer-motion";
import { useTranslations } from "next-intl";
import { Sidebar } from "@/components/Sidebar";
import { TopBar } from "@/components/TopBar";
import { NaawaEndorsement } from "@/components/brand/aion-logo";
import { GlobalLoadingOverlay } from "@/components/ui/global-loading-overlay";
import { usePipelineContext } from "@/hooks/usePipelineContext";

export function AppShell({ children }: { children: React.ReactNode }) {
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const tCommon = useTranslations("common");
  const tShell = useTranslations("shell");
  // Resuelto una sola vez aquí y pasado hacia abajo — Sidebar (indicador de paso incompleto) lo
  // necesita, y llamar al hook por cuenta propia duplicaría el fetch de /datasets +
  // /models-with-roles en cada carga de página.
  const pipelineContext = usePipelineContext();
  const closeMobileNav = useCallback(() => setMobileNavOpen(false), []);
  const toggleMobileNav = useCallback(() => setMobileNavOpen((open) => !open), []);

  return (
    // A05-R8: el bloque `@media (prefers-reduced-motion)` de globals.css solo apaga transiciones
    // CSS — Framer Motion anima vía JS/transform, fuera de su alcance. `MotionConfig` es el
    // interruptor real para toda animación de Framer Motion en el árbol (Sidebar, Modal, overlays).
    <MotionConfig reducedMotion="user">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-[60] focus:bg-accent focus:px-4 focus:py-2 focus:text-sm focus:font-medium focus:text-white focus:dark:text-plane"
      >
        {tCommon("skipToContent")}
      </a>
      {/* Rediseño naawa (B-014): riel verde + contenido, y debajo de ambos el footer oscuro con
          el endoso «un producto de naawa» (el logo de naawa solo vive ahí). */}
      <div className="flex min-h-screen flex-col bg-plane">
        <div className="flex flex-1 flex-col md:flex-row">
          <Sidebar
            mobileOpen={mobileNavOpen}
            onMobileToggle={toggleMobileNav}
            onMobileClose={closeMobileNav}
            pipelineContext={pipelineContext}
          />
          <div className="flex min-w-0 flex-1 flex-col">
            <TopBar />
            <main
              id="main-content"
              className="w-full max-w-[1360px] flex-1 space-y-6 px-4 pb-8 pt-5 md:px-10 md:pb-12 md:pt-10"
            >
              {children}
            </main>
          </div>
        </div>
        <footer className="no-print flex flex-wrap items-center justify-between gap-4 bg-brand-deep px-4 py-6 md:px-10 md:py-7">
          <NaawaEndorsement label={tShell("productOf")} tone="negative" />
          <span className="text-sm text-[#C8C8C2]">naawaconsulting.com</span>
        </footer>
        <GlobalLoadingOverlay />
      </div>
    </MotionConfig>
  );
}
