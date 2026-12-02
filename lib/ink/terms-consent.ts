import { createHash } from "node:crypto";
import { mutateState, readState } from "@/lib/study/state";
import {
  INK_TERMS_UPDATED_AT,
  INK_TERMS_VERSION,
  inkTermsPlainText,
} from "./terms-content";

const STATE_KEY = "ai-ink-terms-acceptance";

export interface InkTermsAcceptance {
  version: string;
  contentHash: string;
  acceptedAt: string;
}

export const INK_TERMS_CONTENT_HASH = createHash("sha256")
  .update(inkTermsPlainText(), "utf8")
  .digest("hex");

export async function getInkTermsAcceptance(
  owner: string,
): Promise<InkTermsAcceptance | null> {
  return readState<InkTermsAcceptance | null>(owner, STATE_KEY, null);
}

export async function hasAcceptedCurrentInkTerms(
  owner: string,
): Promise<boolean> {
  const acceptance = await getInkTermsAcceptance(owner);
  return Boolean(
    acceptance &&
      acceptance.version === INK_TERMS_VERSION &&
      acceptance.contentHash === INK_TERMS_CONTENT_HASH &&
      Number.isFinite(Date.parse(acceptance.acceptedAt)),
  );
}

export async function acceptCurrentInkTerms(
  owner: string,
  version: string,
  contentHash: string,
): Promise<InkTermsAcceptance | null> {
  if (
    version !== INK_TERMS_VERSION ||
    contentHash !== INK_TERMS_CONTENT_HASH
  ) {
    return null;
  }
  const acceptedAt = new Date().toISOString();
  return mutateState<InkTermsAcceptance | null>(
    owner,
    STATE_KEY,
    null,
    () => ({
      version: INK_TERMS_VERSION,
      contentHash: INK_TERMS_CONTENT_HASH,
      acceptedAt,
    }),
  );
}

export function currentInkTermsDescriptor() {
  return {
    version: INK_TERMS_VERSION,
    updatedAt: INK_TERMS_UPDATED_AT,
    contentHash: INK_TERMS_CONTENT_HASH,
  };
}
