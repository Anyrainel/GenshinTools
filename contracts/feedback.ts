/** Shared feedback wire contract v1. GI owns the contract, both apps build locally. */
export const feedbackLimits = {
  body: 1000,
  contact: 200,
  cooldownMs: 5 * 60 * 1000,
  // JSON escaping needs at most six bytes per UTF-16 code unit plus field names.
  requestBytes: 16 * 1024,
};
export function feedbackBody(
  game: "GI" | "HSR",
  input: {
    hidden?: boolean;
    rating: number;
    suggestion?: string;
    bugReport?: string;
    contactMethod?: string;
  }
) {
  return JSON.stringify({
    game,
    public: !input.hidden,
    rating: input.rating,
    suggestion: input.suggestion?.trim() || undefined,
    bugReport: input.bugReport?.trim() || undefined,
    contactMethod: input.contactMethod?.trim() || undefined,
  });
}
