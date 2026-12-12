export const ORCID_ID = /^\d{4}-\d{4}-\d{4}-\d{3}[\dX]$/;
export const doiKey = (value) =>
  String(value || "").trim().replace(/^doi:\s*/i, "")
    .replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, "").toLowerCase();
export const titleKey = (value) => String(value || "").trim().replace(/\s+/g, " ").toLowerCase();

// ORCID may contain several summaries for one work. Prefer the one with a DOI.
export function orcidWorks(data) {
  return (Array.isArray(data?.group) ? data.group : [])
    .map((g) => {
      const summaries = (Array.isArray(g?.["work-summary"]) ? g["work-summary"] : [])
        .filter((w) => String(w?.title?.title?.value || "").trim());
      return summaries.find((w) => (Array.isArray(w["external-ids"]?.["external-id"])
        ? w["external-ids"]["external-id"] : [])
        .some((e) => String(e?.["external-id-type"] || "").toLowerCase() === "doi")) || summaries[0];
    })
    .filter(Boolean)
    .map((w) => ({
      put_code: Number(w["put-code"]),
      title: String(w.title?.title?.value || "").trim(),
      year: Number(w["publication-date"]?.year?.value) || null,
      doi: doiKey((Array.isArray(w["external-ids"]?.["external-id"]) ? w["external-ids"]["external-id"] : [])
        .find((e) => String(e?.["external-id-type"] || "").toLowerCase() === "doi")?.["external-id-value"]) || null,
      venue: String(w["journal-title"]?.value || "").trim(),
    }))
    .filter((w) => w.title && Number.isSafeInteger(w.put_code) && w.put_code > 0)
    .map((w) => ({ ...w, year: Number.isInteger(w.year) && w.year >= 1800 && w.year <= 2200 ? w.year : null }));
}

const MAX_RESPONSE_BYTES = 2 * 1024 * 1024;
export const MAX_ORCID_WORKS = 500;

async function limitedJson(response) {
  if (!response.body) return response.json();
  const reader = response.body.getReader();
  const chunks = [];
  let size = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_RESPONSE_BYTES) throw new Error("ORCID response exceeds the size limit");
      chunks.push(value);
    }
  } catch (error) {
    await reader.cancel().catch(() => {});
    throw error;
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return JSON.parse(new TextDecoder().decode(bytes));
}

export async function fetchPublicOrcidWorks(orcid, fetcher = fetch) {
  if (!ORCID_ID.test(orcid)) throw new Error("Invalid ORCID iD");
  const response = await fetcher(`https://pub.orcid.org/v3.0/${orcid}/works`, {
    headers: { Accept: "application/json", "User-Agent": "UniBridgeAI/0.1" },
    redirect: "error",
    signal: AbortSignal.timeout(10000),
  });
  if (!response.ok) throw new Error("ORCID is unavailable");
  const data = await limitedJson(response);
  if (!Array.isArray(data?.group)) throw new Error("Invalid ORCID response");
  const works = orcidWorks(data);
  return { works: works.slice(0, MAX_ORCID_WORKS), total: works.length, truncated: works.length > MAX_ORCID_WORKS };
}
