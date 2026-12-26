// DESIGN.md のルールに沿っているかを調べる： node tools/check-design.mjs
import { readFileSync } from "node:fs";

const css = readFileSync(new URL("../css/app.css", import.meta.url), "utf8");

const BREAKPOINTS = new Set([0, 599, 600, 839, 840, 1199, 1200]);
const SPACING = /^(padding|margin|gap|row-gap|column-gap)(-[a-z]+)*$/;

function check(text, offset) {
  const problems = [];
  const lineOf = i => css.slice(0, offset + i).split("\n").length;
  const noComments = text.replace(/\/\*[\s\S]*?\*\//g, m => " ".repeat(m.length));
  // :root の中は値を決める場所なので対象外
  const body = noComments.replace(/:root\s*\{[^}]*\}/g, m => " ".repeat(m.length));
  for (const m of body.matchAll(/([a-z-]+)\s*:\s*([^;{}]+)/g)) {
    const [, prop, value] = m;
    if (/clamp\(|calc\(|max\(|min\(|env\(/.test(value)) continue; // 流動的な値は可（最小・最大はスケールの値で）
    const raw = /(?<![\w.-])(?!0px)\d+(\.\d+)?px/.test(value);
    if (!raw) continue;
    if (SPACING.test(prop) || prop === "font-size" || prop === "border-radius") {
      problems.push(`${lineOf(m.index)}行目  ${prop}: ${value.trim()}  → トークン（var(--sp-*) / var(--fs-*) / var(--r-*)）を使う`);
    }
  }
  for (const m of body.matchAll(/@media[^{]*\((?:max|min)-width:\s*(\d+)px\)/g)) {
    if (!BREAKPOINTS.has(Number(m[1]))) problems.push(`${lineOf(m.index)}行目  @media ${m[1]}px  → 599/839/1199px のどれかを使う`);
  }
  return problems;
}

const problems = check(css, 0);
if (problems.length) {
  console.log(`DESIGN.md のルールに合わない所：${problems.length}件`);
  problems.forEach(p => console.log("  " + p));
  process.exit(1);
}
console.log("DESIGN.md のルール：違反なし");
