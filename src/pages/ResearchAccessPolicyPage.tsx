import Breadcrumbs from "@/components/Breadcrumbs";
import SEO from "@/components/SEO";
import { CHECKOUT_CONSENT_STATEMENTS } from "../../supabase/functions/_shared/checkout-consent";

export default function ResearchAccessPolicyPage() {
  return (
    <>
      <SEO
        title="Research Access Policy"
        description="The terms every Peptide South Africa customer agrees to with one tick at checkout: 18+, lawful laboratory research use only, not for human or animal use."
        path="/research-access-policy"
        lang="en"
      />
      <Breadcrumbs crumbs={[{ label: "Home", href: "/" }, { label: "Research Access Policy", href: "/research-access-policy" }]} />
      <div className="container py-16">
        <div className="mx-auto max-w-3xl">
          <h1 className="font-display text-3xl font-bold text-foreground">Research Access Policy</h1>
          <p className="mt-2 text-sm text-muted-foreground">Effective: December 2026 · Cape Town, South Africa</p>

          <div className="mt-8 space-y-8 text-sm leading-relaxed text-muted-foreground">
            <p>
              Peptide South Africa supplies research materials for lawful laboratory research only. At checkout you
              agree to this policy with a single tick. By ticking it, you confirm each statement below.
            </p>

            <section>
              <h2 className="font-display text-lg font-semibold text-foreground">1. What you confirm at checkout</h2>
              <ul className="mt-3 list-disc space-y-2 pl-5" data-testid="research-access-statements">
                <li>{CHECKOUT_CONSENT_STATEMENTS.age}</li>
                <li>{CHECKOUT_CONSENT_STATEMENTS.researchUse}</li>
                <li>{CHECKOUT_CONSENT_STATEMENTS.nonHumanUse}</li>
                <li>{CHECKOUT_CONSENT_STATEMENTS.reportScope}</li>
              </ul>
            </section>

            <section>
              <h2 className="font-display text-lg font-semibold text-foreground">2. Orders we decline</h2>
              <p className="mt-3">
                We may decline or cancel an order before dispatch, and refund any payment received, where we believe the
                products are intended for human or animal use, consumption, resale to the public, or any unlawful purpose.
              </p>
            </section>

            <section>
              <h2 className="font-display text-lg font-semibold text-foreground">3. Records</h2>
              <p className="mt-3">
                We keep a record of your confirmation, the policy version and the time you accepted it with your order,
                for compliance, fraud prevention and dispute handling, as described in our Privacy Policy.
              </p>
            </section>

            <section>
              <h2 className="font-display text-lg font-semibold text-foreground">4. Updates</h2>
              <p className="mt-3">
                We may update this policy. The version shown at checkout when you place an order applies to that order.
              </p>
            </section>
          </div>
        </div>
      </div>
    </>
  );
}
