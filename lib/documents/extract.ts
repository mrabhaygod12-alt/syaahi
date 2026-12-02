import { spawn } from "node:child_process";
import { InputValidationError } from "@/lib/security/validation";

export class ExtractionError extends Error {
  constructor(
    message: string,
    public status = 422,
  ) {
    super(message);
  }
}

export interface PdfExtractionResult {
  pageCount: number;
  pages: Array<{ num: number; text: string }>;
  truncated: boolean;
  warnings: string[];
}

let active = 0;
const source = `
const COMPOUND_PREFIXES = new Set([
  'non','pre','sub','co','re','anti','post','self','well','high','low',
  'long','short','full','half','cross','multi','inter','intra','semi',
  'mini','mega','over','under','out','up','down','two','three','four'
]);
const SAFE_ERRORS = new Set([
  'Split PDFs larger than 500 pages into volumes.',
  'Extracted text is too large. Split the PDF into chapters.'
]);
function cleanPageText(raw) {
  const input = String(raw || '').replace(/\\r\\n?/g, '\\n').replace(/\\f/g, '\\n');
  const withoutControls = input.replace(/[\\u0000-\\u0008\\u000b\\u000e-\\u001f\\u007f]/g, '');
  const controlRemoved = input.length - withoutControls.length;
  let hyphenFixes = 0;
  const unhyphenated = withoutControls
    .replace(/\\u00ad[ \\t]*\\n[ \\t]*/g, '')
    .replace(/\\u00ad/g, '')
    .replace(/([A-Za-z]{2,})-[ \\t]*\\n[ \\t]*([a-z]{2,})/g, (full, left, right) => {
      if (COMPOUND_PREFIXES.has(left.toLowerCase())) return full;
      hyphenFixes++;
      return left + right;
    });
  const text = unhyphenated
    .replace(/[ \\t]+\\n/g, '\\n')
    .replace(/\\n{3,}/g, '\\n\\n')
    .trim();
  return { text, hyphenFixes, controlRemoved };
}
process.once('message', async (workerData) => {
  let parser;
  try {
    const { PDFParse } = require(workerData.module);
    parser = new PDFParse({ data: workerData.bytes, isEvalSupported: false });
    const info = await parser.getInfo();
    if (!Number.isInteger(info.total) || info.total < 1 || info.total > 500)
      throw Error('Split PDFs larger than 500 pages into volumes.');
    const pages = [];
    let chars = 0;
    let emptyPages = 0;
    let hyphenFixes = 0;
    let controlRemoved = 0;
    let truncated = false;
    for (let first = 1; first <= info.total; first += 10) {
      const partial = Array.from({ length: Math.min(10, info.total - first + 1) }, (_, i) => first + i);
      const result = await parser.getText({ partial });
      for (const page of result.pages) {
        const cleaned = cleanPageText(page.text);
        hyphenFixes += cleaned.hyphenFixes;
        controlRemoved += cleaned.controlRemoved;
        if (!cleaned.text) emptyPages++;
        const separatorLength = pages.length > 0 ? 2 : 0; // accounts for "\\n\\n" join
        if (chars + separatorLength + cleaned.text.length > workerData.maxCharacters) {
          if (workerData.truncate) {
            const remaining = workerData.maxCharacters - chars - separatorLength;
            if (remaining > 0) {
              const slice = cleaned.text.slice(0, remaining).trimEnd();
              if (slice) {
                chars += separatorLength + slice.length;
                pages.push({ num: page.num, text: slice });
              }
            }
            truncated = true;
            break;
          }
          throw Error('Extracted text is too large. Split the PDF into chapters.');
        }
        chars += separatorLength + cleaned.text.length;
        pages.push({ num: page.num, text: cleaned.text });
      }
      if (truncated) break;
    }
    const warnings = [];
    if (emptyPages > 0 && emptyPages < info.total) {
      warnings.push(emptyPages + ' of ' + info.total + ' PDF pages had no selectable text (likely scanned images).');
    } else if (emptyPages === info.total) {
      warnings.push('No selectable text was found in this PDF. Scanned documents need OCR before importing.');
    } else if (info.total >= 2 && chars / info.total < 40) {
      warnings.push('Very little selectable text was extracted per page; parts of this PDF may be scanned.');
    }
    if (truncated) {
      warnings.push('Extracted PDF text reached the ' + workerData.maxCharacters.toLocaleString() + '-character limit and was truncated.');
    }
    if (hyphenFixes > 0) {
      warnings.push('Normalized ' + hyphenFixes + ' PDF line-break hyphenation artifact' + (hyphenFixes === 1 ? '' : 's') + '.');
    }
    if (controlRemoved > 0) {
      warnings.push('Removed ' + controlRemoved + ' stray control character' + (controlRemoved === 1 ? '' : 's') + ' from PDF text.');
    }
    process.send({ ok: true, pageCount: info.total, pages, truncated, warnings });
  } catch (err) {
    const reason = err && typeof err.message === 'string' && SAFE_ERRORS.has(err.message) ? err.message : undefined;
    process.send({ ok: false, reason });
  } finally {
    if (parser) await parser.destroy().catch(() => {});
  }
});`;

/** CPU work runs outside the HTTP event loop, with memory, concurrency and wall-time limits. */
export async function extractPdf(
  bytes: Uint8Array,
  options: {
    signal?: AbortSignal;
    timeoutMs?: number;
    maxCharacters?: number;
    truncate?: boolean;
  } = {},
): Promise<PdfExtractionResult> {
  if (
    !(bytes instanceof Uint8Array) ||
    bytes.length < 5 ||
    bytes.length > 10 * 1024 * 1024 ||
    Buffer.from(bytes.subarray(0, 5)).toString() !== "%PDF-"
  )
    throw new InputValidationError("Choose a valid PDF up to 10 MB.");
  if (options.signal?.aborted)
    throw new ExtractionError("PDF extraction was cancelled.", 408);
  const configured = Number(process.env.PDF_MAX_CONCURRENT || "1");
  const capacity =
    Number.isInteger(configured) && configured >= 1 && configured <= 2
      ? configured
      : 1;
  if (active >= capacity)
    throw new ExtractionError(
      "Document processing is busy. Retry shortly.",
      503,
    );
  active++;
  try {
    const moduleApi = await import(/* webpackIgnore: true */ "node:module");
    const module = moduleApi
      .createRequire(process.cwd() + "/package.json")
      .resolve("pdf-parse");
    // A process boundary also contains native PDF/canvas crashes; threads cannot.
    const worker = spawn(
      process.execPath,
      ["--max-old-space-size=128", "--input-type=commonjs", "-e", source],
      {
        windowsHide: true,
        stdio: ["ignore", "ignore", "ignore", "ipc"],
        serialization: "advanced",
        env: {
          NODE_ENV: "production",
          PATH: process.env.PATH,
          SystemRoot: process.env.SystemRoot,
          TEMP: process.env.TEMP,
          TMP: process.env.TMP,
          LANG: process.env.LANG,
        },
      },
    );
    try {
      return await new Promise((resolve, reject) => {
        let settled = false;
        const finish = (error: Error | null, value?: PdfExtractionResult) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          options.signal?.removeEventListener("abort", abort);
          error ? reject(error) : resolve(value!);
        };
        const abort = () =>
          finish(new ExtractionError("PDF extraction was cancelled.", 408));
        const timer = setTimeout(
          () =>
            finish(
              new ExtractionError(
                "Extraction took too long. Split the PDF into chapters.",
                422,
              ),
            ),
          Math.min(90000, Math.max(1, options.timeoutMs || 45000)),
        );
        options.signal?.addEventListener("abort", abort, { once: true });
        worker.once("message", (result: any) =>
          finish(
            result?.ok === true &&
              Number.isInteger(result.pageCount) &&
              Array.isArray(result.pages)
              ? null
              : new ExtractionError(
                  typeof result?.reason === "string" && result.reason
                    ? result.reason
                    : "This PDF could not be read safely. Try a smaller, text-based PDF.",
                ),
            result?.ok === true
              ? {
                  pageCount: result.pageCount,
                  pages: result.pages,
                  truncated: Boolean(result.truncated),
                  warnings: Array.isArray(result.warnings)
                    ? result.warnings.filter(
                        (w: unknown): w is string => typeof w === "string",
                      )
                    : [],
                }
              : undefined,
          ),
        );
        worker.once("error", () =>
          finish(
            new ExtractionError(
              "This PDF exceeded the processing limit. Try a smaller file.",
            ),
          ),
        );
        worker.once("exit", () =>
          finish(
            new ExtractionError("PDF processing stopped. Try a smaller file."),
          ),
        );
        worker.send(
          {
            module,
            bytes,
            maxCharacters: Math.min(
              3000000,
              Math.max(1000, options.maxCharacters || 3000000),
            ),
            truncate: options.truncate === true,
          },
          (error) => {
            if (error)
              finish(new ExtractionError("PDF processing could not start."));
          },
        );
      });
    } finally {
      worker.kill("SIGKILL");
    }
  } finally {
    active--;
  }
}
