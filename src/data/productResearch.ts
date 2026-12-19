interface ResearchSummary {
  label: string;
  summary: string;
  sources: { label: string; href: string }[];
}

export const productResearch: Partial<Record<string, ResearchSummary>> = {
  cerebrolysin: {
    label: "Human trials and systematic review; findings depend on the outcome",
    summary: "A stroke rehabilitation trial reported improved arm function with the clinical preparation. In acute ischaemic stroke, a Cochrane review found probably no survival benefit and flagged a possible increase in non-fatal serious adverse events. These studies do not establish that PSA’s 60 mg laboratory vial is equivalent to the clinical preparation.",
    sources: [
      {
        label: "Read the review",
        href: "https://pubmed.ncbi.nlm.nih.gov/37818733/"
      },
      {
        label: "Read the rehabilitation trial",
        href: "https://pubmed.ncbi.nlm.nih.gov/26564102/"
      },
      {
        label: "Compare the evidence",
        href: "/blog/brain-peptides-cognitive-health"
      }
    ]
  },
  semax: {
    label: "Animal mechanism study and limited human research",
    summary: "A rat study found changes in BDNF signalling in a brain region involved in learning. A human stroke study examined inflammatory markers. Neither result establishes a memory benefit for people using this laboratory product.",
    sources: [
      {
        label: "Read the rat study",
        href: "https://pubmed.ncbi.nlm.nih.gov/16996037/"
      },
      {
        label: "Read the human study",
        href: "https://pubmed.ncbi.nlm.nih.gov/10358912/"
      },
      {
        label: "Compare the evidence",
        href: "/blog/brain-peptides-cognitive-health"
      }
    ]
  },
  selank: {
    label: "Small human comparison study",
    summary: "Researchers compared Selank with medazepam in 62 patients and reported similar changes on anxiety scales. The study was too limited to establish clinical equivalence or long-term safety. It did not evaluate PSA’s laboratory vial.",
    sources: [
      {
        label: "Read the comparison",
        href: "https://pubmed.ncbi.nlm.nih.gov/18454096/"
      },
      {
        label: "Compare the evidence",
        href: "/blog/brain-peptides-cognitive-health"
      }
    ]
  }
};
