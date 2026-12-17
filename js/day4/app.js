const API_URL = "https://api4.binance.com/api/v3/ticker/24hr";
const FAV_KEY = "crypto-tracker:favorites";
const POLL_MS = 1000;
const TIMEOUT_MS = 5000;

const $ = (sel) => document.querySelector(sel);
const tbody = $("#tbody");
const emptyEl = $("#empty");
const statusEl = $("#status");
const statusText = $("#statusText");
const favCountEl = $("#favCount");

const state = {
    tab: "all",              // "all" | "fav"
    query: "",
    sortKey: "quoteVolume",
    sortDir: "desc",
    data: new Map(),         // symbol -> 최신 시세
    favs: loadFavs(),        // Set<symbol>
    rows: new Map(),         // symbol -> 재사용하는 <tr> 캐시
    tick: 0,
    inFlight: false,
    loaded: false,
};

/* ===== LocalStorage (관심 항목) ===== */
function loadFavs() {
    try {
        const arr = JSON.parse(localStorage.getItem(FAV_KEY));
        return new Set(Array.isArray(arr) ? arr : []);
    } catch {
        return new Set();
    }
}

function saveFavs() {
    try {
        localStorage.setItem(FAV_KEY, JSON.stringify([...state.favs]));
    } catch {
        /* 저장 실패해도 화면 동작은 유지 */
    }
}

/* ===== 포맷 ===== */
function fmtPrice(n) {
    if (n >= 1000) return n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    if (n >= 1) return n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 4 });
    return n.toLocaleString("en-US", { minimumFractionDigits: 4, maximumFractionDigits: 8 });
}

const compact = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 2 });
const fmtVolume = (n) => compact.format(n);

function fmtPct(n) {
    const sign = n > 0 ? "+" : "";
    return `${sign}${n.toFixed(2)}%`;
}

/* ===== API 요청 (매초) ===== */
async function fetchTickers() {
    if (state.inFlight) return; // 이전 요청이 안 끝났으면 건너뜀
    state.inFlight = true;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);

    try {
        const res = await fetch(API_URL, { signal: controller.signal });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const json = await res.json();
        if (!Array.isArray(json)) throw new Error("예상과 다른 응답 형식");

        state.tick++;
        for (const o of json) {
            if (!o.symbol.endsWith("USDT")) continue; // USDT 항목만

            const price = parseFloat(o.lastPrice);
            if (price === 0) continue; // 현재가 0인 항목 제외
            const old = state.data.get(o.symbol);
            const flash = old && price !== old.price ? (price > old.price ? "up" : "down") : "";

            state.data.set(o.symbol, {
                symbol: o.symbol,
                base: o.symbol.slice(0, -4),
                price,
                pct: parseFloat(o.priceChangePercent),
                high: parseFloat(o.highPrice),
                low: parseFloat(o.lowPrice),
                quoteVolume: parseFloat(o.quoteVolume),
                flash,
                tick: state.tick,
            });
        }

        state.loaded = true;
        setStatus("live", `실시간 · ${new Date().toLocaleTimeString("ko-KR")} 업데이트 · USDT ${state.data.size}종`);
        render();
    } catch (err) {
        const msg = err.name === "AbortError" ? "응답 시간 초과" : err.message;
        setStatus("error", `업데이트 실패 (${msg}) · 계속 재시도 중`);
        if (!state.loaded) render();
    } finally {
        clearTimeout(timer);
        state.inFlight = false;
    }
}

function setStatus(type, text) {
    statusEl.className = `status ${type}`;
    statusText.textContent = text;
}

/* ===== 렌더링 ===== */
function createRow(symbol) {
    const tr = document.createElement("tr");

    const favTd = document.createElement("td");
    favTd.className = "col-fav";
    const btn = document.createElement("button");
    btn.className = "fav-btn";
    btn.type = "button";
    btn.dataset.symbol = symbol;
    btn.textContent = "★";
    favTd.appendChild(btn);

    const nameTd = document.createElement("td");
    nameTd.className = "col-name";
    nameTd.append(document.createElement("strong"), document.createElement("span"));

    const cells = {};
    const tds = [favTd, nameTd];
    for (const key of ["price", "change", "high", "low", "vol"]) {
        const td = document.createElement("td");
        td.className = `num ${key}`;
        if (key === "high" || key === "low") td.classList.add("col-hl");
        if (key === "vol") td.classList.add("col-vol");
        cells[key] = td;
        tds.push(td);
    }

    tr.append(...tds);
    return { tr, btn, nameStrong: nameTd.children[0], nameSub: nameTd.children[1], cells, flashedTick: 0 };
}

function updateRow(row, t) {
    row.nameStrong.textContent = t.base;
    row.nameSub.textContent = "/USDT";

    const isFav = state.favs.has(t.symbol);
    row.btn.classList.toggle("on", isFav);
    row.btn.setAttribute("aria-pressed", String(isFav));
    row.btn.setAttribute("aria-label", `${t.base} 관심 ${isFav ? "해제" : "추가"}`);

    const { price, change, high, low, vol } = row.cells;
    price.textContent = fmtPrice(t.price);
    change.textContent = fmtPct(t.pct);
    change.className = `num change ${t.pct > 0 ? "up" : t.pct < 0 ? "down" : ""}`;
    high.textContent = fmtPrice(t.high);
    low.textContent = fmtPrice(t.low);
    vol.textContent = fmtVolume(t.quoteVolume);

    // 새 시세가 도착했을 때만 한 번 번쩍임 (검색/정렬 재렌더링에는 반응 X)
    if (t.flash && row.flashedTick !== t.tick) {
        row.flashedTick = t.tick;
        price.classList.remove("flash-up", "flash-down");
        void price.offsetWidth; // 애니메이션 재시작
        price.classList.add(`flash-${t.flash}`);
        price.classList.toggle("up", t.flash === "up");
        price.classList.toggle("down", t.flash === "down");
    }
}

function compare(a, b) {
    const dir = state.sortDir === "asc" ? 1 : -1;
    const k = state.sortKey;
    if (k === "base") return a.base.localeCompare(b.base) * dir;
    return (a[k] - b[k]) * dir;
}

function render() {
    favCountEl.textContent = state.favs.size;

    const q = state.query.trim().toUpperCase();
    const list = [...state.data.values()]
        .filter((t) => (state.tab === "all" || state.favs.has(t.symbol)))
        .filter((t) => !q || t.symbol.includes(q))
        .sort(compare);

    const frag = document.createDocumentFragment();
    for (const t of list) {
        let row = state.rows.get(t.symbol);
        if (!row) {
            row = createRow(t.symbol);
            state.rows.set(t.symbol, row);
        }
        updateRow(row, t);
        frag.appendChild(row.tr);
    }
    tbody.replaceChildren(frag);

    // 빈 화면 안내
    if (list.length === 0) {
        emptyEl.hidden = false;
        if (!state.loaded) emptyEl.textContent = "시세를 불러오는 중입니다…";
        else if (state.tab === "fav" && !q) emptyEl.textContent = "관심 항목이 없습니다. 전체 탭에서 ★를 눌러 추가하세요.";
        else emptyEl.textContent = "검색 결과가 없습니다.";
    } else {
        emptyEl.hidden = true;
    }
}

/* ===== 이벤트 ===== */
// 탭 전환
document.querySelectorAll(".tab").forEach((btn) => {
    btn.addEventListener("click", () => {
        state.tab = btn.dataset.tab;
        document.querySelectorAll(".tab").forEach((b) => {
            const active = b === btn;
            b.classList.toggle("active", active);
            b.setAttribute("aria-selected", String(active));
        });
        render();
    });
});

// 검색
$("#search").addEventListener("input", (e) => {
    state.query = e.target.value;
    render();
});

// 관심 토글 (이벤트 위임)
tbody.addEventListener("click", (e) => {
    const btn = e.target.closest(".fav-btn");
    if (!btn) return;
    const symbol = btn.dataset.symbol;
    if (state.favs.has(symbol)) state.favs.delete(symbol);
    else state.favs.add(symbol);
    saveFavs();
    render();
});

// 정렬
document.querySelectorAll("th[data-sort]").forEach((th) => {
    th.tabIndex = 0;
    const sort = () => {
        const key = th.dataset.sort;
        if (state.sortKey === key) {
            state.sortDir = state.sortDir === "asc" ? "desc" : "asc";
        } else {
            state.sortKey = key;
            state.sortDir = key === "base" ? "asc" : "desc";
        }
        document.querySelectorAll("th[data-sort]").forEach((h) => h.removeAttribute("aria-sort"));
        th.setAttribute("aria-sort", state.sortDir === "asc" ? "ascending" : "descending");
        render();
    };
    th.addEventListener("click", sort);
    th.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === " ") { e.preventDefault(); sort(); }
    });
});
document.querySelector('th[data-sort="quoteVolume"]').setAttribute("aria-sort", "descending");

// 다른 브라우저 탭에서 관심 항목이 바뀌면 동기화
window.addEventListener("storage", (e) => {
    if (e.key === FAV_KEY) {
        state.favs = loadFavs();
        render();
    }
});

/* ===== 시작 ===== */
render();
fetchTickers();
setInterval(fetchTickers, POLL_MS);
