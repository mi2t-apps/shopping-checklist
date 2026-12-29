/*
 * Tests for assets/logic.js. Run with: node assets/logic.test.js
 * Not loaded by the page.
 */
"use strict";
const assert = require("node:assert");
const L = require("./logic.js");

let passed = 0;
function test(name, fn) {
  fn();
  passed++;
  console.log("ok - " + name);
}
function names(store) { return store.items.map((it) => it.text); }
function clone(v) { return JSON.parse(JSON.stringify(v)); }
// What an older version keeps when it reads and re-saves new data:
// store id/name/color/hideDone/items/deleted, theme, current store,
// deletedSort, reorderDemoSeen. initialKind, initialKindsAssigned,
// noticeSuppressedDate, lastOpenedDate, and each deleted entry's
// reviveNext flag are dropped.
function throughOldVersion(state) {
  return {
    version: 2,
    theme: state.theme,
    lightThemeDefaultApplied: true,
    deletedSort: state.deletedSort,
    reorderDemoSeen: state.reorderDemoSeen,
    currentStoreId: state.currentStoreId,
    stores: state.stores.map((st) => ({
      id: st.id, name: st.name, color: st.color, hideDone: st.hideDone,
      items: clone(st.items),
      deleted: st.deleted.map((entry) => {
        const kept = clone(entry);
        delete kept.reviveNext;
        return kept;
      })
    }))
  };
}

test("new visitor starts with いつもの店 36 + 100均 10", () => {
  const s = L.defaultState();
  assert.strictEqual(s.version, 2);
  assert.strictEqual(s.stores.length, 2);
  assert.strictEqual(s.stores[0].name, "いつもの店");
  assert.deepStrictEqual(names(s.stores[0]), L.DEFAULT_ITEMS);
  assert.strictEqual(L.DEFAULT_ITEMS.length, 36);
  assert.strictEqual(s.stores[1].name, "100均");
  assert.deepStrictEqual(names(s.stores[1]), [
    "付箋", "ボールペン", "封筒", "収納ケース", "フック",
    "ジッパー付き袋", "スポンジ", "掃除用シート",
    "ウェットティッシュ", "充電ケーブル"
  ]);
  assert.notStrictEqual(s.stores[0].color, s.stores[1].color);
  assert.strictEqual(s.currentStoreId, s.stores[0].id);
  assert.strictEqual(L.initialKindOf(s.stores[0]), "usual");
  assert.strictEqual(L.initialKindOf(s.stores[1]), "hyakuen");
  assert.strictEqual(s.noticeSuppressedDate, null);
  assert.strictEqual(s.lastOpenedDate, L.todayKey());
});

test("existing version 2 data gains no 100均; usual migrates", () => {
  const old = {
    version: 2, theme: "dark", lightThemeDefaultApplied: true,
    currentStoreId: "s-old-usual",
    stores: [
      { id: "s-old-usual", name: "いつもの店", color: "yamabuki",
        hideDone: false,
        items: [{ id: "a", text: "米", done: true, ord: 0, defaultIndex: 0 }],
        deleted: [{ id: "b", text: "パン", done: false, defaultIndex: 1,
                    index: 1, ord: 1, deletedAt: 123 }] },
      { id: "s-old-added", name: "ドラッグストア", color: "mint",
        hideDone: true,
        items: [{ id: "c", text: "目薬", done: false, ord: 0 }],
        deleted: [] }
    ]
  };
  const s = L.sanitizeState(clone(old));
  assert.strictEqual(s.stores.length, 2);
  assert.ok(!s.stores.some((st) => st.name === "100均"));
  assert.strictEqual(L.initialKindOf(s.stores[0]), "usual");
  assert.strictEqual(s.stores[0].id, L.INITIAL_STORE_IDS.usual);
  assert.strictEqual(L.initialKindOf(s.stores[1]), null);
  assert.strictEqual(s.stores[1].id, "s-old-added");
  // current store follows the migrated id; data is untouched
  assert.strictEqual(s.currentStoreId, L.INITIAL_STORE_IDS.usual);
  assert.strictEqual(s.theme, "dark");
  assert.strictEqual(s.stores[0].items[0].done, true);
  assert.strictEqual(s.stores[0].deleted[0].text, "パン");
  assert.strictEqual(s.stores[1].hideDone, true);
  assert.deepStrictEqual(
    L.initialItemsForKind(L.initialKindOf(s.stores[0])), L.DEFAULT_ITEMS);
  assert.strictEqual(L.initialItemsForKind(L.initialKindOf(s.stores[1])), null);
});

test("renamed usual in old data still migrates (first store)", () => {
  const s = L.sanitizeState({
    version: 2,
    stores: [
      { id: "x1", name: "近所のスーパー", color: "pink", items: [], deleted: [] },
      { id: "x2", name: "100均", color: "sky", items: [], deleted: [] }
    ]
  });
  assert.strictEqual(L.initialKindOf(s.stores[0]), "usual");
  // A self-added 100均 in old data is not the initial 100均.
  assert.strictEqual(L.initialKindOf(s.stores[1]), null);
});

test("version 1 single list becomes usual only, no 100均", () => {
  const s = L.sanitizeState({
    version: 1, theme: "auto",
    items: [{ id: "a", text: "たまご", done: false, ord: 0 }],
    deleted: [], hideDone: false
  });
  assert.strictEqual(s.stores.length, 1);
  assert.strictEqual(s.stores[0].name, "いつもの店");
  assert.strictEqual(L.initialKindOf(s.stores[0]), "usual");
  assert.strictEqual(s.theme, "light");
});

test("new -> old -> new keeps initial identity and major data", () => {
  const s = L.defaultState();
  s.stores[0].name = "いつものスーパー"; // renamed initial stores
  s.stores[1].name = "百均ショップ";
  s.stores[1].items[0].done = true;
  s.stores.push(L.makeStore("追加した店",
    [L.makeItem("目薬", 0)], [], false, "mint"));
  s.currentStoreId = s.stores[1].id;
  s.theme = "dark";
  s.noticeSuppressedDate = L.todayKey();
  const back = L.sanitizeState(throughOldVersion(clone(s)));
  assert.strictEqual(back.stores.length, 3);
  assert.strictEqual(L.initialKindOf(back.stores[0]), "usual");
  assert.strictEqual(L.initialKindOf(back.stores[1]), "hyakuen");
  assert.strictEqual(L.initialKindOf(back.stores[2]), null);
  assert.deepStrictEqual(names(back.stores[1]), L.HYAKUEN_ITEMS);
  assert.strictEqual(back.stores[1].items[0].done, true);
  assert.strictEqual(back.currentStoreId, back.stores[1].id);
  assert.strictEqual(back.theme, "dark");
  assert.strictEqual(back.stores[1].color, "sky");
  // The silenced date is a new-only setting; dropping it is fine.
  assert.strictEqual(back.noticeSuppressedDate, null);
});

test("deleted initial store is not reassigned while marker present", () => {
  const s = L.defaultState();
  s.stores = s.stores.filter((st) => L.initialKindOf(st) !== "usual");
  s.stores.push(L.makeStore("追加した店", [], [], false, "pink"));
  s.currentStoreId = s.stores[0].id;
  const back = L.sanitizeState(clone(s));
  assert.ok(!back.stores.some((st) => L.initialKindOf(st) === "usual"));
  assert.strictEqual(L.initialKindOf(back.stores[0]), "hyakuen");
  assert.strictEqual(L.initialKindOf(back.stores[1]), null);
});

test("duplicate kind claims: first wins, loser gets a fresh id", () => {
  const s = L.defaultState();
  const impostor = clone(s.stores[1]);
  impostor.name = "100均のコピー";
  s.stores.push(impostor);
  const back = L.sanitizeState(clone(s));
  assert.strictEqual(L.initialKindOf(back.stores[1]), "hyakuen");
  assert.strictEqual(L.initialKindOf(back.stores[2]), null);
  assert.notStrictEqual(back.stores[2].id, L.INITIAL_STORE_IDS.hyakuen);
  // And it stays an added store on the next round trip.
  const again = L.sanitizeState(clone(back));
  assert.strictEqual(L.initialKindOf(again.stores[2]), null);
});

test("restore items per kind; added/copy/QR stores go empty", () => {
  assert.deepStrictEqual(
    L.makeInitialItems("usual").map((it) => it.text), L.DEFAULT_ITEMS);
  assert.deepStrictEqual(
    L.makeInitialItems("hyakuen").map((it) => it.text), L.HYAKUEN_ITEMS);
  assert.deepStrictEqual(L.makeInitialItems(null), []);
  const added = L.makeStore("コピーした店", [], [], false, "mint");
  assert.strictEqual(L.initialKindOf(added), null);
});

test("notice suppression is today only", () => {
  const today = new Date(2026, 11, 27, 12, 0, 0);
  const raw = clone(L.defaultState());
  raw.noticeSuppressedDate = "2026-12-27";
  assert.strictEqual(
    L.sanitizeState(clone(raw), today).noticeSuppressedDate, "2026-12-27");
  raw.noticeSuppressedDate = "2026-12-26";
  assert.strictEqual(
    L.sanitizeState(clone(raw), today).noticeSuppressedDate, null);
  raw.noticeSuppressedDate = "not-a-date";
  assert.strictEqual(
    L.sanitizeState(clone(raw), today).noticeSuppressedDate, null);
  assert.strictEqual(L.todayKey(today), "2026-12-27");
  assert.ok(L.isNoticeSuppressed(
    { noticeSuppressedDate: "2026-12-27" }, today));
  assert.ok(!L.isNoticeSuppressed(
    { noticeSuppressedDate: "2026-12-26" }, today));
});

test("duplicate info for the deleted list", () => {
  const items = [{ text: "米" }, { text: "パン" }];
  const deleted = [
    { text: "米" },        // also in the list
    { text: "牛乳" },      // twice in deleted
    { text: " 牛乳 " },    // trimmed match
    { text: "パン" },      // in list and twice in deleted
    { text: "パン" },
    { text: "たまご" }     // no duplicate
  ];
  const info = L.duplicateInfoForDeleted(items, deleted);
  assert.deepStrictEqual(info.map((i) => i.isDuplicate),
    [true, true, true, true, true, false]);
  assert.strictEqual(info[0].inList, true);
  assert.strictEqual(info[0].inDeletedCount, 1);
  assert.strictEqual(info[1].inList, false);
  assert.strictEqual(info[1].inDeletedCount, 2);
  assert.strictEqual(info[3].inList, true);
  assert.strictEqual(info[3].inDeletedCount, 2);
});

test("おつかいQR format is unchanged from the old version", () => {
  // Payloads produced by the previous version's encoder.
  const usualPayload = "2M8GBAYALQ6BO.L3+2/FG3VRDQWSKE+23G7CHS/1SH$A9";
  assert.strictEqual(
    L.encodeOtsukaiData("いつもの店", ["米", "パン", "バナナ"]),
    usualPayload);
  assert.deepStrictEqual(L.decodeOtsukaiData(usualPayload),
    { name: "いつもの店", items: ["米", "パン", "バナナ"] });
  const hyakuenPayload =
    "11X3KWWF-8PGNM2-XA9PO4GYYQ7GB/VK5PB92JT8X.0P2RX*YBL5/+ZR$VB9." +
    "ZPHTUVH3FVVC0X33T9RD*IE*M:9W7+JR655Z*G2LMGWJ:WFZ+/:JGK+4ONBRD." +
    "$KXDLAK14C1QJD3UFI4PLZXA4Y7787AL2B3X**OZ*4A1G3:H:LFHQH9.BG/" +
    "W-8VIJCP94AZK6EHDJCO66GG-VOPUA$*KFLFT1Y94HJDGVZCQES/07XJ1B6*." +
    "*L520Z.T0V/SY4KY";
  assert.strictEqual(
    L.encodeOtsukaiData("100均", L.HYAKUEN_ITEMS), hyakuenPayload);
  assert.deepStrictEqual(L.decodeOtsukaiData(hyakuenPayload),
    { name: "100均", items: L.HYAKUEN_ITEMS });
  assert.strictEqual(L.decodeOtsukaiData("!!!"), null);
});

test("reorder demo: first open and update show once, same version never", () => {
  const current = L.APP_VERSION;
  assert.strictEqual(L.validAppVersion(current), "2026.12.29.2");
  assert.notStrictEqual(L.DEMO_STORAGE_KEY, L.STORAGE_KEY);
  // Brand-new visitor: no record yet.
  assert.strictEqual(
    L.shouldShowReorderDemoOnOpen(null, current), true);
  assert.strictEqual(
    L.shouldShowReorderDemoOnOpen({ lastSeenVersion: null }, current), true);
  // Existing user updating from the previous preview version.
  assert.strictEqual(
    L.shouldShowReorderDemoOnOpen(
      { lastSeenVersion: "2026.12.27.1" }, current), true);
  // After that one showing, the current version is recorded and
  // reopening the same version does not show it again. Recording
  // the first-open demo the same way is what keeps a brand-new
  // visitor from getting a second, "update" demo.
  const recorded = L.demoStateForVersion(current);
  assert.deepStrictEqual(recorded, { lastSeenVersion: current });
  assert.strictEqual(
    L.shouldShowReorderDemoOnOpen(recorded, current), false);
  // A later version shows it once more.
  assert.strictEqual(
    L.shouldShowReorderDemoOnOpen(recorded, "2027.01.01.1"), true);
  // Broken records are treated as "not seen yet", never as a crash.
  for (const broken of [undefined, 42, "junk", {}, { lastSeenVersion: 7 },
                        { lastSeenVersion: "2026-12-29" }]) {
    assert.deepStrictEqual(
      L.sanitizeDemoState(broken), { lastSeenVersion: null });
    assert.strictEqual(
      L.shouldShowReorderDemoOnOpen(broken, current), true);
  }
  // A plain version string is accepted too.
  assert.deepStrictEqual(
    L.sanitizeDemoState(current), { lastSeenVersion: current });
  assert.strictEqual(L.shouldShowReorderDemoOnOpen(current, current), false);
  assert.strictEqual(L.demoStateForVersion("junk"), null);
  assert.strictEqual(
    L.shouldShowReorderDemoOnOpen(null, "junk"), false);
});

test("demo record is separate from main data and old backups", () => {
  // An old backup (no demo information anywhere in it) still reads
  // with every major field intact, and reading it does not invent
  // or change a demo record.
  const oldBackup = {
    version: 2, theme: "dark", lightThemeDefaultApplied: true,
    deletedSort: "deletedAt", reorderDemoSeen: true,
    currentStoreId: "s-added",
    stores: [
      { id: L.INITIAL_STORE_IDS.usual, name: "いつものスーパー",
        color: "pink", hideDone: true,
        items: [{ id: "a", text: "米", done: true, ord: 0, defaultIndex: 0 },
                { id: "b", text: "バナナ", done: false, ord: 1 }],
        deleted: [{ id: "c", text: "パン", done: false, defaultIndex: 1,
                    index: 1, ord: 1, deletedAt: 456 }] },
      { id: "s-added", name: "ドラッグストア", color: "mint",
        hideDone: false,
        items: [{ id: "d", text: "目薬", done: false, ord: 0 }],
        deleted: [] }
    ]
  };
  const demoBefore = { lastSeenVersion: L.APP_VERSION };
  const s = L.sanitizeState(clone(oldBackup));
  assert.strictEqual(s.theme, "dark");
  assert.strictEqual(s.deletedSort, "deletedAt");
  assert.strictEqual(s.currentStoreId, "s-added");
  assert.strictEqual(L.initialKindOf(s.stores[0]), "usual");
  assert.strictEqual(s.stores[0].name, "いつものスーパー");
  assert.strictEqual(s.stores[0].color, "pink");
  assert.strictEqual(s.stores[0].hideDone, true);
  assert.deepStrictEqual(names(s.stores[0]), ["米", "バナナ"]);
  assert.strictEqual(s.stores[0].items[0].done, true);
  assert.strictEqual(s.stores[0].deleted[0].text, "パン");
  assert.strictEqual(s.stores[1].color, "mint");
  // The demo record is not part of the main data / backup shape.
  assert.ok(!("lastSeenVersion" in s));
  assert.ok(!JSON.stringify(s).includes("lastSeenVersion"));
  assert.deepStrictEqual(demoBefore, { lastSeenVersion: L.APP_VERSION });
  assert.strictEqual(
    L.shouldShowReorderDemoOnOpen(demoBefore, L.APP_VERSION), false);
  // New -> old -> new: the old version re-saves only the main data;
  // the separate demo record is untouched, so the same version
  // does not show the demo again, and major data survives.
  const back = L.sanitizeState(throughOldVersion(clone(s)));
  assert.deepStrictEqual(names(back.stores[0]), ["米", "バナナ"]);
  assert.strictEqual(back.stores[0].items[0].done, true);
  assert.strictEqual(back.theme, "dark");
  assert.strictEqual(L.initialKindOf(back.stores[0]), "usual");
  assert.strictEqual(
    L.shouldShowReorderDemoOnOpen(demoBefore, L.APP_VERSION), false);
});

test("✕へ移すとチェックが外れる（今日だけ外す・通常とも）", () => {
  for (const reviveNext of [true, false]) {
    const store = L.makeStore("店", [
      L.makeItem("米", 0, 0), L.makeItem("パン", 1, 1), L.makeItem("牛乳", 2, 3)
    ], [], false, "yamabuki");
    store.items[1].done = true; // checked before removing
    const entry = L.moveItemToDeleted(store, store.items[1], reviveNext, 12345);
    assert.strictEqual(entry.done, false);
    assert.strictEqual(entry.reviveNext, reviveNext);
    assert.strictEqual(entry.deletedAt, 12345);
    assert.deepStrictEqual(names(store), ["米", "牛乳"]);
    assert.strictEqual(store.deleted.length, 1);
    // Restoring by hand the same day brings it back unchecked,
    // in its original spot.
    assert.strictEqual(L.insertDeletedEntry(store, entry), true);
    assert.deepStrictEqual(names(store), ["米", "パン", "牛乳"]);
    assert.strictEqual(store.items[1].done, false);
    assert.strictEqual(store.deleted.length, 0);
  }
  const store = L.makeStore("店", [L.makeItem("米", 0)], [], false, "mint");
  assert.strictEqual(
    L.moveItemToDeleted(store, L.makeItem("パン", 1), true), null);
});

test("既存の✕した品物のチェックは一括で外さない", () => {
  const s = L.sanitizeState({
    version: 2, theme: "light", lightThemeDefaultApplied: true,
    initialKindsAssigned: true, lastOpenedDate: "2026-12-29",
    currentStoreId: "s1",
    stores: [{ id: "s1", name: "店", color: "sky", hideDone: false,
      items: [{ id: "a", text: "米", done: true, ord: 0 }],
      deleted: [
        { id: "b", text: "パン", done: true, index: 1, ord: 1, deletedAt: 1 },
        { id: "c", text: "牛乳", done: true, index: 2, ord: 2, deletedAt: 2,
          reviveNext: true }
      ] }]
  }, new Date(2026, 11, 29, 12));
  // Already-deleted checked entries stay as saved; the flag is
  // read when present and defaults to plain deleted when absent.
  assert.strictEqual(s.stores[0].deleted[0].done, true);
  assert.strictEqual(s.stores[0].deleted[0].reviveNext, false);
  assert.strictEqual(s.stores[0].deleted[1].done, true);
  assert.strictEqual(s.stores[0].deleted[1].reviveNext, true);
  assert.strictEqual(s.lastOpenedDate, "2026-12-29");
});

test("買い物完了：今の店だけ復活＋チェック全部外し、他店はそのまま", () => {
  const s = L.defaultState(new Date(2026, 11, 29, 12));
  const a = s.stores[0], b = s.stores[1];
  // Store A: two checked, one 今日だけ外す, one plain ✕.
  a.items[0].done = true; a.items[2].done = true;
  const reviveEntry = L.moveItemToDeleted(a, a.items[1], true, 100);
  const plainEntry = L.moveItemToDeleted(
    a, a.items.find((it) => it.text === "牛乳"), false, 200);
  assert.strictEqual(reviveEntry.text, "パン");
  // Store B: a check and a 今日だけ外す of its own.
  b.items[0].done = true;
  L.moveItemToDeleted(b, b.items[1], true, 300);
  const bNamesBefore = names(b);
  s.noticeSuppressedDate = "2026-12-29";

  const info = L.reviveStoreForNextTime(s, a, new Date(2026, 11, 29, 18));
  assert.strictEqual(info.restored, 1);
  assert.strictEqual(info.unchecked, 2);
  assert.strictEqual(info.noticeCleared, true);
  assert.strictEqual(s.noticeSuppressedDate, null);
  // パン is back in its original spot, everything unchecked,
  // plain ✕した牛乳 stays deleted.
  assert.strictEqual(a.items[1].text, "パン");
  assert.ok(a.items.every((it) => !it.done));
  assert.deepStrictEqual(a.deleted.map((e) => e.text), ["牛乳"]);
  assert.strictEqual(a.deleted[0], plainEntry);
  // Other store untouched: check and 次回復活 both remain.
  assert.deepStrictEqual(names(b), bNamesBefore);
  assert.strictEqual(b.items[0].done, true);
  assert.strictEqual(b.deleted.length, 1);
  assert.strictEqual(b.deleted[0].reviveNext, true);
});

test("翌日：最初に開いた店だけ復活、店を切り替えても他店は戻らない", () => {
  const day1 = new Date(2026, 11, 29, 20);
  const day2 = new Date(2026, 11, 30, 9);
  const s = L.defaultState(day1);
  const a = s.stores[0], b = s.stores[1];
  a.items[0].done = true;
  L.moveItemToDeleted(a, a.items[1], true, 100); // パン 次回復活 (A)
  L.moveItemToDeleted(a, a.items[1], false, 200); // たまご plain ✕ (A)
  b.items[0].done = true;
  L.moveItemToDeleted(b, b.items[1], true, 300); // ボールペン 次回復活 (B)
  s.noticeSuppressedDate = "2026-12-29";
  s.currentStoreId = a.id; // A opens first on day 2

  const info = L.applyNewDayIfNeeded(s, day2);
  assert.strictEqual(info.newDay, true);
  assert.strictEqual(info.restored, 1);
  assert.strictEqual(info.unchecked, 1);
  assert.strictEqual(info.noticeCleared, true);
  assert.strictEqual(s.lastOpenedDate, "2026-12-30");
  assert.strictEqual(s.noticeSuppressedDate, null);
  assert.strictEqual(a.items[1].text, "パン");
  assert.ok(a.items.every((it) => !it.done));
  assert.deepStrictEqual(a.deleted.map((e) => e.text), ["たまご"]);
  // B is exactly as it was.
  assert.strictEqual(b.items[0].done, true);
  assert.strictEqual(b.deleted.length, 1);
  assert.strictEqual(b.deleted[0].reviveNext, true);

  // Switching to B later the same day revives nothing there.
  s.currentStoreId = b.id;
  assert.strictEqual(L.applyNewDayIfNeeded(s, day2), null);
  assert.strictEqual(b.items[0].done, true);
  assert.strictEqual(b.deleted.length, 1);

  // The day after that, B opens first and only B revives.
  const info3 = L.applyNewDayIfNeeded(s, new Date(2026, 11, 31, 9));
  assert.strictEqual(info3.newDay, true);
  assert.strictEqual(info3.restored, 1);
  assert.ok(b.items.every((it) => !it.done));
  assert.strictEqual(b.items[1].text, "ボールペン");
});

test("旧データ・未来日付では翌日復活しない（今日を記録するだけ）", () => {
  const now = new Date(2026, 11, 30, 9);
  // Version 1 backup: no lastOpenedDate, checked items and a
  // checked deleted entry. Reading + first open changes nothing
  // but recording today.
  const v1 = L.sanitizeState({
    version: 1, theme: "light",
    items: [{ id: "a", text: "たまご", done: true, ord: 0 }],
    deleted: [{ id: "b", text: "パン", done: true, index: 1, ord: 1,
                deletedAt: 5 }],
    hideDone: false
  }, now);
  assert.strictEqual(v1.lastOpenedDate, null);
  const info = L.applyNewDayIfNeeded(v1, now);
  assert.deepStrictEqual(info, { changed: true, newDay: false });
  assert.strictEqual(v1.lastOpenedDate, "2026-12-30");
  assert.strictEqual(v1.stores[0].items[0].done, true);
  assert.strictEqual(v1.stores[0].deleted[0].done, true);

  // A future lastOpenedDate (clock moved) never revives either.
  const s = L.defaultState(now);
  s.stores[0].items[0].done = true;
  L.moveItemToDeleted(s.stores[0], s.stores[0].items[1], true, 100);
  s.lastOpenedDate = "2027-01-05";
  const future = L.applyNewDayIfNeeded(s, now);
  assert.strictEqual(future.newDay, false);
  assert.strictEqual(s.lastOpenedDate, "2026-12-30");
  assert.strictEqual(s.stores[0].items[0].done, true);
  assert.strictEqual(s.stores[0].deleted.length, 1);

  // Same day: nothing changes, except a stale silenced date drops.
  assert.strictEqual(L.applyNewDayIfNeeded(s, now), null);
  s.noticeSuppressedDate = "2026-12-29";
  assert.deepStrictEqual(L.applyNewDayIfNeeded(s, now),
    { changed: true, newDay: false });
  assert.strictEqual(s.noticeSuppressedDate, null);
  assert.strictEqual(s.stores[0].items[0].done, true);
});

test("新版→旧版→新版でも店・品物・順番・チェック・✕・色・テーマが残る", () => {
  const s = L.defaultState(new Date(2026, 11, 29, 12));
  s.theme = "dark";
  s.stores[0].items[0].done = true;
  L.moveItemToDeleted(s.stores[0], s.stores[0].items[1], true, 100);
  L.moveItemToDeleted(s.stores[1], s.stores[1].items[0], false, 200);
  s.currentStoreId = s.stores[1].id;
  const back = L.sanitizeState(throughOldVersion(clone(s)),
    new Date(2026, 11, 29, 13));
  assert.strictEqual(back.version, 2);
  assert.strictEqual(back.theme, "dark");
  assert.strictEqual(back.currentStoreId, back.stores[1].id);
  assert.strictEqual(back.stores[0].color, "yamabuki");
  assert.strictEqual(back.stores[1].color, "sky");
  assert.strictEqual(back.stores[0].items[0].done, true);
  assert.deepStrictEqual(names(back.stores[0]).slice(0, 3),
    ["米", "たまご", "牛乳"]);
  assert.deepStrictEqual(back.stores[0].deleted.map((e) => e.text), ["パン"]);
  assert.deepStrictEqual(back.stores[1].deleted.map((e) => e.text), ["付箋"]);
  // The additive fields are the only loss, and losing them is
  // safe: no revival is invented on the next open.
  assert.strictEqual(back.stores[0].deleted[0].reviveNext, false);
  assert.strictEqual(back.lastOpenedDate, null);
  const info = L.applyNewDayIfNeeded(back, new Date(2026, 11, 30, 9));
  assert.strictEqual(info.newDay, false);
  assert.strictEqual(back.stores[0].items[0].done, true);
  assert.strictEqual(back.stores[0].deleted.length, 1);
});

console.log(passed + " tests passed");
