"use client";

import { Suspense, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { ErrorText } from "@/components/ui/error-text";
import { Eyebrow } from "@/components/ui/eyebrow";
import { AionLogo, NaawaEndorsement } from "@/components/brand/aion-logo";
import { LanguageToggle } from "@/components/TopBar";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";
import { apiFetch } from "@/lib/api";
import { useGlobalStore, type Role } from "@/lib/store";

type MyMembershipsResponse = { is_platform_admin: boolean; memberships: { company_id: string; role: Role }[] };

// Sin redirectTo explícito (deep-link a una ruta protegida), el destino por defecto depende del
// rol: un visualizador aterriza en el resumen ejecutivo, el resto en el arranque del pipeline.
// El rol se resuelve contra la compañía activa persistida (misma fuente que useActiveRole/
// setMemberships en lib/store.ts), no contra memberships[0] — un usuario con compañías en dos
// roles distintos podría, si no, aterrizar en la vista equivocada para la compañía que en
// realidad va a quedar activa tras AuthBootstrap.
async function defaultLandingPath(): Promise<string> {
  try {
    const { memberships } = await apiFetch<MyMembershipsResponse>("/me/memberships", { skipCompanyHeader: true });
    const persistedCompanyId = useGlobalStore.getState().activeCompanyId;
    const active =
      memberships.find((m) => m.company_id === persistedCompanyId) ?? memberships[0];
    if (active?.role === "visualizador") return "/executive-summary";
  } catch {
    // Sin memberships resolubles (p. ej. platform_admin sin compañía todavía) — cae al default.
  }
  return "/datasets";
}

// Errores de Supabase Auth llegan en inglés desde el SDK, sin código — se mapean por el texto
// conocido de los casos más comunes; lo que no reconozca cae al mensaje crudo del SDK.
function translateAuthError(message: string, t: ReturnType<typeof useTranslations>): string {
  const known: Record<string, string> = {
    "Invalid login credentials": t("errors.invalidCredentials"),
    "Email not confirmed": t("errors.emailNotConfirmed"),
    "Too many requests": t("errors.tooManyRequests"),
  };
  return known[message] || message;
}

function LoginForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const t = useTranslations("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    setLoading(true);
    setError(null);
    const supabase = getSupabaseBrowserClient();
    const { error: signInError } = await supabase.auth.signInWithPassword({ email, password });
    setLoading(false);
    if (signInError) {
      setError(translateAuthError(signInError.message, t));
      return;
    }
    const redirectTo = searchParams.get("redirectTo") || (await defaultLandingPath());
    router.replace(redirectTo);
    router.refresh();
  }

  return (
    <div className="flex w-full max-w-[400px] flex-col gap-7">
      <AionLogo markSize={34} wordSize={48} className="mb-3" />
      <h1 className="text-2xl font-semibold leading-tight text-ink">{t("heading")}</h1>
      <form onSubmit={handleSubmit} className="flex flex-col gap-5" noValidate>
        <div className="flex flex-col gap-2">
          <Eyebrow htmlFor="login-email">{t("emailLabel")}</Eyebrow>
          <Input
            id="login-email"
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
            autoComplete="email"
            placeholder="nombre@empresa.com"
            className="h-12 font-serif text-md"
          />
        </div>
        <div className="flex flex-col gap-2">
          <Eyebrow htmlFor="login-password">{t("passwordLabel")}</Eyebrow>
          <Input
            id="login-password"
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
            autoComplete="current-password"
            className="h-12 text-md"
          />
        </div>
        <div aria-live="polite">{error && <ErrorText className="text-sm">{error}</ErrorText>}</div>
        <Button type="submit" size="lg" disabled={loading} className="h-12 w-full text-md">
          {loading ? t("submitting") : t("submit")}
        </Button>
      </form>
      <Link
        href="/reset-password"
        className="self-start font-serif text-[15px] text-accent underline decoration-lime decoration-2 underline-offset-4 hover:text-ink"
      >
        {t("forgotPassword")}
      </Link>
    </div>
  );
}

// Rediseño naawa (B-014): acceso en una sola columna — logo aion + formulario centrado, selector
// de idioma arriba a la derecha y el endoso «un producto de naawa» en el pie. Sin panel lateral.
export default function LoginPage() {
  const tShell = useTranslations("shell");
  return (
    <div className="flex min-h-screen flex-col bg-plane px-5 py-5 md:px-14 md:py-10">
      <div className="flex justify-end">
        <LanguageToggle />
      </div>
      <main className="flex flex-1 items-center justify-center py-12">
        <Suspense fallback={null}>
          <LoginForm />
        </Suspense>
      </main>
      <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-line pt-6">
        <NaawaEndorsement label={tShell("productOf")} tone="positive" />
        <span className="font-serif text-sm text-muted">© {new Date().getFullYear()} naawa</span>
      </footer>
    </div>
  );
}
