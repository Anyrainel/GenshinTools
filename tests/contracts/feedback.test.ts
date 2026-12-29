import { expect, it } from "vitest";
import { feedbackBody, feedbackLimits } from "../../contracts/feedback";

it("fits both full multilingual fields, including JSON escapes, in one private submission", () => {
  for (const text of ["甲", "😀", "\u0001", "\\"]) {
    const field = text.repeat(1000 / text.length);
    const body = feedbackBody("GI", {
      rating: 5,
      hidden: true,
      suggestion: field,
      bugReport: field,
      contactMethod: field.slice(0, 200),
    });
    expect(JSON.parse(body)).toMatchObject({
      game: "GI",
      public: false,
      suggestion: field,
      bugReport: field,
    });
    expect(new TextEncoder().encode(body).length).toBeLessThanOrEqual(
      feedbackLimits.requestBytes
    );
  }
});
