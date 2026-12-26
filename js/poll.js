// 人気投票（グループ・メンバー）。票は Firebase に保存するので、サイトを更新しても消えない。
//
// polls/voters/{uid}/{kind}   … { day, w, m, n, item }  その人の今日の投票数（n は 1〜5）
// polls/tally/{kind}/{period}/{item} … 票数
// polls/total/{kind}/{period}        … 総投票数
//   kind   … "g"（グループ）/ "m"（メンバー）
//   period … "d{日}"・"w{週}"・"m{月}"・"all"（日・週・月は日本時間で数える）
import { tr } from "./i18n.js";
import { groups, idols, normalizeSearchText, searchRank, shortAgencyName, fullAgencyName, groupAliases, looseSearchText, agencyFilterName } from "./data.js";
import { identity, onlineConfigured } from "./online.js";
import { $, esc, icon, toast, memberName, valueLabel } from "./ui.js";
const jaCompare = new Intl.Collator("ja").compare;

export const VOTES_PER_DAY = 3;
const DAY = 86400000;
const JST = 9 * 3600000;

// ---------------------------------------------------------------- 期間
function periodInfo(serverNow) {
  const day = Math.floor((serverNow + JST) / DAY);
  const week = Math.floor((day + 3) / 7); // 月曜はじまり
  const date = new Date(serverNow + JST);
  const month = date.getUTCFullYear() * 12 + date.getUTCMonth();
  return { day, week, month };
}
const PERIODS = [
  ["d", tr("今日")], ["w", tr("今週")], ["m", tr("今月")], ["all", tr("累計")]
];
function periodKey(type, info) {
  if (type === "d") return `d${info.day}`;
  if (type === "w") return `w${info.week}`;
  if (type === "m") return `m${info.month}`;
  return "all";
}
function periodLabel(type, info) {
  const fmt = dayNumber => {
    const d = new Date(dayNumber * DAY);
    return `${d.getUTCMonth() + 1}/${d.getUTCDate()}`;
  };
  if (type === "d") return fmt(info.day);
  if (type === "w") return `${fmt(info.week * 7 - 3)}〜${fmt(info.week * 7 + 3)}`;
  if (type === "m") return tr("{y}年{m}月", { y: Math.floor(info.month / 12), m: (info.month % 12) + 1 });
  return tr("これまでの合計");
}

// ---------------------------------------------------------------- 投票先
// Firebase のキーに使えない文字（. # $ / [ ]）を避けて符号化する
const encodeKey = text => encodeURIComponent(text).replace(/\./g, "%2E");
const groupItems = groups.map(group => {
  const members = idols.filter(idol => idol.group === group.name);
  const agency = shortAgencyName(fullAgencyName(group.name, members[0]?.agency));
  return {
    key: encodeKey(group.name),
    name: group.name,
    f: {
      generation: [group.generation].filter(Boolean),
      agency: [agencyFilterName(fullAgencyName(group.name, members[0]?.agency))].filter(v => v && v !== "未確認"),
      nationality: [...new Set(members.flatMap(m => String(m.nationality || "").split("・")))].filter(v => v && v !== "未公表")
    },
    sub: [agency, group.generation].filter(Boolean).join("・"),
    // 0：グループ名・別表記（カタカナ・ひらがな・ハングル）／1：事務所・メンバー名
    names: [group.name, ...String(groupAliases[group.name] || "").split(" ").filter(Boolean)].map(normalizeSearchText),
    loose: [group.name, ...String(groupAliases[group.name] || "").split(" ").filter(Boolean)].map(looseSearchText),
    others: [agency, fullAgencyName(group.name, members[0]?.agency), ...members.flatMap(m => [m.name, m.japaneseName, m.koreanName])].filter(Boolean).map(normalizeSearchText),
    order: -Math.max(0, ...members.map(m => m.popularitySortScore || 0)) // 票が同じ時は人気の目安順
  };
});
const memberItems = (() => {
  const byPerson = new Map();
  idols.forEach(idol => {
    const current = byPerson.get(idol.personKey);
    // 同じ人が複数グループにいる時は、活動中のグループを代表にする
    if (!current || (idol.activity === "活動中" && current.idol.activity !== "活動中")) byPerson.set(idol.personKey, { idol, groups: [...(current?.groups || []), idol.group] });
    else current.groups.push(idol.group);
  });
  return [...byPerson.values()].map(({ idol, groups: list }) => ({
    key: encodeKey(idol.personKey),
    f: {
      generation: [idol.generation].filter(Boolean),
      nationality: String(idol.nationality || "").split("・").filter(v => v && v !== "未公表"),
      agency: [agencyFilterName(fullAgencyName(idol.group, idol.agency))].filter(v => v && v !== "未確認"),
      group: [...new Set(list)]
    },
    id: idol.id,
    name: memberName(idol),
    sub: [...new Set(list)].join("・"),
    search: "",
    order: -(idol.popularitySortScore || 0)
  }));
})();
const ITEMS = { g: groupItems, m: memberItems };

// 絞り込みの項目（メンバーとグループで使える項目が違う）
const FILTER_DEFS = {
  m: [["generation", tr("世代")], ["nationality", tr("国籍")], ["agency", tr("事務所")], ["group", tr("グループ")]],
  g: [["generation", tr("世代")], ["agency", tr("事務所")]]
};
const emptyFilters = () => ({ generation: "", nationality: "", agency: "", group: "" });
const matchesFilters = (item, filters, ignore = "") =>
  Object.entries(filters).every(([key, value]) => key === ignore || !value || (item.f[key] || []).includes(value));

// ---------------------------------------------------------------- 状態
const P = {
  kind: "g",
  period: "d",
  query: "",
  filters: emptyFilters(),
  limit: 30,
  tally: {},      // item -> 票数（表示中の kind・期間）
  total: 0,
  voter: { g: null, m: null },
  uid: null,
  offset: 0,
  ready: false,
  error: "",
  sending: 0,
  offs: []
};
const serverNow = () => Date.now() + P.offset;

let viewEl = null;
export async function renderVote(view) {
  viewEl = view;
  draw();
  if (!onlineConfigured()) { P.error = tr("投票の設定が見つかりません。"); draw(); return; }
  try {
    await connect();
  } catch (error) {
    P.error = error?.message || tr("投票を読み込めませんでした。");
    draw();
  }
}

export function leaveVote() {
  P.offs.splice(0).forEach(off => { try { off(); } catch { /* ignore */ } });
  P.subscribed = "";
  viewEl = null;
}

async function connect() {
  P.uid = await identity();
  const db = window.firebase.database();
  if (!P.offsetWatched) {
    P.offsetWatched = true;
    db.ref(".info/serverTimeOffset").on("value", snap => { P.offset = Number(snap.val()) || 0; });
  }
  const voterSnap = await db.ref(`polls/voters/${P.uid}`).once("value");
  P.voter = { g: null, m: null, ...(voterSnap.val() || {}) };
  subscribe();
}

/** 表示中の kind・期間の票数を購読する */
function subscribe() {
  if (!window.firebase?.database || !P.uid) return;
  const info = periodInfo(serverNow());
  const key = `${P.kind}/${periodKey(P.period, info)}`;
  if (P.subscribed === key) return;
  P.offs.splice(0).forEach(off => { try { off(); } catch { /* ignore */ } });
  P.subscribed = key;
  P.ready = false;
  P.tally = {};
  P.total = 0;
  draw();
  const db = window.firebase.database();
  const tallyRef = db.ref(`polls/tally/${key}`);
  const totalRef = db.ref(`polls/total/${key}`);
  const onTally = snap => { if (P.subscribed !== key) return; P.tally = snap.val() || {}; P.ready = true; P.error = ""; drawList(); };
  const onTotal = snap => { if (P.subscribed !== key) return; P.total = Number(snap.val()) || 0; drawHead(); };
  const onErr = () => { P.error = tr("ランキングを読み込めませんでした。データベースのルールを確認してください。"); draw(); };
  tallyRef.on("value", onTally, onErr);
  totalRef.on("value", onTotal, onErr);
  P.offs.push(() => tallyRef.off("value", onTally), () => totalRef.off("value", onTotal));
}

function remaining(kind) {
  const v = P.voter[kind];
  const today = periodInfo(serverNow()).day;
  return v && Number(v.day) === today ? Math.max(0, VOTES_PER_DAY - (Number(v.n) || 0)) : VOTES_PER_DAY;
}

// ---------------------------------------------------------------- 投票
async function vote(kind, itemKey) {
  if (!P.uid || remaining(kind) <= 0) return;
  const db = window.firebase.database();
  const inc = window.firebase.database.ServerValue.increment(1);
  const info = periodInfo(serverNow());
  const prev = P.voter[kind];
  const n = prev && Number(prev.day) === info.day ? (Number(prev.n) || 0) + 1 : 1;
  const voter = { day: info.day, w: info.week, m: info.month, dk: periodKey("d", info), wk: periodKey("w", info), mk: periodKey("m", info), n, item: itemKey };
  const updates = { [`polls/voters/${P.uid}/${kind}`]: voter };
  ["d", "w", "m", "all"].forEach(type => {
    const pk = periodKey(type, info);
    updates[`polls/tally/${kind}/${pk}/${itemKey}`] = inc;
    updates[`polls/total/${kind}/${pk}`] = inc;
  });
  // 先に画面へ反映（押した瞬間に数字が変わる）
  P.voter[kind] = voter;
  const showing = P.kind === kind;
  if (showing) { P.tally = { ...P.tally, [itemKey]: (Number(P.tally[itemKey]) || 0) + 1 }; P.total += 1; }
  P.sending += 1;
  refresh();
  try {
    await db.ref().update(updates);
  } catch (error) {
    // 別のタブで投票していた等：最新の状態を読み直す
    P.voter[kind] = prev;
    const snap = await db.ref(`polls/voters/${P.uid}/${kind}`).once("value").catch(() => null);
    if (snap) P.voter[kind] = snap.val();
    toast(remaining(kind) <= 0 ? tr("今日の票はもう使い切りました") : tr("投票できませんでした。もう一度押してください。"));
    P.subscribed = "";
    subscribe();
  } finally {
    P.sending -= 1;
    refresh();
  }
}

// ---------------------------------------------------------------- 画面
function filteredItems() {
  const items = ITEMS[P.kind].filter(item => matchesFilters(item, P.filters));
  const q = normalizeSearchText(P.query.trim());
  let list = items;
  if (q) {
    if (P.kind === "m") {
      const rank = new Map();
      list = items.filter(item => { const r = searchRank(item.id, q); if (r < 0) return false; rank.set(item.key, r); return true; });
      list.sort((a, b) => (rank.get(a.key) - rank.get(b.key)) || ((Number(P.tally[b.key]) || 0) - (Number(P.tally[a.key]) || 0)));
      return list;
    }
    const rank = new Map();
    list = items.filter(item => {
      const lq = looseSearchText(q);
      const r = item.names.some(v => v.startsWith(q)) ? 0
        : (lq.length >= 2 && item.loose.some(v => v.startsWith(lq))) ? 0
        : item.names.some(v => v.includes(q)) ? 1
        : item.others.some(v => v.includes(q)) ? 2 : -1;
      if (r < 0) return false;
      rank.set(item.key, r);
      return true;
    });
    return list.sort((a, b) => (rank.get(a.key) - rank.get(b.key)) || ((Number(P.tally[b.key]) || 0) - (Number(P.tally[a.key]) || 0)) || (a.order - b.order));
  }
  return list.slice().sort((a, b) => ((Number(P.tally[b.key]) || 0) - (Number(P.tally[a.key]) || 0)) || (a.order - b.order) || jaCompare(a.name, b.name));
}

function draw() {
  if (!viewEl) return;
  const info = periodInfo(serverNow());
  viewEl.innerHTML = `
    <div class="poll">
      <a class="back-link back-link-strong poll-back" href="#/">${tr("ホームに戻る")}</a>
      <header class="poll-hero">
        <p class="poll-kicker">POPULARITY VOTE</p>
        <h1>${tr("人気投票")}</h1>
        <p>${tr("好きなグループとメンバーに投票できます。")}<b>${tr("1日 グループ{n}票・メンバー{n}票", { n: VOTES_PER_DAY })}</b>${tr("、毎日0時（日本時間）に戻ります。同じ相手にまとめて入れてもOKです。")}</p>
      </header>
      ${P.error ? `<p class="notice notice-warn">${esc(P.error)}</p>` : ""}
      <div class="poll-controls">
        <div class="segmented poll-kind" role="radiogroup" aria-label="${tr("投票の種類")}" data-poll-seg="kind">
          ${[["g", tr("グループ")], ["m", tr("メンバー")]].map(([v, t]) => `<button type="button" role="radio" aria-checked="${P.kind === v}" data-value="${v}">${t}<small>${tr("今日の残り {n}票", { n: remaining(v) })}</small></button>`).join("")}
        </div>
        <div class="poll-tabs" role="tablist" aria-label="${tr("集計の期間")}" data-poll-seg="period">
          ${PERIODS.map(([v, t]) => `<button type="button" role="tab" aria-selected="${P.period === v}" data-value="${v}">${t}</button>`).join("")}
        </div>
      </div>
      <div class="poll-head" id="pollHead"></div>
      <label class="search poll-search">${icon("search")}<span class="sr-only">${tr("探す")}</span>
        <input class="input" type="search" id="pollSearch" value="${esc(P.query)}" placeholder="${P.kind === "m" ? tr("メンバー名・グループで探す（例：ウォニョン）") : tr("グループ名で探す（例：アイヴ／IVE／아이브）")}" autocomplete="off" enterkeyhint="search">
      </label>
      <div class="filter-grid poll-filters" role="group" aria-label="${tr("絞り込み")}" id="pollFilters"></div>
      <ol class="poll-list" id="pollList"></ol>
      <div class="poll-more" id="pollMore"></div>
    </div>`;
  drawHead(info);
  drawFilters();
  drawList();
}

/** 絞り込みの選択肢（ほかの条件で絞った中にある値だけ・人数つき） */
function drawFilters() {
  const box = viewEl?.querySelector("#pollFilters");
  if (!box) return;
  const defs = FILTER_DEFS[P.kind];
  box.style.gridTemplateColumns = `repeat(${defs.length}, minmax(0, 1fr))`;
  box.innerHTML = defs.map(([key, label]) => {
    const counts = new Map();
    ITEMS[P.kind].filter(item => matchesFilters(item, P.filters, key)).forEach(item => (item.f[key] || []).forEach(v => counts.set(v, (counts.get(v) || 0) + 1)));
    const values = [...counts.keys()].sort((a, b) => (key === "generation" ? jaCompare(a, b) : (counts.get(b) - counts.get(a)) || jaCompare(a, b)));
    const current = P.filters[key];
    if (current && !values.includes(current)) values.unshift(current);
    const show = v => (key === "agency" ? shortAgencyName(v) || v : valueLabel(v));
    return `<label class="filter-chip"><span class="sr-only">${label}</span><select data-poll-filter="${key}" class="${current ? "is-set" : ""}">
      <option value="">${tr("{label}：すべて", { label })}</option>${values.map(v => `<option value="${esc(v)}" ${v === current ? "selected" : ""}>${esc(show(v))}（${counts.get(v) || 0}）</option>`).join("")}
    </select></label>`;
  }).join("") + (Object.values(P.filters).some(Boolean) ? `<button type="button" class="btn btn-ghost btn-sm poll-filter-clear" data-poll-clear>${tr("条件をクリア")}</button>` : "");
}

function drawHead(info = periodInfo(serverNow())) {
  const box = viewEl?.querySelector("#pollHead");
  if (!box) return;
  const left = remaining(P.kind);
  box.innerHTML = `
    <div><small>${esc(PERIODS.find(p => p[0] === P.period)[1])}（${esc(periodLabel(P.period, info))}）${P.kind === "m" ? tr("のメンバー投票") : tr("のグループ投票")}</small>
      <strong>${tr("総投票数")} <b>${P.total.toLocaleString()}</b>${tr("票")}</strong></div>
    <span class="poll-left ${left ? "" : "is-empty"}">${tr("今日の残り {n}票", { n: `<b>${left}</b>/${VOTES_PER_DAY}` })}</span>`;
}

function drawList() {
  const list = viewEl?.querySelector("#pollList");
  if (!list) return;
  drawHead();
  if (!P.ready && !P.error) { list.innerHTML = `<li class="poll-empty">${tr("読み込んでいます…")}</li>`; viewEl.querySelector("#pollMore").innerHTML = ""; return; }
  const items = filteredItems();
  const narrowed = P.query.trim() || Object.values(P.filters).some(Boolean);
  const shown = narrowed ? items : items.slice(0, P.limit);
  const max = Math.max(1, ...items.map(item => Number(P.tally[item.key]) || 0));
  const left = remaining(P.kind);
  let rank = 0, prevVotes = null, index = 0;
  const ranks = new Map();
  items.forEach(item => { const v = Number(P.tally[item.key]) || 0; index += 1; if (v !== prevVotes) { rank = index; prevVotes = v; } ranks.set(item.key, v > 0 ? rank : null); });
  list.innerHTML = shown.length ? shown.map(item => {
    const votes = Number(P.tally[item.key]) || 0;
    const r = ranks.get(item.key);
    return `<li class="poll-row ${r && r <= 3 ? `is-top is-top${r}` : ""}">
      <span class="poll-rank">${r ? r : "—"}</span>
      <div class="poll-main">
        <strong>${esc(item.name)}</strong><small>${esc(item.sub)}</small>
        <span class="poll-bar" aria-hidden="true"><i style="width:${votes ? Math.max(3, Math.round(votes / max * 100)) : 0}%"></i></span>
      </div>
      <span class="poll-votes"><b>${votes.toLocaleString()}</b>${tr("票")}</span>
      <button class="btn btn-sm ${left ? "btn-primary" : "btn-ghost"}" data-poll-vote="${esc(item.key)}" ${left ? "" : "disabled"} aria-label="${esc(item.name)}に1票">${tr("＋1票")}</button>
    </li>`;
  }).join("") : `<li class="poll-empty">${tr("見つかりませんでした。")}</li>`;
  const more = viewEl.querySelector("#pollMore");
  const rest = items.length - shown.length;
  more.innerHTML = rest > 0 ? `<button class="btn btn-secondary load-more" data-poll-more>${tr("さらに{n}件を表示", { n: Math.min(30, rest) })}<small>${tr("残り{n}件", { n: rest })}</small></button>` : "";
}

/** 検索欄を作り直さずに、数字と一覧だけ更新する */
function refresh() {
  if (!viewEl) return;
  viewEl.querySelectorAll('[data-poll-seg="kind"] button').forEach(button => {
    const small = button.querySelector("small");
    if (small) small.textContent = tr("今日の残り {n}票", { n: remaining(button.dataset.value) });
  });
  drawList();
}


// ---------------------------------------------------------------- ほかの画面からの投票（アイドルガチャの結果など）
let quickPromise = null;
/** ログインと自分の投票数の読み込みだけをする（ランキングは購読しない）。今日の残り票数を返す */
export async function quickReady() {
  if (!onlineConfigured()) throw new Error(tr("投票の設定が見つかりません。"));
  if (!P.uid) {
    quickPromise ||= (async () => {
      P.uid = await identity();
      const db = window.firebase.database();
      if (!P.offsetWatched) {
        P.offsetWatched = true;
        db.ref(".info/serverTimeOffset").on("value", snap => { P.offset = Number(snap.val()) || 0; });
      }
      const voterSnap = await db.ref(`polls/voters/${P.uid}`).once("value");
      P.voter = { g: null, m: null, ...(voterSnap.val() || {}) };
    })().catch(error => { quickPromise = null; throw error; });
    await quickPromise;
  }
  return remaining("m");
}
/** メンバーに1票。成功したら true */
export async function quickVote(idol) {
  await quickReady();
  if (remaining("m") <= 0) return false;
  const before = remaining("m");
  await vote("m", encodeKey(idol.personKey));
  return remaining("m") < before;
}
export const quickRemaining = () => (P.uid ? remaining("m") : VOTES_PER_DAY);
/** 人気投票の画面を、このメンバーを探した状態で開く */
export function openVoteFor(idol) {
  P.kind = "m";
  P.period = "d";
  P.query = memberName(idol);
  P.filters = emptyFilters();
  P.limit = 30;
  location.hash = "#/vote";
}

// ---------------------------------------------------------------- 操作
export function onVoteClick(event) {
  const seg = event.target.closest("[data-poll-seg] button[data-value]");
  if (seg) {
    const name = seg.closest("[data-poll-seg]").dataset.pollSeg;
    if (name === "kind") { P.kind = seg.dataset.value; P.query = ""; P.filters = emptyFilters(); P.limit = 30; }
    else P.period = seg.dataset.value;
    draw();
    subscribe();
    return true;
  }
  const voteBtn = event.target.closest("[data-poll-vote]");
  if (voteBtn && !voteBtn.disabled) {
    voteBtn.classList.remove("is-voted"); void voteBtn.offsetWidth; voteBtn.classList.add("is-voted");
    vote(P.kind, voteBtn.dataset.pollVote);
    return true;
  }
  if (event.target.closest("[data-poll-more]")) { P.limit += 30; drawList(); return true; }
  if (event.target.closest("[data-poll-clear]")) { P.filters = emptyFilters(); P.limit = 30; drawFilters(); drawList(); return true; }
  return false;
}
export function onVoteChange(event) {
  const key = event.target.dataset?.pollFilter;
  if (!key) return false;
  P.filters[key] = event.target.value;
  P.limit = 30;
  drawFilters();
  drawList();
  return true;
}
export function onVoteInput(event) {
  if (event.target.id !== "pollSearch") return false;
  if (event.isComposing) return true;
  P.query = event.target.value;
  drawList();
  return true;
}
