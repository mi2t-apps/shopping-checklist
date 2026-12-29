(function(){
  "use strict";
  // Pure logic (defaults, saved-data rules, QR data format) lives in
  // assets/logic.js; this file is the screen code only.
  var L = window.OkaimonoLogic;
  var STORAGE_KEY = L.STORAGE_KEY;
  var DEMO_STORAGE_KEY = L.DEMO_STORAGE_KEY;
  var APP_VERSION = L.APP_VERSION;
  var DEFAULT_ITEMS = L.DEFAULT_ITEMS;
  var HYAKUEN_ITEMS = L.HYAKUEN_ITEMS;
  var STORE_COLORS = L.STORE_COLORS;
  var validDefaultIndex = L.validDefaultIndex;
  var inferDefaultIndex = L.inferDefaultIndex;
  var validStoreColor = L.validStoreColor;
  var storeColorLabel = L.storeColorLabel;
  var makeItem = L.makeItem;
  var makeStore = L.makeStore;
  var defaultState = L.defaultState;
  var sanitize = L.sanitizeState;
  var charCount = L.charCount;
  var encodeOtsukaiData = L.encodeOtsukaiData;
  var decodeOtsukaiData = L.decodeOtsukaiData;
  var migratedOnLoad = false;
  function load(){
    try{
      var saved = localStorage.getItem(STORAGE_KEY);
      if(saved){
        var raw = JSON.parse(saved);
        var parsed = sanitize(raw);
        if(parsed){
          // Write migrations back right away so they are settled even
          // if nothing else changes: old single-list data moving to
          // the store format, the theme moving from the old "auto"
          // default (or no saved theme) to "light", the initial
          // store identity (kind + fixed id) being assigned to the
          // original 「いつもの店」, a stale same-name notice
          // date being cleared, and lastOpenedDate being recorded
          // for the next-day revival. Once lightThemeDefaultApplied is
          // saved, an "auto" the user picks afterwards stays "auto".
          // Existing data never gains a 「100均」 store here; only
          // a brand-new visitor (no saved data at all) starts with it.
          if(!raw || !Array.isArray(raw.stores) ||
             raw.lightThemeDefaultApplied !== true ||
             raw.initialKindsAssigned !== true ||
             !("lastOpenedDate" in raw) ||
             (raw.noticeSuppressedDate &&
              raw.noticeSuppressedDate !== parsed.noticeSuppressedDate) ||
             raw.stores.some(function(st){
               return !st || !validStoreColor(st.color) ||
                 !("initialKind" in st);
             })){
            migratedOnLoad = true;
          }
          return parsed;
        }
      } else {
        // Brand-new visitor: settle the two initial stores right
        // away, so 「100均」 is part of the saved state from the
        // first open instead of depending on a later action.
        migratedOnLoad = true;
      }
    }catch(e){}
    return defaultState();
  }

  var state = load();
  if(!state.currentStoreId && state.stores.length) state.currentStoreId = state.stores[0].id;
  function save(){
    try{ localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); }catch(e){}
  }
  // The migrated / new-day state is written back at startup,
  // before the first render, once applyNewDayIfNeeded has settled
  // lastOpenedDate (see the bottom of this file).

  function cur(){
    for(var i = 0; i < state.stores.length; i++){
      if(state.stores[i].id === state.currentStoreId) return state.stores[i];
    }
    return state.stores[0];
  }
  function currentList(){ return cur().items; }

  // First color no store uses yet; if all are used, the least-used one.
  function suggestedStoreColor(){
    var counts = {};
    STORE_COLORS.forEach(function(c){ counts[c.id] = 0; });
    state.stores.forEach(function(st){
      var c = validStoreColor(st.color) || "yamabuki";
      counts[c]++;
    });
    var best = STORE_COLORS[0].id;
    STORE_COLORS.forEach(function(c){
      if(counts[c.id] < counts[best]) best = c.id;
    });
    return best;
  }

  // Fresh, independent copies of a store's current items, in the same
  // order and all unchecked. The source store's checks and its deleted
  // items are not copied, and later edits on either side stay separate.
  function copiedItemsFrom(source){
    return source.items.map(function(it, i){
      var di = validDefaultIndex(it.defaultIndex);
      if(di === null) di = inferDefaultIndex(it.text);
      return makeItem(it.text, i, di);
    });
  }

  var $ = function(id){ return document.getElementById(id); };
  var itemsEl = $("items"), emptyEl = $("empty");
  var editingId = null, editingDraft = "";
  var justCheckedId = null;

  // ---------- 「今日はこのお知らせを出さない」 ----------
  // One switch for every item and every store, for today only.
  // Cleared by the 「出す」 button, by shopping completion, and by
  // the next day.
  function isNoticeSuppressed(){
    return L.isNoticeSuppressed(state);
  }
  function renderNoticeBar(){
    var suppressed = isNoticeSuppressed();
    $("noticeBar").hidden = !suppressed;
    var box = $("sameNameSuppressToday");
    if(box) box.checked = suppressed;
    var note = $("sameNameSuppressNote");
    if(note){
      note.textContent = suppressed
        ? "今日は次から出しません。上部の「出す」で戻せます"
        : "すべての品物まとめて、次から今日は出しません";
    }
  }
  function setNoticeSuppressed(on){
    state.noticeSuppressedDate = on ? L.todayKey() : null;
    save();
    renderNoticeBar();
  }
  // Tell the user what the next-day revival did, when it did
  // anything worth mentioning.
  function tellNewDayRevival(info){
    if(!info || !info.newDay) return;
    if(!info.restored && !info.unchecked && !info.noticeCleared) return;
    var parts = ["翌日になったので「" + info.store.name + "」を次回用に戻しました"];
    if(info.restored) parts.push("今日だけ外した" + info.restored + "件も戻しました");
    if(info.unchecked) parts.push("チェックは全部外しました");
    if(info.noticeCleared) parts.push("他のリストのお知らせも出すように戻しました");
    toast(parts.join("。") + "。", null, null, 5200);
  }
  // First open of a new day revives the store that opens first.
  // Coming back to the front on a later day counts as opening it;
  // staying open across midnight mid-shopping does not interrupt.
  // The same check also drops a stale silenced-notice date.
  function checkNewDayOnReturn(){
    if(document.hidden) return null;
    // Never revive underneath the completion celebration; closing
    // it runs this check again.
    if($("departure").classList.contains("open")) return null;
    var info = L.applyNewDayIfNeeded(state);
    if(info && info.changed){
      if(info.newDay){
        pendingSameName = null;
        editingId = null; editingDraft = "";
      }
      hideSameNamePrompt();
      save(); render(); renderDeleted();
      tellNewDayRevival(info);
    }
    return info;
  }

  function render(){
    // theme (light/dark) and the current store's color
    document.documentElement.dataset.theme = state.theme;
    document.documentElement.dataset.storeColor =
      validStoreColor(cur().color) || "yamabuki";
    document.querySelectorAll(".theme-btn").forEach(function(b){
      b.setAttribute("aria-pressed", b.dataset.themeChoice === state.theme ? "true" : "false");
    });

    renderStoreBar();
    renderNoticeBar();

    $("hideBtn").setAttribute("aria-pressed", cur().hideDone ? "true" : "false");
    $("hideBtn").textContent = cur().hideDone ? "チェックした品物を表示" : "チェックした品物を隠す";
    $("deletedCount").textContent = cur().deleted.length;
    $("deletedBtn").setAttribute("aria-label",
      "✕した品物を戻す画面を開く（" + cur().deleted.length + "件）");

    // items
    itemsEl.innerHTML = "";
    var list = currentList();
    list.forEach(function(item){
      var li = document.createElement("li");
      li.className = "item" + (item.done ? " done" : "") + (item.done && cur().hideDone ? " hidden-done" : "") +
        (item.id === justCheckedId ? " purun" : "");
      li.dataset.id = item.id;

      // inline editing row
      if(item.id === editingId){
        li.classList.add("editing");
        li.classList.remove("hidden-done");
        var editBox = document.createElement("span");
        editBox.className = "box" + (item.done ? " checked" : "");
        editBox.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 12.5 L9.5 18 L20 6"/></svg>';

        var editInput = document.createElement("input");
        editInput.type = "text";
        editInput.className = "edit-input";
        editInput.value = editingDraft;
        editInput.maxLength = 60;
        editInput.autocomplete = "off";
        editInput.setAttribute("enterkeyhint", "done");
        editInput.setAttribute("aria-label", "品物名を編集");

        var saveEdit = function(){
          var newText = editInput.value.trim();
          if(!newText){ toast("名前を入力してね"); editInput.focus(); return; }
          item.text = newText;
          editingId = null; editingDraft = "";
          save(); render();
          toast("「" + newText + "」に変更しました");
        };
        var cancelEdit = function(){
          editingId = null; editingDraft = "";
          render();
        };
        editInput.addEventListener("input", function(){ editingDraft = editInput.value; });
        editInput.addEventListener("keydown", function(e){
          if(e.key === "Enter"){ e.preventDefault(); saveEdit(); }
          else if(e.key === "Escape"){ e.preventDefault(); cancelEdit(); }
        });

        var saveBtn = document.createElement("button");
        saveBtn.type = "button";
        saveBtn.className = "edit-save";
        saveBtn.textContent = "保存";
        saveBtn.addEventListener("click", saveEdit);

        var cancelBtn = document.createElement("button");
        cancelBtn.type = "button";
        cancelBtn.className = "edit-cancel";
        cancelBtn.textContent = "×";
        cancelBtn.setAttribute("aria-label", "編集をやめる");
        cancelBtn.addEventListener("click", cancelEdit);

        // Copy to another store, tucked into the editing row so the
        // everyday item rows stay uncluttered.
        var copyWrap = document.createElement("div");
        copyWrap.className = "copy-wrap";
        var copyToggle = document.createElement("button");
        copyToggle.type = "button";
        copyToggle.className = "copy-toggle";
        copyToggle.textContent = "別の店へコピー";
        copyToggle.setAttribute("aria-expanded", "false");
        var copyList = document.createElement("div");
        copyList.className = "copy-list";
        copyList.hidden = true;
        var copyMsg = document.createElement("div");
        copyMsg.className = "copy-msg";
        copyMsg.hidden = true;
        copyToggle.addEventListener("click", function(){
          var opening = copyList.hidden;
          copyList.hidden = !opening;
          copyToggle.setAttribute("aria-expanded", opening ? "true" : "false");
          if(!opening) return;
          copyList.innerHTML = "";
          var others = state.stores.filter(function(st){ return st.id !== cur().id; });
          if(others.length === 0){
            var note = document.createElement("span");
            note.className = "copy-note";
            note.textContent = "ほかの店がまだないよ。上の「＋店を追加」から増やせるよ。";
            copyList.appendChild(note);
            return;
          }
          others.forEach(function(dest){
            var destBtn = document.createElement("button");
            destBtn.type = "button";
            destBtn.className = "copy-dest";
            destBtn.textContent = dest.name + " へ";
            destBtn.setAttribute("aria-label", "「" + dest.name + "」へコピー");
            destBtn.addEventListener("click", function(){
              var copyText = editInput.value.trim() || item.text;
              var already = dest.items.some(function(it){
                return it.text.trim() === copyText.trim();
              });
              copyMsg.hidden = false;
              if(already){
                copyMsg.textContent = "「" + dest.name + "」にはもう「" + copyText + "」があるよ。";
                return;
              }
              var maxOrd = dest.items.reduce(function(m, it){
                return (typeof it.ord === "number" && it.ord > m) ? it.ord : m;
              }, -1);
              var di = inferDefaultIndex(copyText);
              if(di === null && copyText === item.text) di = validDefaultIndex(item.defaultIndex);
              dest.items.push(makeItem(copyText, maxOrd + 1, di));
              save(); renderStoreBar();
              copyMsg.textContent = "「" + copyText + "」を「" + dest.name + "」へコピーしました。";
              toast("「" + copyText + "」を「" + dest.name + "」へコピーしました");
            });
            copyList.appendChild(destBtn);
          });
        });
        copyWrap.appendChild(copyToggle);
        copyWrap.appendChild(copyList);
        copyWrap.appendChild(copyMsg);

        li.appendChild(editBox); li.appendChild(editInput);
        li.appendChild(saveBtn); li.appendChild(cancelBtn);
        li.appendChild(copyWrap);
        // Scroll-only gesture (no reorder while editing).
        li.addEventListener("pointerdown", function(e){ startGesture(e, item, li); });
        li.addEventListener("contextmenu", function(e){ e.preventDefault(); });
        itemsEl.appendChild(li);
        return;
      }

      var label = document.createElement("label");
      label.className = "check";
      var input = document.createElement("input");
      input.type = "checkbox";
      input.checked = item.done;
      input.setAttribute("aria-label", item.text + "（長押しで並び替え、Alt+上下キーでも移動できます）");
      input.addEventListener("keydown", function(e){
        if(e.altKey && (e.key === "ArrowUp" || e.key === "ArrowDown")){
          e.preventDefault();
          moveItemByKeyboard(item, e.key === "ArrowUp" ? -1 : 1);
        }
      });
      input.addEventListener("change", function(){
        var wasComplete = list.length > 0 && list.every(function(it){ return it.done; });
        item.done = input.checked;
        // Same name still unchecked at another store? Ask gently, but
        // never when unchecking.
        var sameNameTargets = (input.checked && !isNoticeSuppressed())
          ? findSameNameStores(item.text) : [];
        // チェックしたときだけ「ぷるん」。音は鳴らさない。
        justCheckedId = input.checked ? item.id : null;
        save(); render();
        if(justCheckedId){
          var purunId = justCheckedId;
          setTimeout(function(){ if(justCheckedId === purunId) justCheckedId = null; }, 750);
        }
        var nowComplete = list.length > 0 && list.every(function(it){ return it.done; });
        if(!wasComplete && nowComplete){
          scheduleDeparture();
          // Let the celebration play first; ask when it closes.
          if(sameNameTargets.length){
            pendingSameName = { text:item.text, storeIds:sameNameTargets };
          }
        } else if(sameNameTargets.length){
          showSameNamePrompt(item.text, sameNameTargets);
        }
      });
      var box = document.createElement("span");
      box.className = "box";
      box.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 12.5 L9.5 18 L20 6"/></svg>';
      var text = document.createElement("span");
      text.className = "item-text";
      text.textContent = item.text;
      label.appendChild(input); label.appendChild(box); label.appendChild(text);

      var editBtn = document.createElement("button");
      editBtn.type = "button";
      editBtn.className = "edit-btn";
      editBtn.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>';
      editBtn.setAttribute("aria-label", item.text + " を編集（別の店へコピーもできます）");
      editBtn.title = "名前を編集・別の店へコピー";
      editBtn.addEventListener("click", function(){
        editingId = item.id;
        editingDraft = item.text;
        render();
        var field = itemsEl.querySelector(".edit-input");
        if(field){ field.focus(); field.select(); }
      });

      // 上下に動かせる目印。長押しが成立してから現れる（ボタンではない）。
      var dragHint = document.createElement("span");
      dragHint.className = "drag-hint";
      dragHint.setAttribute("aria-hidden", "true");
      dragHint.innerHTML = '<svg viewBox="0 0 24 36" aria-hidden="true"><path d="M5 10 L12 3 L19 10"/><circle cx="9" cy="18" r="1.6" fill="currentColor" stroke="none"/><circle cx="15" cy="18" r="1.6" fill="currentColor" stroke="none"/><path d="M5 26 L12 33 L19 26"/></svg>';

      // 行そのものを長押しで並び替え。鉛筆・✕ボタンから始めた押下は
      // 並び替えにはならず、縦スワイプのスクロールだけになる。
      // 長押し成立後はポインタキャプチャが行へ移るので、ドラッグ中の
      // イベントもここに届く（window 側の処理が予備になる）。
      li.addEventListener("pointerdown", function(e){ startGesture(e, item, li); });
      li.addEventListener("pointermove", onDragMove);
      li.addEventListener("pointerup", onDragUp);
      li.addEventListener("pointercancel", onDragCancel);
      li.addEventListener("lostpointercapture", onDragLostCapture);
      li.addEventListener("contextmenu", function(e){ e.preventDefault(); });

      var del = document.createElement("button");
      del.type = "button";
      del.className = "del";
      del.textContent = "×";
      del.title = "今日だけ外す／✕した品物へ移動";
      del.setAttribute("aria-label",
        item.text + " を外す（今日だけ外すか、✕した品物へ移動するか選べます）");
      del.addEventListener("click", function(){
        openRemoveChoice(item, cur());
      });

      // 並びは 入れ替え目印 → 鉛筆 → ×。目印は長押し成立後にだけ現れ、
      // 鉛筆と×はどちらも40px幅で、間にも少し余白を取って押し分けやすくする。
      li.appendChild(label); li.appendChild(dragHint);
      li.appendChild(editBtn); li.appendChild(del);
      itemsEl.appendChild(li);
    });
    var visible = list.filter(function(it){ return !(it.done && cur().hideDone); }).length;
    emptyEl.hidden = visible > 0;
    if(list.length > 0 && visible === 0){
      emptyEl.innerHTML = '<span class="big" aria-hidden="true">🎉</span>全部チェック済み！<br>お買い物完了です';
    } else if(list.length === 0){
      emptyEl.innerHTML = '<span class="big" aria-hidden="true">🛒</span>';
      var emptyTitle = document.createElement("div");
      emptyTitle.textContent = "「" + cur().name + "」のリストは空っぽです";
      emptyEl.appendChild(emptyTitle);
      var emptyGuide = document.createElement("div");
      emptyGuide.textContent = "下の欄から買うものを追加してね";
      emptyEl.appendChild(emptyGuide);

      var otherStores = state.stores.filter(function(st){ return st.id !== cur().id; });
      if(otherStores.length > 0){
        var copyWrap = document.createElement("div");
        copyWrap.className = "empty-copy";
        var copyToggle = document.createElement("button");
        copyToggle.type = "button";
        copyToggle.className = "empty-copy-btn";
        copyToggle.textContent = "ほかの店から全部コピー";
        copyToggle.setAttribute("aria-expanded", "false");
        copyToggle.setAttribute("aria-controls", "emptyCopyList");
        var copyList = document.createElement("div");
        copyList.className = "empty-copy-list";
        copyList.id = "emptyCopyList";
        copyList.hidden = true;
        copyToggle.addEventListener("click", function(){
          var opening = copyList.hidden;
          copyList.hidden = !opening;
          copyToggle.setAttribute("aria-expanded", opening ? "true" : "false");
        });
        otherStores.forEach(function(source){
          var sourceBtn = document.createElement("button");
          sourceBtn.type = "button";
          sourceBtn.className = "empty-copy-source";
          if(source.items.length > 0){
            sourceBtn.textContent =
              "「" + source.name + "」から全部コピー（" + source.items.length + "個）";
            sourceBtn.setAttribute("aria-label",
              "「" + source.name + "」の品物" + source.items.length + "個を全部コピー");
            sourceBtn.addEventListener("click", function(){
              if(cur().items.length > 0) return;
              // Items only: this store keeps its own color.
              cur().items = copiedItemsFrom(source);
              cur().hideDone = false;
              save(); render();
              toast("「" + source.name + "」から" + source.items.length + "個コピーしました");
            });
          } else {
            sourceBtn.textContent = "「" + source.name + "」は空っぽです";
            sourceBtn.disabled = true;
          }
          copyList.appendChild(sourceBtn);
        });
        copyWrap.appendChild(copyToggle);
        copyWrap.appendChild(copyList);
        var anySourceItems = otherStores.some(function(st){ return st.items.length > 0; });
        if(anySourceItems){
          var usualSource = null;
          otherStores.forEach(function(st){
            if(!usualSource && L.initialKindOf(st) === "usual" &&
               st.items.length > 0) usualSource = st;
          });
          var copyNote = document.createElement("p");
          copyNote.className = "empty-copy-note";
          copyNote.textContent = usualSource
            ? "「" + usualSource.name + "」の品物は、鉛筆マークから1つずつコピーもできます。"
            : "ほかの店の品物は、鉛筆マークから1つずつコピーもできます。";
          copyWrap.appendChild(copyNote);
        }
        emptyEl.appendChild(copyWrap);
      }
    }

    // progress
    var total = list.length;
    var done = list.filter(function(it){ return it.done; }).length;
    var pct = total ? Math.round(done / total * 100) : 0;
    $("barFill").style.width = pct + "%";
    $("progressBar").setAttribute("aria-valuenow", pct);
    $("count").textContent = done + " / " + total;
    $("departureBanner").hidden = !(total > 0 && done === total);

    var remaining = total - done;
    var msg;
    if(total === 0) msg = "買うものを追加してリストを作ろう";
    else if(done === total) msg = "全部そろった！お買い物完了 🎉";
    else if(remaining === 1) msg = "最後の1つ！全部チェックすると…";
    else if(remaining <= 3) msg = "あと" + remaining + "つで全部そろうよ";
    else if(done === 0) msg = "カゴに入れたらチェックしてね";
    else msg = "あと " + remaining + " 個、がんばって！";
    $("heroMsg").textContent = msg;
  }

  var toastTimer = null;
  function toast(text, actionLabel, actionFn, duration){
    hideSameNamePrompt();
    var el = $("toast");
    $("toastText").textContent = text;
    var action = $("toastAction");
    if(actionLabel && actionFn){
      action.textContent = actionLabel;
      action.hidden = false;
      action.onclick = function(){
        clearTimeout(toastTimer);
        el.classList.remove("show");
        actionFn();
      };
      el.classList.add("has-action");
    } else {
      action.hidden = true;
      action.textContent = "";
      action.onclick = null;
      el.classList.remove("has-action");
    }
    el.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function(){ el.classList.remove("show"); }, duration || 2200);
  }

  function hideToast(){
    clearTimeout(toastTimer);
    $("toast").classList.remove("show");
  }

  // ---------- deleted items ----------
  // ✕ asks first: only for today （今日だけ外す（次回復活）), or into
  // the ✕した品物 list until restored by hand. Both land in that
  // list with the check taken off; the difference is the
  // reviveNext flag. The sheet reads message, choices, then note.
  function openRemoveChoice(item, store){
    if(!store || store.items.indexOf(item) < 0) return;
    hideToast();
    hideSameNamePrompt();
    var choose = function(reviveNext){
      var entry = L.moveItemToDeleted(store, item, reviveNext);
      closeSheet();
      if(!entry) return;
      if(editingId === item.id){ editingId = null; editingDraft = ""; }
      save(); render(); renderDeleted();
      toast(reviveNext
        ? "「" + item.text + "」を今日だけ外しました（次回復活）"
        : "「" + item.text + "」を✕した品物へ移動しました",
        "元に戻す", function(){
          if(restoreDeletedEntry(entry, store)) toast("元に戻しました");
        }, 6000);
    };
    openSheet(
      "「" + item.text + "」をどうしますか？",
      "",
      null,
      [
        { label:"今日だけ外す（次回復活）", primary:true,
          className:"remove-choice-btn",
          onClick:function(){ choose(true); } },
        { label:"✕した品物へ移動", className:"remove-choice-btn",
          onClick:function(){ choose(false); } },
        { label:"もどる", className:"remove-choice-btn",
          onClick:closeSheet }
      ],
      { note:"「今日だけ外す（次回復活）」にすると、✕した品物の一覧に「次回復活」と表示され、買い物完了のときか翌日最初に開いたときに、今開いている店のリストへ自動で戻ります。その日のうちに✕した品物の一覧から手動で戻すこともできます。「✕した品物へ移動」した品物は自動では戻りません。どちらも、✕した品物へ移すときにチェックは外れます。" }
    );
  }

  // Restore one deleted entry to its original spot (see
  // logic.js insertDeletedEntry). Returns false if it is no longer
  // in the deleted list (already restored or purged).
  function restoreDeletedEntry(entry, store){
    store = store || cur();
    if(!L.insertDeletedEntry(store, entry)) return false;
    // Make sure a legacy checked entry is actually visible.
    if(entry.done) store.hideDone = false;
    save(); render(); renderDeleted();
    return true;
  }

  function formatDeletedAt(ts, reviveNext){
    if(!ts) return "";
    var d = new Date(ts);
    var hh = ("0" + d.getHours()).slice(-2);
    var mm = ("0" + d.getMinutes()).slice(-2);
    return (d.getMonth() + 1) + "/" + d.getDate() + " " + hh + ":" + mm +
      (reviveNext ? "に外しました" : "に削除");
  }

  // Deleted entries in the order the user chose:
  // "default"   — the default (most-frequent-first) list order, with
  //               items that were added later after the default ones.
  // "deletedAt" — deletion time, newest first (the previous behaviour).
  function sortedDeletedEntries(){
    // cur().deleted is in deletion order; keep that as a tie-breaker so
    // items deleted within the same millisecond still order correctly.
    var entries = cur().deleted.map(function(entry, i){
      return { entry: entry, seq: i };
    });
    if(state.deletedSort === "deletedAt"){
      entries.sort(function(a, b){
        var diff = (b.entry.deletedAt || 0) - (a.entry.deletedAt || 0);
        return diff !== 0 ? diff : b.seq - a.seq;
      });
    } else {
      entries.sort(function(a, b){
        var ai = validDefaultIndex(a.entry.defaultIndex);
        var bi = validDefaultIndex(b.entry.defaultIndex);
        if(ai !== null && bi !== null && ai !== bi) return ai - bi;
        if(ai !== null && bi === null) return -1;
        if(ai === null && bi !== null) return 1;
        if(ai === null && bi === null){
          // Added items keep roughly the place they had in the list.
          var ao = (typeof a.entry.ord === "number") ? a.entry.ord : Number.MAX_SAFE_INTEGER;
          var bo = (typeof b.entry.ord === "number") ? b.entry.ord : Number.MAX_SAFE_INTEGER;
          if(ao !== bo) return ao - bo;
        }
        var diff = (b.entry.deletedAt || 0) - (a.entry.deletedAt || 0);
        return diff !== 0 ? diff : b.seq - a.seq;
      });
    }
    return entries.map(function(wrapped){ return wrapped.entry; });
  }

  function renderDeleted(){
    var ownerStore = cur();
    $("deletedTitle").textContent = "✕した品物（" + ownerStore.name + "）";
    $("deletedDesc").textContent =
      "「" + ownerStore.name + "」で✕した品物です。「次回復活」は買い物完了か翌日最初に開いたときに自動で戻り、それ以外は自動では戻りません。「戻す」を押すと、消す前の位置に戻ります。ページを開き直しても、この一覧は残ります。";
    document.querySelectorAll(".deleted-sort-btn").forEach(function(b){
      b.setAttribute("aria-pressed",
        b.dataset.deletedSort === state.deletedSort ? "true" : "false");
    });
    var kind = L.initialKindOf(ownerStore);
    $("deletedSortNote").textContent = state.deletedSort === "deletedAt"
      ? "削除した日時の新しい順で表示しています。"
      : kind === "usual"
        ? "初アクセス時の36個の品物の順で表示しています。追加した品物は後ろに並びます。"
        : kind === "hyakuen"
          ? "初アクセス時の10個の品物の順に近い並びで表示しています。追加した品物は後ろに並びます。"
          : "リストにあった順に近い並びで表示しています。";
    var holder = $("deletedList");
    holder.innerHTML = "";
    var entries = sortedDeletedEntries();
    // Duplicates to flag: a deleted name that is also in the current
    // list, or that appears more than once in this list itself.
    var duplicateInfo = L.duplicateInfoForDeleted(ownerStore.items, entries);
    var duplicateRowCount = duplicateInfo.filter(function(info){
      return info.isDuplicate;
    }).length;
    var reviveRowCount = entries.filter(function(entry){
      return entry.reviveNext;
    }).length;
    if(reviveRowCount > 0){
      $("deletedDesc").textContent +=
        " 「次回復活」が" + reviveRowCount + "件あります。";
    }
    if(duplicateRowCount > 0){
      $("deletedDesc").textContent +=
        " 色の付いた「重複」の行が" + duplicateRowCount + "件あります。";
    }
    entries.forEach(function(entry, entryIndex){
      var info = duplicateInfo[entryIndex];
      var duplicateNote = "";
      if(info.inList && info.inDeletedCount > 1){
        duplicateNote = "今のリストにもあり、✕した品物の一覧でも同じ名前が" +
          info.inDeletedCount + "件あります";
      } else if(info.inList){
        duplicateNote = "今のリストにもあります";
      } else if(info.inDeletedCount > 1){
        duplicateNote = "✕した品物の一覧に同じ名前が" +
          info.inDeletedCount + "件あります";
      }

      var isRevive = !!entry.reviveNext;
      var row = document.createElement("div");
      row.className = "deleted-row" +
        (isRevive ? " revive-next" : "") +
        (info.isDuplicate ? " duplicate" : "");

      var main = document.createElement("div");
      main.className = "deleted-main";
      var text = document.createElement("div");
      text.className = "deleted-text" +
        ((isRevive || info.isDuplicate) ? " has-badges" : "");
      if(isRevive || info.isDuplicate){
        // 「次回復活」 and 「重複」 can both apply to one row.
        if(isRevive){
          var reviveBadge = document.createElement("span");
          reviveBadge.className = "revive-badge";
          reviveBadge.textContent = "次回復活";
          reviveBadge.title =
            "今日だけ外した品物です。買い物完了か翌日最初に開いたときに自動で戻ります";
          text.appendChild(reviveBadge);
        }
        if(info.isDuplicate){
          var badge = document.createElement("span");
          badge.className = "duplicate-badge";
          badge.textContent = "重複";
          badge.title = duplicateNote;
          text.appendChild(badge);
        }
        var name = document.createElement("span");
        name.className = "deleted-name";
        name.textContent = entry.text;
        text.appendChild(name);
      } else {
        text.textContent = entry.text;
      }
      main.appendChild(text);
      var metaParts = [];
      if(duplicateNote) metaParts.push(duplicateNote);
      if(isRevive) metaParts.push("買い物完了か翌日最初に開いたときに自動で戻ります");
      var when = formatDeletedAt(entry.deletedAt, isRevive);
      if(when) metaParts.push(when);
      if(entry.done) metaParts.push("チェック済み");
      if(metaParts.length){
        var meta = document.createElement("div");
        meta.className = "deleted-meta";
        meta.textContent = metaParts.join("・");
        main.appendChild(meta);
      }

      var entryLabel = entry.text +
        (isRevive ? "（次回復活）" : "") +
        (info.isDuplicate ? "（重複）" : "");
      var restoreBtn = document.createElement("button");
      restoreBtn.type = "button";
      restoreBtn.className = "restore-btn";
      restoreBtn.textContent = "戻す";
      restoreBtn.setAttribute("aria-label", entryLabel + " をリストに戻す");
      restoreBtn.addEventListener("click", function(){
        if(restoreDeletedEntry(entry, ownerStore)){
          toast("「" + entry.text + "」を元の位置に戻しました");
        }
      });

      var purgeBtn = document.createElement("button");
      purgeBtn.type = "button";
      purgeBtn.className = "purge-btn";
      purgeBtn.textContent = "×";
      purgeBtn.title = "完全に消す";
      purgeBtn.setAttribute("aria-label", entryLabel + " を完全に消す");
      purgeBtn.addEventListener("click", function(){
        var di = ownerStore.deleted.indexOf(entry);
        if(di < 0) return;
        ownerStore.deleted.splice(di, 1);
        save(); render(); renderDeleted();
        toast("「" + entry.text + "」を完全に消しました", "元に戻す", function(){
          if(ownerStore.deleted.indexOf(entry) < 0 &&
             !ownerStore.items.some(function(it){ return it.id === entry.id; })){
            ownerStore.deleted.splice(Math.min(di, ownerStore.deleted.length), 0, entry);
            save(); render(); renderDeleted();
          }
          toast("「✕した品物」に戻しました");
        }, 6000);
      });

      row.appendChild(main);
      row.appendChild(restoreBtn);
      row.appendChild(purgeBtn);
      holder.appendChild(row);
    });
    $("deletedEmpty").hidden = entries.length > 0;
    $("restoreAllBtn").disabled = entries.length === 0;
    $("clearDeletedBtn").disabled = entries.length === 0;
  }

  function openDeleted(){
    hideToast();
    renderDeleted();
    $("deletedOverlay").classList.add("open");
    $("deletedTitle").focus();
  }
  function closeDeleted(){
    if(!$("deletedOverlay").classList.contains("open")) return;
    $("deletedOverlay").classList.remove("open");
    $("deletedBtn").focus();
  }
  document.querySelectorAll(".deleted-sort-btn").forEach(function(b){
    b.addEventListener("click", function(){
      if(state.deletedSort === b.dataset.deletedSort) return;
      state.deletedSort = b.dataset.deletedSort;
      save(); renderDeleted();
    });
  });
  $("deletedBtn").addEventListener("click", openDeleted);
  $("closeDeletedBtn").addEventListener("click", closeDeleted);
  $("deletedOverlay").addEventListener("click", function(e){
    if(e.target === $("deletedOverlay")) closeDeleted();
  });
  $("restoreAllBtn").addEventListener("click", function(){
    if(cur().deleted.length === 0) return;
    var count = cur().deleted.length;
    // Newest first: each entry's neighbours are then most likely to be
    // back in place, so adjacent deletions return in the right order.
    var ownerStore = cur();
    ownerStore.deleted.slice().reverse().forEach(function(entry){
      restoreDeletedEntry(entry, ownerStore);
    });
    closeDeleted();
    toast(count + "件をリストに戻しました");
  });
  $("clearDeletedBtn").addEventListener("click", function(){
    if(cur().deleted.length === 0) return;
    var cleared = cur().deleted.slice();
    cur().deleted = [];
    save(); render(); renderDeleted();
    toast("✕した品物の一覧を空にしました", "元に戻す", function(){
      cleared.forEach(function(entry){
        if(cur().deleted.indexOf(entry) < 0 &&
           !cur().items.some(function(it){ return it.id === entry.id; })){
          cur().deleted.push(entry);
        }
      });
      save(); render(); renderDeleted();
      toast("「✕した品物」に戻しました");
    }, 6000);
  });

  // ---------- theme switching ----------
  document.querySelectorAll(".theme-btn").forEach(function(b){
    b.addEventListener("click", function(){
      state.theme = b.dataset.themeChoice;
      // Mark the choice as made after the light-default migration, so
      // an explicit "auto" here is never migrated back to "light".
      state.lightThemeDefaultApplied = true;
      save(); render();
    });
  });

  // ---------- departure mode ----------
  var departureTimer = null;
  function scheduleDeparture(){
    clearTimeout(departureTimer);
    departureTimer = setTimeout(function(){
      var list = currentList();
      if(list.length > 0 && list.every(function(it){ return it.done; })) openDeparture();
    }, 480);
  }
  function launchConfetti(){
    var holder = $("confetti");
    holder.innerHTML = "";
    if(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    var colors = ["#f5a800","#ffcf4d","#ff7d9c","#f2527d","#7ed6a5","#6ec6ff","#ffffff"];
    for(var i = 0; i < 90; i++){
      var piece = document.createElement("span");
      var size = 6 + Math.random() * 8;
      piece.style.left = (Math.random() * 100) + "%";
      piece.style.width = size + "px";
      piece.style.height = (Math.random() < .35 ? size : size * 1.9) + "px";
      piece.style.background = colors[i % colors.length];
      piece.style.borderRadius = Math.random() < .4 ? "50%" : "3px";
      piece.style.animationDuration = (2.6 + Math.random() * 1.8) + "s";
      piece.style.animationDelay = (Math.random() * .7) + "s";
      piece.style.setProperty("--sway", ((Math.random() * 160) - 80) + "px");
      piece.style.setProperty("--rot", ((Math.random() * 720) - 180) + "deg");
      holder.appendChild(piece);
    }
  }
  function openDeparture(){
    var store = cur();
    var list = store.items;
    if(list.length === 0 || !list.every(function(it){ return it.done; })) return;
    var boughtCount = list.length;
    var wasSuppressed = isNoticeSuppressed();
    hideSameNamePrompt();
    hideToast();
    // The shopping-completion action itself — reached by checking
    // the last item or by pressing the completion banner — puts
    // this store back for next time right away: 今日だけ外した品物
    // return, checks come off, today's silenced notice is cleared.
    // Other stores and plain ✕した品物 stay as they are. The
    // celebration plays over the fresh list, and its message says
    // what already happened.
    var info = L.reviveStoreForNextTime(state, store);
    editingId = null; editingDraft = "";
    save(); render(); renderDeleted();
    var sub = boughtCount + "個の品物、全部そろったよ。おつかれさま！";
    sub += "次回用にチェックを全部外しました。";
    if(info.restored){
      sub += "今日だけ外した" + info.restored + "件も戻しました。";
    }
    if(wasSuppressed){
      sub += "他のリストのお知らせも出すように戻しました。";
    }
    $("departureSub").textContent = sub;
    launchConfetti();
    $("departure").classList.add("open");
    document.body.style.overflow = "hidden";
    try{ if(navigator.vibrate) navigator.vibrate([30, 40, 60]); }catch(e){}
    $("departureGo").focus();
  }
  function closeDeparture(){
    var wasOpen = $("departure").classList.contains("open");
    $("departure").classList.remove("open");
    document.body.style.overflow = "";
    $("confetti").innerHTML = "";
    // A new day that arrived while the celebration was open is
    // applied now; it clears any pending same-name question.
    if(wasOpen) checkNewDayOnReturn();
    if(wasOpen && pendingSameName){
      var pending = pendingSameName;
      pendingSameName = null;
      setTimeout(function(){
        showSameNamePrompt(pending.text, pending.storeIds);
      }, 280);
    }
  }
  $("departureBanner").addEventListener("click", openDeparture);
  $("departureGo").addEventListener("click", closeDeparture);
  $("departureBack").addEventListener("click", closeDeparture);
  $("departure").addEventListener("click", function(e){
    if(e.target === $("departure")) closeDeparture();
  });

  // ---------- long-press reorder + row scrolling ----------
  // 行を長押しすると影が濃くなって浮き上がり、成立したら小さく
  // 振動して上下に動かせる。すぐ払えばスクロールになる。
  // 行は touch-action:none なので、ブラウザが先にスクロールを
  // 始めて長押し成立後に取り戻せなくなることはない。その代わり
  // 行からのスワイプスクロールはスクリプトで慣性付きで行う。
  // リスト右端の余白（カードの外の帯）は通常のスクロール用に
  // 残してある。マウスの長押しでも同じように並び替えられる。
  // スクリプトスクロールはページの滑らかスクロールを迂回する
  // 必要がある：素の scrollBy はそれを引き継ぎ、pointermove の
  // たびにアニメーションが再始動して指についてこなくなる。
  var drag = null;
  var gesture = null;
  var suppressClickUntil = 0;
  var HOLD_MS = 430;
  var MOVE_CANCEL = 14;

  function reducedMotion(){
    return !!(window.matchMedia &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  }
  function vibrate(ms){
    try{ if(navigator.vibrate) navigator.vibrate(ms); }catch(e){}
  }
  function visibleItemEls(){
    return Array.prototype.filter.call(itemsEl.children, function(el){
      return !el.classList.contains("hidden-done") && !el.classList.contains("editing");
    });
  }
  function setLift(el, v){ el.style.setProperty("--lift", String(v)); }

  function scrollPageBy(dy){
    if(!dy) return;
    try{ window.scrollBy({ top: dy, behavior: "instant" }); }
    catch(err){ window.scrollBy(0, dy); }
  }
  function setManualScroll(on){
    document.documentElement.classList.toggle("is-manual-scroll", !!on);
  }

  function startGesture(e, item, li){
    // Safety net: if a previous gesture's row was re-rendered away
    // mid-touch, its pointerup never reached the window and the
    // gesture would stay stuck, silently swallowing every later
    // swipe on a row. A detached row means that touch is over.
    if(drag && !drag.li.isConnected) endDrag(false);
    if(gesture && !gesture.li.isConnected){
      endGesture({ pointerId: gesture.pointerId }, true);
    }
    if(gesture || drag) return;
    if(e.pointerType === "mouse" && e.button !== 0) return;
    var target = e.target;
    // The row's touch-action:none also covers its buttons and the
    // editing row, so swipes starting there are scrolled by script
    // too — but a long press there never reorders, and a tap still
    // clicks through. Mouse text editing is left completely alone.
    var onControl = !!(target && target.closest &&
      target.closest(".edit-btn,.del,.edit-input,.edit-save,.edit-cancel,.copy-wrap"));
    if(e.pointerType === "mouse" && li.classList.contains("editing")) return;
    cancelMomentum();
    cancelReorderDemo();
    gesture = {
      pointerId: e.pointerId, pointerType: e.pointerType || "touch",
      item: item, li: li,
      mode: "pending",
      canReorder: visibleItemEls().length >= 2 && !onControl &&
        !li.classList.contains("editing"),
      startX: e.clientX, startY: e.clientY, lastY: e.clientY,
      startTime: performance.now(), lastMoveTime: performance.now(),
      velocity: 0, raf: 0
    };
    if(gesture.canReorder){
      li.classList.add("pressing");
      gesture.raf = requestAnimationFrame(pressTick);
    }
  }

  // The lift deepens frame by frame until the long press lands.
  function pressTick(now){
    if(!gesture || gesture.mode !== "pending") return;
    var p = Math.min(1, (now - gesture.startTime) / HOLD_MS);
    setLift(gesture.li, reducedMotion() ? 0 : 1 - Math.pow(1 - p, 2.2));
    if(p >= 1){ activateGesture(); return; }
    gesture.raf = requestAnimationFrame(pressTick);
  }

  function activateGesture(){
    if(!gesture) return;
    var g = gesture;
    cancelAnimationFrame(g.raf);
    g.li.classList.remove("pressing");
    setLift(g.li, 0); // startDrag measures the unlifted geometry
    g.mode = "drag";
    var started = startDrag({
      pointerId: g.pointerId, pointerType: g.pointerType, button: 0,
      clientY: g.lastY, fromLongPress: g.pointerType !== "mouse",
      preventDefault: function(){}
    }, g.item, g.li);
    if(!started){ gesture = null; return; }
    updateDrag();
  }

  // Swipe scrolling from a row, with momentum after release.
  var momentumRaf = 0;
  function cancelMomentum(){
    if(momentumRaf) cancelAnimationFrame(momentumRaf);
    momentumRaf = 0;
    setManualScroll(false);
  }
  function startMomentum(v){
    cancelMomentum();
    if(!v || Math.abs(v) < 0.25 || reducedMotion()) return;
    setManualScroll(true);
    var last = performance.now();
    var step = function(now){
      var dt = Math.min(32, now - last);
      last = now;
      scrollPageBy(v * dt);
      v *= Math.pow(0.94, dt / 16.7);
      if(Math.abs(v) > 0.02 && !gesture) momentumRaf = requestAnimationFrame(step);
      else { momentumRaf = 0; setManualScroll(false); }
    };
    momentumRaf = requestAnimationFrame(step);
  }
  window.addEventListener("pointerdown", cancelMomentum, true);
  window.addEventListener("wheel", cancelMomentum, { passive:true });

  window.addEventListener("pointermove", function(e){
    if(!gesture || e.pointerId !== gesture.pointerId) return;
    var g = gesture, now = performance.now();
    if(g.mode === "drag"){ onDragMove(e); return; }
    if(g.mode === "pending"){
      var dx = e.clientX - g.startX, dy = e.clientY - g.startY;
      if(Math.hypot(dx, dy) > MOVE_CANCEL){
        // Moved right away: this is a scroll (or a mouse drag-off),
        // never a reorder. The lift settles back.
        cancelAnimationFrame(g.raf);
        g.li.classList.remove("pressing");
        setLift(g.li, 0);
        if(g.pointerType === "mouse"){
          g.mode = "moved";
        } else {
          g.mode = "scroll";
          setManualScroll(true);
          scrollPageBy(-dy);
          g.velocity = -dy / Math.max(1, now - g.startTime);
          g.lastY = e.clientY;
          g.lastMoveTime = now;
        }
      }
      return;
    }
    if(g.mode === "scroll"){
      var moveDy = e.clientY - g.lastY;
      var dt = Math.max(1, now - g.lastMoveTime);
      g.velocity = g.velocity * 0.65 + (-moveDy / dt) * 0.35;
      scrollPageBy(-moveDy);
      g.lastY = e.clientY;
      g.lastMoveTime = now;
    }
  });

  function endGesture(e, cancelled){
    if(!gesture || e.pointerId !== gesture.pointerId) return;
    var g = gesture;
    if(g.mode === "drag"){
      if(cancelled) onDragCancel(e); else onDragUp(e);
      return;
    }
    gesture = null;
    cancelAnimationFrame(g.raf);
    g.li.classList.remove("pressing");
    setLift(g.li, 0);
    if(g.mode === "scroll" || g.mode === "moved"){
      // A swipe/drag-off must not toggle the check on release.
      suppressClickUntil = Date.now() + 350;
      if(!cancelled && g.mode === "scroll" &&
         performance.now() - g.lastMoveTime <= 80){
        startMomentum(g.velocity); // keeps is-manual-scroll while it runs
      } else {
        setManualScroll(false);
      }
    }
    // "pending" released early is a tap: the click goes through.
  }
  window.addEventListener("pointerup", function(e){ endGesture(e, false); });
  window.addEventListener("pointercancel", function(e){ endGesture(e, true); });
  // If the page loses focus or is hidden mid-touch, the release may
  // never arrive; drop the gesture so the next touch starts clean
  // instead of finding row scrolling dead.
  function resetGestureOnHide(){
    cancelMomentum();
    if(gesture) endGesture({ pointerId: gesture.pointerId }, true);
    else if(drag) endDrag(false);
    setManualScroll(false);
  }
  window.addEventListener("blur", resetGestureOnHide);
  document.addEventListener("visibilitychange", function(){
    if(document.hidden) resetGestureOnHide();
  });

  // Swallow the click that follows a scroll, drag-off, or reorder so
  // it cannot toggle a check or press a neighbouring button.
  itemsEl.addEventListener("click", function(e){
    if(Date.now() < suppressClickUntil){
      suppressClickUntil = 0;
      e.preventDefault();
      e.stopPropagation();
    }
  }, true);

  function focusItemCheckbox(id){
    Array.prototype.forEach.call(itemsEl.children, function(li){
      if(li.dataset.id === id){
        var input = li.querySelector('input[type="checkbox"]');
        if(input){ try{ input.focus({ preventScroll:true }); }catch(e){ input.focus(); } }
      }
    });
  }

  function startDrag(e, item, li){
    if(drag) return false;
    if(e.pointerType === "mouse" && e.button !== 0) return false;
    var visibleEls = visibleItemEls();
    if(visibleEls.length < 2) return false;
    e.preventDefault();
    try{ li.setPointerCapture(e.pointerId); }catch(err){}

    var scrollY = window.scrollY;
    var siblings = visibleEls.map(function(el, i){
      var r = el.getBoundingClientRect();
      return {
        el: el, index: i, height: r.height,
        topDoc: r.top + scrollY, bottomDoc: r.bottom + scrollY,
        centerDoc: r.top + scrollY + r.height / 2
      };
    });
    var origIndex = visibleEls.indexOf(li);
    if(origIndex < 0) return false;
    var self = siblings[origIndex];
    drag = {
      pointerId: e.pointerId, pointerType: e.pointerType || "touch",
      item: item, li: li,
      list: currentList(), siblings: siblings,
      origIndex: origIndex, targetIndex: origIndex,
      startClientY: e.clientY, lastClientY: e.clientY, startScrollY: scrollY,
      height: self.height, origCenterDoc: self.centerDoc,
      minDy: siblings[0].topDoc - self.topDoc,
      maxDy: siblings[siblings.length - 1].bottomDoc - self.bottomDoc,
      moved: false, raf: 0, popStart: performance.now()
    };
    li.classList.add("held");
    itemsEl.classList.add("has-held");
    document.documentElement.classList.add("is-dragging");
    document.body.classList.add("is-dragging");
    if(e.fromLongPress) vibrate(16);
    drag.raf = requestAnimationFrame(dragScrollLoop);
    return true;
  }

  function updateDrag(){
    if(!drag) return;
    var dy = (drag.lastClientY - drag.startClientY) +
      (window.scrollY - drag.startScrollY);
    dy = Math.max(drag.minDy, Math.min(drag.maxDy, dy));
    if(Math.abs(dy) > 3) drag.moved = true;
    drag.li.style.setProperty("--drag-y", dy + "px");
    // Held rows stay lifted; right after the press lands there is a
    // small extra pop, like the row jumping into the hand.
    var pop = 0;
    if(!reducedMotion()){
      var t = Math.min(1, (performance.now() - drag.popStart) / 220);
      pop = Math.sin(t * Math.PI) * 0.22;
    }
    setLift(drag.li, reducedMotion() ? 0 : 1 + pop);

    var center = drag.origCenterDoc + dy;
    // Target is the slot whose center is nearest the dragged row:
    // crossing the midpoint between two neighbouring slot centers
    // moves the target past it. Comparing against the sibling centers
    // themselves can never swap a 2-item list, because the clamp above
    // stops the dragged center exactly at the other row's center.
    var target = 0;
    for(var i = 0; i < drag.siblings.length - 1; i++){
      var boundary =
        (drag.siblings[i].centerDoc + drag.siblings[i + 1].centerDoc) / 2;
      if(boundary < center) target++;
    }
    if(target !== drag.targetIndex && drag.pointerType !== "mouse") vibrate(5);
    drag.targetIndex = target;
    drag.siblings.forEach(function(s){
      if(s.index === drag.origIndex) return;
      var shift = 0;
      if(drag.origIndex < s.index && s.index <= target) shift = -drag.height;
      else if(target <= s.index && s.index < drag.origIndex) shift = drag.height;
      s.el.style.transform = shift ? "translateY(" + shift + "px)" : "";
    });
  }

  function dragScrollLoop(){
    if(!drag) return;
    var y = drag.lastClientY, vh = window.innerHeight, amt = 0;
    if(y < 72) amt = -Math.ceil((72 - y) / 6) - 2;
    else if(y > vh - 120) amt = Math.ceil((y - (vh - 120)) / 6) + 2;
    if(amt) scrollPageBy(amt);
    if(amt || performance.now() - drag.popStart < 240) updateDrag();
    drag.raf = requestAnimationFrame(dragScrollLoop);
  }

  function onDragMove(e){
    if(!drag || e.pointerId !== drag.pointerId) return;
    e.preventDefault();
    drag.lastClientY = e.clientY;
    updateDrag();
  }
  function onDragUp(e){
    if(!drag || e.pointerId !== drag.pointerId) return;
    e.preventDefault();
    endDrag(true);
  }
  function onDragCancel(e){
    if(!drag || e.pointerId !== drag.pointerId) return;
    endDrag(false);
  }
  function onDragLostCapture(e){
    if(!drag || e.pointerId !== drag.pointerId) return;
    // When the press lands, startDrag moves pointer capture from the
    // child that was actually touched (the item name, the box, the
    // label) to the row itself. That transfer fires
    // lostpointercapture on the child, and the event bubbles up to
    // the row — it must not be read as the drag being cancelled, or
    // the row drops out of move mode right after the vibration,
    // depending on exactly where the finger landed. Only a capture
    // loss on the row itself, with the row no longer holding the
    // pointer, ends it. (A real release or cancel still arrives via
    // the window pointerup/pointercancel handlers either way.)
    if(e.target !== drag.li) return;
    if(drag.li.hasPointerCapture &&
       drag.li.hasPointerCapture(e.pointerId)) return;
    endDrag(false);
  }

  function endDrag(commit){
    if(!drag) return;
    var d = drag;
    drag = null;
    if(gesture && gesture.mode === "drag") gesture = null;
    suppressClickUntil = Date.now() + 350;
    cancelAnimationFrame(d.raf);
    itemsEl.classList.remove("has-held");
    document.documentElement.classList.remove("is-dragging");
    document.body.classList.remove("is-dragging");

    var changed = false;
    if(commit && d.moved && d.targetIndex !== d.origIndex){
      var list = d.list;
      var visible = list.filter(function(it){ return !(it.done && cur().hideDone); });
      var without = visible.filter(function(it){ return it !== d.item; });
      list.splice(list.indexOf(d.item), 1);
      var insertAt;
      if(d.targetIndex >= without.length){
        insertAt = without.length ? list.indexOf(without[without.length - 1]) + 1 : list.length;
      } else {
        insertAt = list.indexOf(without[d.targetIndex]);
      }
      list.splice(insertAt, 0, d.item);
      // A deliberate reorder redefines positions; deleted items keep
      // their old key and will slot back near where they were.
      list.forEach(function(it, i){ it.ord = i; });
      changed = true;
    }

    if(changed){
      if(d.pointerType !== "mouse") vibrate(8);
      save(); render(); focusItemCheckbox(d.item.id);
      toast("「" + d.item.text + "」を移動しました");
    } else {
      d.siblings.forEach(function(s){ s.el.style.transform = ""; });
      d.li.classList.remove("held");
      d.li.style.setProperty("--drag-y", "0px");
      setLift(d.li, 0);
    }
  }

  // キーボード代替：チェック欄で Alt+上下キー
  function moveItemByKeyboard(item, dir){
    var list = currentList();
    var visible = list.filter(function(it){ return !(it.done && cur().hideDone); });
    var vi = visible.indexOf(item), ti = vi + dir;
    if(ti < 0){ toast("いちばん上です"); return; }
    if(ti >= visible.length){ toast("いちばん下です"); return; }
    var target = visible[ti];
    list.splice(list.indexOf(item), 1);
    list.splice(list.indexOf(target) + (dir > 0 ? 1 : 0), 0, item);
    list.forEach(function(it, i){ it.ord = i; });
    save(); render(); focusItemCheckbox(item.id);
    toast("「" + item.text + "」を" + (dir < 0 ? "上" : "下") + "へ移動しました");
  }

  // ---------- 長押し並び替えの見本アニメーション ----------
  // Shown once on the first open, once on the first open after an
  // update to a new version, and every time the 「？」 help is
  // closed. The "which version last showed it" record lives under
  // its own localStorage key, apart from the main saved data, so
  // showing the demo never rewrites the list data and an older
  // version re-saving the main data cannot disturb it. A brand-new
  // visitor has no record, so the first-open demo records the
  // current version and no second "update" demo follows.
  function loadDemoState(){
    try{
      return L.sanitizeDemoState(
        JSON.parse(localStorage.getItem(DEMO_STORAGE_KEY) || "null"));
    }catch(e){
      return L.sanitizeDemoState(null);
    }
  }
  var demoState = loadDemoState();
  var demoPendingOnOpen =
    L.shouldShowReorderDemoOnOpen(demoState, APP_VERSION);
  var demoTimer = null;
  var demoFinishTimer = null;
  var demoRow = null;
  var demoRequest = null; // { markVersionSeen: boolean }
  function markReorderDemoSeen(){
    var next = L.demoStateForVersion(APP_VERSION);
    if(!next) return;
    demoState = next;
    demoPendingOnOpen = false;
    try{
      localStorage.setItem(DEMO_STORAGE_KEY, JSON.stringify(next));
    }catch(e){}
  }
  function cancelReorderDemo(){
    if(demoTimer){ clearTimeout(demoTimer); demoTimer = null; }
    if(demoFinishTimer){ clearTimeout(demoFinishTimer); demoFinishTimer = null; }
    demoRequest = null;
    if(demoRow){
      demoRow.classList.remove("demo");
      var dot = demoRow.querySelector(".press-dot");
      if(dot) dot.remove();
      demoRow = null;
    }
    // A first-open / update demo that has not started yet stays
    // pending (demoPendingOnOpen is untouched), so touching a row
    // or opening the help first does not use it up unseen.
  }
  function reorderDemoBlocked(){
    if(document.hidden || gesture || drag || momentumRaf || editingId){
      return true;
    }
    if(document.querySelector(".overlay.open")) return true;
    if($("departure").classList.contains("open")) return true;
    if($("sameNamePrompt").classList.contains("show")) return true;
    if($("toast").classList.contains("show")) return true;
    if($("updateBanner").classList.contains("show")) return true;
    var active = document.activeElement;
    if(active && (active.tagName === "INPUT" ||
       active.tagName === "TEXTAREA" || active.tagName === "SELECT" ||
       active.isContentEditable) &&
       active.type !== "checkbox"){
      return true;
    }
    return false;
  }
  // A row of the store now open that is actually on screen (not
  // hidden as checked-and-hidden, not under the fixed add bar).
  // Prefer the second such row, as the original first-open demo
  // did; a single visible row is enough. No visible row, no demo:
  // never invent a row, and never scroll the page to find one.
  function pickReorderDemoRow(){
    var els = visibleItemEls();
    if(els.length === 0) return null;
    var bottom = window.innerHeight ||
      document.documentElement.clientHeight || 0;
    var addBar = document.querySelector(".add-bar");
    if(addBar){
      var barRect = addBar.getBoundingClientRect();
      if(barRect.top > 0 && barRect.top < bottom) bottom = barRect.top;
    }
    var fully = [], mostly = [];
    els.forEach(function(el){
      var rect = el.getBoundingClientRect();
      if(rect.bottom <= 0 || rect.top >= bottom) return;
      var visibleHeight =
        Math.min(rect.bottom, bottom) - Math.max(rect.top, 0);
      if(rect.top >= 8 && rect.bottom <= bottom - 8){
        fully.push(el);
      }else if(rect.height > 0 && visibleHeight >= rect.height * 0.7){
        mostly.push(el);
      }
    });
    var candidates = fully.length ? fully : mostly;
    if(candidates.length === 0) return null;
    return candidates[1] || candidates[0];
  }
  function tryStartReorderDemo(){
    demoTimer = null;
    if(!demoRequest) return;
    if(reducedMotion()){
      // Omit the motion entirely; a pending first-open / update
      // demo counts as handled so it is not retried every open.
      var markSeen = demoRequest.markVersionSeen;
      demoRequest = null;
      if(markSeen) markReorderDemoSeen();
      return;
    }
    if(reorderDemoBlocked()){
      // Wait rather than interrupt a modal, an edit, a drag, or
      // another notice; the request survives until things settle.
      demoTimer = setTimeout(tryStartReorderDemo, 450);
      return;
    }
    var row = pickReorderDemoRow();
    if(!row){
      // Empty store, everything checked-and-hidden, or no row on
      // screen: show nothing. A pending first-open / update demo
      // stays pending for a later open or help close; a help-only
      // request simply ends.
      demoRequest = null;
      return;
    }
    var request = demoRequest;
    demoRequest = null;
    demoRow = row;
    var dot = document.createElement("span");
    dot.className = "press-dot";
    dot.setAttribute("aria-hidden", "true");
    row.appendChild(dot);
    row.classList.add("demo");
    // Record the version as the demo starts, not when it was
    // scheduled, so closing the page during the delay still gets
    // the demo on the next open. Only the separate demo record is
    // written; item order, checks, and the main data are untouched.
    if(request.markVersionSeen) markReorderDemoSeen();
    var finish = function(){
      if(demoFinishTimer){ clearTimeout(demoFinishTimer); demoFinishTimer = null; }
      row.classList.remove("demo");
      if(dot.parentNode) dot.remove();
      if(demoRow === row) demoRow = null;
    };
    row.addEventListener("animationend", function handler(e){
      if(e.animationName !== "demo-lift") return;
      row.removeEventListener("animationend", handler);
      finish();
    });
    demoFinishTimer = setTimeout(finish, 2800);
  }
  function scheduleReorderDemo(markVersionSeen, delay){
    var shouldMark = !!markVersionSeen ||
      !!(demoRequest && demoRequest.markVersionSeen);
    if(reducedMotion()){
      if(demoTimer){ clearTimeout(demoTimer); demoTimer = null; }
      demoRequest = null;
      if(shouldMark) markReorderDemoSeen();
      return;
    }
    if(demoRow) return; // already showing; never stack a second one
    demoRequest = { markVersionSeen: shouldMark };
    if(demoTimer) clearTimeout(demoTimer);
    demoTimer = setTimeout(tryStartReorderDemo, delay);
  }
  function scheduleReorderDemoOnOpen(){
    if(demoPendingOnOpen) scheduleReorderDemo(true, 700);
  }
  function scheduleReorderDemoAfterHelp(){
    // Closing the help shows the demo every time. If a first-open
    // or update demo is still pending, this showing is that one
    // too, so the two never play back to back.
    scheduleReorderDemo(demoPendingOnOpen, 350);
  }

  // add item
  $("addForm").addEventListener("submit", function(e){
    e.preventDefault();
    var input = $("addInput");
    var text = input.value.trim();
    if(!text){ input.focus(); return; }
    var list = currentList();
    var maxOrd = list.reduce(function(m, it){
      return (typeof it.ord === "number" && it.ord > m) ? it.ord : m;
    }, -1);
    list.push(makeItem(text, maxOrd + 1));
    input.value = "";
    save(); render();
    toast("「" + text + "」を追加しました");
    input.focus();
  });

  // actions
  $("resetBtn").addEventListener("click", function(){
    // 「次回用に全部外す」 is a shopping-completion action too:
    // this store's 今日だけ外した品物 return, its checks come off,
    // and the same-name notice comes back. Other stores stay.
    var wasSuppressed = isNoticeSuppressed();
    var info = L.reviveStoreForNextTime(state, cur());
    editingId = null; editingDraft = "";
    pendingSameName = null;
    hideSameNamePrompt();
    save(); render(); renderDeleted();
    var parts = ["次回用にチェックを全部外しました"];
    if(info.restored) parts.push("今日だけ外した" + info.restored + "件も戻しました");
    if(wasSuppressed) parts.push("他のリストのお知らせも出すように戻しました");
    toast(parts.join("。") + "。");
  });
  $("hideBtn").addEventListener("click", function(){
    cur().hideDone = !cur().hideDone;
    save(); render();
  });

  // ---------- sheet (modal) ----------
  var overlay = $("overlay");
  // Sheet layout: title (the message), text, choices, then an
  // optional note under the choices (options.note).
  function openSheet(title, text, areaValue, buttons, options){
    hideToast();
    $("sheetTitle").textContent = title;
    $("sheetText").textContent = text;
    $("sheetText").hidden = !text;
    var area = $("sheetArea");
    if(areaValue === null){ area.hidden = true; area.value = ""; }
    else { area.hidden = false; area.value = areaValue; }
    var row = $("sheetButtons");
    row.innerHTML = "";
    buttons.forEach(function(b){
      var btn = document.createElement("button");
      btn.type = "button";
      btn.className = "btn" + (b.primary ? " primary" : "") +
        (b.className ? " " + b.className : "");
      btn.textContent = b.label;
      btn.addEventListener("click", b.onClick);
      row.appendChild(btn);
    });
    var note = $("sheetNote");
    if(options && options.note){
      note.textContent = options.note;
      note.hidden = false;
    } else {
      note.textContent = "";
      note.hidden = true;
    }
    overlay.classList.add("open");
    $("sheetTitle").focus();
  }
  function closeSheet(){ overlay.classList.remove("open"); }
  overlay.addEventListener("click", function(e){ if(e.target === overlay) closeSheet(); });
  document.addEventListener("keydown", function(e){
    if(e.key === "Escape"){
      closeSheet(); closeDeleted(); closeStoreSheet(); closeDeparture();
      closeUrlQr(); closeOtsukaiQr(); closeHelp();
      hideSameNamePrompt();
    }
  });

  // ---------- help (このアプリでできること) ----------
  function openHelp(){
    // Never let the demo run behind the help; a pending first-open
    // or update demo is kept and plays when the help closes.
    cancelReorderDemo();
    hideToast();
    $("helpOverlay").classList.add("open");
    $("helpTitle").focus();
  }
  function closeHelp(){
    if(!$("helpOverlay").classList.contains("open")) return;
    $("helpOverlay").classList.remove("open");
    $("helpBtn").focus();
    // Only after the help is closed and the list is visible again.
    scheduleReorderDemoAfterHelp();
  }
  $("helpBtn").addEventListener("click", openHelp);
  $("closeHelpBtn").addEventListener("click", closeHelp);
  $("helpOverlay").addEventListener("click", function(e){
    if(e.target === $("helpOverlay")) closeHelp();
  });

  // save (export)
  // 全体バックアップのファイル名。店名は入れず、保存した日時だけ付ける。
  // 例：zenbu-sorotta-okaimono-checklist_2026-12-22_2110.json
  function backupFileName(now){
    var d = now || new Date();
    var pad = function(n){ return ("0" + n).slice(-2); };
    return "zenbu-sorotta-okaimono-checklist_" +
      d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate()) +
      "_" + pad(d.getHours()) + pad(d.getMinutes()) + ".json";
  }
  $("exportBtn").addEventListener("click", function(){
    var data = JSON.stringify(state, null, 2);
    openSheet(
      "すべての店をまとめて保存",
      "すべての店をまとめて保存します（各店の品物・順番・色・✕した品物（次回復活を含む）、現在の店、テーマも含みます）。コピーしてメモに貼るか、ファイルで保存してください。ファイル名には保存した日時が付きます。別の端末では「読込」に貼り付ければ移せます。",
      data,
      [
        { label:"コピーする", primary:true, onClick:function(){
            var area = $("sheetArea");
            area.select();
            var done = function(){ toast("コピーしました"); };
            if(navigator.clipboard && navigator.clipboard.writeText){
              navigator.clipboard.writeText(area.value).then(done, function(){
                try{ document.execCommand("copy"); done(); }catch(e){ toast("コピーできませんでした"); }
              });
            } else {
              try{ document.execCommand("copy"); done(); }catch(e){ toast("コピーできませんでした"); }
            }
          } },
        { label:"ファイルで保存", onClick:function(){
            var blob = new Blob([data], { type:"application/json" });
            var a = document.createElement("a");
            a.href = URL.createObjectURL(blob);
            a.download = backupFileName();
            document.body.appendChild(a);
            a.click();
            a.remove();
            setTimeout(function(){ URL.revokeObjectURL(a.href); }, 2000);
            toast("ファイルを保存しました");
          } },
        { label:"閉じる", onClick:closeSheet }
      ]
    );
  });

  // load (import)
  $("importBtn").addEventListener("click", function(){
    openSheet(
      "リストの読込",
      "保存したデータを貼り付けて「読み込む」を押してください。今のリストはすべて置き換わります。店分け前の古い形式のデータも、1店のリストとして読み込めます。読み込んだ直後は、チェックや「次回復活」が勝手に戻ることはありません。",
      "",
      [
        { label:"読み込む", primary:true, onClick:function(){
            var raw = $("sheetArea").value.trim();
            if(!raw){ toast("データを貼り付けてください"); return; }
            var parsed = null;
            try{ parsed = sanitize(JSON.parse(raw)); }catch(e){}
            if(!parsed){ toast("読み込めませんでした。データを確認してね"); return; }
            state = parsed;
            // Imported checks and 次回復活 entries stay exactly as
            // backed up: record today so the import itself never
            // triggers the next-day revival.
            state.lastOpenedDate = L.todayKey();
            editingId = null; editingDraft = "";
            pendingSameName = null;
            hideSameNamePrompt();
            save(); render(); renderDeleted(); closeSheet();
            toast(state.stores.length > 1
              ? state.stores.length + "店のリストを読み込みました"
              : "リストを読み込みました");
          } },
        { label:"ファイルから選ぶ", onClick:function(){
            var picker = document.createElement("input");
            picker.type = "file";
            picker.accept = ".json,application/json,text/plain";
            picker.addEventListener("change", function(){
              var file = picker.files && picker.files[0];
              if(!file) return;
              file.text().then(function(t){ $("sheetArea").value = t; toast("ファイルを読み込みました。「読み込む」を押してね"); });
            });
            picker.click();
          } },
        { label:"閉じる", onClick:closeSheet }
      ]
    );
    $("sheetArea").placeholder = "ここに保存したデータを貼り付け…";
  });

  // 「初アクセス時の品物に戻す」: only the store now open goes
  // back — the initial 「いつもの店」 to its 36 items, the initial
  // 「100均」 to its 10, and a store added by hand, copied, or
  // received by おつかいQR to empty. Other stores and this store's
  // ✕した品物 stay as they are. Identity is the internal kind, so
  // a renamed initial store still returns to its own first items.
  $("restoreBtn").addEventListener("click", function(){
    var store = cur();
    var kind = L.initialKindOf(store);
    var initialItems = L.initialItemsForKind(kind);
    var text = initialItems
      ? "「" + store.name + "」のリストを初アクセス時の品物（" +
        initialItems.length + "個）に戻します。この店の追加した品物とチェックは消えますが、✕した品物（次回復活を含む）とほかの店のリストはそのまま残ります。"
      : "「" + store.name + "」は自分で追加した店なので、初アクセス時の品物に戻すとこの店のリストは空になります。この店の品物とチェックは消えますが、✕した品物（次回復活を含む）とほかの店のリストはそのまま残ります。";
    openSheet(
      "初アクセス時の品物に戻す",
      text,
      null,
      [
        { label:"戻す", primary:true, onClick:function(){
            store.items = initialItems ? L.makeInitialItems(kind) : [];
            editingId = null; editingDraft = "";
            save(); render(); closeSheet();
            toast(initialItems
              ? "「" + store.name + "」を初アクセス時の品物（" +
                initialItems.length + "個）に戻しました"
              : "「" + store.name + "」のリストを空に戻しました");
          } },
        { label:"やめる", onClick:closeSheet }
      ]
    );
  });

  // ---------- stores ----------
  function remainingCount(store){
    return store.items.filter(function(it){ return !it.done; }).length;
  }
  function storeNameTaken(name, exceptId){
    return state.stores.some(function(st){
      return st.id !== exceptId && st.name.trim() === name.trim();
    });
  }
  function focusCurrentStoreBtn(){
    var btn = $("storeBar").querySelector('[data-store-id="' + cur().id + '"]');
    if(btn){ try{ btn.focus({ preventScroll:true }); }catch(e){ btn.focus(); } }
  }
  function ensureCurrentStoreVisible(){
    var bar = $("storeBar");
    var btn = bar.querySelector('[data-store-id="' + cur().id + '"]');
    if(!btn) return;
    var barRect = bar.getBoundingClientRect();
    var btnRect = btn.getBoundingClientRect();
    if(btnRect.left < barRect.left + 4){
      bar.scrollLeft += btnRect.left - barRect.left - 4;
    } else if(btnRect.right > barRect.right - 4){
      bar.scrollLeft += btnRect.right - barRect.right + 4;
    }
  }
  function switchStore(id){
    if(id === cur().id) return;
    state.currentStoreId = id;
    editingId = null; editingDraft = "";
    pendingSameName = null;
    hideSameNamePrompt();
    save(); render();
    ensureCurrentStoreVisible();
  }

  var storeBarInitialized = false;
  function renderStoreBar(){
    var bar = $("storeBar");
    var scrollLeft = bar.scrollLeft;
    bar.innerHTML = "";
    state.stores.forEach(function(store){
      var selected = store.id === cur().id;
      var remaining = remainingCount(store);
      var btn = document.createElement("button");
      btn.type = "button";
      btn.className = "store-btn";
      btn.dataset.storeId = store.id;
      btn.setAttribute("aria-pressed", selected ? "true" : "false");
      btn.setAttribute("aria-label",
        store.name + "（残り" + remaining + "個、色は" +
        storeColorLabel(validStoreColor(store.color) || "yamabuki") + "）" +
        (selected ? "、表示中" : "に切り替え") + "。長押しでお店の管理");
      btn.title = "長押しでお店の管理（名前・色の変更、並び替え、削除）";
      var dotSpan = document.createElement("span");
      dotSpan.className = "store-dot";
      dotSpan.dataset.color = validStoreColor(store.color) || "yamabuki";
      dotSpan.setAttribute("aria-hidden", "true");
      var nameSpan = document.createElement("span");
      nameSpan.className = "store-name";
      nameSpan.textContent = store.name;
      var countSpan = document.createElement("span");
      countSpan.className = "store-count";
      countSpan.textContent = remaining;
      countSpan.setAttribute("aria-hidden", "true");
      btn.appendChild(dotSpan);
      btn.appendChild(nameSpan);
      btn.appendChild(countSpan);

      // Tap switches; long press (or right-click / Shift+Enter) manages.
      var pressTimer = null, startX = 0, startY = 0, suppressClick = false;
      var clearPress = function(){
        if(pressTimer){ clearTimeout(pressTimer); pressTimer = null; }
      };
      var openManage = function(){
        suppressClick = true;
        setTimeout(function(){ suppressClick = false; }, 1000);
        openManageStores(store.id);
      };
      btn.addEventListener("pointerdown", function(e){
        if(e.pointerType === "mouse" && e.button !== 0) return;
        startX = e.clientX; startY = e.clientY;
        clearPress();
        pressTimer = setTimeout(function(){ pressTimer = null; openManage(); }, 550);
      });
      btn.addEventListener("pointermove", function(e){
        if(Math.abs(e.clientX - startX) > 12 || Math.abs(e.clientY - startY) > 12) clearPress();
      });
      btn.addEventListener("pointerup", clearPress);
      btn.addEventListener("pointercancel", clearPress);
      btn.addEventListener("pointerleave", clearPress);
      btn.addEventListener("contextmenu", function(e){
        e.preventDefault(); clearPress(); openManage();
      });
      btn.addEventListener("keydown", function(e){
        if(e.key === "Enter" && e.shiftKey){ e.preventDefault(); openManage(); }
      });
      btn.addEventListener("click", function(){
        if(suppressClick){ suppressClick = false; return; }
        switchStore(store.id);
      });
      bar.appendChild(btn);
    });
    var addBtn = document.createElement("button");
    addBtn.type = "button";
    addBtn.className = "store-btn add-store";
    addBtn.textContent = "＋店を追加";
    addBtn.setAttribute("aria-label", "店を追加");
    addBtn.addEventListener("click", openAddStore);
    bar.appendChild(addBtn);

    // 「おつかいQR」は店を追加ボタンの右側。今の店のリストを渡すボタン。
    var otsukaiBtn = document.createElement("button");
    otsukaiBtn.type = "button";
    otsukaiBtn.className = "store-btn otsukai-btn";
    otsukaiBtn.innerHTML =
      '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 3h8v8H3zM5 5v4h4V5zM13 3h8v8h-8zM15 5v4h4V5zM3 13h8v8H3zM5 15v4h4v-4zM13 13h3v3h-3zM18 13h3v3h-3zM13 18h3v3h-3zM18 18h3v3h-3z"/></svg>' +
      '<span class="store-name">おつかいQR</span>';
    otsukaiBtn.setAttribute("aria-label", "おつかいQRを作る（今の店のリストを渡す）");
    otsukaiBtn.title = "今の店のリストをQRで渡す";
    otsukaiBtn.addEventListener("click", openOtsukaiQr);
    bar.appendChild(otsukaiBtn);

    if(!storeBarInitialized){
      storeBarInitialized = true;
      ensureCurrentStoreVisible();
    } else {
      bar.scrollLeft = scrollLeft;
    }
  }

  // ----- store sheet (add / manage) -----
  var managePendingDeleteId = null;
  function openStoreSheet(title){
    $("storeSheetTitle").textContent = title;
    var body = $("storeSheetBody");
    body.innerHTML = "";
    $("storeOverlay").classList.add("open");
    return body;
  }
  function closeStoreSheet(){
    if(!$("storeOverlay").classList.contains("open")) return;
    $("storeOverlay").classList.remove("open");
    managePendingDeleteId = null;
    focusCurrentStoreBtn();
  }
  $("storeOverlay").addEventListener("click", function(e){
    if(e.target === $("storeOverlay")) closeStoreSheet();
  });

  function sheetButtons(body, buttons){
    var row = document.createElement("div");
    row.className = "row";
    buttons.forEach(function(b){
      var btn = document.createElement("button");
      btn.type = "button";
      btn.className = "btn" + (b.primary ? " primary" : "");
      btn.textContent = b.label;
      btn.addEventListener("click", b.onClick);
      row.appendChild(btn);
    });
    body.appendChild(row);
    return row;
  }

  // Swatch + name radio picker for a store color. `onPick` fires with
  // the chosen color id; the checked swatch shows a check mark.
  function buildColorPicker(groupName, selectedColor, ariaLabel, onPick){
    var picker = document.createElement("div");
    picker.className = "color-picker";
    picker.setAttribute("role", "radiogroup");
    picker.setAttribute("aria-label", ariaLabel);
    STORE_COLORS.forEach(function(color){
      var label = document.createElement("label");
      label.className = "color-choice";
      var radio = document.createElement("input");
      radio.type = "radio";
      radio.name = groupName;
      radio.value = color.id;
      radio.checked = color.id === selectedColor;
      radio.addEventListener("change", function(){
        if(radio.checked && onPick) onPick(color.id);
      });
      var swatch = document.createElement("span");
      swatch.className = "color-swatch";
      swatch.dataset.color = color.id;
      swatch.setAttribute("aria-hidden", "true");
      var check = document.createElement("span");
      check.className = "color-check";
      check.textContent = "✓";
      swatch.appendChild(check);
      var name = document.createElement("span");
      name.textContent = color.label;
      label.appendChild(radio);
      label.appendChild(swatch);
      label.appendChild(name);
      picker.appendChild(label);
    });
    return picker;
  }

  function openAddStore(){
    hideToast();
    var body = openStoreSheet("店を追加");
    var p = document.createElement("p");
    p.textContent = "新しい店の名前と色を選んでね。空のリストで始めるか、ほかの店の品物を全部コピーして始められます。";
    body.appendChild(p);
    var input = document.createElement("input");
    input.type = "text";
    input.className = "store-name-input";
    input.placeholder = "店名を入力";
    input.maxLength = 30;
    input.autocomplete = "off";
    input.setAttribute("enterkeyhint", "done");
    input.setAttribute("aria-label", "新しい店の名前");
    body.appendChild(input);

    var colorLabel = document.createElement("div");
    colorLabel.className = "color-choice-label";
    colorLabel.textContent = "お店の色";
    body.appendChild(colorLabel);
    var chosenColor = suggestedStoreColor();
    body.appendChild(buildColorPicker(
      "addStoreColor", chosenColor, "新しい店の色",
      function(colorId){ chosenColor = colorId; }
    ));
    var colorNote = document.createElement("p");
    colorNote.className = "color-choice-note";
    colorNote.textContent = "店を切り替えると、見出しやボタンがその店の色になります。色はあとから店名の長押しでも変えられます。";
    body.appendChild(colorNote);

    var choiceLabel = document.createElement("div");
    choiceLabel.className = "start-choice-label";
    choiceLabel.id = "startChoiceLabel";
    choiceLabel.textContent = "品物の始め方";
    body.appendChild(choiceLabel);
    var choiceList = document.createElement("div");
    choiceList.className = "start-choice-list";
    choiceList.setAttribute("role", "radiogroup");
    choiceList.setAttribute("aria-labelledby", "startChoiceLabel");
    body.appendChild(choiceList);
    var addChoice = function(value, labelText, checked, disabled){
      var label = document.createElement("label");
      label.className = "start-choice" + (disabled ? " disabled" : "");
      var radio = document.createElement("input");
      radio.type = "radio";
      radio.name = "addStoreStart";
      radio.value = value;
      radio.checked = !!checked;
      radio.disabled = !!disabled;
      var span = document.createElement("span");
      span.textContent = labelText;
      label.appendChild(radio);
      label.appendChild(span);
      choiceList.appendChild(label);
    };
    addChoice("", "空のリストで始める", true, false);
    state.stores.forEach(function(source){
      var n = source.items.length;
      addChoice(source.id,
        n > 0
          ? "「" + source.name + "」から全部コピー（" + n + "個）"
          : "「" + source.name + "」から全部コピー（空っぽ）",
        false, n === 0);
    });
    var choiceNote = document.createElement("p");
    choiceNote.className = "start-choice-note";
    choiceNote.textContent = "コピーした品物は未チェックで始まり、店ごとに独立します。元の店のチェックや✕した品物はコピーされません。1つずつなら、元の店で鉛筆マークからコピーもできます。";
    body.appendChild(choiceNote);

    var add = function(){
      var name = input.value.trim();
      if(!name){ toast("店の名前を入力してね"); input.focus(); return; }
      if(storeNameTaken(name, null)){
        toast("同じ名前のお店があるよ"); input.focus(); input.select(); return;
      }
      var selected = body.querySelector('input[name="addStoreStart"]:checked');
      var source = null;
      if(selected && selected.value){
        state.stores.forEach(function(st){
          if(st.id === selected.value) source = st;
        });
      }
      // Copying items never copies the source store's color: the new
      // store keeps the color picked above.
      var store = makeStore(name, source ? copiedItemsFrom(source) : [], [], false, chosenColor);
      state.stores.push(store);
      state.currentStoreId = store.id;
      editingId = null; editingDraft = "";
      pendingSameName = null;
      hideSameNamePrompt();
      save(); render();
      closeStoreSheet();
      ensureCurrentStoreVisible();
      toast(source
        ? "「" + name + "」を追加し、「" + source.name + "」から" + source.items.length + "個コピーしました"
        : "「" + name + "」を追加しました");
    };
    input.addEventListener("keydown", function(e){
      if(e.key === "Enter"){ e.preventDefault(); add(); }
    });
    sheetButtons(body, [
      { label:"追加する", primary:true, onClick:add },
      { label:"やめる", onClick:closeStoreSheet }
    ]);
    input.focus();
  }

  function openManageStores(focusStoreId){
    hideToast();
    managePendingDeleteId = null;
    renderManageStores(focusStoreId);
  }

  function renderManageStores(focusStoreId, focusKind){
    var body = openStoreSheet("お店の管理");
    var p = document.createElement("p");
    p.textContent = "矢印のつまみをドラッグすると店ボタンの順番が変わります（上下キーでも移動できます）。名前は書き換えて「保存」を押してね。色を選ぶと、その店に切り替えたときの色が変わります。";
    body.appendChild(p);

    var listEl = document.createElement("div");
    listEl.className = "manage-list";
    body.appendChild(listEl);

    var rows = [];
    var manageDrag = null;

    state.stores.forEach(function(store){
      var row = document.createElement("div");
      row.className = "manage-row";
      row.dataset.storeId = store.id;

      var grip = document.createElement("button");
      grip.type = "button";
      grip.className = "manage-grip";
      grip.innerHTML = '<svg viewBox="0 0 24 36" aria-hidden="true"><path d="M5 10 L12 3 L19 10"/><circle cx="9" cy="18" r="1.6" fill="currentColor" stroke="none"/><circle cx="15" cy="18" r="1.6" fill="currentColor" stroke="none"/><path d="M5 26 L12 33 L19 26"/></svg>';
      grip.setAttribute("aria-label", store.name + " の順番を並び替え（ドラッグ、または上下キーで移動）");
      grip.title = "つまんでドラッグで並び替え（上下キーでも移動できます）";
      grip.addEventListener("contextmenu", function(e){ e.preventDefault(); });
      grip.addEventListener("keydown", function(e){
        if(e.key === "ArrowUp"){ e.preventDefault(); moveStoreByKeyboard(store, -1); }
        else if(e.key === "ArrowDown"){ e.preventDefault(); moveStoreByKeyboard(store, 1); }
      });
      grip.addEventListener("pointerdown", function(e){
        if(manageDrag) return;
        if(e.pointerType === "mouse" && e.button !== 0) return;
        if(rows.length < 2) return;
        e.preventDefault();
        try{ grip.setPointerCapture(e.pointerId); }catch(err){}
        var siblings = rows.map(function(r, i){
          var rect = r.el.getBoundingClientRect();
          return { el:r.el, index:i, height:rect.height,
                   top:rect.top, bottom:rect.bottom,
                   center:rect.top + rect.height / 2 };
        });
        var origIndex = state.stores.indexOf(store);
        var self = siblings[origIndex];
        manageDrag = {
          pointerId:e.pointerId, store:store, row:row, siblings:siblings,
          origIndex:origIndex, targetIndex:origIndex,
          startY:e.clientY, height:self.height, selfCenter:self.center,
          minDy:siblings[0].top - self.top,
          maxDy:siblings[siblings.length - 1].bottom - self.bottom,
          moved:false
        };
        row.classList.add("dragging");
      });
      grip.addEventListener("pointermove", function(e){
        if(!manageDrag || e.pointerId !== manageDrag.pointerId) return;
        e.preventDefault();
        var dy = Math.max(manageDrag.minDy,
          Math.min(manageDrag.maxDy, e.clientY - manageDrag.startY));
        if(Math.abs(dy) > 3) manageDrag.moved = true;
        manageDrag.row.style.transform = "translateY(" + dy + "px) scale(1.015)";
        var center = manageDrag.selfCenter + dy;
        var target = 0;
        manageDrag.siblings.forEach(function(s){
          if(s.index !== manageDrag.origIndex && s.center < center) target++;
        });
        manageDrag.targetIndex = target;
        manageDrag.siblings.forEach(function(s){
          if(s.index === manageDrag.origIndex) return;
          var shift = 0;
          if(manageDrag.origIndex < s.index && s.index <= target) shift = -manageDrag.height;
          else if(target <= s.index && s.index < manageDrag.origIndex) shift = manageDrag.height;
          s.el.style.transform = shift ? "translateY(" + shift + "px)" : "";
        });
      });
      var endManageDrag = function(commit){
        if(!manageDrag) return;
        var d = manageDrag;
        manageDrag = null;
        if(commit && d.moved && d.targetIndex !== d.origIndex){
          state.stores.splice(d.origIndex, 1);
          state.stores.splice(d.targetIndex, 0, d.store);
          save(); render();
          renderManageStores(d.store.id);
        } else {
          d.siblings.forEach(function(s){ s.el.style.transform = ""; });
          d.row.classList.remove("dragging");
          d.row.style.transform = "";
        }
      };
      grip.addEventListener("pointerup", function(e){
        if(!manageDrag || e.pointerId !== manageDrag.pointerId) return;
        e.preventDefault(); endManageDrag(true);
      });
      grip.addEventListener("pointercancel", function(e){
        if(!manageDrag || e.pointerId !== manageDrag.pointerId) return;
        endManageDrag(false);
      });
      grip.addEventListener("lostpointercapture", function(e){
        if(!manageDrag || e.pointerId !== manageDrag.pointerId) return;
        endManageDrag(false);
      });

      var input = document.createElement("input");
      input.type = "text";
      input.className = "manage-input";
      input.value = store.name;
      input.maxLength = 30;
      input.autocomplete = "off";
      input.setAttribute("enterkeyhint", "done");
      input.setAttribute("aria-label", store.name + " の名前");
      var rename = function(){
        var name = input.value.trim();
        if(!name){ toast("店の名前を入力してね"); input.focus(); return; }
        if(storeNameTaken(name, store.id)){
          toast("同じ名前のお店があるよ"); input.focus(); input.select(); return;
        }
        if(name === store.name){ toast("名前はそのままです"); return; }
        store.name = name;
        save(); render();
        renderManageStores(store.id, "input");
        toast("「" + name + "」に変更しました");
      };
      input.addEventListener("keydown", function(e){
        if(e.key === "Enter"){ e.preventDefault(); rename(); }
        else if(e.key === "Escape"){
          e.preventDefault(); e.stopPropagation();
          input.value = store.name; input.blur();
        }
      });

      var saveBtn = document.createElement("button");
      saveBtn.type = "button";
      saveBtn.className = "manage-save";
      saveBtn.textContent = "保存";
      saveBtn.setAttribute("aria-label", store.name + " の名前を保存");
      saveBtn.addEventListener("click", rename);

      var delBtn = document.createElement("button");
      delBtn.type = "button";
      delBtn.className = "manage-delete";
      delBtn.textContent = "×";
      delBtn.disabled = state.stores.length <= 1;
      delBtn.title = delBtn.disabled ? "最後の1店は削除できません" : "この店を削除";
      delBtn.setAttribute("aria-label", store.name + " を削除");
      delBtn.addEventListener("click", function(){
        managePendingDeleteId = store.id;
        renderManageStores(store.id);
        var confirmBtn = $("storeSheetBody").querySelector(".manage-confirm .btn.primary");
        if(confirmBtn) confirmBtn.focus();
      });

      var mainLine = document.createElement("div");
      mainLine.className = "manage-main";
      mainLine.appendChild(grip);
      mainLine.appendChild(input);
      if(store.id === cur().id){
        var badge = document.createElement("span");
        badge.className = "manage-current";
        badge.textContent = "表示中";
        mainLine.appendChild(badge);
      }
      mainLine.appendChild(saveBtn);
      mainLine.appendChild(delBtn);
      row.appendChild(mainLine);

      var colorRow = document.createElement("div");
      colorRow.className = "manage-color-row";
      var colorLabelEl = document.createElement("span");
      colorLabelEl.className = "manage-color-label";
      colorLabelEl.textContent = "色";
      colorRow.appendChild(colorLabelEl);
      colorRow.appendChild(buildColorPicker(
        "manageColor-" + store.id,
        validStoreColor(store.color) || "yamabuki",
        store.name + " の色",
        function(colorId){
          store.color = colorId;
          save(); render();
          toast("「" + store.name + "」の色を" + storeColorLabel(colorId) + "にしました");
        }
      ));
      row.appendChild(colorRow);
      listEl.appendChild(row);
      rows.push({ el:row, store:store, grip:grip, input:input });
    });

    if(state.stores.length <= 1){
      var onlyNote = document.createElement("p");
      onlyNote.textContent = "最後の1店は削除できません。";
      body.appendChild(onlyNote);
    }

    var pendingStore = null;
    state.stores.forEach(function(st){
      if(st.id === managePendingDeleteId) pendingStore = st;
    });
    if(pendingStore && state.stores.length > 1){
      var confirm = document.createElement("div");
      confirm.className = "manage-confirm";
      var confirmText = document.createElement("div");
      confirmText.textContent =
        "「" + pendingStore.name + "」を削除しますか？この店の品物と✕した品物も消えます。";
      confirm.appendChild(confirmText);
      body.appendChild(confirm);
      sheetButtons(confirm, [
        { label:"削除する", primary:true, onClick:function(){
            var idx = state.stores.indexOf(pendingStore);
            if(idx < 0 || state.stores.length <= 1) return;
            var wasCurrent = pendingStore.id === cur().id;
            state.stores.splice(idx, 1);
            if(wasCurrent){
              var next = state.stores[Math.min(idx, state.stores.length - 1)];
              state.currentStoreId = next.id;
              editingId = null; editingDraft = "";
            }
            managePendingDeleteId = null;
            pendingSameName = null;
            hideSameNamePrompt();
            save(); render();
            renderManageStores(cur().id);
            toast("「" + pendingStore.name + "」を削除しました");
          } },
        { label:"やめる", onClick:function(){
            managePendingDeleteId = null;
            renderManageStores(pendingStore.id);
          } }
      ]);
    }

    sheetButtons(body, [
      { label:"閉じる", primary:true, onClick:closeStoreSheet }
    ]);

    if(focusStoreId){
      rows.forEach(function(r){
        if(r.store.id === focusStoreId){
          var target = focusKind === "input" ? r.input : r.grip;
          try{ target.focus({ preventScroll:true }); }catch(e){ target.focus(); }
        }
      });
    } else {
      $("storeSheetTitle").focus();
    }
  }

  function moveStoreByKeyboard(store, dir){
    var idx = state.stores.indexOf(store);
    var target = idx + dir;
    if(target < 0){ toast("いちばん上です"); return; }
    if(target >= state.stores.length){ toast("いちばん下です"); return; }
    state.stores.splice(idx, 1);
    state.stores.splice(target, 0, store);
    save(); render();
    renderManageStores(store.id);
    toast("「" + store.name + "」を" + (dir < 0 ? "上" : "下") + "へ移動しました");
  }

  // ----- same name at another store -----
  var pendingSameName = null;
  var sameNameData = null;
  var sameNameTimer = null;
  var sameNameHideTimer = null;

  function findSameNameStores(text){
    var name = text.trim();
    return state.stores.filter(function(store){
      return store.id !== cur().id && store.items.some(function(it){
        return !it.done && it.text.trim() === name;
      });
    }).map(function(store){ return store.id; });
  }

  function hideSameNamePrompt(){
    clearTimeout(sameNameTimer);
    var el = $("sameNamePrompt");
    if(!el) return;
    el.classList.remove("show");
    sameNameData = null;
    clearTimeout(sameNameHideTimer);
    sameNameHideTimer = setTimeout(function(){
      if(!el.classList.contains("show")) el.hidden = true;
    }, 280);
  }

  function renderSameNamePrompt(){
    if(!sameNameData) return false;
    var name = sameNameData.text.trim();
    var targets = state.stores.filter(function(store){
      return sameNameData.storeIds.indexOf(store.id) >= 0 &&
        store.items.some(function(it){ return !it.done && it.text.trim() === name; });
    });
    sameNameData.storeIds = targets.map(function(st){ return st.id; });
    if(targets.length === 0) return false;

    $("sameNameText").textContent = targets.length === 1
      ? targets[0].name + "にも『" + sameNameData.text + "』があるよ。そちらもチェックする？"
      : "ほかの店にも『" + sameNameData.text + "』があるよ。そちらもチェックする？";

    var actions = $("sameNameActions");
    actions.innerHTML = "";
    targets.forEach(function(store){
      var btn = document.createElement("button");
      btn.type = "button";
      btn.className = "same-name-check";
      btn.textContent = store.name + "もチェック";
      btn.addEventListener("click", function(){
        store.items.forEach(function(it){
          if(!it.done && it.text.trim() === name) it.done = true;
        });
        if(sameNameData){
          sameNameData.storeIds = sameNameData.storeIds.filter(function(id){
            return id !== store.id;
          });
        }
        save(); render();
        if(sameNameData && renderSameNamePrompt()){
          restartSameNameTimer();
        } else {
          hideSameNamePrompt();
          toast(isNoticeSuppressed()
            ? "「" + store.name + "」もチェックしました。今日は他のリストのお知らせを出しません"
            : "「" + store.name + "」もチェックしました",
            null, null, isNoticeSuppressed() ? 3600 : undefined);
        }
      });
      actions.appendChild(btn);
    });
    var keep = document.createElement("button");
    keep.type = "button";
    keep.className = "same-name-keep";
    keep.textContent = "チェックしない";
    keep.addEventListener("click", function(){
      hideSameNamePrompt();
      if(isNoticeSuppressed()){
        toast("今日は他のリストのお知らせを出しません。上部の「出す」で戻せます",
          null, null, 3600);
      }
    });
    actions.appendChild(keep);
    return true;
  }

  function restartSameNameTimer(){
    clearTimeout(sameNameTimer);
    sameNameTimer = setTimeout(hideSameNamePrompt, 7000);
  }

  function showSameNamePrompt(text, storeIds){
    if(isNoticeSuppressed()) return;
    sameNameData = { text:text, storeIds:storeIds.slice() };
    if(!renderSameNamePrompt()){ sameNameData = null; return; }
    renderNoticeBar(); // the checkbox starts unchecked for a new notice
    var el = $("sameNamePrompt");
    clearTimeout(sameNameHideTimer);
    el.hidden = false;
    void el.offsetWidth;
    el.classList.add("show");
    restartSameNameTimer();
  }

  // Silencing applies from the next notice on, for every item. The
  // notice already on screen stays until it is answered or times
  // out, so the other store can still be checked from it; unticking
  // before it closes brings the notices back.
  $("sameNameSuppressToday").addEventListener("change", function(e){
    setNoticeSuppressed(e.target.checked);
    restartSameNameTimer();
  });
  $("noticeShowBtn").addEventListener("click", function(){
    setNoticeSuppressed(false);
    toast("他のリストのお知らせを出すようにしました");
  });

  // ---------- QRコード（アプリURLとおつかいQR） ----------
  var APP_URL = "https://mi2t-apps.github.io/shopping-checklist/";
  // APP_VERSION itself is defined in assets/logic.js; keep
  // assets/version.json at the same value when publishing.
  // 品物名合計の目安は150〜200文字。QRが細かくなりすぎる場合も出さない。
  var MAX_OTSUKAI_CHARS = 200;
  var MAX_QR_MODULES = 93;

  function makeQr(text){
    if(typeof qrcode !== "function") return null;
    try{
      var qr = qrcode(0, "M");
      qr.addData(text);
      qr.make();
      return qr;
    }catch(e){
      return null;
    }
  }
  // おつかいQRは、URL部分をByteモード、データ部分を英数字モードで入れる。
  // 英数字モードは1文字あたりの容量が小さいので、同じ内容でもQRが粗くなる。
  function makeOtsukaiQr(data){
    if(typeof qrcode !== "function") return null;
    try{
      var qr = qrcode(0, "M");
      qr.addData(APP_URL + "#otsukai=");
      qr.addData(data, "Alphanumeric");
      qr.make();
      return qr;
    }catch(e){
      return null;
    }
  }
  function drawQrOnCtx(ctx, qr, x, y, sizePx){
    var modules = qr.getModuleCount();
    var quiet = 4;
    var scale = Math.max(1, Math.floor(sizePx / (modules + quiet * 2)));
    var size = scale * (modules + quiet * 2);
    var ox = x + Math.floor((sizePx - size) / 2);
    var oy = y + Math.floor((sizePx - size) / 2);
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(ox, oy, size, size);
    ctx.fillStyle = "#000000";
    for(var r = 0; r < modules; r++){
      for(var c = 0; c < modules; c++){
        if(qr.isDark(r, c)){
          ctx.fillRect(ox + (c + quiet) * scale, oy + (r + quiet) * scale, scale, scale);
        }
      }
    }
    return size;
  }
  function drawQrCanvas(canvas, qr, targetPx){
    var modules = qr.getModuleCount();
    var quiet = 4;
    var scale = Math.max(1, Math.floor(targetPx / (modules + quiet * 2)));
    var size = scale * (modules + quiet * 2);
    canvas.width = size;
    canvas.height = size;
    drawQrOnCtx(canvas.getContext("2d"), qr, 0, 0, size);
  }

  // ----- アプリURLのQR（リスト内容は含めない） -----
  function openUrlQr(){
    var qr = makeQr(APP_URL);
    if(!qr){ toast("QRコードを作れませんでした"); return; }
    hideToast();
    drawQrCanvas($("urlQrCanvas"), qr, 640);
    $("urlQrOverlay").classList.add("open");
    $("urlQrTitle").focus();
  }
  function closeUrlQr(){
    if(!$("urlQrOverlay").classList.contains("open")) return;
    $("urlQrOverlay").classList.remove("open");
    $("urlQrBtn").focus();
  }
  $("urlQrBtn").addEventListener("click", openUrlQr);
  $("closeUrlQrBtn").addEventListener("click", closeUrlQr);
  $("urlQrOverlay").addEventListener("click", function(e){
    if(e.target === $("urlQrOverlay")) closeUrlQr();
  });

  // ----- おつかいQRのカード画像 -----

  var otsukaiCard = null; // { store, qr } 画像保存・共有用
  function roundedRectPath(ctx, x, y, w, h, r){
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.lineTo(x + w - r, y);
    ctx.arcTo(x + w, y, x + w, y + r, r);
    ctx.lineTo(x + w, y + h - r);
    ctx.arcTo(x + w, y + h, x + w - r, y + h, r);
    ctx.lineTo(x + r, y + h);
    ctx.arcTo(x, y + h, x, y + h - r, r);
    ctx.lineTo(x, y + r);
    ctx.arcTo(x, y, x + r, y, r);
    ctx.closePath();
  }
  function fitText(ctx, text, maxWidth){
    if(ctx.measureText(text).width <= maxWidth) return text;
    var chars = Array.from(text);
    while(chars.length && ctx.measureText(chars.join("") + "…").width > maxWidth){
      chars.pop();
    }
    return chars.join("") + "…";
  }
  function drawOtsukaiCard(store, qr){
    var canvas = $("otsukaiCanvas");
    canvas.width = 1080;
    canvas.height = 1350;
    var ctx = canvas.getContext("2d");
    var font = '"M PLUS Rounded 1c","Hiragino Maru Gothic ProN","Hiragino Sans",sans-serif';

    var grad = ctx.createLinearGradient(0, 0, 1080, 1350);
    grad.addColorStop(0, "#ffcf4d");
    grad.addColorStop(.55, "#ffe9bd");
    grad.addColorStop(1, "#ffd6e4");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 1080, 1350);
    ctx.fillStyle = "rgba(255,255,255,.35)";
    for(var dy = 36; dy < 1350; dy += 72){
      for(var dx = (dy % 144 === 36 ? 36 : 72); dx < 1080; dx += 72){
        ctx.beginPath();
        ctx.arc(dx, dy, 7, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    ctx.save();
    ctx.shadowColor = "rgba(160,95,10,.28)";
    ctx.shadowBlur = 34;
    ctx.shadowOffsetY = 14;
    ctx.fillStyle = "#fffdf8";
    roundedRectPath(ctx, 54, 54, 972, 1242, 52);
    ctx.fill();
    ctx.restore();
    ctx.strokeStyle = "#f5a800";
    ctx.lineWidth = 6;
    roundedRectPath(ctx, 54, 54, 972, 1242, 52);
    ctx.stroke();

    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillStyle = "#4a3520";
    ctx.font = "800 44px " + font;
    ctx.fillText("全部そろった！おかいものチェックリスト", 540, 148);

    ctx.fillStyle = "#d6336c";
    ctx.font = "800 92px " + font;
    ctx.fillText("おつかいQR", 540, 248);

    ctx.fillStyle = "#4a3520";
    ctx.font = "800 58px " + font;
    ctx.fillText(fitText(ctx, store.name, 880), 540, 338);

    ctx.fillStyle = "#8a7156";
    ctx.font = "700 38px " + font;
    ctx.fillText("全" + store.items.length + "個のリスト", 540, 394);

    ctx.fillStyle = "#ffffff";
    ctx.strokeStyle = "#f3ddba";
    ctx.lineWidth = 4;
    roundedRectPath(ctx, 226, 428, 628, 628, 28);
    ctx.fill();
    ctx.stroke();
    drawQrOnCtx(ctx, qr, 230, 432, 620);

    // 品物名のプレビュー（2行まで）
    ctx.fillStyle = "#4a3520";
    ctx.font = "700 36px " + font;
    var preview = store.items.map(function(it){ return it.text; }).join("・");
    var lines = [];
    var rest = preview;
    while(rest && lines.length < 2){
      if(ctx.measureText(rest).width <= 880){ lines.push(rest); rest = ""; break; }
      var chars = Array.from(rest);
      var cut = chars.length;
      while(cut > 0 && ctx.measureText(chars.slice(0, cut).join("")).width > 880) cut--;
      if(lines.length === 1){
        lines.push(fitText(ctx, rest, 880));
        rest = "";
      } else {
        lines.push(chars.slice(0, cut).join(""));
        rest = chars.slice(cut).join("");
      }
    }
    lines.forEach(function(line, i){
      ctx.fillText(line, 540, 1112 + i * 50);
    });

    ctx.fillStyle = "#d6336c";
    ctx.font = "800 36px " + font;
    ctx.fillText("QRを読み取ると、新しい店としてリストを追加できます", 540, 1222);
    ctx.fillStyle = "#8a7156";
    ctx.font = "700 28px " + font;
    ctx.fillText("mi2t-apps.github.io/shopping-checklist", 540, 1268);
  }

  function canShareFiles(){
    try{
      return !!(navigator.canShare && window.File &&
        navigator.canShare({ files:[new File([""], "otsukai-qr.png", { type:"image/png" })] }));
    }catch(e){
      return false;
    }
  }

  function openOtsukaiQr(){
    hideToast();
    var store = cur();
    var names = store.items.map(function(it){ return it.text; });
    var totalChars = names.reduce(function(sum, n){ return sum + charCount(n); }, 0);
    var desc = $("otsukaiDesc");
    var tooBig = $("otsukaiTooBig");
    var canvas = $("otsukaiCanvas");
    var note = $("otsukaiNote");
    otsukaiCard = null;

    var showMessage = function(main, detail){
      desc.textContent = "";
      canvas.hidden = true;
      tooBig.hidden = false;
      tooBig.innerHTML = "";
      tooBig.appendChild(document.createTextNode(main));
      if(detail){
        var d = document.createElement("span");
        d.className = "detail";
        d.textContent = detail;
        tooBig.appendChild(d);
      }
      $("otsukaiSaveBtn").hidden = true;
      $("otsukaiShareBtn").hidden = true;
      note.textContent = "";
    };

    if(names.length === 0){
      showMessage("「" + store.name + "」のリストは空っぽです",
        "下の欄から買うものを追加してから、おつかいQRを作ってね。");
    } else if(totalChars > MAX_OTSUKAI_CHARS){
      showMessage("品物が多すぎるので、リストを分けてください",
        "今は" + names.length + "個・品物名の合計" + totalChars +
        "文字です。目安は合計150〜200文字くらいまでだよ。");
    } else {
      var qr = makeOtsukaiQr(encodeOtsukaiData(store.name, names));
      if(!qr || qr.getModuleCount() > MAX_QR_MODULES){
        showMessage("品物が多すぎるので、リストを分けてください",
          "今は" + names.length + "個・品物名の合計" + totalChars +
          "文字で、QRコードが細かくなりすぎて読み取りにくくなるため表示していません。目安は合計150〜200文字くらいまでだよ。");
      } else {
        desc.textContent = "「" + store.name + "」の" + names.length +
          "個を渡せます。読み取った側では、既存の店を上書きせず新しい店として追加されます。";
        tooBig.hidden = true;
        canvas.hidden = false;
        $("otsukaiSaveBtn").hidden = false;
        $("otsukaiShareBtn").hidden = false;
        otsukaiCard = { store:store, qr:qr };
        drawOtsukaiCard(store, qr);
        if(document.fonts && document.fonts.ready){
          document.fonts.ready.then(function(){
            if(otsukaiCard && $("otsukaiOverlay").classList.contains("open")){
              drawOtsukaiCard(otsukaiCard.store, otsukaiCard.qr);
            }
          });
        }
        note.textContent =
          "QRを持っている人は店名と品物名を読めるので、個人名などは入れないでね。" +
          (canShareFiles()
            ? "「共有する」を押すと共有メニューが開いて、LINEなどへ送れます。"
            : "この端末では共有メニューを開けないので、「画像を保存」してから送ってね。");
      }
    }
    $("otsukaiOverlay").classList.add("open");
    $("otsukaiTitle").focus();
  }
  function closeOtsukaiQr(){
    if(!$("otsukaiOverlay").classList.contains("open")) return;
    $("otsukaiOverlay").classList.remove("open");
    otsukaiCard = null;
    var btn = $("storeBar").querySelector(".otsukai-btn");
    if(btn) btn.focus();
  }
  $("closeOtsukaiBtn").addEventListener("click", closeOtsukaiQr);
  $("otsukaiOverlay").addEventListener("click", function(e){
    if(e.target === $("otsukaiOverlay")) closeOtsukaiQr();
  });

  function otsukaiCanvasBlob(){
    return new Promise(function(resolve){
      var canvas = $("otsukaiCanvas");
      if(canvas.toBlob){
        canvas.toBlob(function(blob){ resolve(blob); }, "image/png");
      } else {
        resolve(null);
      }
    });
  }
  $("otsukaiSaveBtn").addEventListener("click", function(){
    if(!otsukaiCard) return;
    otsukaiCanvasBlob().then(function(blob){
      var a = document.createElement("a");
      if(blob){
        a.href = URL.createObjectURL(blob);
      } else {
        a.href = $("otsukaiCanvas").toDataURL("image/png");
      }
      a.download = "otsukai-qr.png";
      document.body.appendChild(a);
      a.click();
      a.remove();
      if(blob) setTimeout(function(){ URL.revokeObjectURL(a.href); }, 2000);
      toast("おつかいQRの画像を保存しました");
    });
  });
  $("otsukaiShareBtn").addEventListener("click", function(){
    if(!otsukaiCard) return;
    if(!canShareFiles()){
      toast("この端末では共有メニューを開けません。「画像を保存」してから送ってね");
      return;
    }
    otsukaiCanvasBlob().then(function(blob){
      if(!blob){
        toast("画像を作れませんでした。「画像を保存」を試してね");
        return;
      }
      var file = new File([blob], "otsukai-qr.png", { type:"image/png" });
      if(!navigator.canShare({ files:[file] })){
        toast("この端末では共有メニューを開けません。「画像を保存」してから送ってね");
        return;
      }
      navigator.share({
        files:[file],
        title:"おつかいQR",
        text:"おつかいQRです。読み取ると買い物リストを追加できます。"
      }).catch(function(err){
        if(err && err.name === "AbortError") return;
        toast("共有できませんでした。「画像を保存」してから送ってね");
      });
    });
  });

  // ----- おつかいQRの受け取り -----
  function uniqueStoreName(base){
    var name = (base || "").trim().slice(0, 30) || "おつかいリスト";
    if(!storeNameTaken(name, null)) return name;
    for(var n = 2; n < 100; n++){
      var suffix = " " + n;
      var candidate = name.slice(0, 30 - suffix.length) + suffix;
      if(!storeNameTaken(candidate, null)) return candidate;
    }
    return name;
  }
  function clearOtsukaiHash(){
    try{
      history.replaceState(null, "", location.pathname + location.search);
    }catch(e){}
  }
  function handleOtsukaiHash(){
    var hash = location.hash || "";
    if(hash.indexOf("#otsukai=") !== 0) return;
    var payload = hash.slice("#otsukai=".length);
    try{ payload = decodeURIComponent(payload); }catch(e){}
    var data = decodeOtsukaiData(payload);
    clearOtsukaiHash();
    if(!data){
      // 壊れたデータは安全に無視して、既存データを壊さない
      toast("リストを読み取れませんでした");
      return;
    }
    var store = makeStore(
      uniqueStoreName(data.name),
      data.items.map(function(name, i){
        return makeItem(name, i, inferDefaultIndex(name));
      }),
      [], false, suggestedStoreColor()
    );
    state.stores.push(store);
    state.currentStoreId = store.id;
    editingId = null; editingDraft = "";
    pendingSameName = null;
    hideSameNamePrompt();
    save(); render();
    ensureCurrentStoreVisible();
    toast("「" + store.name + "」を新しい店として追加しました");
  }
  window.addEventListener("hashchange", handleOtsukaiHash);

  // ---------- 新しいバージョンがあります ----------
  // 起動時（と画面に戻ったとき）に assets/version.json を確認し、
  // このページの版と違えば小さく知らせる。確認できない場合は表示しない。
  // プレビューで見た目を確認するときは ?update-preview=1 を付ける。
  var updateDismissed = false;
  var lastUpdateCheck = 0;
  function showUpdateBanner(){
    if(updateDismissed) return;
    var banner = $("updateBanner");
    banner.hidden = false;
    void banner.offsetWidth;
    banner.classList.add("show");
  }
  function hideUpdateBanner(){
    var banner = $("updateBanner");
    banner.classList.remove("show");
    setTimeout(function(){
      if(!banner.classList.contains("show")) banner.hidden = true;
    }, 280);
  }
  $("updateReloadBtn").addEventListener("click", function(){
    save();
    location.reload();
  });
  $("updateDismissBtn").addEventListener("click", function(){
    updateDismissed = true;
    hideUpdateBanner();
  });
  function checkForUpdate(){
    if(updateDismissed) return;
    if(/[?&]update-preview(=|&|$)/.test(location.search || "")){
      showUpdateBanner();
      return;
    }
    if(location.protocol !== "http:" && location.protocol !== "https:") return;
    var now = Date.now();
    if(now - lastUpdateCheck < 60000) return;
    lastUpdateCheck = now;
    try{
      fetch("assets/version.json?t=" + now, { cache:"no-store" })
        .then(function(res){ return res.ok ? res.json() : null; })
        .then(function(data){
          if(data && typeof data.version === "string" &&
             data.version !== APP_VERSION){
            showUpdateBanner();
          }
        })
        .catch(function(){ /* 確認できない場合は表示しない */ });
    }catch(e){}
  }
  document.addEventListener("visibilitychange", function(){
    if(document.visibilityState === "visible"){
      checkNewDayOnReturn();
      checkForUpdate();
    }
  });
  window.addEventListener("focus", checkNewDayOnReturn);

  // First open of a new day revives only the store that opens
  // first (the saved current store), before any おつかいQR store
  // is added. Migrated data is settled in the same write.
  var startupInfo = L.applyNewDayIfNeeded(state);
  if(migratedOnLoad || (startupInfo && startupInfo.changed)) save();
  render();
  renderDeleted();
  tellNewDayRevival(startupInfo);
  handleOtsukaiHash();
  scheduleReorderDemoOnOpen();
  checkForUpdate();
})();
