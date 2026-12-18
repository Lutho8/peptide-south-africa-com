import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import { CheckCircle2, Star } from "lucide-react";
import { REVIEW_CREDIT_ZAR } from "../../../supabase/functions/_shared/post-order";

interface Context {
  firstName: string | null;
  products: { slug: string; name: string }[];
  reviewed: (string | null)[];
}

/** Review form reached from the signed link in the post-order review email. */
export default function VerifiedReviewForm({ token }: { token: string }) {
  const [context, setContext] = useState<Context | null>(null);
  const [loadError, setLoadError] = useState("");
  const [productSlug, setProductSlug] = useState<string>("");
  const [rating, setRating] = useState(0);
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    fetch("/api/order-review", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token, action: "context" }) })
      .then(async (res) => {
        const body = await res.json().catch(() => ({}));
        if (!active) return;
        if (!res.ok) { setLoadError(body.error ?? "This review link is invalid or expired."); return; }
        const ctx = body as Context;
        setContext(ctx);
        setProductSlug(ctx.products.find((p) => !ctx.reviewed.includes(p.slug))?.slug ?? "");
      })
      .catch(() => { if (active) setLoadError("We couldn’t load your order. Please try again."); });
    return () => { active = false; };
  }, [token]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (sending) return;
    const form = new FormData(event.currentTarget);
    if (rating < 1) { setError("Choose a rating from 1 to 5 stars."); return; }
    setSending(true);
    setError("");
    const res = await fetch("/api/order-review", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        token,
        productSlug: productSlug || null,
        rating,
        review: String(form.get("review") ?? ""),
        displayName: String(form.get("display_name") ?? ""),
        location: String(form.get("location") ?? ""),
        consentPublish: form.get("consent_publish") === "on",
        honest: form.get("honest") === "on",
      }),
    }).catch(() => null);
    const body = res ? await res.json().catch(() => ({})) : {};
    setSending(false);
    if (!res || !res.ok) { setError(body.error ?? "We couldn’t save your review. Please try again."); return; }
    setSent(true);
  }

  if (loadError) return <p className="rounded-2xl border border-border bg-background p-6 text-foreground">{loadError}</p>;
  if (!context) return <p className="text-muted-foreground">Loading your order…</p>;
  if (sent) {
    return (
      <div className="rounded-2xl border border-trust/30 bg-trust/5 p-8">
        <CheckCircle2 className="h-9 w-9 text-trust" />
        <h3 className="mt-4 font-display text-2xl font-bold text-foreground">Thank you{context.firstName ? `, ${context.firstName}` : ""}</h3>
        <p className="mt-2 text-muted-foreground">
          Your review is in the moderation queue. Once it’s published, we’ll add R{REVIEW_CREDIT_ZAR} store credit for your next order and email you.
        </p>
      </div>
    );
  }

  return (
    <form onSubmit={submit} className="space-y-4 rounded-2xl border border-border bg-background p-6">
      <div className="rounded-xl bg-primary/5 p-4 text-sm text-foreground">
        <p className="font-semibold">R{REVIEW_CREDIT_ZAR} store credit for an honest review</p>
        <p className="mt-1 text-muted-foreground">
          Good or bad, the credit is the same. Tell us what actually happened. Reviews that receive credit are labelled “Received R{REVIEW_CREDIT_ZAR} store credit” when published.
        </p>
      </div>
      {context.products.length > 1 && (
        <label className="block text-sm font-medium text-foreground">
          Which product are you reviewing?
          <select value={productSlug} onChange={(e) => setProductSlug(e.target.value)} className="mt-2 w-full rounded-xl border border-input bg-card px-4 py-3">
            {context.products.map((p) => (
              <option key={p.slug} value={p.slug} disabled={context.reviewed.includes(p.slug)}>
                {p.name}{context.reviewed.includes(p.slug) ? " (reviewed)" : ""}
              </option>
            ))}
          </select>
        </label>
      )}
      <fieldset>
        <legend className="text-sm font-medium text-foreground">Your rating</legend>
        <div className="mt-2 flex gap-1">
          {[1, 2, 3, 4, 5].map((value) => (
            <button key={value} type="button" onClick={() => setRating(value)} aria-label={`${value} star${value === 1 ? "" : "s"}`} aria-pressed={rating === value}>
              <Star className={`h-8 w-8 ${value <= rating ? "fill-badge text-badge" : "text-muted"}`} />
            </button>
          ))}
        </div>
      </fieldset>
      <label className="block text-sm font-medium text-foreground">
        Your review
        <textarea name="review" required minLength={20} maxLength={2000} rows={5} placeholder="What went well, and what could be better?" className="mt-2 w-full resize-y rounded-xl border border-input bg-card px-4 py-3" />
      </label>
      <div className="grid gap-4 sm:grid-cols-2">
        <label className="text-sm font-medium text-foreground">
          Name to show
          <input name="display_name" required minLength={2} maxLength={80} defaultValue={context.firstName ?? ""} className="mt-2 w-full rounded-xl border border-input bg-card px-4 py-3" />
        </label>
        <label className="text-sm font-medium text-foreground">
          Location (optional)
          <input name="location" maxLength={100} className="mt-2 w-full rounded-xl border border-input bg-card px-4 py-3" />
        </label>
      </div>
      <label className="flex items-start gap-3 text-sm text-muted-foreground">
        <input name="honest" type="checkbox" required className="mt-1 h-4 w-4 accent-primary" />
        This review is honest and describes my own experience with this order.
      </label>
      <label className="flex items-start gap-3 text-sm text-muted-foreground">
        <input name="consent_publish" type="checkbox" required className="mt-1 h-4 w-4 accent-primary" />
        I consent to publication of my display name, location, rating and review after moderation.
      </label>
      {error && <p className="text-sm font-medium text-destructive">{error}</p>}
      <button disabled={sending} className="w-full rounded-xl bg-primary px-6 py-3 font-semibold text-primary-foreground disabled:opacity-60">
        {sending ? "Submitting…" : "Submit my review"}
      </button>
    </form>
  );
}
