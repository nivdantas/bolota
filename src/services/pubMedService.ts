export interface PubMedArticle {
  id: string;
  title: string;
  authors: string;
  url: string;
  pubDate: string;
}

interface SearchResponse { esearchresult: { idlist: string[] } }
interface Summary {
  title: string;
  pubdate: string;
  authors?: { name: string }[];
}
interface SummaryResponse { result: Record<string, Summary | string[]> }

const base = "https://eutils.ncbi.nlm.nih.gov/entrez/eutils/";
let nextRequestTime = 0;

async function request<T>(endpoint: string, params: Record<string, string>): Promise<T> {
  const now = Date.now();
  const requestAt = Math.max(now, nextRequestTime);
  if (requestAt - now > 2000) throw new Error("PubMed search busy");
  nextRequestTime = requestAt + 350;
  if (requestAt > now) await Bun.sleep(requestAt - now);

  const url = new URL(endpoint, base);
  url.search = new URLSearchParams({ db: "pubmed", retmode: "json", tool: "bolota", ...params }).toString();
  const response = await fetch(url, { signal: AbortSignal.timeout(5000) });
  if (!response.ok) throw new Error("PubMed request failed");
  return await response.json() as T;
}

export async function searchPubMed(query: string): Promise<PubMedArticle[]> {
  const search = await request<SearchResponse>("esearch.fcgi", {
    term: "(" + query + ") AND veterinary", retmax: "3", sort: "relevance",
  });
  const ids = search.esearchresult.idlist.filter((id) => /^\d+$/.test(id)).slice(0, 3);
  if (!ids.length) return [];
  const { result } = await request<SummaryResponse>("esummary.fcgi", { id: ids.join(",") });
  return ids.flatMap((id) => {
    const article = result[id];
    if (!article || Array.isArray(article) || typeof article.title !== "string") return [];
    const authors = article.authors ?? [];
    return [{
      id,
      title: article.title,
      authors: authors.slice(0, 2).map((author) => author.name).join(", ") + (authors.length > 2 ? " et al." : ""),
      url: "https://pubmed.ncbi.nlm.nih.gov/" + id + "/",
      pubDate: article.pubdate ?? "",
    }];
  });
}
