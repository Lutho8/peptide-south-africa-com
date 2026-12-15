import {it,expect} from "vitest";
import {render,screen} from "@testing-library/react";
import {MemoryRouter} from "react-router-dom";
import {HelmetProvider} from "react-helmet-async";
import ImpressumPage from "@/pages/ImpressumPage";
import {organizationSchema} from "@/lib/seo";
it("uses the certificate registration and company responsibility without personal disclosures",()=>{
 const {container}=render(<HelmetProvider><MemoryRouter><ImpressumPage/></MemoryRouter></HelmetProvider>);
 expect(screen.getByText("2026/550417/07")).toBeTruthy();
 expect(container.textContent).not.toMatch(/2026\/105657\/07|Justice Lutho|Washington Street|Registered address|Director/);
 expect(organizationSchema.legalName).toBe("Peptide South Africa (Pty) Ltd");
 expect(organizationSchema.identifier.value).toBe("2026/550417/07");
});
