import React from "react";
import clsx from "clsx";

type PageHeaderProps = {
  title: string;
  subtitle?: string;
  actions?: React.ReactNode;
  className?: string;
};

// Reemplaza el patrón de título de página repetido a mano en las 7 páginas de módulo.
export function PageHeader({ title, subtitle, actions, className }: PageHeaderProps) {
  return (
    <div className={clsx("mb-8 flex flex-wrap items-end justify-between gap-5", className)}>
      <div>
        {/* Rediseño naawa: título descriptivo (no titular de hallazgo) en Verde Marca, 30→40px. */}
        <h1 className="text-[30px] font-semibold leading-[1.1] tracking-[-0.02em] text-accent md:text-[40px]">{title}</h1>
        {subtitle && <p className="mt-2.5 max-w-[720px] text-md leading-relaxed text-ink-2 md:text-[17px]">{subtitle}</p>}
      </div>
      {actions && <div className="flex items-center gap-2">{actions}</div>}
    </div>
  );
}
