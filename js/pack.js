// パック開封：種類（事務所・世代）と枚数を選んで、ランダムなメンバーのパックを開ける。
// 引いた人は図鑑（この端末のブラウザ）に集まる。人気の星や点数・レア度は出さない。
import { tr } from "./i18n.js";
import { idols, agencyFilterName, shortAgencyName } from "./data.js";
import { esc, icon, memberName, valueLabel, groupHue, reducedMotion } from "./ui.js";

export const PACK_MAX = 10;
const SITE = "https://kdraft.pages.dev/";
const ZUKAN_KEY = "kdraftZukan";
const jaCompare = new Intl.Collator("ja").compare;
const P = { subAgency: "", voted: new Map(), voteLeft: null, voteError: "", size: 1, agency: "", generation: "", cards: [], fresh: new Set(), flipped: new Set(), dealing: false, screen: "pack", resetArmed: false };
let view = null;

// ------------------------------------------------------------ 図鑑（この端末に保存）
let zukan = null;
function loadZukan() {
  if (zukan) return zukan;
  try { zukan = JSON.parse(localStorage.getItem(ZUKAN_KEY) || "{}") || {}; } catch { zukan = {}; }
  return zukan;
}
function saveZukan() { try { localStorage.setItem(ZUKAN_KEY, JSON.stringify(zukan)); } catch { /* 保存できない環境でも遊べる */ } }

// ------------------------------------------------------------ 候補（同じ人は1人として数える）
let peopleCache = null;
function people() {
  if (peopleCache) return peopleCache;
  const map = new Map();
  idols.forEach(idol => { const list = map.get(idol.personKey) || []; list.push(idol); map.set(idol.personKey, list); });
  peopleCache = [...map.entries()].map(([key, list]) => ({ key, list }));
  return peopleCache;
}
// 事務所のボタン：この5つ＋「その他」（5つ以外をまとめたもの）
const MAIN_AGENCIES = ["JYP Entertainment", "SM Entertainment", "YG Entertainment", "HYBE", "STARSHIP Entertainment"];
const OTHER = "__other";
const agencyMatch = idol => {
  if (!P.agency) return true;
  const name = agencyFilterName(idol.agency);
  if (P.agency === OTHER) return P.subAgency ? name === P.subAgency : !MAIN_AGENCIES.includes(name);
  return name === P.agency;
};
const matches = idol => agencyMatch(idol) && (!P.generation || idol.generation === P.generation);
function pool() {
  return people().map(p => ({ key: p.key, list: p.list.filter(matches) })).filter(p => p.list.length);
}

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
    // 「その他」に入る事務所（人数の多い順）。同じ人は1人として数える
    others: (() => {
      const map = new Map();
      idols.forEach(idol => {
        const v = agencyFilterName(idol.agency);
        if (!v || v === "未確認" || MAIN_AGENCIES.includes(v)) return;
        if (!map.has(v)) map.set(v, new Set());
        map.get(v).add(idol.personKey);
      });
      return [...map.entries()].map(([v, set]) => [v, set.size]).sort((a, b) => b[1] - a[1] || jaCompare(a[0], b[0]));
    })(),
    generations: count(i => i.generation).sort((a, b) => jaCompare(a[0], b[0]))
  };
  return optionsCache;
}

const pick = list => list[Math.floor(Math.random() * list.length)];
function draw() {
  const list = pool();
  const size = Math.min(P.size, list.length);
  for (let i = 0; i < size; i += 1) {
    const j = i + Math.floor(Math.random() * (list.length - i));
    [list[i], list[j]] = [list[j], list[i]];
  }
  return list.slice(0, size).map(p => pick(p.list));
}

const packName = () => {
  const parts = [P.agency === OTHER ? (P.subAgency ? (shortAgencyName(P.subAgency) || P.subAgency) : tr("その他")) : P.agency ? (shortAgencyName(P.agency) || P.agency) : "", P.generation ? valueLabel(P.generation) : ""].filter(Boolean);
  return parts.length ? parts.join(" × ") : tr("全員");
};

// ------------------------------------------------------------ 表示部品
const chip = (kind, value, text, on) => `<button type="button" class="pack-chip" data-pack="${kind}" data-value="${esc(value)}" aria-pressed="${on}">${esc(text)}</button>`;

function wall() {
  // 背景を流れるカード（1度だけ作る・人気とは無関係のランダム）
  const sample = Array.from({ length: 12 }, () => pick(people()).list[0]);
  const row = sample.map(idol => `<span class="pw-card"><b>${esc(memberName(idol))}</b><i>${esc(idol.group)}</i></span>`).join("");
  return `<div class="pack-wall" aria-hidden="true"><div class="pw-row">${row}${row}</div><div class="pw-row is-reverse">${row}${row}</div></div>`;
}
let wallHtml = "";

function cardHTML(idol, index) {
  const flipped = P.flipped.has(index);
  const total = idols.length;
  const isNew = P.fresh.has(index);
  const meta = [shortAgencyName(agencyFilterName(idol.agency)), valueLabel(idol.generation), idol.nationality && idol.nationality !== "未公表" ? valueLabel(idol.nationality) : ""].filter(Boolean);
  const head = `<span class="pcard-head"><span>${esc(idol.group)}</span>${isNew ? `<em class="pcard-new">NEW</em>` : ""}</span>`;
  const rest = `<span class="pcard-info"><small>${esc(meta.join("・"))}</small></span><span class="pcard-foot"><span>KDraft</span><span>No.${esc(idol.id)} / ${total}</span></span>`;
  return `<div class="pcard-slot ${flipped ? "is-open" : ""}" style="--i:${index}"><button type="button" class="pcard ${flipped ? "is-flipped" : ""}" data-pack="flip" data-index="${index}" style="--h:${groupHue(idol.group)};--i:${index}" aria-label="${flipped ? esc(`${memberName(idol)}（${idol.group}）`) : tr("{n}枚目をめくる", { n: index + 1 })}">
    <span class="pcard-inner">
      <span class="pcard-back" aria-hidden="true"><span>KDraft</span></span>
      <span class="pcard-front">
        ${head}
        <span class="pcard-art"><strong>${esc(memberName(idol))}</strong></span>
        ${rest}
      </span>
    </span>
  </button><span class="pcard-layer">
    <span class="pcard-ghost" aria-hidden="true">${head}</span>
    <span class="pcard-layer-art"><button type="button" class="pcard-vote ${P.voted.has(index) ? "is-on" : ""}" data-pack="vote" data-index="${index}" aria-label="${esc(tr("{name}に1票", { name: memberName(idol) }))}" ${P.voteLeft === 0 ? "disabled" : ""} ${flipped ? "" : "tabindex=\"-1\""}>${voteLabel(index)}</button></span>
    <span class="pcard-ghost" aria-hidden="true">${rest}</span>
  </span></div>`;
}

function progress() {
  const z = loadZukan();
  const total = people().length;
  const got = people().filter(p => z[p.key]).length;
  return { got, total };
}

function shareUrl() {
  const names = P.cards.map(idol => `${memberName(idol)}（${idol.group}）`).join("・");
  const text = `${tr("KDraftのパックを開けたら…")}\n${names}\n#KDraft`;
  return `https://x.com/intent/post?text=${encodeURIComponent(text)}&url=${encodeURIComponent(`${SITE}#/pack`)}`;
}

// ------------------------------------------------------------ 画面
function renderPackScreen() {
  const opts = options();
  const available = pool().length;
  const max = Math.max(1, Math.min(PACK_MAX, available));
  if (P.size > max) P.size = max;
  const { got, total } = progress();
  wallHtml ||= wall();
  return `
    <div class="pack-top">
      <a class="back-link" href="#/">${tr("ホームへ戻る")}</a>
      <button type="button" class="pack-zukan-btn" data-pack="zukan">${icon("pack")}${tr("図鑑")}<b>${got}</b>/ ${total}</button>
    </div>
    <p class="eyebrow pack-eyebrow">MEMBER PACK</p>
    <h1 class="pack-title">${tr("アイドルガチャ")}</h1>
    <p class="pack-lead">${tr("パックを開けると、ランダムなメンバーがカードで出てきます。何回でも無料。")}</p>

    <div class="pack-chips" role="group" aria-label="${tr("事務所")}">
      ${chip("agency", "", tr("全員"), !P.agency)}
      ${MAIN_AGENCIES.map(v => chip("agency", v, shortAgencyName(v) || v, P.agency === v)).join("")}
      ${chip("agency", OTHER, tr("その他"), P.agency === OTHER)}
    </div>
    ${P.agency === OTHER ? `<label class="pack-sub-agency"><span>${tr("その他の事務所")}</span>
      <select class="select" data-pack="sub-agency">
        <option value="">${tr("その他すべて（{n}社）", { n: opts.others.length })}</option>
        ${opts.others.map(([v, n]) => `<option value="${esc(v)}" ${P.subAgency === v ? "selected" : ""}>${esc(shortAgencyName(v) || v)}（${tr("{n}人", { n })}）</option>`).join("")}
      </select></label>` : ""}
    <div class="pack-chips is-sub" role="group" aria-label="${tr("世代")}">
      ${chip("generation", "", tr("すべての世代"), !P.generation)}
      ${opts.generations.map(([v]) => chip("generation", v, valueLabel(v), P.generation === v)).join("")}
    </div>

    <div class="pack-size-row"><span>${tr("枚数")}</span>
      <div class="pack-size" role="group" aria-label="${tr("枚数")}">
      <button type="button" data-pack="size" data-step="-1" aria-label="${tr("減らす")}" ${P.size <= 1 ? "disabled" : ""}>−</button>
      <output aria-live="polite">${P.size}<small>${tr("枚")}</small></output>
      <button type="button" data-pack="size" data-step="1" aria-label="${tr("増やす")}" ${P.size >= max ? "disabled" : ""}>＋</button>
    </div>
    </div>

    <div class="pack-stage">
      ${wallHtml}
      <div class="pack-foil" aria-hidden="true">
        <span class="pack-foil-top"></span>
        <span class="pack-foil-logo">${icon("pack")}</span>
        <strong>KDraft</strong>
        <small>${esc(packName())} PACK</small>
        <b>${P.size}<em>${tr("枚入り")}</em></b>
      </div>
    </div>
    <p class="pack-count">${tr("{name}パック", { name: esc(packName()) })}<span>・${tr("出る人 {n}人", { n: available })}</span></p>

    <p class="pack-note">${tr("同じ人は1パックに1回だけ出ます。")}</p>

    <div class="pack-bar">
      <button type="button" class="btn btn-primary btn-lg" data-pack="open" ${available ? "" : "disabled"}>${tr("{n}枚パックを開ける", { n: P.size })}</button>
    </div>`;
}

const loadPoll = () => import("./poll.js");

function voteLabel(i) {
  const done = P.voted.get(i) || 0;
  return `${icon("heart")}<span>${done ? tr("{n}票", { n: done }) : tr("1票")}</span>`;
}
function voteStatusText() {
  const left = P.voteLeft;
  return left === null ? tr("推しに♡で1票（今日は3票まで）") : left > 0 ? tr("推しに♡で1票・今日の残り {n}票", { n: left }) : tr("今日の票は使い切りました");
}
function voteStatus() {
  return `<p class="gv-status"><span id="gvLeft">${esc(voteStatusText())}</span><button type="button" class="gv-more" data-pack="vote-see">${tr("ランキング")}<span aria-hidden="true">›</span></button></p>
    <p class="gv-error" id="gvError" ${P.voteError ? "" : "hidden"}>${esc(P.voteError)}</p>`;
}
/** 票を入れた後は画面を作り直さずに、ボタンと残り票数だけ書き換える（カードのアニメが再生し直さないように） */
function updateVoteUI() {
  if (!view) return;
  view.querySelectorAll(".pcard-vote").forEach(button => {
    const i = Number(button.dataset.index);
    button.innerHTML = voteLabel(i);
    button.classList.toggle("is-on", P.voted.has(i));
    button.disabled = P.voteLeft === 0;
    button.setAttribute("aria-label", tr("{name}に1票", { name: memberName(P.cards[i]) }));
  });
  const left = view.querySelector("#gvLeft");
  if (left) left.textContent = voteStatusText();
  const err = view.querySelector("#gvError");
  if (err) { err.textContent = P.voteError; err.hidden = !P.voteError; }
}

// 列の数：端に1枚だけ余らないように枚数から決める
const gridCols = n => (n <= 5 ? n : Math.ceil(n / 2));            // パソコン・iPad 横（5枚→5列、8枚→4×2、10枚→5×2）
const gridColsTablet = n => (n <= 4 || n % 4 === 0 || n === 7 ? Math.min(n, 4) : 3); // iPad 縦（5枚→3＋2、6枚→3×2）

function renderResult() {
  const allOpen = P.flipped.size === P.cards.length;
  return `
    <div class="pack-result" aria-live="polite">
      <div class="pack-result-head">
        <div><span class="eyebrow">${esc(packName())} PACK</span><h2>${allOpen ? (P.cards.length > 1 ? tr("チーム完成") : tr("このメンバーが出ました")) : tr("カードをタップしてめくろう")}</h2></div>
      </div>
      ${voteStatus()}
      <div class="pack-grid ${P.cards.length === 1 ? "is-single" : ""} ${P.dealing ? "is-dealing" : ""}" style="--cols:${gridCols(P.cards.length)};--cols-t:${gridColsTablet(P.cards.length)}">${P.cards.map(cardHTML).join("")}</div>
      <div class="pack-bar">
        ${allOpen
          ? `<button type="button" class="btn btn-primary btn-lg" data-pack="open">${tr("もう1回")}</button>`
          : `<button type="button" class="btn btn-primary btn-lg" data-pack="flip-all">${P.cards.length > 1 ? tr("全部めくる") : tr("めくる")}</button>`}
        ${allOpen ? `<a class="btn btn-secondary btn-lg pack-share" href="${esc(shareUrl())}" target="_blank" rel="noopener">${tr("Xでシェア")}</a>` : ""}
      </div>
      <p class="pack-back"><button type="button" class="btn btn-ghost btn-sm" data-pack="back">${tr("パックの種類を変える")}</button></p>
    </div>`;
}

function renderZukan() {
  const z = loadZukan();
  const { got, total } = progress();
  const byGroup = new Map();
  people().forEach(p => {
    const idol = p.list[0];
    const list = byGroup.get(idol.group) || [];
    list.push({ idol, got: Boolean(z[p.key]) });
    byGroup.set(idol.group, list);
  });
  const rows = [...byGroup.entries()].map(([group, list]) => {
    const have = list.filter(x => x.got).length;
    return `<li class="zk-group ${have === list.length ? "is-complete" : ""}" style="--h:${groupHue(group)}">
      <div class="zk-head"><strong>${esc(group)}</strong><span>${have} / ${list.length}</span></div>
      <div class="zk-members">${list.map(x => x.got ? `<span class="zk-m is-got">${esc(memberName(x.idol))}</span>` : `<span class="zk-m">？？？</span>`).join("")}</div>
    </li>`;
  }).join("");
  return `
    <div class="pack-top">
      <button type="button" class="back-link" data-pack="back">${tr("アイドルガチャへ戻る")}</button>
    </div>
    <h1 class="pack-title">${tr("図鑑")}</h1>
    <div class="zk-progress"><div><b>${got}</b> / ${total}${tr("人")}</div><span class="zk-bar"><i style="width:${total ? (got / total) * 100 : 0}%"></i></span></div>
    <p class="pack-note">${tr("引いたメンバーはこの端末のブラウザに記録されます。複数のグループにいる人は、最初のグループに並びます。")}</p>
    <ul class="zk-list">${rows}</ul>
    <p class="pack-back"><button type="button" class="btn btn-ghost btn-sm" data-pack="reset-zukan">${P.resetArmed ? tr("もう一度押すと図鑑を消します") : tr("図鑑をリセット")}</button></p>`;
}

function render() {
  if (!view) return;
  view.innerHTML = P.screen === "zukan" ? renderZukan() : P.cards.length ? renderResult() : renderPackScreen();
}

// ------------------------------------------------------------ 操作
function record(cards) {
  const z = loadZukan();
  P.fresh = new Set();
  cards.forEach((idol, i) => {
    if (!z[idol.personKey]) P.fresh.add(i);
    z[idol.personKey] = (z[idol.personKey] || 0) + 1;
  });
  saveZukan();
}

function show(cards) {
  P.cards = cards;
  P.voted = new Map();
  P.voteError = "";
  // 投票の準備（ログイン・残り票数）を裏で始めておく
  loadPoll().then(m => m.quickReady()).then(left => { P.voteLeft = left; updateVoteUI(); }).catch(() => {});
  record(cards);
  P.flipped = new Set();
  P.dealing = !reducedMotion();
  render();
  window.scrollTo({ top: 0, behavior: "auto" });
  if (P.dealing) setTimeout(() => { P.dealing = false; view.querySelector(".pack-grid")?.classList.remove("is-dealing"); }, 600 + cards.length * 60);
}

/** 開封の演出：パックがふるえる → 上が破れて光る → カードが飛び出す（タップで飛ばせる） */
function playOpening() {
  return new Promise(resolve => {
    const el = document.createElement("div");
    el.className = "pack-opening";
    el.setAttribute("aria-hidden", "true");
    el.innerHTML = `
      <span class="po-burst"></span>
      <span class="po-rays"></span>
      <div class="po-pack">
        <span class="po-top"></span>
        <span class="po-body"><span class="pack-foil-logo">${icon("pack")}</span><strong>KDraft</strong><small>${esc(packName())} PACK</small></span>
      </div>
      <div class="po-cards"><i></i><i></i><i></i></div>
      <p class="po-skip">${tr("タップでスキップ")}</p>`;
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      el.classList.add("is-leaving");
      setTimeout(() => el.remove(), 260);
      resolve();
    };
    el.addEventListener("click", finish);
    document.body.append(el);
    setTimeout(finish, 1900);
  });
}

let opening = false;
async function open() {
  if (opening) return;
  opening = true;
  const cards = draw();
  if (!reducedMotion()) await playOpening();
  opening = false;
  show(cards);
}

function flip(index) {
  if (P.flipped.has(index)) return;
  P.flipped.add(index);
  const card = view.querySelector(`.pcard[data-index="${index}"]`);
  if (!card) return;
  card.classList.add("is-flipped");
  card.parentElement?.classList.add("is-open");
  card.parentElement?.querySelector(".pcard-vote")?.removeAttribute("tabindex");
  const idol = P.cards[index];
  card.setAttribute("aria-label", `${memberName(idol)}（${idol.group}）`);
  if (P.flipped.size === P.cards.length) setTimeout(render, reducedMotion() ? 0 : 650);
}

function onClick(event) {
  const target = event.target.closest("[data-pack]");
  if (!target || !view.contains(target)) return;
  const action = target.dataset.pack;
  if (action !== "reset-zukan") P.resetArmed = false;
  if (action === "size") { P.size += Number(target.dataset.step); render(); }
  else if (action === "agency") { P.agency = target.dataset.value; P.subAgency = ""; render(); }
  else if (action === "generation") { P.generation = target.dataset.value; render(); }
  else if (action === "open") open();
  else if (action === "flip") flip(Number(target.dataset.index));
  else if (action === "vote") castVote(Number(target.dataset.index), target);
  else if (action === "vote-see") {
    // 票を入れたメンバーが1人なら、その人を探した状態で開く
    const voted = [...P.voted.keys()];
    if (voted.length === 1) loadPoll().then(m => m.openVoteFor(P.cards[voted[0]]));
    else location.hash = "#/vote";
  }
  else if (action === "flip-all") P.cards.forEach((_, i) => setTimeout(() => flip(i), reducedMotion() ? 0 : i * 90));
  else if (action === "back") { P.cards = []; P.screen = "pack"; render(); window.scrollTo({ top: 0 }); }
  else if (action === "zukan") { P.screen = "zukan"; render(); window.scrollTo({ top: 0 }); }
  else if (action === "reset-zukan") {
    if (!P.resetArmed) { P.resetArmed = true; render(); return; }
    zukan = {}; saveZukan(); P.resetArmed = false; render();
  }
}

async function castVote(index, button) {
  const idol = P.cards[index];
  if (!idol || button.disabled) return;
  button.disabled = true;
  button.classList.remove("is-pop"); void button.offsetWidth; button.classList.add("is-pop");
  try {
    const m = await loadPoll();
    const ok = await m.quickVote(idol);
    P.voteLeft = m.quickRemaining();
    if (ok) { P.voted.set(index, (P.voted.get(index) || 0) + 1); P.voteError = ""; }
    else P.voteError = tr("今日の票はもう使い切りました");
  } catch (error) {
    P.voteError = error?.message || tr("投票できませんでした。通信状態を確認してください。");
  }
  updateVoteUI();
}

function onChange(event) {
  const target = event.target.closest("[data-pack]");
  if (target?.dataset.pack === "sub-agency") { P.subAgency = target.value; render(); }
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
