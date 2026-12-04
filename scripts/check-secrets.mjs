#!/usr/bin/env node
// Lightweight secret scan over tracked files. Catches high-confidence credential
// patterns without running an external SAST service.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

const SKIP = new Set(["package-lock.json"]);
const PATTERNS = [
  { name: "private key", re: /-----BEGIN (?:RSA |EC |OPENSSH |DSA |PGP )?PRIVATE KEY-----/ },
  { name: "aws access key", re: /\bAKIA[0-9A-Z]{16}\b/ },
  { name: "github token", re: /\b(?:ghp_[A-Za-z0-9]{36}|github_pat_[A-Za-z0-9_]{40,})\b/ },
  { name: "slack token", re: /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/ },
  { name: "stripe live key", re: /\bsk_live_[A-Za-z0-9]{16,}\b/ },
  { name: "google api key", re: /\bAIza[0-9A-Za-z_-]{35}\b/ },
];

const files = execFileSync("git", ["ls-files", "-z"], { encoding: "utf8" })
  .split("\0")
  .filter((file) => file && !SKIP.has(file));

const findings = [];
for (const file of files) {
  let buffer;
  try {
    buffer = readFileSync(file);
  } catch {
    continue;
  }
  if (buffer.length > 1024 * 1024 || buffer.includes(0)) continue;
  const text = buffer.toString("utf8");
  for (const { name, re } of PATTERNS) {
    const match = re.exec(text);
    if (match) {
      const line = text.slice(0, match.index).split("\n").length;
      findings.push(`${file}:${line}: possible ${name}`);
    }
  }
}

if (findings.length > 0) {
  console.error("secret scan failed:");
  for (const finding of findings) console.error(`  ${finding}`);
  process.exit(1);
}
console.log(`secret scan passed (${files.length} tracked files)`);
