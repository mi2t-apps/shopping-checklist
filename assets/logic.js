/*
 * Pure logic for 全部そろった！おかいものチェックリスト.
 *
 * This file has no DOM access: default lists, saved-data sanitizing
 * (including the version 1 / version 2 compatibility rules), the
 * initial-store identity, duplicate detection for the deleted list,
 * and the おつかいQR data format. The screen code lives in app.js,
 * the styles in styles.css, and the pre-paint theme in theme.js, so
 * the preview Space and the published page share the same files.
 *
 * Compatibility notes:
 * - Saved data keeps the version 2 shape and the same localStorage
 *   key. New fields (initialKind, initialKindsAssigned,
 *   noticeSuppressedDate, lastOpenedDate, and each deleted entry's
 *   reviveNext flag) are optional extras an older version simply
 *   drops when it saves; the stores, items, order, checks, deleted
 *   items, colors, and theme all survive that round trip.
 * - The reorder-demo record (the last app version whose demo was
 *   shown) lives under its own localStorage key, outside the main
 *   saved data and outside backups. An older version neither reads
 *   nor rewrites it, and showing the demo never rewrites the main
 *   data. The legacy reorderDemoSeen field stays in the main data
 *   only so older versions keep reading the shape they expect.
 * - An initial store (the first 「いつもの店」 / 「100均」) carries
 *   both initialKind and a fixed store id. The older version drops
 *   initialKind but keeps store ids, so going new -> old -> new
 *   still restores each initial store to its own first items.
 * - The おつかいQR format and the 36-item number table are
 *   unchanged. The 100均 items are not in that table, so they travel
 *   as plain item names and an older version can read them.
 */
(function (global) {
  "use strict";

  var STORAGE_KEY = "zenbu-sorotta-okaimono-v1";
  // Separate from STORAGE_KEY on purpose (see the note above).
  var DEMO_STORAGE_KEY = "zenbu-sorotta-okaimono-demo-v1";
  // 本番公開時は assets/version.json の version も同じ値に更新する。
  var APP_VERSION = "2026.12.29.2";

  var DEFAULT_ITEMS = [
    "米",
    "パン",
    "たまご",
    "牛乳",
    "ヨーグルト",
    "チーズ",
    "納豆",
    "豆腐",
    "鶏肉",
    "豚肉",
    "魚",
    "野菜",
    "果物",
    "冷凍食品",
    "カップ麺",
    "レトルト食品",
    "お菓子",
    "飲み物",
    "コーヒー・お茶",
    "しょうゆ",
    "みそ",
    "砂糖",
    "塩",
    "食用油",
    "ティッシュ",
    "トイレットペーパー",
    "キッチンペーパー",
    "洗濯洗剤",
    "食器用洗剤",
    "シャンプー",
    "ボディソープ",
    "歯ブラシ",
    "歯みがき粉",
    "マスク",
    "ごみ袋",
    "電池"
  ];

  // Only a brand-new visitor starts with this second store. Existing
  // saved data never gains it (see sanitizeState).
  var HYAKUEN_ITEMS = [
    "付箋",
    "ボールペン",
    "封筒",
    "収納ケース",
    "フック",
    "ジッパー付き袋",
    "スポンジ",
    "掃除用シート",
    "ウェットティッシュ",
    "充電ケーブル"
  ];

  // Position of each item in the default list of 36 items.
  // The deleted list sorts by this by default.
  var DEFAULT_ORDER = {};
  DEFAULT_ITEMS.forEach(function (t, i) { DEFAULT_ORDER[t] = i; });
  function validDefaultIndex(v) {
    return (typeof v === "number" && isFinite(v) &&
      Math.floor(v) === v && v >= 0 && v < DEFAULT_ITEMS.length) ? v : null;
  }
  function inferDefaultIndex(text) {
    return Object.prototype.hasOwnProperty.call(DEFAULT_ORDER, text)
      ? DEFAULT_ORDER[text] : null;
  }

  // ----- initial stores -----
  // "usual" is the first 「いつもの店」 (36 items), "hyakuen" the
  // first 「100均」 (10 items). Every other store — added by hand,
  // copied, or received by おつかいQR — has initialKind null and
  // goes back to empty. Identity is the kind + fixed id, never the
  // store name, so renaming an initial store keeps its first items.
  var INITIAL_STORE_IDS = {
    usual: "initial-usual-store",
    hyakuen: "initial-100yen-store"
  };
  function validInitialKind(v) {
    return (v === "usual" || v === "hyakuen") ? v : null;
  }
  function initialKindFromId(id) {
    if (id === INITIAL_STORE_IDS.usual) return "usual";
    if (id === INITIAL_STORE_IDS.hyakuen) return "hyakuen";
    return null;
  }
  function isInitialStoreId(id) {
    return initialKindFromId(id) !== null;
  }
  function initialKindOf(store) {
    if (!store) return null;
    // The fixed id wins over the field: it is the half that survives
    // a round trip through an older version.
    return initialKindFromId(store.id) || validInitialKind(store.initialKind);
  }
  function initialItemsForKind(kind) {
    if (kind === "usual") return DEFAULT_ITEMS;
    if (kind === "hyakuen") return HYAKUEN_ITEMS;
    return null;
  }

  var uid = 0;
  // `ord` is a stable position key: deleting an item leaves a gap, so a
  // restored item can slot back exactly where it was, even if its
  // neighbours were deleted and restored in a different order.
  // `defaultIndex` remembers where an item sat in the default list, so
  // renaming or reordering it does not lose that place.
  function makeItem(text, ord, defaultIndex) {
    return {
      id: "i" + (++uid) + "-" + Date.now().toString(36),
      text: text, done: false,
      ord: (typeof ord === "number" && isFinite(ord)) ? ord : null,
      defaultIndex: validDefaultIndex(defaultIndex)
    };
  }
  function makeInitialItems(kind) {
    var names = initialItemsForKind(kind) || [];
    return names.map(function (t, i) {
      return makeItem(t, i, kind === "usual" ? i : null);
    });
  }

  // Per-store color themes, chosen independently of light/dark.
  var STORE_COLORS = [
    { id: "yamabuki", label: "山吹" },
    { id: "pink", label: "ピンク" },
    { id: "mint", label: "ミント" },
    { id: "sky", label: "水色" },
    { id: "lavender", label: "ラベンダー" }
  ];
  function validStoreColor(v) {
    return STORE_COLORS.some(function (c) { return c.id === v; }) ? v : null;
  }
  function storeColorLabel(id) {
    for (var i = 0; i < STORE_COLORS.length; i++) {
      if (STORE_COLORS[i].id === id) return STORE_COLORS[i].label;
    }
    return "山吹";
  }

  var storeUid = 0;
  function makeStoreId() {
    return "s" + (++storeUid) + "-" + Date.now().toString(36) + "-" +
      Math.floor(Math.random() * 1e6).toString(36);
  }
  function makeStore(name, items, deleted, hideDone, color, initialKind) {
    var kind = validInitialKind(initialKind);
    return {
      id: kind ? INITIAL_STORE_IDS[kind] : makeStoreId(),
      name: name,
      color: validStoreColor(color) || "yamabuki",
      hideDone: !!hideDone,
      initialKind: kind,
      items: items || [],
      deleted: deleted || []
    };
  }

  // ----- "today" for the same-name notice -----
  function todayKey(now) {
    var d = now ? new Date(now) : new Date();
    var pad = function (n) { return ("0" + n).slice(-2); };
    return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate());
  }
  function validDateKey(v) {
    if (typeof v !== "string") return null;
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v);
    if (!m) return null;
    var d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
    return todayKey(d) === v ? v : null;
  }
  function isNoticeSuppressed(state, now) {
    return !!state && state.noticeSuppressedDate === todayKey(now);
  }

  // ----- reorder demo: first open, and once after each update -----
  // The record is just the last app version whose demo was shown.
  // No record at all means either a brand-new visitor or someone
  // updating from a version that predates this record; both get the
  // demo once, and recording the current version at that point is
  // what keeps a brand-new visitor from seeing a second, "update"
  // demo. The same version never shows it again on open; closing
  // the 「？」 help shows it every time regardless of this record.
  function validAppVersion(v) {
    return (typeof v === "string" &&
      /^\d{4}\.\d{2}\.\d{2}\.\d+$/.test(v)) ? v : null;
  }
  function sanitizeDemoState(raw) {
    var lastSeen = null;
    if (typeof raw === "string") {
      lastSeen = validAppVersion(raw);
    } else if (raw && typeof raw === "object") {
      lastSeen = validAppVersion(raw.lastSeenVersion);
    }
    return { lastSeenVersion: lastSeen };
  }
  function shouldShowReorderDemoOnOpen(demoState, currentVersion) {
    var current = validAppVersion(currentVersion);
    if (!current) return false;
    return sanitizeDemoState(demoState).lastSeenVersion !== current;
  }
  function demoStateForVersion(currentVersion) {
    var current = validAppVersion(currentVersion);
    return current ? { lastSeenVersion: current } : null;
  }

  function defaultState(now) {
    var usual = makeStore("いつもの店", makeInitialItems("usual"),
      [], false, "yamabuki", "usual");
    // 水色, so the two first stores are easy to tell apart.
    var hyakuen = makeStore("100均", makeInitialItems("hyakuen"),
      [], false, "sky", "hyakuen");
    return {
      version: 2, theme: "light", lightThemeDefaultApplied: true,
      deletedSort: "default", reorderDemoSeen: false,
      noticeSuppressedDate: null, initialKindsAssigned: true,
      // Last day the page was opened. A later day revives only the
      // store that opens first that day. Sanitized old data keeps
      // this null ("not recorded yet"), which never triggers a
      // revival by itself; see sanitizeState / applyNewDayIfNeeded.
      lastOpenedDate: todayKey(now),
      currentStoreId: usual.id,
      stores: [usual, hyakuen]
    };
  }

  // Sanitize one store's live items. `seenIds` is shared across stores so
  // ids stay unique everywhere (hand-edited or merged data included).
  function sanitizeItems(rawItems, seenIds) {
    var items = (Array.isArray(rawItems) ? rawItems : [])
      .filter(function (it) { return it && typeof it.text === "string" && it.text.trim(); })
      .map(function (it, i) {
        var text = it.text.slice(0, 60);
        var di = validDefaultIndex(it.defaultIndex);
        var id = String(it.id || makeItem("").id);
        if (seenIds[id]) id = makeItem("").id;
        seenIds[id] = true;
        return {
          id: id,
          text: text,
          done: !!it.done,
          ord: (typeof it.ord === "number" && isFinite(it.ord)) ? it.ord : i,
          // Older saved data has no defaultIndex; recover it from the name.
          defaultIndex: (di !== null) ? di : inferDefaultIndex(text)
        };
      });
    // The array order is the truth; if position keys disagree with it
    // (older or hand-edited data), renumber them to match.
    var ordsInOrder = items.every(function (it, i) {
      return i === 0 || items[i - 1].ord < it.ord;
    });
    if (!ordsInOrder) items.forEach(function (it, i) { it.ord = i; });
    return items;
  }

  // Deleted items of one store. Each entry remembers where it sat so it
  // can go back to that spot. Older saved data simply has none.
  function sanitizeDeleted(rawDeleted, seenIds) {
    var deleted = [];
    (Array.isArray(rawDeleted) ? rawDeleted : []).forEach(function (it) {
      if (!it || typeof it.text !== "string" || !it.text.trim()) return;
      var id = String(it.id || makeItem("").id);
      if (seenIds[id]) return;
      seenIds[id] = true;
      var deletedText = it.text.slice(0, 60);
      var deletedDi = validDefaultIndex(it.defaultIndex);
      deleted.push({
        id: id,
        text: deletedText,
        done: !!it.done,
        defaultIndex: (deletedDi !== null) ? deletedDi : inferDefaultIndex(deletedText),
        index: (typeof it.index === "number" && isFinite(it.index) && it.index >= 0)
          ? Math.floor(it.index) : Number.MAX_SAFE_INTEGER,
        prevId: typeof it.prevId === "string" ? it.prevId : null,
        nextId: typeof it.nextId === "string" ? it.nextId : null,
        ord: (typeof it.ord === "number" && isFinite(it.ord)) ? it.ord : null,
        deletedAt: (typeof it.deletedAt === "number" && isFinite(it.deletedAt)) ? it.deletedAt : 0,
        // 今日だけ外した品物（次回復活）. Old data has no flag: those
        // entries are plain ✕した品物 and never revive by themselves.
        // `done` is kept as saved here: entries already in the list
        // are not bulk-unchecked by an update. Only newly moved
        // entries start unchecked (see moveItemToDeleted).
        reviveNext: !!it.reviveNext
      });
    });
    return deleted;
  }

  // Decide each store's initialKind for version 2 data.
  //
  // A store claims a kind by its fixed id first, then by its
  // initialKind field; the first claim of each kind wins and later
  // claims become ordinary added stores. When no store claims
  // "usual" and the data predates initial kinds (no
  // initialKindsAssigned marker — an older version's save or backup),
  // the original 「いつもの店」 is migrated: the store still named
  // 「いつもの店」, or failing that the first store, becomes the
  // initial usual store so it can go back to the 36 items. No
  // 「100均」 is ever invented here, and a store the user added
  // themselves named 「100均」 stays an added store. Once this
  // version has saved (marker present), a missing usual store means
  // the user deleted it, so nothing is reassigned.
  function resolveInitialKinds(rawStores, kindsAssigned) {
    var kinds = rawStores.map(function (rawStore) {
      return initialKindFromId(rawStore.id) ||
        validInitialKind(rawStore.initialKind);
    });
    var claimed = {};
    kinds = kinds.map(function (kind) {
      if (!kind || claimed[kind]) return null;
      claimed[kind] = true;
      return kind;
    });
    if (!claimed.usual && !kindsAssigned && rawStores.length > 0) {
      var fallback = 0;
      for (var i = 0; i < rawStores.length; i++) {
        if (typeof rawStores[i].name === "string" &&
            rawStores[i].name.trim() === "いつもの店") {
          fallback = i;
          break;
        }
      }
      // The fallback store must not steal the hyakuen identity.
      if (kinds[fallback] !== "hyakuen") kinds[fallback] = "usual";
    }
    return kinds;
  }

  // Accepts both the current format (version 2: several stores) and the
  // old single-list format (version 1), which becomes the first store,
  // named 「いつもの店」, with everything kept as it was. Existing
  // data of either format never gains a 「100均」 store.
  function sanitizeState(raw, now) {
    if (!raw || typeof raw !== "object") return null;
    var seenIds = {};
    var stores = [];
    var idMap = {}; // saved store id -> id after migration
    if (Array.isArray(raw.stores)) {
      var rawStores = raw.stores.filter(function (rawStore) {
        return rawStore && typeof rawStore === "object";
      });
      if (rawStores.length === 0) return null;
      var kinds = resolveInitialKinds(
        rawStores, raw.initialKindsAssigned === true);
      var seenStoreIds = {};
      rawStores.forEach(function (rawStore, i) {
        var name = (typeof rawStore.name === "string" && rawStore.name.trim())
          ? rawStore.name.trim().slice(0, 30)
          : (i === 0 ? "いつもの店" : "お店" + (i + 1));
        var store = makeStore(
          name,
          sanitizeItems(rawStore.items, seenIds),
          sanitizeDeleted(rawStore.deleted, seenIds),
          !!rawStore.hideDone,
          // Data from before store colors (or a hand-edited color)
          // migrates to yamabuki, the original look.
          validStoreColor(rawStore.color) || "yamabuki",
          kinds[i]
        );
        if (!kinds[i]) {
          // Keep an ordinary store's saved id, unless it collides or
          // it is one of the fixed initial ids (a duplicate claim
          // that lost): keeping that would let it claim the kind
          // again next time.
          if (typeof rawStore.id === "string" && rawStore.id &&
              !seenStoreIds[rawStore.id] && !isInitialStoreId(rawStore.id)) {
            store.id = rawStore.id;
          }
        }
        // Initial stores always carry their fixed id, even when the
        // saved data (from an older version) had a random one.
        if (seenStoreIds[store.id]) store.id = makeStoreId();
        seenStoreIds[store.id] = true;
        if (typeof rawStore.id === "string" && rawStore.id &&
            !Object.prototype.hasOwnProperty.call(idMap, rawStore.id)) {
          idMap[rawStore.id] = store.id;
        }
        stores.push(store);
      });
    } else if (Array.isArray(raw.items)) {
      // Old single-list data: keep items, order, checks, deleted list,
      // and the hide-done choice, as the first (only) store. It is
      // the original 「いつもの店」, so it is the initial usual
      // store; no 「100均」 is added for an existing user.
      stores.push(makeStore(
        "いつもの店",
        sanitizeItems(raw.items, seenIds),
        sanitizeDeleted(raw.deleted, seenIds),
        !!raw.hideDone,
        "yamabuki",
        "usual"
      ));
    } else {
      return null;
    }
    var state = defaultState(now);
    state.stores = stores;
    var wantedCurrent = idMap[raw.currentStoreId] || raw.currentStoreId;
    state.currentStoreId = stores.some(function (st) { return st.id === wantedCurrent; })
      ? wantedCurrent : stores[0].id;
    // Theme: "light" is the default. A saved "light"/"dark" is an
    // explicit choice and is kept. A saved "auto" is kept only when it
    // was chosen after the light default was applied
    // (lightThemeDefaultApplied); the old "auto" default, a missing
    // theme, and anything unrecognized migrate to "light". Stores,
    // items, checks, and deleted items above are untouched either way.
    if (raw.theme === "light" || raw.theme === "dark") {
      state.theme = raw.theme;
    } else if (raw.theme === "auto" && raw.lightThemeDefaultApplied === true) {
      state.theme = "auto";
    } else {
      state.theme = "light";
    }
    state.lightThemeDefaultApplied = true;
    // Deleted-list order: default order unless the user picked deletion time.
    state.deletedSort = (raw.deletedSort === "deletedAt") ? "deletedAt" : "default";
    state.reorderDemoSeen = raw.reorderDemoSeen === true;
    // The same-name notice is silenced for one day only; a stale or
    // broken date never silences today.
    var suppressed = validDateKey(raw.noticeSuppressedDate);
    state.noticeSuppressedDate =
      (suppressed && suppressed === todayKey(now)) ? suppressed : null;
    state.initialKindsAssigned = true;
    // A missing or broken lastOpenedDate (old saved data / backup)
    // stays null so the first open of this version just records
    // today, without reviving or unchecking anything.
    state.lastOpenedDate = validDateKey(raw.lastOpenedDate);
    return state;
  }

  // ----- 今日だけ外す（次回復活） -----
  // Move one item into its store's deleted list, remembering its
  // neighbours so it can return to its original spot later.
  // reviveNext marks 今日だけ外す: it comes back by itself at
  // shopping completion or on the next day's first open. Either
  // way the check comes off as it moves, so a restored item is
  // always unchecked. Returns the entry, or null if the item is
  // not in the store.
  function moveItemToDeleted(store, item, reviveNext, nowMs) {
    if (!store || !item) return null;
    var list = store.items;
    var idx = list.indexOf(item);
    if (idx < 0) return null;
    var entry = {
      id: item.id,
      text: item.text,
      done: false,
      defaultIndex: validDefaultIndex(item.defaultIndex),
      index: idx,
      prevId: idx > 0 ? list[idx - 1].id : null,
      nextId: idx < list.length - 1 ? list[idx + 1].id : null,
      ord: (typeof item.ord === "number") ? item.ord : idx,
      deletedAt: (typeof nowMs === "number" && isFinite(nowMs))
        ? nowMs : Date.now(),
      reviveNext: !!reviveNext
    };
    list.splice(idx, 1);
    store.deleted.push(entry);
    return entry;
  }

  // Insert one deleted entry back into its store at its original
  // spot: the gap its position key left, else just before the item
  // that used to follow it, else just after the one that used to
  // precede it, else at its old index (clamped). Pure state change;
  // callers save and render. Returns false if it is no longer in
  // the deleted list. The entry's saved check state is kept, which
  // only matters for entries saved by older versions: newly moved
  // entries are already unchecked.
  function insertDeletedEntry(store, entry) {
    if (!store || !entry) return false;
    var di = store.deleted.indexOf(entry);
    if (di < 0) return false;
    store.deleted.splice(di, 1);
    var list = store.items;
    var insertAt = -1;
    if (typeof entry.ord === "number") {
      insertAt = list.length;
      for (var k = 0; k < list.length; k++) {
        if (typeof list[k].ord === "number" && list[k].ord > entry.ord) {
          insertAt = k; break;
        }
      }
    }
    if (insertAt < 0 && entry.nextId) {
      for (var i = 0; i < list.length; i++) {
        if (list[i].id === entry.nextId) { insertAt = i; break; }
      }
    }
    if (insertAt < 0 && entry.prevId) {
      for (var j = 0; j < list.length; j++) {
        if (list[j].id === entry.prevId) { insertAt = j + 1; break; }
      }
    }
    if (insertAt < 0) {
      insertAt = Math.min(
        (typeof entry.index === "number") ? entry.index : list.length,
        list.length);
    }
    // Keep the original position key when it still fits between the
    // new neighbours; otherwise take a key between them so keys
    // stay ordered.
    var before = insertAt > 0 ? list[insertAt - 1].ord : null;
    var after = insertAt < list.length ? list[insertAt].ord : null;
    var ord = entry.ord;
    if (typeof ord !== "number" ||
        (typeof before === "number" && ord <= before) ||
        (typeof after === "number" && ord >= after)) {
      if (typeof before === "number" && typeof after === "number") {
        ord = (before + after) / 2;
      } else if (typeof before === "number") ord = before + 1;
      else if (typeof after === "number") ord = after - 1;
      else ord = 0;
    }
    list.splice(insertAt, 0, {
      id: entry.id, text: entry.text, done: !!entry.done, ord: ord,
      defaultIndex: validDefaultIndex(entry.defaultIndex)
    });
    return true;
  }

  // Bring one store back for next time: 今日だけ外した品物 return,
  // every check in that store comes off, and today's silenced
  // same-name notice is cleared. Other stores and plain ✕した品物
  // are left exactly as they are. Pure state change; callers save,
  // render, and tell the user.
  function reviveStoreForNextTime(state, store, now) {
    var waiting = store.deleted.filter(function (entry) {
      return entry.reviveNext;
    });
    var restored = 0;
    // Newest first, like 全部戻す, so neighbours settle in order.
    waiting.slice().reverse().forEach(function (entry) {
      if (insertDeletedEntry(store, entry)) restored++;
    });
    var unchecked = store.items.filter(function (it) {
      return it.done;
    }).length;
    store.items.forEach(function (it) { it.done = false; });
    // Any recorded silenced date is cleared; on a new day it is
    // yesterday's, which is exactly the expiry worth announcing.
    var noticeCleared = !!(state && state.noticeSuppressedDate);
    if (state) state.noticeSuppressedDate = null;
    return { store: store, restored: restored, unchecked: unchecked,
             noticeCleared: noticeCleared };
  }

  function currentStoreOf(state) {
    if (!state || !Array.isArray(state.stores) || !state.stores.length) {
      return null;
    }
    for (var i = 0; i < state.stores.length; i++) {
      if (state.stores[i].id === state.currentStoreId) {
        return state.stores[i];
      }
    }
    return state.stores[0];
  }

  // A new day revives only the store that opens first that day
  // (the current store when the page loads or comes back to the
  // front): its 今日だけ外した品物 return and its checks all come
  // off. Switching stores later that day revives nothing, because
  // lastOpenedDate is already today; other stores keep their
  // checks and their 今日だけ外した品物. Old data with no recorded
  // day (or a future day from a moved clock) just records today
  // and revives nothing. Returns null when nothing changed, else
  // { changed:true, newDay:boolean, ... } for the caller to save,
  // render, and announce.
  function applyNewDayIfNeeded(state, now) {
    if (!state || !currentStoreOf(state)) return null;
    var today = todayKey(now);
    var last = validDateKey(state.lastOpenedDate);
    if (last === today) {
      // Still drop a stale silence (clock moved, imported backup).
      if (state.noticeSuppressedDate &&
          state.noticeSuppressedDate !== today) {
        state.noticeSuppressedDate = null;
        return { changed: true, newDay: false };
      }
      return null;
    }
    state.lastOpenedDate = today;
    if (!last || last > today) {
      if (state.noticeSuppressedDate &&
          state.noticeSuppressedDate !== today) {
        state.noticeSuppressedDate = null;
      }
      return { changed: true, newDay: false };
    }
    var info = reviveStoreForNextTime(state, currentStoreOf(state), now);
    info.changed = true;
    info.newDay = true;
    return info;
  }

  // Duplicates to flag in the ✕した品物 list: a deleted name that is
  // also in the current list, or that appears more than once in the
  // deleted list itself. Names match exactly, ignoring surrounding
  // spaces, like the same-name check elsewhere. Returns one entry
  // per deleted entry, in the same order.
  function duplicateInfoForDeleted(items, deletedEntries) {
    var listCounts = Object.create(null);
    (items || []).forEach(function (it) {
      var key = it.text.trim();
      listCounts[key] = (listCounts[key] || 0) + 1;
    });
    var deletedCounts = Object.create(null);
    (deletedEntries || []).forEach(function (entry) {
      var key = entry.text.trim();
      deletedCounts[key] = (deletedCounts[key] || 0) + 1;
    });
    return (deletedEntries || []).map(function (entry) {
      var key = entry.text.trim();
      var inListCount = listCounts[key] || 0;
      var inDeletedCount = deletedCounts[key] || 0;
      return {
        inList: inListCount > 0,
        inListCount: inListCount,
        inDeletedCount: inDeletedCount,
        isDuplicate: inListCount > 0 || inDeletedCount > 1
      };
    });
  }

  // ----- おつかいQRのデータ形式 -----
  // URLの #otsukai= の後ろに、店名と品物名・順番だけを入れる。
  // チェック状態・✕した品物・色テーマは含めない。
  // 最初の36個の品物は番号で表してQRを粗く保ち、それ以外は
  // UTF-8のまま入れる（「100均」の10個の品物もこちら）。全体はQRの
  // 英数字モードで使える43文字に変換してURLの#以降に載せる
  // （base64よりQRが粗く保てる）。形式は旧版とまったく同じ。
  function utf8Encode(str) {
    if (typeof TextEncoder !== "undefined") {
      return Array.from(new TextEncoder().encode(str));
    }
    var bin = unescape(encodeURIComponent(str));
    var bytes = [];
    for (var i = 0; i < bin.length; i++) bytes.push(bin.charCodeAt(i));
    return bytes;
  }
  function utf8Decode(bytes) {
    if (typeof TextDecoder !== "undefined") {
      return new TextDecoder("utf-8", { fatal: true }).decode(new Uint8Array(bytes));
    }
    var bin = "";
    bytes.forEach(function (b) { bin += String.fromCharCode(b); });
    return decodeURIComponent(escape(bin));
  }
  // QRの英数字モードで使える文字のうち、URLの#以降にそのまま置ける43文字
  var OTSUKAI_ALPHABET = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ$*+-./:";
  function bytesToBase43(bytes) {
    var digits = [0];
    bytes.forEach(function (byte) {
      var carry = byte;
      for (var i = 0; i < digits.length; i++) {
        carry += digits[i] * 256;
        digits[i] = carry % 43;
        carry = Math.floor(carry / 43);
      }
      while (carry > 0) {
        digits.push(carry % 43);
        carry = Math.floor(carry / 43);
      }
    });
    return digits.reverse().map(function (d) {
      return OTSUKAI_ALPHABET.charAt(d);
    }).join("");
  }
  function base43ToBytes(text) {
    if (!text || text.length > 1400) return null;
    var bytes = [0];
    for (var i = 0; i < text.length; i++) {
      var digit = OTSUKAI_ALPHABET.indexOf(text.charAt(i));
      if (digit < 0) return null;
      var carry = digit;
      for (var j = 0; j < bytes.length; j++) {
        carry += bytes[j] * 43;
        bytes[j] = carry % 256;
        carry = Math.floor(carry / 256);
      }
      while (carry > 0) {
        bytes.push(carry % 256);
        carry = Math.floor(carry / 256);
      }
    }
    return bytes.reverse();
  }
  function charCount(str) { return Array.from(str).length; }

  function encodeOtsukaiData(storeName, itemNames) {
    var bytes = [1];
    var nameBytes = utf8Encode(storeName);
    bytes.push(nameBytes.length);
    bytes = bytes.concat(nameBytes);
    bytes.push(itemNames.length);
    itemNames.forEach(function (name) {
      var idx = DEFAULT_ITEMS.indexOf(name);
      if (idx >= 0 && idx < 128) {
        bytes.push(128 + idx);
      } else {
        var itemBytes = utf8Encode(name);
        bytes.push(0, itemBytes.length);
        bytes = bytes.concat(itemBytes);
      }
    });
    return bytesToBase43(bytes);
  }

  // 壊れた・不正なデータは null を返し、既存データには触らない。
  function decodeOtsukaiData(text) {
    var bytes = base43ToBytes(text);
    if (!bytes || bytes.length < 3 || bytes[0] !== 1) return null;
    var pos = 1;
    var readText = function () {
      if (pos >= bytes.length) return null;
      var len = bytes[pos++];
      if (len === 0 || pos + len > bytes.length) return null;
      var slice = bytes.slice(pos, pos + len);
      pos += len;
      try { return utf8Decode(slice); } catch (e) { return null; }
    };
    var storeName = readText();
    if (storeName === null || charCount(storeName) > 30) return null;
    if (pos >= bytes.length) return null;
    var count = bytes[pos++];
    if (count < 1 || count > 220) return null;
    var items = [];
    var totalChars = 0;
    for (var i = 0; i < count; i++) {
      if (pos >= bytes.length) return null;
      var marker = bytes[pos++];
      var name;
      if (marker >= 128) {
        var idx = marker - 128;
        if (idx >= DEFAULT_ITEMS.length) return null;
        name = DEFAULT_ITEMS[idx];
      } else if (marker === 0) {
        name = readText();
        if (name === null) return null;
      } else {
        return null;
      }
      if (!name.trim() || charCount(name) > 60) return null;
      totalChars += charCount(name);
      if (totalChars > 240) return null;
      items.push(name);
    }
    if (pos !== bytes.length) return null;
    return { name: storeName, items: items };
  }

  var api = {
    STORAGE_KEY: STORAGE_KEY,
    DEMO_STORAGE_KEY: DEMO_STORAGE_KEY,
    APP_VERSION: APP_VERSION,
    DEFAULT_ITEMS: DEFAULT_ITEMS,
    HYAKUEN_ITEMS: HYAKUEN_ITEMS,
    INITIAL_STORE_IDS: INITIAL_STORE_IDS,
    STORE_COLORS: STORE_COLORS,
    validDefaultIndex: validDefaultIndex,
    inferDefaultIndex: inferDefaultIndex,
    validInitialKind: validInitialKind,
    initialKindFromId: initialKindFromId,
    initialKindOf: initialKindOf,
    initialItemsForKind: initialItemsForKind,
    makeItem: makeItem,
    makeInitialItems: makeInitialItems,
    validStoreColor: validStoreColor,
    storeColorLabel: storeColorLabel,
    makeStore: makeStore,
    todayKey: todayKey,
    validDateKey: validDateKey,
    isNoticeSuppressed: isNoticeSuppressed,
    validAppVersion: validAppVersion,
    sanitizeDemoState: sanitizeDemoState,
    shouldShowReorderDemoOnOpen: shouldShowReorderDemoOnOpen,
    demoStateForVersion: demoStateForVersion,
    defaultState: defaultState,
    sanitizeState: sanitizeState,
    moveItemToDeleted: moveItemToDeleted,
    insertDeletedEntry: insertDeletedEntry,
    reviveStoreForNextTime: reviveStoreForNextTime,
    applyNewDayIfNeeded: applyNewDayIfNeeded,
    duplicateInfoForDeleted: duplicateInfoForDeleted,
    charCount: charCount,
    encodeOtsukaiData: encodeOtsukaiData,
    decodeOtsukaiData: decodeOtsukaiData
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
  global.OkaimonoLogic = api;
})(typeof window !== "undefined" ? window : globalThis);
