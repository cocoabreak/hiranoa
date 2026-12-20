import type { TextSearchResponse } from "./search-highlight";

interface RegexSearchRequest {
  texts: string[];
  query: string;
  maxMatches: number;
}

self.onmessage = (event: MessageEvent<RegexSearchRequest>) => {
  const { texts, query, maxMatches } = event.data;
  const response: TextSearchResponse = { matches: [], error: null, truncated: false };
  try {
    const regex = new RegExp(query, "gi");
    let total = 0;
    for (const text of texts) {
      const found: { index: number; length: number }[] = [];
      regex.lastIndex = 0;
      let match: RegExpExecArray | null;
      while ((match = regex.exec(text))) {
        if (match[0].length === 0) {
          regex.lastIndex++;
          continue;
        }
        found.push({ index: match.index, length: match[0].length });
        if (++total >= maxMatches) {
          response.truncated = true;
          break;
        }
      }
      response.matches.push(found);
      if (response.truncated) break;
    }
  } catch (error) {
    response.error = error instanceof SyntaxError ? "invalid" : "failure";
  }
  postMessage(response);
};
