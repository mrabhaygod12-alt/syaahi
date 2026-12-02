import { fromBuffer } from "yauzl";

const decode = (s: string) =>
  s.replace(/&(?:amp|lt|gt|quot|apos|#\d+|#x[\da-f]+);/gi, (x) => {
    const lower = x.toLowerCase();
    const map: Record<string, string> = {
      "&amp;": "&",
      "&lt;": "<",
      "&gt;": ">",
      "&quot;": '"',
      "&apos;": "'",
    };
    if (map[lower]) return map[lower];
    const n = lower.startsWith("&#x")
      ? parseInt(lower.slice(3, -1), 16)
      : Number(lower.slice(2, -1));
    return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : "";
  });

function isWantedEntry(fileName: string, kind: "docx" | "pptx"): boolean {
  if (kind === "pptx") return /^ppt\/slides\/slide\d+\.xml$/.test(fileName);
  return (
    fileName === "word/document.xml" ||
    fileName === "word/footnotes.xml" ||
    fileName === "word/endnotes.xml" ||
    /^word\/header[^/]*\.xml$/.test(fileName) ||
    /^word\/footer[^/]*\.xml$/.test(fileName)
  );
}

function partOrderRank(fileName: string): number {
  if (fileName === "word/document.xml") return 0;
  if (fileName === "word/footnotes.xml") return 1;
  if (fileName === "word/endnotes.xml") return 2;
  if (fileName.startsWith("word/header")) return 3;
  if (fileName.startsWith("word/footer")) return 4;
  return 0;
}

function xmlToPlainText(xml: string): string | null {
  const stripped = xml
    // Table cell/row boundaries are collapsed with paragraph closes first so
    // cells stay tab-separated and rows stay newline-separated.
    .replace(/<\/w:p>[ \t\r\n]*<\/w:tc>[ \t\r\n]*<\/w:tr>/g, "\n")
    .replace(/<\/w:tc>[ \t\r\n]*<\/w:tr>/g, "\n")
    .replace(/<\/w:p>[ \t\r\n]*<\/w:tc>/g, "\t")
    .replace(/<\/w:tc>/g, "\t")
    .replace(/<\/w:tr>/g, "\n")
    .replace(/<\/(?:w:p|a:p)>/g, "\n")
    .replace(/<(?:w:br|w:cr|a:br)(?:[ \t\r\n][^<>]*)?\/>/g, "\n")
    .replace(/<\/(?:w:br|w:cr|a:br)>/g, "\n")
    .replace(/<(?:w:tab|a:tab)(?:[ \t\r\n][^<>]*)?\/>/g, "\t")
    .replace(/<w:noBreakHyphen(?:[ \t\r\n][^<>]*)?\/>/g, "-")
    .replace(/<[^<>]*>/g, "");
  // Never scan across another '<': unterminated, repeated tags
  // otherwise cause quadratic backtracking on the HTTP event loop.
  if (stripped.includes("<")) return null;
  return decode(stripped)
    .replace(/\r\n?/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export interface OfficeExtractionResult {
  text: string;
  parts: string[];
  truncated: boolean;
  warnings: string[];
}

export async function officeExtract(
  buffer: Buffer,
  kind: "docx" | "pptx",
  options: { maxText?: number; rejectTruncation?: boolean } = {},
): Promise<OfficeExtractionResult> {
  return new Promise((resolve, reject) => {
    fromBuffer(
      buffer,
      { lazyEntries: true, validateEntrySizes: true },
      (error, zip) => {
        if (error || !zip) return reject(new Error("Invalid Office document."));
        let entries = 0,
          total = 0;
        const parts: Array<{ name: string; text: string }> = [];
        const warnings: string[] = [];
        const timer = setTimeout(() => {
          zip.close();
          reject(new Error("Document extraction timed out."));
        }, 12000);
        const fail = (e: Error) => {
          clearTimeout(timer);
          zip.close();
          reject(e);
        };
        zip.on("error", fail);
        zip.on("entry", (entry) => {
          if (++entries > 2500 || entry.uncompressedSize > 25 * 1024 * 1024) {
            fail(new Error("Document expands beyond the supported limits."));
            return;
          }
          if (!isWantedEntry(entry.fileName, kind)) {
            zip.readEntry();
            return;
          }
          if ((total += entry.uncompressedSize) > 25 * 1024 * 1024) {
            fail(new Error("Document text is too large."));
            return;
          }
          zip.openReadStream(entry, (err, stream) => {
            if (err || !stream) {
              fail(new Error("Could not read document text."));
              return;
            }
            const chunks: Buffer[] = [];
            let bytes = 0;
            stream.on("data", (chunk) => {
              bytes += chunk.length;
              if (bytes > 25 * 1024 * 1024) {
                stream.destroy();
                fail(new Error("Document expansion limit."));
              } else chunks.push(chunk);
            });
            stream.on("error", fail);
            stream.on("end", () => {
              const xml = Buffer.concat(chunks).toString("utf8");
              const extracted = xmlToPlainText(xml);
              if (extracted === null) {
                fail(new Error("Malformed Office document XML."));
                return;
              }
              if (extracted.length > 0) {
                parts.push({ name: entry.fileName, text: extracted });
              }
              zip.readEntry();
            });
          });
        });
        zip.on("end", () => {
          clearTimeout(timer);
          parts.sort(
            (a, b) =>
              partOrderRank(a.name) - partOrderRank(b.name) ||
              a.name.localeCompare(b.name, undefined, { numeric: true }),
          );
          const joined = parts.map((p) => p.text).join("\n\n");
          const limit = Math.min(
            1200000,
            Math.max(1000, options.maxText || 100000),
          );
          if (options.rejectTruncation && joined.length > limit) {
            reject(
              new Error(
                "Document exceeds the complete-text budget. Split it before importing.",
              ),
            );
            return;
          }
          const truncated = joined.length > limit;
          if (truncated) {
            warnings.push(
              "Document text exceeded the extraction budget and was truncated.",
            );
          }
          resolve({
            text: truncated ? joined.slice(0, limit) : joined,
            parts: parts.map((p) => p.name),
            truncated,
            warnings,
          });
        });
        zip.readEntry();
      },
    );
  });
}

export async function officeText(
  buffer: Buffer,
  kind: "docx" | "pptx",
  options: { maxText?: number; rejectTruncation?: boolean } = {},
): Promise<string> {
  const result = await officeExtract(buffer, kind, options);
  return result.text;
}
