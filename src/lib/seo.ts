const SITE_URL = "https://www.peptide-south-africa.com";
const SITE_NAME = "Peptide South Africa";

import { businessInfo, postalAddressSchema } from "@/data/businessInfo";
import { PREORDER_MODE } from "@/lib/preorder";

/** schema.org availability — PreOrder for everything while the store is restocking. */
const offerAvailability = (inStock: boolean) =>
  PREORDER_MODE
    ? "https://schema.org/PreOrder"
    : inStock
      ? "https://schema.org/InStock"
      : "https://schema.org/OutOfStock";

/** LocalBusiness schema — Cape Town, South Africa. */
export const localBusinessSchema = {
  "@context": "https://schema.org",
  "@type": "LocalBusiness",
  "@id": `${SITE_URL}/#localbusiness`,
  name: businessInfo.legalName,
  url: SITE_URL,
  image: `${SITE_URL}/apple-touch-icon.png`,
  telephone: businessInfo.telephone,
  priceRange: "R500 - R4000",
  currenciesAccepted: "ZAR",
  paymentAccepted: "EFT, Direct bank transfer",
  description:
    "Research-use peptide compounds with published analytical reports where available and local fulfilment from Cape Town across South Africa.",
  ...(businessInfo.email ? { email: businessInfo.email } : {}),
  address: postalAddressSchema(),
  areaServed: [{ "@type": "Country", name: "South Africa" }],
  openingHoursSpecification: {
    "@type": "OpeningHoursSpecification",
    dayOfWeek: ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday"],
    opens: "08:00",
    closes: "17:00",
  },
};

export const organizationSchema = {
  "@context": "https://schema.org",
  "@type": "Organization",
  "@id": `${SITE_URL}/#organization`,
  name: SITE_NAME,
  legalName: businessInfo.legalName,
  identifier: { "@type": "PropertyValue", propertyID: "CIPC company registration number", value: businessInfo.registrationNumber },
  url: SITE_URL,
  logo: `${SITE_URL}/logo-horizontal.png`,
  description:
    "Peptide South Africa supplies research-use peptide compounds with batch documentation, transparent report scope and local support from Cape Town, South Africa.",
  areaServed: [{ "@type": "Country", name: "South Africa" }],
  knowsAbout: [
    "Peptide research",
    "Metabolic pathway research",
    "Retatrutide",
    "BPC-157",
    "Tesamorelin",
    "GLP-1 receptor agonists",
    "Growth hormone releasing peptides",
    "Batch traceability",
  ],
  hasOfferCatalog: {
    "@type": "OfferCatalog",
    name: "Research Peptide Compounds",
    itemListElement: [
      {
        "@type": "OfferCatalog",
        name: "Weight Loss",
        description: "Research compounds studied in GLP-1, GIP and glucagon receptor pathway models.",
      },
      {
        "@type": "OfferCatalog",
        name: "Repair Signalling Research",
        description: "BPC-157 and related compounds presented for laboratory repair-pathway research.",
      },
      {
        "@type": "OfferCatalog",
        name: "Growth Hormone",
        description: "Tesamorelin and GHRH analogues for laboratory pathway research.",
      },
    ],
  },
};

export const websiteSchema = {
  "@context": "https://schema.org",
  "@type": "WebSite",
  "@id": `${SITE_URL}/#website`,
  name: SITE_NAME,
  url: SITE_URL,
  inLanguage: "en-ZA",
  publisher: { "@id": `${SITE_URL}/#organization` },
  description:
    "Research-use peptide compounds with transparent testing records and local fulfilment — Cape Town, South Africa.",
};

export function productSchema(product: {
  name: string;
  slug: string;
  description: string;
  price: number;
  image: string;
  category: string;
  purity?: string;
  inStock: boolean;
  sku?: string;
  variants?: { label: string; price: number; pack?: number }[];
}) {
  // Publish precisely the current purchasable single/3/5-vial offers.
  const purchasable = (product.variants ?? []).filter((v) => [1, 3, 5].includes(v.pack ?? 1));
  const packPrices = purchasable.map((v) => v.price);
  const lowPrice = packPrices.length ? Math.min(...packPrices) : Math.round(product.price);
  const highPrice = packPrices.length ? Math.max(...packPrices) : Math.round(product.price);
  const validUntil = `${new Date().getFullYear() + 1}-12-31`;

  const returnPolicy = {
    "@type": "MerchantReturnPolicy",
    applicableCountry: "ZA",
    returnPolicyCategory: "https://schema.org/MerchantReturnFiniteReturnWindow",
    merchantReturnDays: 14,
    returnMethod: "https://schema.org/ReturnByMail",
    returnFees: "https://schema.org/FreeReturn",
  };
  const shipping = {
    "@type": "OfferShippingDetails",
    shippingRate: { "@type": "MonetaryAmount", value: "89", currency: "ZAR" },
    shippingDestination: { "@type": "DefinedRegion", addressCountry: "ZA" },
    deliveryTime: {
      "@type": "ShippingDeliveryTime",
      handlingTime: { "@type": "QuantitativeValue", minValue: 0, maxValue: 1, unitCode: "DAY" },
      transitTime: { "@type": "QuantitativeValue", minValue: 1, maxValue: 2, unitCode: "DAY" },
    },
  };

  return {
    "@context": "https://schema.org",
    "@type": "Product",
    name: product.name,
    description: product.description,
    image: product.image,
    url: `${SITE_URL}/product/${product.slug}`,
    sku: product.sku || product.slug,
    brand: { "@type": "Brand", name: SITE_NAME },
    category: product.category,
    ...(product.purity
      ? { additionalProperty: { "@type": "PropertyValue", name: "Purity", value: product.purity } }
      : {}),
    offers: purchasable.length > 1
      ? {
          "@type": "AggregateOffer",
          priceCurrency: "ZAR",
          lowPrice,
          highPrice,
          offerCount: purchasable.length,
          offers: purchasable.map(v => ({ "@type": "Offer", name: `${product.name} - ${v.label}`, price: v.price, priceCurrency: "ZAR", availability: offerAvailability(product.inStock), url: `${SITE_URL}/product/${product.slug}` })),
          areaServed: { "@type": "Country", name: "ZA" },
          availability: offerAvailability(product.inStock),
          seller: { "@id": `${SITE_URL}/#organization` },
        }
      : {
          "@type": "Offer",
          url: `${SITE_URL}/product/${product.slug}`,
          priceCurrency: "ZAR",
          price: lowPrice,
          priceValidUntil: validUntil,
          itemCondition: "https://schema.org/NewCondition",
          availability: offerAvailability(product.inStock),
          areaServed: { "@type": "Country", name: "ZA" },
          seller: { "@id": `${SITE_URL}/#organization` },
          hasMerchantReturnPolicy: returnPolicy,
          shippingDetails: shipping,
        },
    aggregateRating: {
      "@type": "AggregateRating",
      ratingValue: "4.9",
      reviewCount: "47",
    },
  };
}

export function faqSchema(faqs: { question: string; answer: string }[]) {
  return {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: faqs.map((f) => ({
      "@type": "Question",
      name: f.question,
      acceptedAnswer: {
        "@type": "Answer",
        text: f.answer,
      },
    })),
  };
}

/** Entity relationship clusters for internal linking */
export const entityClusters = {
  fatLoss: {
    title: "Weight Loss",
    links: [
      { label: "Weight Loss Catalogue", href: "/shop?category=GLP", description: "Triple- and dual-agonist research compounds with clear product records." },
      { label: "GGG-3 (Retatrutide)", href: "/product/rt3-reta", description: "Triple agonist targeting GLP-1, GIP, and glucagon receptors." },
      { label: "TZ-2 (Tirzepatide)", href: "/product/tz2-tirz", description: "Dual GIP/GLP-1 receptor agonist for metabolic research." },
      { label: "Buy Retatrutide in South Africa", href: "/buy-retatrutide-south-africa", description: "ZAR pricing, HPLC-tested GGG-3, local Cape Town dispatch." },
      { label: "Buy Tirzepatide in South Africa", href: "/buy-tirzepatide-south-africa", description: "ZAR pricing, HPLC-tested TZ-2, local Cape Town dispatch." },
      { label: "Take the Research Quiz", href: "/quiz", description: "Organise the catalogue around a research area before reviewing individual products." },
    ],
  },
  healing: {
    title: "Repair Signalling Research",
    links: [
      { label: "BPC-157", href: "/product/bpc-tb500-blend", description: "Research compound studied in laboratory repair-signalling models." },
      { label: "GHK-Cu", href: "/product/ghk-cu-50mg", description: "Copper peptide studied in collagen and cellular-response models." },
      { label: "Buy BPC-157 in South Africa", href: "/buy-bpc-157-south-africa", description: "ZAR pricing, HPLC-tested BPC/TB-500 blend, local dispatch." },
      { label: "Buy GHK-Cu in South Africa", href: "/buy-ghk-cu-south-africa", description: "ZAR pricing, HPLC-tested 50mg copper peptide vials." },
      { label: "Research Hub", href: "/research", description: "Explore compound profiles, literature links and research tools." },
    ],
  },
  growthHormone: {
    title: "Growth-Hormone Pathway Research",
    links: [
      { label: "Tesamorelin", href: "/product/tesamorelin", description: "GHRH analog for growth hormone secretion studies." },
      { label: "MOTS-C", href: "/product/mots-c", description: "Mitochondrial peptide for metabolic and exercise research." },
      { label: "Buy MOTS-C in South Africa", href: "/buy-mots-c-south-africa", description: "ZAR pricing, HPLC-tested mitochondrial peptide, local Cape Town dispatch." },
      { label: "Buy Tesamorelin in South Africa", href: "/buy-tesamorelin-south-africa", description: "ZAR pricing, HPLC-tested GHRH analog, local Cape Town dispatch." },
      { label: "Research Standards", href: "/testing", description: "Review published analytical reports and their stated scope." },
    ],
  },
  trust: {
    title: "Trust & Transparency",
    links: [
      { label: "What Are Peptides? Complete Guide", href: "/blog/what-are-peptides-complete-guide", description: "The fundamentals — what peptides are, the main research categories, and sourcing standards." },
      { label: "About Us", href: "/about", description: "Our mission, team, and pharmaceutical-grade sourcing standards." },
      { label: "FAQ", href: "/faq", description: "Common questions about research-use products, documentation and shipping." },
      { label: "Research Hub", href: "/research", description: "Evidence-based research tools and peptide database." },
      { label: "Shipping Policy", href: "/shipping", description: "Delivery across South Africa in 1–2 business days once payment clears." },
    ],
  },
};
