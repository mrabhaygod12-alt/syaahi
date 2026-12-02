import { NextRequest, NextResponse } from "next/server";
import { apiHandler } from "@/lib/api-handler";
import { inkAccount } from "@/lib/ink/access";
import { extractPdf, ExtractionError } from "@/lib/documents/extract";
import { rateLimit } from "@/lib/ratelimit";
import { officeExtract } from "@/lib/intake/office";
import { wordCount } from "@/lib/ink/text";
import type {
  DocumentExtractionMeta,
  DocumentFileType,
  DocumentScriptProfile,
} from "@/lib/ink/types";

export const runtime = "nodejs";
export const maxDuration = 60;

function hasExcessiveControlBytes(bytes: Uint8Array): boolean {
  let controls = 0;
  const sampleLen = Math.min(bytes.length, 65536);
  for (let i = 0; i < sampleLen; i++) {
    const b = bytes[i];
    if (b === 0) return true;
    if (b < 0x20 && b !== 0x09 && b !== 0x0a && b !== 0x0d && b !== 0x0c) {
      controls++;
    }
  }
  return controls > 4 && controls / Math.max(1, sampleLen) > 0.01;
}

function isLikelyReadableText(text: string): boolean {
  if (!text || text.includes("\0")) return false;
  let valid = 0;
  const sample = text.slice(0, 4096);
  for (const ch of sample) {
    const cp = ch.codePointAt(0)!;
    if (
      cp === 0x09 ||
      cp === 0x0a ||
      cp === 0x0d ||
      (cp >= 0x20 && cp !== 0x7f && !(cp >= 0x80 && cp <= 0x9f))
    ) {
      valid++;
    }
  }
  return valid / Math.max(1, [...sample].length) >= 0.85;
}

function decodePlainText(bytes: Uint8Array): {
  text: string;
  encoding: string;
  warnings: string[];
} {
  const warnings: string[] = [];

  // 1. Explicit BOM checks first (UTF-8 BOM, UTF-16LE, UTF-16BE)
  if (
    bytes.length >= 3 &&
    bytes[0] === 0xef &&
    bytes[1] === 0xbb &&
    bytes[2] === 0xbf
  ) {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    if (text.includes("\0")) throw new Error("Binary input");
    return {
      text: text.replace(/\r\n?/g, "\n"),
      encoding: "utf-8-bom",
      warnings,
    };
  }

  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
    if (bytes.length % 2 !== 0) throw new Error("Invalid UTF-16LE byte length");
    const text = new TextDecoder("utf-16le", { fatal: true }).decode(bytes);
    if (!isLikelyReadableText(text)) throw new Error("Binary input");
    warnings.push("Converted UTF-16LE text file to UTF-8.");
    return {
      text: text.replace(/\r\n?/g, "\n"),
      encoding: "utf-16le",
      warnings,
    };
  }

  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    if (bytes.length % 2 !== 0) throw new Error("Invalid UTF-16BE byte length");
    const text = new TextDecoder("utf-16be", { fatal: true }).decode(bytes);
    if (!isLikelyReadableText(text)) throw new Error("Binary input");
    warnings.push("Converted UTF-16BE text file to UTF-8.");
    return {
      text: text.replace(/\r\n?/g, "\n"),
      encoding: "utf-16be",
      warnings,
    };
  }

  // 2. Heuristic BOM-less UTF-16LE / UTF-16BE detection when null bytes alternate cleanly
  if (bytes.length >= 4 && bytes.length % 2 === 0 && bytes.includes(0)) {
    const pairs = Math.min(bytes.length, 4096) / 2;
    let evenNulls = 0;
    let oddNulls = 0;
    for (let i = 0; i < pairs * 2; i += 2) {
      if (bytes[i] === 0) evenNulls++;
      if (bytes[i + 1] === 0) oddNulls++;
    }
    if (oddNulls / pairs >= 0.3 && evenNulls / pairs < 0.05) {
      const text = new TextDecoder("utf-16le", { fatal: true }).decode(bytes);
      if (isLikelyReadableText(text)) {
        warnings.push("Detected BOM-less UTF-16LE text and converted to UTF-8.");
        return {
          text: text.replace(/\r\n?/g, "\n"),
          encoding: "utf-16le",
          warnings,
        };
      }
    } else if (evenNulls / pairs >= 0.3 && oddNulls / pairs < 0.05) {
      const text = new TextDecoder("utf-16be", { fatal: true }).decode(bytes);
      if (isLikelyReadableText(text)) {
        warnings.push("Detected BOM-less UTF-16BE text and converted to UTF-8.");
        return {
          text: text.replace(/\r\n?/g, "\n"),
          encoding: "utf-16be",
          warnings,
        };
      }
    }
    throw new Error("Binary input");
  }

  if (hasExcessiveControlBytes(bytes)) {
    throw new Error("Binary input");
  }

  // 3. Strict UTF-8 (no BOM)
  try {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    if (text.includes("\0")) throw new Error("Binary input");
    return {
      text: text.replace(/\r\n?/g, "\n"),
      encoding: "utf-8",
      warnings,
    };
  } catch {
    // 4. Windows-1252 / Latin-1 fallback for legacy Western text exports
    let text = new TextDecoder("windows-1252", { fatal: false }).decode(bytes);
    let encoding = "windows-1252";
    if (text.includes("\ufffd")) {
      text = new TextDecoder("iso-8859-1", { fatal: false }).decode(bytes);
      encoding = "iso-8859-1";
    }
    if (text.includes("\0")) throw new Error("Binary input");
    warnings.push(
      `File was not valid UTF-8; decoded using ${encoding === "windows-1252" ? "Windows-1252" : "Latin-1"} fallback.`,
    );
    return {
      text: text.replace(/\r\n?/g, "\n"),
      encoding,
      warnings,
    };
  }
}

function detectScriptProfile(text: string): DocumentScriptProfile {
  let latin = 0;
  let devanagari = 0;
  let other = 0;
  let hasNonAscii = false;
  const limit = Math.min(text.length, 40000);
  for (let i = 0; i < limit; i++) {
    const ch = text[i];
    if (ch.charCodeAt(0) > 0x7f) hasNonAscii = true;
    if (!/\p{L}/u.test(ch)) continue;
    if (/\p{Script=Latin}/u.test(ch)) latin++;
    else if (/\p{Script=Devanagari}/u.test(ch)) devanagari++;
    else other++;
  }
  const total = latin + devanagari + other || 1;
  const round3 = (n: number) => Math.round(n * 1000) / 1000;
  const latinRatio = round3(latin / total);
  const devanagariRatio = round3(devanagari / total);
  const otherScriptRatio = round3(other / total);
  let primaryScript: DocumentScriptProfile["primaryScript"] = "latin";
  if (latin > 0 && devanagari > 0 && latinRatio >= 0.1 && devanagariRatio >= 0.1) {
    primaryScript = "mixed";
  } else if (devanagari > latin && devanagari >= other) {
    primaryScript = "devanagari";
  } else if (other > latin && other > devanagari) {
    primaryScript = "other";
  } else if (latin === 0 && devanagari === 0 && other === 0) {
    primaryScript = "other";
  }
  return {
    primaryScript,
    latinRatio,
    devanagariRatio,
    otherScriptRatio,
    hasNonAscii,
  };
}

function resolveFileType(fileName: string): DocumentFileType {
  const ext = fileName.split(".").pop()?.toLowerCase();
  if (
    ext === "pdf" ||
    ext === "docx" ||
    ext === "txt" ||
    ext === "md" ||
    ext === "tex"
  ) {
    return ext;
  }
  return "unknown";
}

export const POST = apiHandler(async (req: NextRequest) => {
  const access = await inkAccount(req);
  if (access.response) return access.response;
  const limited = await rateLimit(req, "ink-import", 6, 3600000);
  if (limited) return limited;
  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return NextResponse.json(
      { error: "Choose a document to upload." },
      { status: 400 },
    );
  }
  const file = form.get("file");
  if (!(file instanceof File) || !/\.(pdf|docx|txt|md|tex)$/i.test(file.name))
    return NextResponse.json(
      {
        error:
          "Choose a PDF or DOCX (10 MB), or TXT/MD/TEX text file (500 KB).",
      },
      { status: 400 },
    );
  if (file.size > 10 * 1024 * 1024)
    return NextResponse.json(
      { error: "Documents must be under 10 MB." },
      { status: 413 },
    );

  const safeName = file.name.slice(0, 160);
  const fileType = resolveFileType(file.name);
  const warnings: string[] = [];
  let pageCount: number | null = null;
  let encoding = "utf-8";

  try {
    let text = "";
    if (fileType === "pdf") {
      const parsed = await extractPdf(
        new Uint8Array(await file.arrayBuffer()),
        { signal: req.signal, timeoutMs: 40000, maxCharacters: 120000 },
      );
      text = parsed.pages
        .map((p) => p.text)
        .filter(Boolean)
        .join("\n\n");
      pageCount = parsed.pageCount;
      warnings.push(...parsed.warnings);
    } else if (fileType === "docx") {
      const bytes = Buffer.from(await file.arrayBuffer());
      if (bytes.length < 4 || bytes.readUInt32LE(0) !== 0x04034b50)
        throw new Error("Invalid DOCX");
      // Existing ZIP reader bounds entry counts, expanded bytes and extraction
      // time. It reads document text only; external relationships are never fetched.
      const extracted = await officeExtract(bytes, "docx", {
        maxText: 120000,
        rejectTruncation: true,
      });
      text = extracted.text;
      warnings.push(...extracted.warnings);
    } else {
      if (file.size > 500000)
        return NextResponse.json(
          { error: "Text files must be under 500 KB." },
          { status: 413 },
        );
      const decoded = decodePlainText(new Uint8Array(await file.arrayBuffer()));
      text = decoded.text;
      encoding = decoded.encoding;
      warnings.push(...decoded.warnings);
    }
    if (text.trim().length < 200 || text.length > 120000)
      return NextResponse.json(
        {
          error:
            "Use a searchable document containing 200–120,000 characters. Scanned PDFs need OCR before importing.",
        },
        { status: 422 },
      );

    const meta: DocumentExtractionMeta = {
      fileName: safeName,
      fileType,
      byteSize: file.size,
      pageCount,
      wordCount: wordCount(text),
      charCount: text.length,
      encoding,
      truncated: false,
      scriptProfile: detectScriptProfile(text),
      warnings,
    };

    return NextResponse.json({ text, name: safeName, meta });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          "Could not read the complete document. Use a searchable PDF, a valid DOCX, or a readable text file; split large chapters before importing.",
      },
      { status: error instanceof ExtractionError ? error.status : 422 },
    );
  }
});
