"use client";

import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { Dropdown, DropdownItem } from "@/components/ui/dropdown";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";
import { useGlobalStore } from "@/lib/store";

export function UserMenu() {
  const router = useRouter();
  const userEmail = useGlobalStore((s) => s.userEmail);
  const tShell = useTranslations("shell");

  if (!userEmail) return null;

  async function handleSignOut() {
    const supabase = getSupabaseBrowserClient();
    await supabase.auth.signOut();
    useGlobalStore.getState().setSession(null);
    router.replace("/login");
    router.refresh();
  }

  // Avatar cuadrado con iniciales (rediseño naawa): dos primeras letras de la parte local del
  // correo, separadas por . _ - si las hay ("sebastian.morales" → "SM").
  const local = userEmail.split("@")[0];
  const parts = local.split(/[._-]+/).filter(Boolean);
  const initials = (parts.length >= 2 ? parts[0][0] + parts[1][0] : local.slice(0, 2)).toUpperCase();

  return (
    <Dropdown
      triggerAriaLabel={tShell("userMenu")}
      trigger={
        // No es <IconButton> porque Dropdown ya envuelve el trigger en su propio <button> —
        // anidar botones es inválido. Mismas clases que IconButton, como <span>.
        <span className="ml-1 inline-flex h-10 w-10 items-center justify-center bg-accent-bg text-sm font-semibold text-accent transition duration-150 hover:opacity-90">
          {initials}
        </span>
      }
    >
      <div className="px-3 py-2 text-xs text-muted truncate">{userEmail}</div>
      <DropdownItem onClick={handleSignOut}>Cerrar sesión</DropdownItem>
    </Dropdown>
  );
}
