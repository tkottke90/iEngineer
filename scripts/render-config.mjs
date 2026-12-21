#!/usr/bin/env node
/**
 * Builds a config file from a template and the environment, e.g. the e2e server's config.yaml in CI
 * (apps/frontend/e2e/AGENTS.md).
 *
 *   node scripts/render-config.mjs <template> <output>
 *
 * `${NAME}` takes NAME from the environment and `${NAME:-default}` falls back when NAME is unset or empty. A run with any
 * required name unset fails and lists them all: the server's own interpolation would quietly use an empty string.
 *
 * A placeholder is a whole YAML value (`key: ${NAME}` or `- ${NAME}`) and is written as a quoted string, so a secret
 * with `:`, `#` or quotes stays one value. Numbers and booleans are written literally in the template. Comment lines
 * are left as they are. The output holds secrets, so only its owner can read it.
 */
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const PLACEHOLDER = /\$\{([A-Z][A-Z0-9_]*)(?::-([^}]*))?\}/g;
const WHOLE_VALUE = /^(\s*(?:[^#\s][^#]*?:\s+|-\s+))(\$\{[^}]+\})\s*(#.*)?$/;

/** The rendered text, or throws naming every unset variable and every placeholder that is not a whole value. */
export function renderConfig(template, env = process.env) {
  const missing = new Set();
  const misplaced = [];

  const lines = template.split('\n').map((line, i) => {
    if (/^\s*#/.test(line) || !line.includes('${')) return line;
    const whole = WHOLE_VALUE.exec(line);
    if (!whole) {
      misplaced.push(i + 1);
      return line;
    }
    const [, head, placeholder, comment] = whole;
    const value = placeholder.replace(PLACEHOLDER, (_m, name, fallback) => {
      const set = env[name];
      if (set) return set;
      if (fallback !== undefined) return fallback;
      missing.add(name);
      return '';
    });
    return `${head}${JSON.stringify(value)}${comment ? ` ${comment}` : ''}`;
  });

  const problems = [];
  if (missing.size) problems.push(`unset: ${[...missing].join(', ')}`);
  if (misplaced.length) {
    problems.push(`a placeholder must be a whole value (line ${misplaced.join(', ')})`);
  }
  if (problems.length) throw new Error(`Cannot render the config: ${problems.join('; ')}`);
  return lines.join('\n');
}

export function renderConfigFile(templatePath, outputPath, env = process.env) {
  const text = renderConfig(readFileSync(templatePath, 'utf8'), env);
  mkdirSync(path.dirname(outputPath), { recursive: true });
  writeFileSync(outputPath, text, { mode: 0o600 });
  // writeFileSync's mode applies only when it creates the file.
  chmodSync(outputPath, 0o600);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const [templatePath, outputPath] = process.argv.slice(2);
  if (!templatePath || !outputPath) {
    console.error('Usage: node scripts/render-config.mjs <template> <output>');
    process.exit(2);
  }
  try {
    renderConfigFile(templatePath, outputPath);
    console.log(`Wrote ${outputPath}`);
  } catch (err) {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  }
}
