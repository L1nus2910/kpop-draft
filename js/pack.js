// パック開封：条件（事務所・世代）と枚数を選んで、ランダムなメンバーのパックを開ける。
// 人気の星や点数は出さない（ランク付けをしない遊び）。
import { tr } from "./i18n.js";
import { idols, agencyFilterName, shortAgencyName } from "./data.js";
import { esc, icon, monogram, memberName, valueLabel, groupHue, reducedMotion } from "./ui.js";

export const PACK_MAX = 10;
const jaCompare = new Intl.Collator("ja").compare;
const P = { size: 5, agency: "", generation: "", cards: [], flipped: new Set(), opening: false };
let view = null;

let optionsCache = null;
function options() {
  if (optionsCache) return optionsCache;
  const count = key => {
    const map = new Map();
    idols.forEach(idol => { const v = key(idol); if (v && v !== "未確認") map.set(v, (map.get(v) || 0) + 1); });
    return [...map.entries()];
  };
  optionsCache = {
    agencies: count(i => agencyFilterName(i.agency)).sort((a, b) => b[1] - a[1] || jaCompare(a[0], b[0])),
    generations: count(i => i.generation).sort((a, b) => jaCompare(a[0], b[0]))
  };
  return optionsCache;
}

/** 条件に合う人（同じ人が複数グループにいる場合は1人として数える） */
function pool() {
  const byPerson = new Map();
  idols.forEach(idol => {
    if (P.agency && agencyFilterName(idol.agency) !== P.agency) return;
    if (P.generation && idol.generation !== P.generation) return;
    const list = byPerson.get(idol.personKey) || [];
    list.push(idol);
    byPerson.set(idol.personKey, list);
  });
  return [...byPerson.values()];
}

function draw() {
  const people = pool();
  const size = Math.min(P.size, people.length);
  // 部分的なシャッフル（必要な枚数だけ）
  for (let i = 0; i < size; i += 1) {
    const j = i + Math.floor(Math.random() * (people.length - i));
    [people[i], people[j]] = [people[j], people[i]];
  }
  return people.slice(0, size).map(list => list[Math.floor(Math.random() * list.length)]);
}

const label = () => [P.agency ? shortAgencyName(P.agency) || P.agency : tr("すべての事務所"), P.generation ? valueLabel(P.generation) : tr("すべての世代")].join("・");

function packArt(size) {
  return `<div class="pack-art" aria-hidden="true">
    <span class="pack-art-top"></span>
    <span class="pack-art-body">
      <small>KDraft</small>
      <strong>MEMBER PACK</strong>
      <b>${size}</b><em>${tr("枚入り")}</em>
    </span>
  </div>`;
}

function cardFace(idol, index) {
  const flipped = P.flipped.has(index);
  return `<button type="button" class="pcard ${flipped ? "is-flipped" : ""}" data-pack="flip" data-index="${index}" style="--h:${groupHue(idol.group)};--i:${index}" aria-label="${flipped ? esc(`${memberName(idol)}（${idol.group}）`) : tr("{n}枚目をめくる", { n: index + 1 })}">
    <span class="pcard-inner">
      <span class="pcard-back" aria-hidden="true"><span>KDraft</span></span>
      <span class="pcard-front">
        <span class="pcard-group">${esc(idol.group)}</span>
        ${monogram(idol, "pcard-mono")}
        <strong class="pcard-name">${esc(memberName(idol))}</strong>
        <span class="pcard-meta">${esc([shortAgencyName(agencyFilterName(idol.agency)), valueLabel(idol.generation)].filter(Boolean).join("・"))}</span>
        <span class="pcard-foot"><span>KDraft</span><span>${esc(idol.nationality && idol.nationality !== "未公表" ? valueLabel(idol.nationality) : "")}</span></span>
      </span>
    </span>
  </button>`;
}

function render() {
  if (!view) return;
  const opts = options();
  const available = pool().length;
  const max = Math.max(1, Math.min(PACK_MAX, available));
  if (P.size > max) P.size = max;
  const opened = P.cards.length > 0;
  const allOpen = opened && P.flipped.size === P.cards.length;
  view.innerHTML = `
    <a class="back-link" href="#/">${tr("ホームへ戻る")}</a>
    <section class="pack-hero">
      <p class="eyebrow">MEMBER PACK</p>
      <h1>${tr("パック開封")}</h1>
      <p>${tr("枚数と条件を選んでパックを開けると、ランダムなメンバーでチームができます。")}</p>
    </section>
    ${opened ? `
      <section class="pack-result" aria-live="polite">
        <div class="pack-result-head">
          <div><span class="eyebrow">${esc(label())}</span><h2>${allOpen ? tr("チーム完成") : tr("カードをタップしてめくろう")}</h2></div>
          ${allOpen ? "" : `<button type="button" class="btn btn-secondary btn-sm" data-pack="flip-all">${tr("全部めくる")}</button>`}
        </div>
        <div class="pack-grid ${P.cards.length === 1 ? "is-single" : ""} ${P.opening ? "is-dealing" : ""}">${P.cards.map(cardFace).join("")}</div>
        <div class="pack-actions">
          <button type="button" class="btn btn-primary" data-pack="open">${icon("refresh")}${tr("同じ条件でもう1パック")}</button>
          <button type="button" class="btn btn-secondary" data-pack="reset">${tr("条件を変える")}</button>
        </div>
      </section>` : `
      <section class="pack-setup">
        ${packArt(P.size)}
        <div class="pack-form panel">
          <div class="field"><span class="field-label">${tr("枚数")}<small>${tr("1〜{n}枚", { n: max })}</small></span>
            <div class="pack-size" role="group" aria-label="${tr("枚数")}">
              <button type="button" data-pack="size" data-step="-1" aria-label="${tr("減らす")}" ${P.size <= 1 ? "disabled" : ""}>−</button>
              <output aria-live="polite">${P.size}<small>${tr("枚")}</small></output>
              <button type="button" data-pack="size" data-step="1" aria-label="${tr("増やす")}" ${P.size >= max ? "disabled" : ""}>＋</button>
            </div>
          </div>
          <label class="field"><span class="field-label">${tr("事務所")}</span>
            <select class="select" data-pack="agency">
              <option value="">${tr("すべての事務所（ランダム）")}</option>
              ${opts.agencies.map(([v, n]) => `<option value="${esc(v)}" ${P.agency === v ? "selected" : ""}>${esc(shortAgencyName(v) || v)}（${n}）</option>`).join("")}
            </select></label>
          <label class="field"><span class="field-label">${tr("世代")}</span>
            <select class="select" data-pack="generation">
              <option value="">${tr("すべての世代")}</option>
              ${opts.generations.map(([v, n]) => `<option value="${esc(v)}" ${P.generation === v ? "selected" : ""}>${esc(valueLabel(v))}（${n}）</option>`).join("")}
            </select></label>
          <p class="field-hint">${tr("この条件で出るのは {n}人です。同じ人は1パックに1回だけ出ます。", { n: available })}</p>
          <button type="button" class="btn btn-primary btn-lg btn-block-wide" data-pack="open" ${available ? "" : "disabled"}>${tr("パックを開ける")}</button>
        </div>
      </section>`}`;
}

function open() {
  const art = view.querySelector(".pack-art");
  if (art && !reducedMotion()) {
    if (art.classList.contains("is-tearing")) return;
    art.classList.add("is-tearing");
    setTimeout(reveal, 420);
  } else reveal();
}

function reveal() {
  P.cards = draw();
  P.flipped = new Set();
  P.opening = !reducedMotion();
  render();
  view.querySelector(".pack-result")?.scrollIntoView({ block: "start", behavior: reducedMotion() ? "auto" : "smooth" });
  if (P.opening) setTimeout(() => { P.opening = false; view.querySelector(".pack-grid")?.classList.remove("is-dealing"); }, 700 + P.cards.length * 60);
}

function flip(index) {
  if (P.flipped.has(index)) return;
  P.flipped.add(index);
  const card = view.querySelector(`.pcard[data-index="${index}"]`);
  if (!card) return;
  card.classList.add("is-flipped");
  const idol = P.cards[index];
  card.setAttribute("aria-label", `${memberName(idol)}（${idol.group}）`);
  if (P.flipped.size === P.cards.length) setTimeout(render, reducedMotion() ? 0 : 650);
}

function onClick(event) {
  const target = event.target.closest("[data-pack]");
  if (!target || !view.contains(target)) return;
  const action = target.dataset.pack;
  if (action === "size") { P.size += Number(target.dataset.step); render(); }
  else if (action === "open") open();
  else if (action === "flip") flip(Number(target.dataset.index));
  else if (action === "flip-all") {
    P.cards.forEach((_, i) => setTimeout(() => flip(i), reducedMotion() ? 0 : i * 90));
  } else if (action === "reset") { P.cards = []; P.flipped = new Set(); render(); window.scrollTo({ top: 0 }); }
}

function onChange(event) {
  const target = event.target.closest("[data-pack]");
  if (!target) return;
  if (target.dataset.pack === "agency") P.agency = target.value;
  if (target.dataset.pack === "generation") P.generation = target.value;
  render();
}

export function renderPack(el) {
  view = el;
  if (!el.dataset.bound) {
    el.dataset.bound = "1";
    el.addEventListener("click", onClick);
    el.addEventListener("change", onChange);
  }
  render();
}
