import { Helmet } from "react-helmet-async";
import { Link } from "react-router-dom";
import BlogCard from "@/components/blog/BlogCard";
import { posts } from "@/data/blog";
import PreferredSourcesButton from "@/components/PreferredSourcesButton";
import { getBlogImage } from "@/lib/blogImages";

const SITE = "https://www.peptide-south-africa.com";

const topics = [
  { id: "storage", title: "Storage & handling", categories: ["Storage & handling"] },
  { id: "evidence", title: "Clinical evidence & bloodwork", categories: ["Clinical Research", "Bloodwork"] },
  { id: "regulation", title: "South African regulation", categories: ["South African Regulation"] },
  { id: "sourcing", title: "Sourcing & comparisons", categories: ["Sourcing", "Comparison Guide"] },
  { id: "guides", title: "Guides, tools & community", categories: ["Guides", "Protocols", "Tools", "Community"] },
];

export default function BlogIndexPage() {
  const sorted = [...posts].sort((a, b) => b.publishedAt.localeCompare(a.publishedAt));
  const groups = topics.map((topic) => ({
    ...topic,
    articles: sorted.filter((post) => topic.categories.includes(post.category)),
  }));
  const otherArticles = sorted.filter((post) =>
    !topics.some((topic) => topic.categories.includes(post.category)),
  );
  const visibleGroups = [
    ...groups,
    { id: "other", title: "Other articles", articles: otherArticles },
  ].filter((group) => group.articles.length > 0);
  const imageUrl = new URL(getBlogImage("Clinical Research"), SITE).href;
  return (
    <>
      <Helmet>
        <title>Peptide research blog — Peptide South Africa</title>
        <meta
          name="description"
          content="Honest, research-cited peptide guides from Cape Town. Protocols, bloodwork, dosing math, community and sourcing — built for South African biohackers."
        />
        <link rel="canonical" href={`${SITE}/blog`} />
        <link rel="alternate" hrefLang="en-ZA" href={`${SITE}/blog`} />
        <link rel="alternate" hrefLang="en" href={`${SITE}/blog`} />
        <link rel="alternate" hrefLang="x-default" href={`${SITE}/blog`} />
        <meta property="og:title" content="Peptide research blog — Peptide South Africa" />
        <meta property="og:description" content="Research-cited peptide guides, clinical study updates and sourcing standards for South African readers." />
        <meta property="og:url" content={`${SITE}/blog`} />
        <meta property="og:type" content="website" />
        <meta property="og:site_name" content="Peptide South Africa" />
        <meta property="og:locale" content="en_ZA" />
        <meta property="og:image" content={imageUrl} />
        <meta name="twitter:card" content="summary_large_image" />
        <meta name="twitter:image" content={imageUrl} />
        <meta name="robots" content="index, follow, max-image-preview:large, max-snippet:-1" />
        <script type="application/ld+json">{JSON.stringify({
          "@context": "https://schema.org",
          "@type": "Blog",
          name: "Peptide South Africa Blog",
          url: `${SITE}/blog`,
          blogPost: sorted.map((p) => ({
            "@type": "BlogPosting",
            headline: p.title,
            url: `${SITE}/blog/${p.slug}`,
            datePublished: p.publishedAt,
            dateModified: p.updatedAt,
          })),
        })}</script>
      </Helmet>

      <section className="border-b border-border bg-gradient-to-b from-primary/5 to-background py-16">
        <div className="container px-4">
          <nav aria-label="Breadcrumb" className="mb-4 text-sm text-muted-foreground">
            <Link to="/" className="hover:text-foreground">Home</Link> <span className="px-1">/</span>
            <span className="text-foreground">Blog</span>
          </nav>
          <h1 className="mb-4 font-display text-4xl font-bold text-foreground md:text-5xl">
            Peptide research blog
          </h1>
          <p className="max-w-2xl text-lg text-muted-foreground">
            Browse peptide storage, clinical evidence and South African regulation.
          </p>
          <PreferredSourcesButton compact className="mt-7 max-w-3xl" />
        </div>
      </section>

      <section className="container px-4 py-12">
        <nav aria-label="Browse blog topics" className="mb-10">
          <ul className="flex flex-wrap gap-2">
            {visibleGroups.map(({ id, title }) => (
              <li key={id}>
                <a href={`#${id}`} className="inline-flex min-h-11 items-center rounded-full border border-border px-4 text-sm font-medium text-foreground hover:bg-muted focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2">
                  {title}
                </a>
              </li>
            ))}
          </ul>
        </nav>
        <div className="space-y-12">
          {visibleGroups.map(({ id, title, articles }) => (
            <section key={id} aria-labelledby={id}>
              <h2 id={id} className="mb-5 scroll-mt-24 font-display text-2xl font-bold text-foreground md:text-3xl">
                {title}
              </h2>
              <div className="grid gap-6 md:grid-cols-2 lg:grid-cols-3">
                {articles.map((post) => <BlogCard key={post.slug} post={post} />)}
              </div>
            </section>
          ))}
        </div>
      </section>
    </>
  );
}
