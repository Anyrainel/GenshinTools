import type { PublicFeedback } from "@/providers/community/community";
import { feedbackBody, feedbackLimits } from "../../../contracts/feedback";

export const FEEDBACK_BODY_MAX_LENGTH = feedbackLimits.body;
export const FEEDBACK_CONTACT_METHOD_MAX_LENGTH = feedbackLimits.contact;
export const FEEDBACK_SUBMISSION_COOLDOWN_MS = feedbackLimits.cooldownMs;

export type SubmitFeedbackInput = {
  rating: number;
  suggestion?: string;
  bugReport?: string;
  contactMethod?: string;
  hidden?: boolean;
};

export type SubmitFeedbackResponse = {
  id: string;
  createdAt: number;
  nextAllowedAt: number;
};

export type FeedbackRateLimitedPayload = {
  error: "feedback_rate_limited";
  retryAt: number;
};

export class FeedbackApiError extends Error {
  readonly status: number;
  readonly payload: unknown;

  constructor(message: string, status: number, payload: unknown) {
    super(message);
    this.name = "FeedbackApiError";
    this.status = status;
    this.payload = payload;
  }
}

export async function submitFeedback(
  input: SubmitFeedbackInput,
  expectedUser: string,
  fetchImpl: typeof fetch = globalThis.fetch.bind(globalThis)
): Promise<SubmitFeedbackResponse> {
  const response = await fetchImpl("/api/feedback/v1/submissions", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Expected-User": expectedUser,
    },
    redirect: "error",
    cache: "no-store",
    credentials: "same-origin",
    body: feedbackBody("GI", input),
  });

  if (!response.ok) {
    const payload = await readFeedbackErrorPayload(response);
    throw new FeedbackApiError(
      `submit feedback failed with HTTP ${response.status}`,
      response.status,
      payload
    );
  }

  return response.json() as Promise<SubmitFeedbackResponse>;
}

export async function updateFeedbackPost(
  id: string,
  action: "visibility" | "vote",
  enabled: boolean,
  expectedUser: string
): Promise<PublicFeedback> {
  const response = await fetch(
    `/api/feedback/v1/submissions/${encodeURIComponent(id)}/${action}`,
    {
      method: "POST",
      credentials: "same-origin",
      headers: {
        "Content-Type": "application/json",
        "X-Expected-User": expectedUser,
      },
      redirect: "error",
      cache: "no-store",
      body: JSON.stringify(
        action === "visibility" ? { public: enabled } : { voted: enabled }
      ),
    }
  );
  if (!response.ok)
    throw new FeedbackApiError(
      "Feedback update failed",
      response.status,
      await readFeedbackErrorPayload(response)
    );
  return response.json();
}

export function isFeedbackRateLimitedError(
  error: unknown
): error is FeedbackApiError & { payload: FeedbackRateLimitedPayload } {
  return (
    error instanceof FeedbackApiError &&
    error.status === 429 &&
    !!error.payload &&
    typeof error.payload === "object" &&
    "error" in error.payload &&
    error.payload.error === "feedback_rate_limited" &&
    "retryAt" in error.payload &&
    typeof error.payload.retryAt === "number"
  );
}

async function readFeedbackErrorPayload(response: Response): Promise<unknown> {
  const contentType = response.headers.get("Content-Type") ?? "";
  if (contentType.includes("application/json")) {
    try {
      return await response.json();
    } catch {
      return null;
    }
  }
  try {
    return await response.text();
  } catch {
    return null;
  }
}
