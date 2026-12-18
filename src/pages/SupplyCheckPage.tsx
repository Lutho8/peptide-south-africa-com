import { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { CalendarCheck, CheckCircle2, ShoppingBag } from "lucide-react";
import SEO from "@/components/SEO";
import { SUPPLY_ANSWERS, isSupplyAnswer, type SupplyAnswer } from "../../supabase/functions/_shared/post-order";

type Result = { action: "remind" | "reask" | "reorder"; at: string | null; reorderUrl: string; product: { name: string } };

export default function SupplyCheckPage() {
  const [params] = useSearchParams();
  const token = params.get("t") ?? "";
  const preselected = params.get("a");
  const channel = params.get("c") === "whatsapp" ? "whatsapp" : "email";
  const [answer, setAnswer] = useState<SupplyAnswer | null>(isSupplyAnswer(preselected) ? preselected : null);
  const [productName, setProductName] = useState<string | null>(null);
  const [status, setStatus] = useState<"loading" | "ready" | "saving" | "done" | "invalid">("loading");
  const [error, setError] = useState("");
  const [result, setResult] = useState<Result | null>(null);

  useEffect(() => {
    let active = true;
    fetch("/api/supply-check", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token }) })
      .then(async (res) => {
        const body = await res.json().catch(() => ({}));
        if (!active) return;
        if (!res.ok) { setStatus("invalid"); setError(body.error ?? "This link is invalid or expired."); return; }
        setProductName(body.product?.name ?? null);
        setStatus("ready");
      })
      .catch(() => { if (active) { setStatus("invalid"); setError("We couldn’t load this check-in. Please try again."); } });
    return () => { active = false; };
  }, [token]);

  async function confirm() {
    if (!answer) return;
    setStatus("saving");
    setError("");
    const res = await fetch("/api/supply-check", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token, answer, channel }),
    }).catch(() => null);
    const body = res ? await res.json().catch(() => ({})) : {};
    if (!res || !res.ok) { setStatus("ready"); setError(body.error ?? "We couldn’t save your answer. Please try again."); return; }
    setResult(body as Result);
    setStatus("done");
  }

  const when = result?.at ? new Date(result.at).toLocaleDateString("en-ZA", { weekday: "long", day: "numeric", month: "long" }) : null;

  return (
    <div className="bg-background">
      <SEO title="How much do you have left? | Peptide South Africa" description="Tell us how much you have left so we only remind you when it’s useful." path="/supply-check" noindex />
      <section className="container max-w-xl px-4 py-12 md:py-20">
        <p className="text-xs font-bold uppercase tracking-[0.16em] text-primary">Quick check-in</p>
        <h1 className="mt-2 font-display text-3xl font-bold text-foreground">
          {productName ? `How much ${productName} do you have left?` : "How much do you have left?"}
        </h1>
        <p className="mt-3 text-muted-foreground">We only remind you when you tell us it’s useful. We never guess when you’ll run out.</p>

        {status === "loading" && <p className="mt-8 text-muted-foreground">Loading…</p>}
        {status === "invalid" && <p className="mt-8 rounded-2xl border border-border bg-card p-6 text-foreground">{error}</p>}

        {(status === "ready" || status === "saving") && (
          <div className="mt-8 space-y-3">
            {(Object.keys(SUPPLY_ANSWERS) as SupplyAnswer[]).map((key) => (
              <button
                key={key}
                type="button"
                aria-pressed={answer === key}
                onClick={() => setAnswer(key)}
                className={`flex min-h-14 w-full items-center rounded-2xl border px-5 text-left text-base font-semibold transition ${answer === key ? "border-primary bg-primary text-primary-foreground" : "border-border bg-card text-foreground hover:border-primary"}`}
              >
                {SUPPLY_ANSWERS[key]}
              </button>
            ))}
            {error && <p className="text-sm font-medium text-destructive">{error}</p>}
            <button
              type="button"
              onClick={confirm}
              disabled={!answer || status === "saving"}
              className="mt-2 min-h-14 w-full rounded-2xl bg-foreground px-6 font-semibold text-background disabled:opacity-50"
            >
              {status === "saving" ? "Saving…" : "Confirm my answer"}
            </button>
          </div>
        )}

        {status === "done" && result && (
          <div className="mt-8 rounded-2xl border border-trust/30 bg-trust/5 p-6">
            {result.action === "reorder" ? (
              <>
                <ShoppingBag className="h-8 w-8 text-trust" />
                <h2 className="mt-3 font-display text-2xl font-bold text-foreground">Ready when you are</h2>
                <p className="mt-2 text-muted-foreground">Here’s the same product you ordered last time.</p>
                <a href={result.reorderUrl} className="mt-5 inline-flex min-h-12 items-center rounded-xl bg-primary px-5 font-semibold text-primary-foreground">
                  Reorder {result.product.name}
                </a>
              </>
            ) : result.action === "remind" ? (
              <>
                <CalendarCheck className="h-8 w-8 text-trust" />
                <h2 className="mt-3 font-display text-2xl font-bold text-foreground">Thanks, noted</h2>
                <p className="mt-2 text-muted-foreground">We’ll send you a reorder reminder{when ? ` on ${when}` : ""}. Need it sooner?</p>
                <a href={result.reorderUrl} className="mt-5 inline-flex min-h-12 items-center rounded-xl border border-border px-5 font-semibold text-foreground">
                  Reorder {result.product.name} now
                </a>
              </>
            ) : (
              <>
                <CheckCircle2 className="h-8 w-8 text-trust" />
                <h2 className="mt-3 font-display text-2xl font-bold text-foreground">Great, you’re well stocked</h2>
                <p className="mt-2 text-muted-foreground">We’ll check in again{when ? ` around ${when}` : " in about three weeks"}.</p>
              </>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
