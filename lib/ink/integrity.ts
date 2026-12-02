import type { InkIntegrityFlag, InkIntegrityReport } from "./types";

const INVISIBLE_RE = /[\u200b\u2060\ufeff\u034f\u180e\u2061-\u2064]/g;
const BIDI_RE = /[\u202a-\u202e\u2066-\u2069]/g;
const WORD_WITH_JOINERS_RE = /[\p{L}\p{M}\u200c\u200d]+/gu;
const WORD_LETTERS_RE = /[\p{L}\p{M}]+/gu;
const INDIC_OR_ARABIC_RE = /[\u0900-\u0d7f\u0600-\u06ff\u0700-\u074f]/;
const CYRILLIC_RE = /[\u0400-\u052f]/;
const GREEK_RE = /[\u0370-\u03ff\u1f00-\u1fff]/;
const MATH_ALNUM_RE = /[\u{1D400}-\u{1D7FF}\uFF21-\uFF3A\uFF41-\uFF5A]/gu;
const WEIRD_SPACE_RE = /[\u2000-\u200a\u202f\u205f\u3000]/g;
const DOUBLE_SPACE_RE = /[\p{L}\p{N},;][ ]{2,}[\p{L}\p{N}]/gu;
const LOOKALIKE_PUNCT_RE = /[\u037e\u2010-\u2012\ufe50-\ufe6b\uff01-\uff1f]/g;
const SPACE_BEFORE_PUNCT_RE = /[a-zA-Z]\s+[,.;:!?](?!\.)/g;
const MISSING_SPACE_AFTER_PUNCT_RE = /[a-zA-Z]{2,}[,;][a-zA-Z]{2,}/g;

/**
 * Pure Cyrillic or Greek lookalikes commonly substituted for whole Latin words
 * (e.g. "ассеѕѕ" or "оnlу") inside an otherwise Latin document.
 */
const PURE_HOMOGLYPH_CHARS_RE =
  /^[аеіорсухјѕһАВСЕНІКМОРТУХЈЅаоерсухіΑΒΕΖΗΙΚΜΝΟΡΤΧΥαεηικνορςτυχω]+$/u;

function uniqueSamples(items: string[], max = 5): string[] {
  const out: string[] = [];
  for (const item of items) {
    const clean = item.trim();
    if (!clean || out.includes(clean)) continue;
    out.push(clean.slice(0, 48));
    if (out.length >= max) break;
  }
  return out;
}

/** Observable text properties and adversarial perturbation audit. */
export function auditIntegrity(raw: string): InkIntegrityReport {
  const flags: InkIntegrityFlag[] = [];

  const invisibleMatches = [...raw.matchAll(INVISIBLE_RE)];
  const invisible = invisibleMatches.length;

  // ZWJ/ZWNJ are legitimate in Indic/Arabic scripts, so only flag them inside Latin words.
  const joinerWords = (raw.match(WORD_WITH_JOINERS_RE) || []).filter(
    (w) =>
      /[a-z]/i.test(w) &&
      /[\u200c\u200d]/.test(w) &&
      !INDIC_OR_ARABIC_RE.test(w),
  );
  const latinJoinerCount = joinerWords.reduce(
    (sum, w) => sum + (w.match(/[\u200c\u200d]/g)?.length || 0),
    0,
  );
  const zeroWidthCount = invisible + latinJoinerCount;

  const bidiMatches = [...raw.matchAll(BIDI_RE)];
  const bidiCount = bidiMatches.length;

  const letterWords = raw.match(WORD_LETTERS_RE) || [];
  const latinLetters = (raw.match(/[a-z]/gi) || []).length;
  const allLetters = (raw.match(/\p{L}/gu) || []).length;
  const predominantlyLatin =
    latinLetters >= 20 && allLetters > 0 && latinLetters / allLetters >= 0.75;

  const mixedWords: string[] = [];
  let scriptHomoglyphChars = 0;
  for (const w of letterWords) {
    const hasLatin = /[a-z]/i.test(w);
    const hasCyrillic = CYRILLIC_RE.test(w);
    const hasGreek = GREEK_RE.test(w);
    if (hasLatin && (hasCyrillic || hasGreek)) {
      mixedWords.push(w);
      scriptHomoglyphChars += (
        w.match(/[\u0400-\u052f\u0370-\u03ff\u1f00-\u1fff]/g) || []
      ).length;
    } else if (
      predominantlyLatin &&
      !hasLatin &&
      w.length >= 2 &&
      PURE_HOMOGLYPH_CHARS_RE.test(w)
    ) {
      mixedWords.push(w);
      scriptHomoglyphChars += [...w].length;
    }
  }
  const mixedScriptWords = mixedWords.length;

  const mathMatches = [...raw.matchAll(MATH_ALNUM_RE)];
  const mathCount = mathMatches.length;
  const homoglyphCount = scriptHomoglyphChars + mathCount;

  // Unusual Unicode spaces & abnormal mid-line double-spacing steganography.
  const weirdSpaces = [...raw.matchAll(WEIRD_SPACE_RE)].length;
  const nbspCount = (raw.match(/\u00a0/g) || []).length;
  const totalSpaces = Math.max(1, (raw.match(/\s/g) || []).length);
  const doubleSpaces = [...raw.matchAll(DOUBLE_SPACE_RE)].length;
  const doubleSpaceAnomalous =
    doubleSpaces >= 4 && doubleSpaces / Math.max(1, letterWords.length) >= 0.04;
  const nbspAnomalous = nbspCount >= 5 && nbspCount / totalSpaces >= 0.15;
  const whitespaceStegCount =
    weirdSpaces +
    (doubleSpaceAnomalous ? doubleSpaces : 0) +
    (nbspAnomalous ? nbspCount : 0);

  // Punctuation jitter anomalies used by paraphrasing/humanizer obfuscators.
  const lookalikePunct = [...raw.matchAll(LOOKALIKE_PUNCT_RE)].length;
  const spaceBeforePunct = [...raw.matchAll(SPACE_BEFORE_PUNCT_RE)].length;
  const missingSpaceAfterPunct = [
    ...raw.matchAll(MISSING_SPACE_AFTER_PUNCT_RE),
  ].length;
  const straightQuotes = (raw.match(/['"]/g) || []).length;
  const curlyQuotes = (raw.match(/[‘’“”]/g) || []).length;
  const quoteJitter =
    straightQuotes >= 3 && curlyQuotes >= 3
      ? Math.min(straightQuotes, curlyQuotes)
      : 0;

  const jitterEvents =
    lookalikePunct +
    (spaceBeforePunct >= 3 ? spaceBeforePunct : 0) +
    (missingSpaceAfterPunct >= 3 ? missingSpaceAfterPunct : 0) +
    quoteJitter;
  const punctuationJitterScore = Math.min(
    100,
    Math.round(
      lookalikePunct * 18 +
        (spaceBeforePunct >= 3 ? spaceBeforePunct * 10 : 0) +
        (missingSpaceAfterPunct >= 3 ? missingSpaceAfterPunct * 10 : 0) +
        (quoteJitter >= 3 ? Math.min(25, quoteJitter * 4) : 0),
    ),
  );

  if (invisible) {
    flags.push({
      kind: "invisible-characters",
      count: invisible,
      severity: invisible >= 3 ? "high" : "medium",
      message:
        "Zero-width characters found. These can come from PDF extraction or formatting; inspect the original document.",
    });
  }
  if (latinJoinerCount) {
    flags.push({
      kind: "latin-joiner-perturbation",
      count: latinJoinerCount,
      severity: "high",
      samples: uniqueSamples(joinerWords),
      message:
        "Zero-width joiners (ZWJ/ZWNJ) appear inside Latin words, which disrupts tokenisation without affecting Indic scripts.",
    });
  }
  if (bidiCount) {
    flags.push({
      kind: "direction-controls",
      count: bidiCount,
      severity: "high",
      message:
        "Bidirectional text controls found. They can be legitimate in right-to-left text; review display order in the original.",
    });
  }
  if (mixedScriptWords) {
    flags.push({
      kind: "mixed-script-words",
      count: mixedScriptWords,
      severity: mixedScriptWords >= 3 ? "high" : "medium",
      samples: uniqueSamples(mixedWords),
      message:
        "Words mix Latin and Cyrillic/Greek lookalike letters. Check transliteration and extraction before drawing conclusions.",
    });
  }
  if (mathCount) {
    flags.push({
      kind: "unicode-homoglyph-substitution",
      count: mathCount,
      severity: "high",
      samples: uniqueSamples(mathMatches.map((m) => m[0])),
      message:
        "Mathematical alphanumeric or fullwidth Unicode lookalikes were substituted for standard letters.",
    });
  }
  if (whitespaceStegCount >= 3 || (weirdSpaces > 0 && weirdSpaces >= 2)) {
    flags.push({
      kind: "whitespace-steganography",
      count: whitespaceStegCount,
      severity: whitespaceStegCount >= 6 ? "high" : "medium",
      message:
        "Abnormal non-standard Unicode spaces or repeated mid-sentence spacing patterns were detected.",
    });
  }
  if (punctuationJitterScore >= 40 && jitterEvents >= 3) {
    flags.push({
      kind: "punctuation-jitter",
      count: jitterEvents,
      severity: punctuationJitterScore >= 70 ? "high" : "medium",
      message:
        "Irregular punctuation spacing, lookalike marks, or quote-style switching suggests automated obfuscation or messy OCR.",
    });
  }

  return {
    flags,
    method: "unicode-integrity-v2",
    message:
      "These checks detect observable text and Unicode properties, not intent, plagiarism or AI authorship on their own. Image pixels and original page geometry were not inspected.",
    homoglyphCount,
    zeroWidthCount,
    bidiCount,
    mixedScriptWords,
    punctuationJitterScore,
  };
}
