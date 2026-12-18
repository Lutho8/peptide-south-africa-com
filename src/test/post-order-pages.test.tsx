import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { HelmetProvider } from "react-helmet-async";
import SupplyCheckPage from "@/pages/SupplyCheckPage";
import VerifiedReviewForm from "@/components/reviews/VerifiedReviewForm";

afterEach(() => vi.unstubAllGlobals());

function stubFetch(responder: (body: Record<string, unknown>) => { status?: number; body: unknown }) {
  const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
    const { status = 200, body } = responder(JSON.parse(String(init?.body ?? "{}")));
    return new Response(JSON.stringify(body), { status });
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

describe("supply-check page", () => {
  const open = (query: string) => render(
    <HelmetProvider>
      <MemoryRouter initialEntries={[`/supply-check${query}`]}>
        <Routes><Route path="/supply-check" element={<SupplyCheckPage />} /></Routes>
      </MemoryRouter>
    </HelmetProvider>,
  );

  it("asks about the exact product, preselects the emailed answer and confirms it with one tap", async () => {
    const fetchMock = stubFetch((body) => body.answer
      ? { body: { action: "remind", at: "2027-01-20T08:00:00.000Z", reorderUrl: "https://www.peptide-south-africa.com/product/rt3-reta", product: { name: "GGG-3 10 mg" } } }
      : { body: { product: { slug: "rt3-reta", name: "GGG-3 10 mg" } } });
    open("?t=tok&a=two_to_4_weeks");
    expect(await screen.findByRole("heading", { name: "How much GGG-3 10 mg do you have left?" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "2–4 weeks" })).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(screen.getByRole("button", { name: "Confirm my answer" }));
    expect(await screen.findByText("Thanks, noted")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Reorder GGG-3 10 mg now" })).toHaveAttribute("href", "https://www.peptide-south-africa.com/product/rt3-reta");
    expect(JSON.parse(String(fetchMock.mock.calls[1][1]?.body))).toEqual({ token: "tok", answer: "two_to_4_weeks", channel: "email" });
  });

  it("explains an expired link", async () => {
    stubFetch(() => ({ status: 404, body: { error: "This link is invalid or expired." } }));
    open("?t=bad");
    expect(await screen.findByText("This link is invalid or expired.")).toBeInTheDocument();
  });
});

describe("verified review form", () => {
  it("states the R30 credit applies to any honest rating and submits a 1-star review", async () => {
    const fetchMock = stubFetch((body) => body.action === "context"
      ? { body: { firstName: "Thandi", products: [{ slug: "rt3-reta", name: "GGG-3 10 mg" }], reviewed: [] } }
      : { body: { ok: true } });
    render(<VerifiedReviewForm token="tok" />);
    expect(await screen.findByText(/Good or bad, the credit is the same/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "1 star" }));
    fireEvent.change(screen.getByLabelText("Your review"), { target: { value: "Arrived late and the vial cap was loose." } });
    fireEvent.click(screen.getByLabelText(/honest and describes my own experience/));
    fireEvent.click(screen.getByLabelText(/consent to publication/));
    fireEvent.click(screen.getByRole("button", { name: "Submit my review" }));
    await waitFor(() => expect(screen.getByText(/we’ll add R30 store credit/)).toBeInTheDocument());
    expect(JSON.parse(String(fetchMock.mock.calls[1][1]?.body))).toMatchObject({ token: "tok", productSlug: "rt3-reta", rating: 1, honest: true, consentPublish: true, displayName: "Thandi" });
  });
});
