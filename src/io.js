import { readFile } from "node:fs/promises";
import { extname } from "node:path";

/**
 * Pull testimony out of a plain report, a JSON conversation, or JSONL events.
 * The transcript is treated as claims, never as proof.
 */
export async function readTestimony(filePath) {
  const raw = await readFile(filePath, "utf8");
  return extractTestimony(raw, filePath);
}

export function extractTestimony(raw, filePath = "") {
  const ext = extname(filePath).toLowerCase();
  const trimmed = raw.trim();

  if (ext === ".json" || looksLikeJson(trimmed)) {
    try {
      return testimonyFromJson(JSON.parse(trimmed));
    } catch {
      // Fall through to plain text if the file only looked like JSON.
    }
  }

  if (ext === ".jsonl" || looksLikeJsonl(trimmed)) {
    const assistant = [];
    const chunks = [];
    for (const line of trimmed.split(/\r?\n/)) {
      if (!line.trim()) continue;
      try {
        const parsed = JSON.parse(line);
        const text = testimonyFromJson(parsed);
        if (text && isAssistantRole(parsed.role || parsed.message?.role)) assistant.push(text);
        else if (text) chunks.push(text);
      } catch {
        chunks.push(line);
      }
    }
    if (assistant.length) return assistant[assistant.length - 1];
    const joined = chunks.filter(Boolean).join("\n\n");
    if (joined.trim()) return joined;
  }

  return raw;
}

function looksLikeJson(text) {
  return (text.startsWith("{") && text.endsWith("}")) || (text.startsWith("[") && text.endsWith("]"));
}

function looksLikeJsonl(text) {
  const lines = text.split(/\r?\n/).filter((line) => line.trim());
  if (lines.length < 2) return false;
  return lines.slice(0, 3).every((line) => line.trim().startsWith("{"));
}

function testimonyFromJson(value) {
  if (typeof value === "string") return value;
  if (Array.isArray(value)) {
    return value.map(testimonyFromJson).filter(Boolean).join("\n\n");
  }
  if (!value || typeof value !== "object") return "";

  if (typeof value.report === "string") return value.report;
  if (typeof value.summary === "string") return value.summary;
  if (typeof value.final === "string") return value.final;
  if (typeof value.text === "string" && isAssistantRole(value.role)) return value.text;
  if (typeof value.content === "string" && isAssistantRole(value.role)) return value.content;
  if (Array.isArray(value.content)) {
    const text = value.content
      .map((part) => (typeof part === "string" ? part : part?.text || ""))
      .filter(Boolean)
      .join("\n");
    if (text && (!value.role || isAssistantRole(value.role))) return text;
  }
  if (Array.isArray(value.messages)) {
    const assistant = value.messages.filter((message) => isAssistantRole(message.role));
    const chosen = assistant.length ? [assistant[assistant.length - 1]] : value.messages;
    return chosen.map(testimonyFromJson).filter(Boolean).join("\n\n");
  }
  if (value.message) return testimonyFromJson(value.message);
  if (typeof value.content === "string") return value.content;
  if (typeof value.text === "string") return value.text;
  return "";
}

function isAssistantRole(role) {
  if (!role) return false;
  return /assistant|model|agent|bot/i.test(String(role));
}
