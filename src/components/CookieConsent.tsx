import { useState, useEffect } from "react";
import { Link, useLocation } from "react-router-dom";
import { X } from "lucide-react";
import { hasMobilePurchaseBar } from "@/lib/mobilePurchaseBar";

const STORAGE_KEY = "psa-cookie-consent";
const LEGACY_KEY = "rtt-cookie-consent";

function readInitialDecision(): boolean {
  if (typeof window === "undefined") return true; // SSR/no-window: treat as decided
  try {
    const legacy = localStorage.getItem(LEGACY_KEY);
    if (legacy && !localStorage.getItem(STORAGE_KEY)) {
      localStorage.setItem(STORAGE_KEY, legacy);
    }
    if (legacy) localStorage.removeItem(LEGACY_KEY);
    return !!localStorage.getItem(STORAGE_KEY);
  } catch {
    return true;
  }
}

export default function CookieConsent({ inline = false }: { inline?: boolean }) {
  // Synchronous init avoids the post-mount flash that can shift perceived layout.
  const [decided, setDecided] = useState<boolean>(() => readInitialDecision());
  const [mounted, setMounted] = useState(false);
  const { pathname } = useLocation();

  useEffect(() => {
    if (decided) return;
    // Show after the app mounts so prerendered markup and hydration agree.
    const t = setTimeout(() => setMounted(true), 800);
    return () => clearTimeout(t);
  }, [decided]);

  const accept = () => {
    try { localStorage.setItem(STORAGE_KEY, "accepted"); } catch { /* noop */ }
    setDecided(true);
  };
  const decline = () => {
    try { localStorage.setItem(STORAGE_KEY, "declined"); } catch { /* noop */ }
    setDecided(true);
  };

  if (decided || !mounted) return null;

  return (
    <div
      role="dialog"
      aria-label="Cookie preferences"
      className={inline
        ? "mx-auto my-2 w-fit max-w-full rounded-full border border-border bg-card px-3 py-1.5"
        : `fixed left-3 z-[60] max-w-[320px] rounded-full border border-border bg-card/95 px-3 py-1 shadow-lg backdrop-blur supports-[backdrop-filter]:bg-card/85 ${
          hasMobilePurchaseBar(pathname) ? "bottom-24 max-[369px]:bottom-40 lg:bottom-3" : "bottom-20 lg:bottom-3"
        }`}
    >
      <div className="flex items-center gap-2">
        <p className="flex-1 text-[11px] leading-tight text-muted-foreground">
          We use cookies.{" "}
          <Link to="/privacy" className="text-foreground underline underline-offset-2 hover:text-primary">
            Privacy
          </Link>
        </p>
        <button
          onClick={accept}
          className="min-h-10 rounded-full bg-primary px-4 text-xs font-semibold text-primary-foreground hover:opacity-90"
        >
          OK
        </button>
        <button
          onClick={decline}
          aria-label="Decline cookies"
          className="inline-flex h-10 w-10 items-center justify-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground"
        >
          <X className="h-4 w-4" />
        </button>
      </div>
    </div>
  );
}
