const state = { category: "", sub: "", q: "", page: 1, categories: {} };
const $content = document.getElementById("content");
const $more = document.getElementById("more");
const $tabs = document.getElementById("tabs");

const SUBS = [["", "كل الكرة"], ["egypt", "الكرة المصرية"], ["world", "الكرة العالمية"]];

function card(a) {
  return `
  <a class="card" href="/article/${a.id}">
    <img class="thumb" loading="lazy" src="${esc(a.image || NO_IMG)}" alt="" onerror="this.onerror=null;this.src=NO_IMG">
    <div class="body">
      <div class="meta"><span class="tag">${esc(state.categories[a.category] || "")}</span><span>${esc(a.source)}</span><span>${timeAgo(a.date)}</span></div>
      <h3>${esc(a.title)}</h3>
      <p>${esc(a.summary)}</p>
    </div>
  </a>`;
}

function hero(items) {
  const [m, ...side] = items;
  return `
  <section class="hero">
    <a class="hero-main" href="/article/${m.id}">
      <img src="${esc(m.image || NO_IMG)}" alt="" onerror="this.onerror=null;this.src=NO_IMG">
      <div class="shade"></div>
      <div class="txt">
        <div class="meta"><span class="tag">${esc(state.categories[m.category] || "")}</span><span>${esc(m.source)}</span><span>${timeAgo(m.date)}</span></div>
        <h2>${esc(m.title)}</h2>
      </div>
    </a>
    <div class="side">${side.map(card).join("")}</div>
  </section>`;
}

function subChips() {
  return `<div class="chips">${SUBS.map(([k, v]) => `<button data-sub="${k}" class="${k === state.sub ? "on" : ""}">${v}</button>`).join("")}</div>`;
}

async function footballStrip() {
  try {
    const r = await fetch("/api/articles?category=football&limit=4");
    const d = await r.json();
    if (!d.items.length) return "";
    return `
    <section class="strip">
      <h2 class="strip-title"><span>⚽ آخر أخبار الكرة</span><a href="#" data-goto="football">كل أخبار الكرة ←</a></h2>
      <div class="grid">${d.items.map(card).join("")}</div>
    </section>`;
  } catch {
    return "";
  }
}

async function load(reset) {
  if (reset) state.page = 1;
  const params = new URLSearchParams({ page: state.page, limit: 20 });
  if (state.category) params.set("category", state.category);
  if (state.category === "football" && state.sub) params.set("sub", state.sub);
  if (state.q) params.set("q", state.q);
  const res = await fetch("/api/articles?" + params);
  const data = await res.json();
  state.categories = data.categories;
  renderTabs();

  if (reset) {
    const chips = state.category === "football" ? subChips() : "";
    if (!data.items.length) {
      $content.innerHTML = chips + `<div class="empty">${state.q ? "مفيش نتايج للبحث ده" : "جاري تجميع الأخبار... حدّث الصفحة بعد دقيقة"}</div>`;
      $more.hidden = true;
      return;
    }
    const home = !state.q && !state.category;
    const useHero = !state.q && data.items.length >= 4;
    const head = useHero ? hero(data.items.slice(0, 3)) : "";
    const rest = useHero ? data.items.slice(3) : data.items;
    const strip = home ? await footballStrip() : "";
    $content.innerHTML = chips + head + strip + `<div class="grid" id="grid">${rest.map(card).join("")}</div>`;
    if (home) fillTicker(data.items);
  } else {
    document.getElementById("grid").insertAdjacentHTML("beforeend", data.items.map(card).join(""));
  }
  $more.hidden = !data.hasMore;
}

function renderTabs() {
  if ($tabs.dataset.ready) {
    [...$tabs.children].forEach((b) => b.classList.toggle("active", b.dataset.cat === state.category));
    return;
  }
  const all = [["", "الرئيسية"], ...Object.entries(state.categories)];
  $tabs.innerHTML = all.map(([k, v]) => `<button data-cat="${k}">${esc(v)}</button>`).join("");
  $tabs.dataset.ready = "1";
  $tabs.addEventListener("click", (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    go(b.dataset.cat);
  });
  renderTabs();
}

function go(cat) {
  state.category = cat;
  state.sub = "";
  state.q = "";
  document.getElementById("q").value = "";
  window.scrollTo({ top: 0 });
  load(true);
}

function fillTicker(items) {
  const t = items.slice(0, 10);
  if (!t.length) return;
  document.getElementById("tickerMove").innerHTML = t.map((a) => `<a href="/article/${a.id}">${esc(a.title)}</a>`).join("");
  document.getElementById("ticker").hidden = false;
}

// أزرار الكرة المصرية/العالمية + رابط "كل أخبار الكرة"
$content.addEventListener("click", (e) => {
  const chip = e.target.closest("[data-sub]");
  if (chip) { state.sub = chip.dataset.sub; load(true); return; }
  const g = e.target.closest("[data-goto]");
  if (g) { e.preventDefault(); go(g.dataset.goto); }
});

$more.addEventListener("click", () => { state.page++; load(false); });
document.getElementById("searchForm").addEventListener("submit", (e) => {
  e.preventDefault();
  state.q = document.getElementById("q").value.trim();
  state.category = "";
  state.sub = "";
  load(true);
});

load(true);
setInterval(() => { if (!state.q && state.page === 1) load(true); }, 5 * 60 * 1000);
