/*
 * イレギュラー受付：マスタ選択UI（開発版 v73）
 *
 * GAS・既存送信処理は変更しない。
 * 管理番号候補は「簡易個体 → 個体 → REC → 軽量マスタ」の順で現在状態を優先し、
 * 軽量マスタは状態シート未登録IDの補欠としてだけ使用する。
 * 管理番号は複数選択してまとめて追加できる。
 */
(function setupPicker(document, lookup) {
  const STYLE_ID = "irregularMasterPickerDevStyle";
  const ROOT_ID = "irregularMasterPickerDev";
  const MANAGED_PAGE_SIZE = 40;
  const ITEM_PAGE_SIZE = 10;

  const CATEGORY_ORDER = [
    "解体機械","発電機","溶接機","照明系","散水機","高圧洗浄機",
    "荷役機械","コンプレッサー関連","水中ポンプ系","タンク類","足場系",
    "ハウス関連商品","トランシーバー関連商品","REC系","電動工具・汎用機械",
    "保安機材","販売品"
  ];

  function createEmptyPickerState() {
    return {
      category:"",
      item:null,
      itemRows:[],
      itemPage:0,
      pending:null,
      selectedManaged:new Map(),
      managedRows:[],
      managedPage:0,
      quantityCheckoutCandidates:[],
      selectedQuantityCheckout:null,
      queue:[]
    };
  }

  let pickerState = createEmptyPickerState();

  function value(item, keys) {
    if (!item) return "";
    if (typeof getFirstItemValue === "function") {
      const found = getFirstItemValue(item, keys);
      if (found !== undefined && found !== null && found !== "") return found;
    }
    for (const key of keys) {
      if (Object.prototype.hasOwnProperty.call(item, key)) {
        const found = item[key];
        if (found !== undefined && found !== null && found !== "") return found;
      }
    }
    return "";
  }

  function normalize(text) {
    return String(text == null ? "" : text).trim();
  }

  function majorCategoryOf(item) {
    return normalize(value(item, ["大分類","majorCategory","major_category","categoryMajor"]));
  }

  function managementIdOf(item) {
    return normalize(value(item, ["管理ID","管理番号","managedId","managementId","machineId","id"]));
  }

  function machineCodeOf(item) {
    const explicit = normalize(value(item, ["識別文字","機種コード","machineCode","modelCode","code"]));
    if (explicit) return explicit;

    const managedId = managementIdOf(item);
    if (managedId && managedId.includes("-")) return managedId.split("-")[0];

    const machine = normalize(value(item, ["機種"]));
    if (machine && /^[A-Za-z0-9]+$/.test(machine)) return machine;
    return "";
  }

  function itemCodeOf(item) {
    return normalize(value(item, ["品目コード","itemCode","商品コード","コード","code"]));
  }

  function displayNameOf(item, fallback) {
    return normalize(value(item, [
      "表示用","表示名","機種名","品名","商品名","名称","displayName","name"
    ])) || fallback || "名称未設定";
  }

  function orderOf(item) {
    const raw = Number(value(item, ["並び順","sortOrder","order"]));
    return Number.isFinite(raw) ? raw : 999999;
  }

  function machineSourceArrays() {
    const result = [];
    if (typeof managedMasterItems !== "undefined" && Array.isArray(managedMasterItems)) result.push(...managedMasterItems);
    if (typeof individualItems !== "undefined" && Array.isArray(individualItems)) result.push(...individualItems);
    if (typeof simpleItems !== "undefined" && Array.isArray(simpleItems)) result.push(...simpleItems);
    if (typeof recItems !== "undefined" && Array.isArray(recItems)) result.push(...recItems);
    return result;
  }

  function machineMasterChoices() {
    const map = new Map();
    machineSourceArrays().forEach(function(item) {
      const category = majorCategoryOf(item);
      const code = machineCodeOf(item);
      if (!category || !code) return;
      const key = category + "\u0000" + code;
      const current = map.get(key);
      const candidate = {
        type:"machine",
        category:category,
        code:code,
        name:displayNameOf(item, code),
        order:orderOf(item),
        source:item
      };
      if (!current || candidate.order < current.order) map.set(key, candidate);
    });
    return Array.from(map.values());
  }

  function quantityMasterChoices() {
    if (typeof quantityItems === "undefined" || !Array.isArray(quantityItems)) return [];
    return quantityItems.map(function(item) {
      const category = majorCategoryOf(item);
      const code = itemCodeOf(item);
      if (!category || !code) return null;
      return {
        type:"quantity",
        category:category,
        code:code,
        name:displayNameOf(item, code),
        order:orderOf(item),
        unit:normalize(value(item, ["単位","unit"])) || "個",
        source:item
      };
    }).filter(Boolean);
  }

  function allChoices() {
    if (lookup) return machineMasterChoices();
    return machineMasterChoices().concat(quantityMasterChoices());
  }

  function managedIdsForMachine(code) {
    const simpleKeys = new Set();
    const seen = new Set();
    const rows = [];

    /*
     * 現行アプリの照合優先順位と合わせる。
     * 状態シートの情報を先に採用し、軽量マスタは未登録IDの補欠だけにする。
     */
    const sources = [
      {type:"simple", rows:(typeof simpleItems !== "undefined" && Array.isArray(simpleItems)) ? simpleItems : []},
      {type:"individual", rows:(typeof individualItems !== "undefined" && Array.isArray(individualItems)) ? individualItems : []},
      {type:"rec", rows:(typeof recItems !== "undefined" && Array.isArray(recItems)) ? recItems : []},
      {type:"master", rows:(typeof managedMasterItems !== "undefined" && Array.isArray(managedMasterItems)) ? managedMasterItems : []}
    ];

    sources.forEach(function(source) {
      source.rows.forEach(function(item) {
        const itemCode = machineCodeOf(item);
        const managedId = managementIdOf(item);
        if (itemCode !== code || !managedId || seen.has(managedId)) return;

        // 簡易個体の状態行と同じ番号のマスタ候補だけを除外する。
        const key = managedId.replace(/-(\d{3})$/, "-0$1");
        if (source.type === "master" && simpleKeys.has(key)) return;
        if (source.type === "simple") simpleKeys.add(key);
        seen.add(managedId);
        rows.push({
          managedId:managedId,
          status:normalize(value(item, ["状態","現在状態","最新状態","管理状態","status","currentStatus"])),
          location:normalize(value(item, ["拠点","現在拠点","location","currentLocation"])),
          managementType:source.type,
          sourceItem:item
        });
      });
    });

    rows.sort(function(a, b) {
      return a.managedId.localeCompare(b.managedId, "ja", {numeric:true});
    });
    return rows;
  }


  function root(){return document.getElementById(ROOT_ID)}
  function panel(){return document.getElementById("irregularMasterPickerPanel")}

  function showOnly(stepName) {
    document.querySelectorAll("#"+ROOT_ID+" .irregularMasterStep").forEach(function(el){
      el.hidden = el.dataset.masterStep !== stepName;
    });
  }

  function setCategoryBadge(text) {
    const badge = document.getElementById("irregularMasterSelectedCategory");
    if (badge) badge.textContent = text || "";
  }

  function notice(text) {
    const el = document.getElementById("irregularMasterNotice");
    if (!el) return;
    el.textContent = text || "";
    el.hidden = !text;
  }

  function makeChoice(label, sub, onClick, extraClass) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "irregularMasterChoice" + (extraClass ? " "+extraClass : "");
    button.textContent = label;
    if (sub) {
      const small = document.createElement("small");
      small.textContent = sub;
      button.appendChild(small);
    }
    button.addEventListener("click", onClick);
    return button;
  }

  function categorySort(a,b) {
    const ai = CATEGORY_ORDER.indexOf(a);
    const bi = CATEGORY_ORDER.indexOf(b);
    if (ai !== -1 || bi !== -1) return (ai === -1 ? 999 : ai) - (bi === -1 ? 999 : bi);
    return a.localeCompare(b,"ja");
  }

  function categoriesForUi() {
    const live = Array.from(new Set(allChoices().map(function(item){return item.category}).filter(Boolean)));
    return Array.from(new Set(CATEGORY_ORDER.concat(live))).sort(categorySort);
  }

  function hasLiveCategoryData() {
    return allChoices().some(function(item){return Boolean(item.category)});
  }

  function clearManagedSelection() {
    pickerState.pending = null;
    pickerState.selectedManaged = new Map();
    const pending = document.getElementById("irregularMasterPending");
    const addButton = document.getElementById("irregularMasterAddMachine");
    if (pending) pending.hidden = true;
    if (addButton) {
      addButton.textContent = "追加";
      addButton.dataset.managedIds = "[]";
    }
  }

  function renderCategories() {
    pickerState.category = "";
    pickerState.item = null;
    pickerState.managedRows = [];
    pickerState.managedPage = 0;
    clearManagedSelection();
    setCategoryBadge("");
    notice("");
    showOnly("category");

    const target = document.getElementById("irregularMasterCategoryGrid");
    if (!target) return;
    target.replaceChildren();

    categoriesForUi().forEach(function(category) {
      const count = allChoices().filter(function(item){return item.category === category}).length;
      target.appendChild(makeChoice(category, count ? count+"件" : "", function(){renderItems(category)}));
    });

    if (!hasLiveCategoryData()) {
      notice("大分類データがまだアプリへ届いていません。分類ボタンと画面遷移は実機確認できます。");
    }
  }

  // 機種・品目だけ名前順。半角カナは正規化し、現行品目の漢字は読みで比較する。
  const ITEM_NAME_READINGS = {
    "仮設電灯分電盤": "かせつでんとうぶんでんばん",
    "充電式保冷温庫": "じゅうでんしきほれいおんこ",
    "業務用掃除機": "ぎょうむようそうじき",
    "超高圧洗浄機": "ちょうこうあつせんじょうき",
    "超高圧散水機": "ちょうこうあつさんすいき",
    "解体用底開": "かいたいようそこびら",
    "式高圧洗浄機": "しきこうあつせんじょうき",
    "高圧散水機": "こうあつさんすいき",
    "防雨型電工": "ぼううがたでんこう",
    "防雨型延長": "ぼううがたえんちょう",
    "屋外": "おくがい",
    "発電機付": "はつでんきつき",
    "特定小電力": "とくていしょうでんりょく",
    "反射式石油": "はんしゃしきせきゆ",
    "集塵機能付": "しゅうじんきのうつき",
    "集塵袋付": "しゅうじんぶくろつき",
    "同時出力": "どうじしゅつりょく",
    "伸縮梯子": "しんしゅくはしご",
    "樹脂天板": "じゅしてんばん",
    "土のう袋": "どのうぶくろ",
    "穴あき": "あなあき",
    "丸のこ": "まるのこ",
    "式草刈機": "しきくさかりき",
    "灯式投光器": "とうしきとうこうき",
    "充電式": "じゅうでんしき",
    "発電機": "はつでんき",
    "集塵機": "しゅうじんき",
    "投光器": "とうこうき",
    "矢印板": "やじるしばん",
    "防音型": "ぼうおんがた",
    "防音": "ぼうおん",
    "脱着式": "だっちゃくしき",
    "三脚付": "さんきゃくつき",
    "三脚": "さんきゃく",
    "散水機": "さんすいき",
    "溶接機": "ようせつき",
    "平台車": "ひらだいしゃ",
    "台車": "だいしゃ",
    "水中": "すいちゅう",
    "低水位": "ていすいい",
    "残水": "ざんすい",
    "製氷機": "せいひょうき",
    "送風機": "そうふうき",
    "工場扇": "こうじょうせん",
    "扇風機": "せんぷうき",
    "緊張器": "きんちょうき",
    "付属品": "ふぞくひん",
    "吸込用": "すいこみよう",
    "電動": "でんどう",
    "石油": "せきゆ",
    "親綱": "おやづな",
    "重量": "じゅうりょう",
    "小型": "こがた",
    "安全": "あんぜん",
    "単信": "たんしん",
    "集塵": "しゅうじん",
    "舗装": "ほそう",
    "延長": "えんちょう",
    "吐出": "はきだ",
    "人用": "にんよう",
    "個入": "こいり",
    "枚入": "まいいり",
    "分": "ぶ",
    "板": "いた",
    "口": "くち",
    "型": "がた",
    "大": "だい",
    "中": "ちゅう",
    "小": "しょう",
    "付": "つき",
    "式": "しき",
    "袋": "ぶくろ",
    "用": "よう",
    "灯": "とう"
  };
  const ITEM_NAME_READING_KEYS = Object.keys(ITEM_NAME_READINGS).sort(function(a,b){return b.length-a.length;});
  const ITEM_NAME_COLLATOR = new Intl.Collator("ja", {numeric:true, sensitivity:"variant"});

  function itemNameSortKey(item) {
    let name = String(item.name || item.code || "").normalize("NFKC").replace(/\s+/g, "").toLowerCase();
    // 桁区切りを除外し、先頭の整数・小数を数値として比較（500L → 1,000L）。
    name = name.replace(/(\d),(?=\d{3}(?:\D|$))/g, "$1");
    ITEM_NAME_READING_KEYS.forEach(function(word){name = name.split(word).join(ITEM_NAME_READINGS[word]);});
    const number = name.match(/^\d+(?:\.\d+)?/);
    return {group:number ? 0 : /^[a-z]/.test(name) ? 1 : 2,
      number:number ? Number(number[0]) : 0,
      text:number ? name.slice(number[0].length) : name};
  }

  function sortItemChoices(items) {
    // キー作成は品目ごとに1回。元の品目・管理番号・選択動作は変えない。
    return items.map(function(item){return {item:item,key:itemNameSortKey(item)};})
      .sort(function(a,b){
        return a.key.group - b.key.group || a.key.number - b.key.number ||
          ITEM_NAME_COLLATOR.compare(a.key.text,b.key.text) ||
          ITEM_NAME_COLLATOR.compare(a.item.name,b.item.name) ||
          ITEM_NAME_COLLATOR.compare(a.item.code,b.item.code);
      }).map(function(entry){return entry.item;});
  }

  function renderItems(category) {
    pickerState.category = category;
    pickerState.item = null;
    pickerState.managedRows = [];
    pickerState.managedPage = 0;
    clearManagedSelection();
    setCategoryBadge(category);
    notice("");
    showOnly("item");

    const target = document.getElementById("irregularMasterItemGrid");
    if (!target) return;

    const choices = sortItemChoices(allChoices().filter(function(item){
      return item.category === category;
    }));

    pickerState.itemRows = choices;
    pickerState.itemPage = 0;

    if (!choices.length) {
      target.replaceChildren();
      notice("「"+category+"」の機種／品目データはまだ届いていません。");
      if (!lookup) renderPreviewActions(target, category);
      buildItemPager("irregularMasterItemPagerTop", 0, 1, 0, 0);
      buildItemPager("irregularMasterItemPagerBottom", 0, 1, 0, 0);
      return;
    }

    renderItemPage(false);
  }

  function buildItemPager(containerId, totalRows, totalPages, startIndex, endIndex) {
    const container = document.getElementById(containerId);
    if (!container) return;
    container.replaceChildren();
    container.hidden = totalPages <= 1;
    if (totalPages <= 1) return;

    const back = document.createElement("button");
    back.type = "button";
    back.className = "irregularMasterPagerButton";
    back.textContent = "← 戻る";
    back.disabled = pickerState.itemPage <= 0;
    back.addEventListener("click", function(){
      if (pickerState.itemPage <= 0) return;
      pickerState.itemPage -= 1;
      renderItemPage(true);
    });

    const info = document.createElement("div");
    info.className = "irregularMasterPagerInfo";
    const strong = document.createElement("strong");
    strong.textContent = (pickerState.itemPage + 1) + " / " + totalPages + "ページ";
    const range = document.createElement("span");
    range.textContent = totalRows + "件中 " + (startIndex + 1) + "〜" + endIndex + "件";
    info.append(strong, range);

    const next = document.createElement("button");
    next.type = "button";
    next.className = "irregularMasterPagerButton";
    next.textContent = "次へ →";
    next.disabled = pickerState.itemPage >= totalPages - 1;
    next.addEventListener("click", function(){
      if (pickerState.itemPage >= totalPages - 1) return;
      pickerState.itemPage += 1;
      renderItemPage(true);
    });

    container.append(back, info, next);
  }

  function renderItemPage(scrollToTop) {
    const target = document.getElementById("irregularMasterItemGrid");
    if (!target) return;

    const rows = Array.isArray(pickerState.itemRows) ? pickerState.itemRows : [];
    const totalPages = Math.max(1, Math.ceil(rows.length / ITEM_PAGE_SIZE));
    if (pickerState.itemPage < 0) pickerState.itemPage = 0;
    if (pickerState.itemPage >= totalPages) pickerState.itemPage = totalPages - 1;

    const startIndex = pickerState.itemPage * ITEM_PAGE_SIZE;
    const endIndex = Math.min(startIndex + ITEM_PAGE_SIZE, rows.length);
    const pageRows = rows.slice(startIndex, endIndex);

    const nameCounts = new Map();
    rows.forEach(function(item) { nameCounts.set(item.name, (nameCounts.get(item.name) || 0) + 1); });
    target.replaceChildren();
    pageRows.forEach(function(item) {
      const detail = [nameCounts.get(item.name) > 1 ? item.code : "", item.type === "quantity" ? "数量管理" : ""].filter(Boolean).join(" ／ ");
      target.appendChild(makeChoice(
        item.name,
        detail,
        function(){item.type === "quantity" ? renderQuantity(item) : renderManagedIds(item)}
      ));
    });

    buildItemPager("irregularMasterItemPagerTop", rows.length, totalPages, startIndex, endIndex);
    buildItemPager("irregularMasterItemPagerBottom", rows.length, totalPages, startIndex, endIndex);

    if (scrollToTop) {
      const top = document.getElementById("irregularMasterItemPagerTop");
      if (top) top.scrollIntoView({behavior:"smooth", block:"start"});
    }
  }

  function renderPreviewActions(target, category) {
    const box = document.createElement("div");
    box.className = "irregularMasterPreviewBox";
    const title = document.createElement("strong");
    title.textContent = "開発版：画面構造の確認";
    box.appendChild(title);

    const actions = document.createElement("div");
    actions.className = "irregularMasterPreviewActions";

    const machineButton = document.createElement("button");
    machineButton.type = "button";
    machineButton.className = "secondaryButton irregularMasterPreviewButton";
    machineButton.textContent = "個体管理UI";
    machineButton.addEventListener("click", function(){
      renderManagedIds({type:"machine",category:category,code:"UI-PREVIEW",name:"機種名（UI確認）",preview:true});
    });

    const quantityButton = document.createElement("button");
    quantityButton.type = "button";
    quantityButton.className = "secondaryButton irregularMasterPreviewButton";
    quantityButton.textContent = "数量管理UI";
    quantityButton.addEventListener("click", function(){
      renderQuantity({type:"quantity",category:category,code:"UI-PREVIEW",name:"品目名（UI確認）",unit:"個",preview:true});
    });

    actions.append(machineButton, quantityButton);
    box.appendChild(actions);
    target.appendChild(box);
  }

  function buildManagedPager(containerId, totalRows, totalPages, startIndex, endIndex) {
    const container = document.getElementById(containerId);
    if (!container) return;
    container.replaceChildren();
    container.hidden = totalPages <= 1;
    if (totalPages <= 1) return;

    const back = document.createElement("button");
    back.type = "button";
    back.className = "irregularMasterPagerButton";
    back.textContent = "← 戻る";
    back.disabled = pickerState.managedPage <= 0;
    back.addEventListener("click", function(){
      if (pickerState.managedPage <= 0) return;
      pickerState.managedPage -= 1;
      renderManagedIdPage(true);
    });

    const info = document.createElement("div");
    info.className = "irregularMasterPagerInfo";
    const strong = document.createElement("strong");
    strong.textContent = (pickerState.managedPage + 1) + " / " + totalPages + "ページ";
    const range = document.createElement("span");
    range.textContent = totalRows + "件中 " + (startIndex + 1) + "〜" + endIndex + "件";
    info.append(strong, range);

    const next = document.createElement("button");
    next.type = "button";
    next.className = "irregularMasterPagerButton";
    next.textContent = "次へ →";
    next.disabled = pickerState.managedPage >= totalPages - 1;
    next.addEventListener("click", function(){
      if (pickerState.managedPage >= totalPages - 1) return;
      pickerState.managedPage += 1;
      renderManagedIdPage(true);
    });

    container.append(back, info, next);
  }

  function renderManagedIdPage(scrollToTop) {
    const item = pickerState.item;
    const target = document.getElementById("irregularMasterIdGrid");
    if (!item || !target) return;

    const rows = Array.isArray(pickerState.managedRows) ? pickerState.managedRows : [];
    const totalPages = Math.max(1, Math.ceil(rows.length / MANAGED_PAGE_SIZE));
    if (pickerState.managedPage < 0) pickerState.managedPage = 0;
    if (pickerState.managedPage >= totalPages) pickerState.managedPage = totalPages - 1;

    const startIndex = pickerState.managedPage * MANAGED_PAGE_SIZE;
    const endIndex = Math.min(startIndex + MANAGED_PAGE_SIZE, rows.length);
    const pageRows = rows.slice(startIndex, endIndex);
    target.replaceChildren();

    pageRows.forEach(function(row) {
      const details = [row.location,row.status].filter(Boolean).join(" ／ ");
      const record = {
        type:"machine",
        category:item.category,
        code:item.code,
        name:item.name,
        managedId:row.managedId,
        currentState:row.status,
        currentLocation:row.location,
        managementType:row.managementType,
        preview:Boolean(item.preview)
      };
      const button = makeChoice(row.managedId, details || (item.preview ? "UI確認用・実データではありません" : ""), function(){
        if (lookup) return lookup(record.managedId);
        toggleManagedSelection(record, button);
      });
      button.dataset.managedId = row.managedId;
      if (pickerState.selectedManaged.has(row.managedId)) button.classList.add("isSelected");
      target.appendChild(button);
    });

    buildManagedPager("irregularMasterPagerTop", rows.length, totalPages, startIndex, endIndex);
    buildManagedPager("irregularMasterPagerBottom", rows.length, totalPages, startIndex, endIndex);

    if (scrollToTop) {
      const topPager = document.getElementById("irregularMasterPagerTop");
      const anchor = topPager && !topPager.hidden ? topPager : document.getElementById("irregularMasterManagedTitle");
      if (anchor) anchor.scrollIntoView({behavior:"smooth",block:"start"});
    }
  }

  function renderManagedIds(item) {
    pickerState.item = item;
    clearManagedSelection();
    pickerState.managedPage = 0;
    setCategoryBadge(item.category);
    notice("");
    showOnly("managedId");

    const title = document.getElementById("irregularMasterManagedTitle");
    if (title) title.textContent = item.name;

    const rows = item.preview
      ? [1,2,3].map(function(index){
          return {managedId:"UI確認-"+String(index).padStart(4,"0"),status:"UI確認用",location:"",managementType:"preview"};
        })
      : managedIdsForMachine(item.code);

    pickerState.managedRows = rows;

    const target = document.getElementById("irregularMasterIdGrid");
    if (!target) return;
    target.replaceChildren();

    const topPager = document.getElementById("irregularMasterPagerTop");
    const bottomPager = document.getElementById("irregularMasterPagerBottom");
    if (topPager) { topPager.replaceChildren(); topPager.hidden = true; }
    if (bottomPager) { bottomPager.replaceChildren(); bottomPager.hidden = true; }

    if (!rows.length) {
      notice("この機種の管理番号候補を現在の初期データから取得できませんでした。直接入力を使用してください。");
      return;
    }

    renderManagedIdPage(false);
  }

  function toggleManagedSelection(record, button) {
    const id = record.managedId;
    if (pickerState.selectedManaged.has(id)) {
      pickerState.selectedManaged.delete(id);
      button.classList.remove("isSelected");
    } else {
      pickerState.selectedManaged.set(id, record);
      button.classList.add("isSelected");
    }
    updateManagedSelectionSummary();
  }

  function updateManagedSelectionSummary() {
    const records = Array.from(pickerState.selectedManaged.values());
    const pending = document.getElementById("irregularMasterPending");
    const main = document.getElementById("irregularMasterPendingMain");
    const sub = document.getElementById("irregularMasterPendingSub");
    const addButton = document.getElementById("irregularMasterAddMachine");

    if (!records.length) {
      if (pending) pending.hidden = true;
      if (addButton) {
        addButton.textContent = "追加";
        addButton.dataset.managedIds = "[]";
      }
      return;
    }

    pickerState.pending = records[0];
    if (main) main.textContent = records.length + "件選択中";
    if (sub) sub.textContent = records.length === 1
      ? records[0].managedId + " ／ " + records[0].name
      : records[0].name + " ／ 複数選択できます";
    if (addButton) {
      addButton.textContent = "選択した" + records.length + "件を追加";
      addButton.dataset.managedIds = JSON.stringify(records.map(function(record){return record.managedId}));
    }
    if (pending) pending.hidden = false;
  }

  function addPendingMachine() {
    const records = Array.from(pickerState.selectedManaged.values());
    if (!records.length) {
      alert("管理番号を選択してください");
      return;
    }

    const existingKeys = new Set(pickerState.queue.map(queueKey));
    let added = 0;
    records.forEach(function(record) {
      const key = queueKey(record);
      if (existingKeys.has(key)) return;
      pickerState.queue.push(Object.assign({}, record));
      existingKeys.add(key);
      added += 1;
    });

    if (!added) {
      alert("選択した管理番号はすでに追加済みです");
      return;
    }

    renderQueue();
    clearManagedSelection();
    pickerState.item = null;
    pickerState.managedRows = [];
    pickerState.managedPage = 0;
    renderCategories();
    const queue = document.getElementById("irregularMasterQueue");
    if (queue) queue.scrollIntoView({behavior:"smooth",block:"nearest"});
  }

  function formatCheckoutCandidate(candidate) {
    const date = new Date(candidate.timestamp);
    const dateText = isNaN(date.getTime())
      ? String(candidate.timestamp || "日時不明")
      : new Intl.DateTimeFormat("ja-JP", {
          month:"2-digit",
          day:"2-digit",
          hour:"2-digit",
          minute:"2-digit",
          hour12:false
        }).format(date);

    return (
      dateText + " ／ " +
      (candidate.user || "担当者不明") +
      " ／ 出庫" +
      candidate.originalQuantity +
      (candidate.unit || "個") +
      " ／ 取消可能" +
      candidate.remainingQuantity +
      (candidate.unit || "個")
    );
  }

  async function renderQuantity(item) {
    pickerState.item = item;
    pickerState.managedRows = [];
    pickerState.managedPage = 0;
    pickerState.quantityCheckoutCandidates = [];
    pickerState.selectedQuantityCheckout = null;
    clearManagedSelection();
    setCategoryBadge(item.category);
    notice("");
    showOnly("quantity");

    const name = document.getElementById("irregularMasterQuantityName");
    const sub = document.getElementById("irregularMasterQuantitySub");
    const input = document.getElementById("irregularMasterQuantityValue");
    const unit = document.getElementById("irregularMasterQuantityUnit");
    const addButton = document.getElementById("irregularMasterAddQuantity");
    const checkoutBox = document.getElementById("irregularMasterQuantityCheckout");
    const checkoutSelect = document.getElementById("irregularMasterQuantityCheckoutSelect");
    const checkoutStatus = document.getElementById("irregularMasterQuantityCheckoutStatus");
    const isCheckoutCancel =
      typeof wizardState !== "undefined" &&
      wizardState.mode === "出庫取消";

    if (name) name.textContent = item.name;
    if (sub) sub.textContent = item.code + (item.preview ? " ／ UI確認用" : " ／ 数量管理");
    if (input) {
      input.value = "";
      input.removeAttribute("max");
      input.placeholder = "数量";
      input.disabled = isCheckoutCancel;
    }
    if (unit) unit.textContent = item.unit || "個";
    if (addButton) addButton.disabled = isCheckoutCancel;
    if (checkoutBox) checkoutBox.hidden = !isCheckoutCancel;
    if (checkoutSelect) checkoutSelect.replaceChildren();

    if (!isCheckoutCancel) return;

    if (checkoutStatus) {
      checkoutStatus.textContent = "取消可能な出庫履歴を確認中...";
    }

    try {
      if (typeof window.getQuantityCheckoutCandidates !== "function") {
        throw new Error("出庫履歴取得機能を読み込めませんでした");
      }

      const candidates =
        await window.getQuantityCheckoutCandidates(
          item.code,
          wizardState.location
        );

      if (pickerState.item !== item) return;

      pickerState.quantityCheckoutCandidates = candidates;

      if (!candidates.length) {
        if (checkoutStatus) {
          checkoutStatus.textContent =
            "この品目・拠点には取消可能な出庫履歴がありません。";
        }
        return;
      }

      const placeholder = document.createElement("option");
      placeholder.value = "";
      placeholder.textContent = "取消対象の出庫履歴を選択";
      checkoutSelect.appendChild(placeholder);

      candidates.forEach(function(candidate) {
        const option = document.createElement("option");
        option.value = candidate.logId;
        option.textContent = formatCheckoutCandidate(candidate);
        checkoutSelect.appendChild(option);
      });

      if (checkoutStatus) {
        checkoutStatus.textContent =
          "どの出庫分を取り消すか選択してください。";
      }

      checkoutSelect.onchange = function() {
        const selected = candidates.find(function(candidate) {
          return candidate.logId === checkoutSelect.value;
        });

        pickerState.selectedQuantityCheckout = selected || null;
        input.value = "";
        input.disabled = !selected;
        addButton.disabled = !selected;

        if (selected) {
          input.max = String(selected.remainingQuantity);
          input.placeholder = "最大" + selected.remainingQuantity;
          checkoutStatus.textContent =
            formatCheckoutCandidate(selected);
          input.focus();
        }
      };
    } catch (error) {
      if (checkoutStatus) {
        checkoutStatus.textContent =
          "出庫履歴取得失敗：" +
          (error && error.message ? error.message : String(error));
      }
    }
  }

  function addPendingQuantity() {
    const item = pickerState.item;
    const input = document.getElementById("irregularMasterQuantityValue");
    const quantity = Number(input ? input.value : "");
    if (!item) return;
    if (!Number.isInteger(quantity) || quantity < 1) {
      alert("数量は1以上の整数で入力してください");
      if (input) input.focus();
      return;
    }

    const isCheckoutCancel =
      typeof wizardState !== "undefined" &&
      wizardState.mode === "出庫取消";

    const selectedCheckout =
      pickerState.selectedQuantityCheckout;

    if (isCheckoutCancel && !selectedCheckout) {
      alert("取消対象の出庫履歴を選択してください");
      return;
    }

    if (
      isCheckoutCancel &&
      quantity > Number(selectedCheckout.remainingQuantity || 0)
    ) {
      alert(
        "取消可能数は" +
        selectedCheckout.remainingQuantity +
        (selectedCheckout.unit || item.unit || "個") +
        "です"
      );
      return;
    }

    addQueueRecord({
      type:"quantity",
      category:item.category,
      code:item.code,
      name:item.name,
      quantity:quantity,
      unit:item.unit || "個",
      preview:Boolean(item.preview),
      sourceQuantityLogId:
        selectedCheckout ? selectedCheckout.logId : "",
      checkoutLabel:
        selectedCheckout
          ? formatCheckoutCandidate(selectedCheckout)
          : "",
      maxCancelableQuantity:
        selectedCheckout
          ? Number(selectedCheckout.remainingQuantity || 0)
          : 0
    });
  }

  function queueKey(record) {
    if (record.type === "machine") return "machine:"+record.managedId;
    return (
      "quantity:" +
      record.code +
      (
        record.sourceQuantityLogId
          ? ":" + record.sourceQuantityLogId
          : ""
      )
    );
  }

  function addQueueRecord(record) {
    const key = queueKey(record);
    const existingIndex = pickerState.queue.findIndex(function(item){return queueKey(item) === key});
    if (existingIndex !== -1) {
      if (record.type === "quantity") {
        const nextQuantity =
          pickerState.queue[existingIndex].quantity +
          record.quantity;

        if (
          record.maxCancelableQuantity > 0 &&
          nextQuantity > record.maxCancelableQuantity
        ) {
          alert(
            "この出庫履歴の取消可能数は" +
            record.maxCancelableQuantity +
            (record.unit || "個") +
            "です"
          );
          return;
        }

        pickerState.queue[existingIndex].quantity =
          nextQuantity;
      } else {
        alert("この管理番号はすでに追加済みです");
        return;
      }
    } else {
      pickerState.queue.push(Object.assign({}, record));
    }

    renderQueue();
    clearManagedSelection();
    pickerState.item = null;
    pickerState.managedRows = [];
    pickerState.managedPage = 0;
    renderCategories();
    const queue = document.getElementById("irregularMasterQueue");
    if (queue) queue.scrollIntoView({behavior:"smooth",block:"nearest"});
  }

  function removeQueueRecord(index) {
    pickerState.queue.splice(index,1);
    renderQueue();
  }

  function renderQueue() {
    const queue = document.getElementById("irregularMasterQueue");
    const list = document.getElementById("irregularMasterQueueList");
    const count = document.getElementById("irregularMasterQueueCount");
    if (!queue || !list || !count) return;

    queue.hidden = pickerState.queue.length === 0;
    count.textContent = pickerState.queue.length + "件";
    list.replaceChildren();

    pickerState.queue.forEach(function(record,index) {
      const row = document.createElement("div");
      row.className = "irregularMasterQueueRow";
      const body = document.createElement("div");
      const main = document.createElement("div");
      main.className = "irregularMasterQueueMain";
      main.textContent = record.type === "machine" ? record.managedId : record.name+" × "+record.quantity+(record.unit || "個");
      const sub = document.createElement("div");
      sub.className = "irregularMasterQueueSub";
      sub.textContent =
        record.category + " ／ " + record.name +
        (record.checkoutLabel
          ? " ／ " + record.checkoutLabel
          : "") +
        (record.preview ? " ／ UI確認用" : "");
      body.append(main,sub);

      if (
        record.type === "machine" &&
        typeof wizardState !== "undefined" &&
        (wizardState.mode === "返却" || record.currentState === "未点検") &&
        typeof window.getShipmentDestinationDisplay ===
          "function"
      ) {
        const destinationInfo =
          window.getShipmentDestinationDisplay(
            record.managedId, record.currentState
          );

        const destination =
          document.createElement("div");

        destination.className =
          "irregularMasterQueueDestination";

        destination.textContent =
          destinationInfo.text;

        body.appendChild(destination);
      }

      const remove = document.createElement("button");
      remove.type = "button";
      remove.className = "secondaryButton irregularMasterRemove";
      remove.textContent = "削除";
      remove.addEventListener("click",function(){removeQueueRecord(index)});
      row.append(body,remove);
      list.appendChild(row);
    });
  }

  function openPicker() {
    if (
      typeof currentStateDataLoaded !== "undefined" &&
      !currentStateDataLoaded
    ) {
      alert(
        "最新の在庫状態を取得中です。数秒後にもう一度お試しください。"
      );
      return;
    }

    const targetPanel = panel();
    if (!targetPanel) return;
    targetPanel.hidden = false;
    renderCategories();
    renderQueue();
    targetPanel.scrollIntoView({behavior:"smooth",block:"start"});
  }

  function closePicker() {
    const targetPanel = panel();
    if (!targetPanel) return;
    targetPanel.hidden = true;
    pickerState.category = "";
    pickerState.item = null;
    pickerState.managedRows = [];
    pickerState.managedPage = 0;
    clearManagedSelection();
  }

  function resetPickerSession() {
    pickerState = createEmptyPickerState();

    const targetPanel = panel();
    if (targetPanel) targetPanel.hidden = true;

    clearManagedSelection();
    setCategoryBadge("");
    notice("");
    renderQueue();

    const quantityInput = document.getElementById("irregularMasterQuantityValue");
    if (quantityInput) {
      quantityInput.value = "";
      quantityInput.removeAttribute("max");
    }

    const checkoutSelect = document.getElementById("irregularMasterQuantityCheckoutSelect");
    if (checkoutSelect) checkoutSelect.replaceChildren();

    const checkoutStatus = document.getElementById("irregularMasterQuantityCheckoutStatus");
    if (checkoutStatus) checkoutStatus.textContent = "";

    const checkoutBox = document.getElementById("irregularMasterQuantityCheckout");
    if (checkoutBox) checkoutBox.hidden = true;
  }

  // 閲覧用は専用のDOMと選択状態を持ち、登録・送信用イベントを接続しない。
  if (lookup) {
    document.getElementById("irregularMasterBackToCategory").onclick=renderCategories;
    document.getElementById("irregularMasterBackToItemFromId").onclick=()=>renderItems(pickerState.category);
    return renderCategories;
  }
  window.createReturnPicker = function(host, onSelect) {
    const copy=panel().cloneNode(true);
    copy.querySelectorAll('[data-master-step="quantity"],.irregularMasterPending,.irregularMasterQueue,#irregularMasterPickerCloseButton').forEach(el=>el.remove());
    copy.querySelector('[data-master-step="managedId"] .irregularMasterHint').textContent='管理番号を選んでください';
    copy.hidden=false;
    const ids = new Map();
    for (const node of [copy,...copy.querySelectorAll('[id]')]) {
      ids.set(node.id,node);
      node.id='rl-'+node.id;
    }
    host.replaceChildren(copy);
    return setupPicker({
      getElementById:id=>ids.get(id),
      createElement:tag=>document.createElement(tag),
      querySelectorAll:selector=>host.querySelectorAll(selector.replace('#'+ROOT_ID+' ',''))
    },onSelect);
  };

  window.resetIrregularMasterPickerSession = resetPickerSession;

  // 入力方法を戻す前にマスタ選択分を共通一覧へ移す。送信はしない。
  window.stageIrregularMasterPickerSelections = async function() {
    if (!pickerState.queue.length) return true;
    if (typeof window.sendIrregularMasterPickerBatch !== "function") return false;
    const staged = await window.sendIrregularMasterPickerBatch(
      pickerState.queue.map(function(record) { return Object.assign({}, record); }),
      {stageOnly:true}
    );
    if (!staged) return false;
    pickerState.queue = [];
    renderQueue();
    return true;
  };

  function resetPickerForNextItem() {
    renderCategories();
    const targetPanel = panel();
    if (targetPanel) targetPanel.scrollIntoView({behavior:"smooth",block:"start"});
  }

  async function sendPickerBatch() {
    if (!pickerState.queue.length) {
      alert("送信する品目がありません");
      return;
    }

    if (
      typeof window.sendIrregularMasterPickerBatch !==
      "function"
    ) {
      alert(
        "送信機能の読み込みが完了していません。画面を再読み込みしてください。"
      );
      return;
    }

    const button =
      document.getElementById(
        "irregularMasterBatchSend"
      );

    // 進行表示は共通の中央オーバーレイだけ。ここでは連打防止のみ。
    if (button) {
      button.disabled = true;
      button.textContent = "まとめて送信";
    }

    try {
      const accepted =
        await window.sendIrregularMasterPickerBatch(
          pickerState.queue.map(function(record) {
            return Object.assign({}, record);
          })
        );

      if (accepted) {
        pickerState.queue = [];
        renderQueue();
        closePicker();
      }
    } catch (error) {
      alert(
        "送信処理を開始できませんでした\n" +
        (error && error.message
          ? error.message
          : String(error))
      );
    } finally {
      if (button) {
        button.disabled = false;
        button.textContent = "まとめて送信";
      }
    }
  }

  function injectUi() {
  const irregularArea =
    document.getElementById("wizardIrregularArea");

  if (!irregularArea) return;

  document
    .getElementById("irregularMasterPickerOpenButton")
    .addEventListener("click", openPicker);
    document.getElementById("irregularMasterPickerCloseButton").addEventListener("click",closePicker);
    document.getElementById("irregularMasterBackToCategory").addEventListener("click",renderCategories);
    document.getElementById("irregularMasterBackToItemFromId").addEventListener("click",function(){renderItems(pickerState.category)});
    document.getElementById("irregularMasterBackToItemFromQuantity").addEventListener("click",function(){renderItems(pickerState.category)});
    document.getElementById("irregularMasterAddMachine").addEventListener("click",addPendingMachine);
    document.getElementById("irregularMasterAddQuantity").addEventListener("click",addPendingQuantity);
    document.getElementById("irregularMasterNextItem").addEventListener("click",resetPickerForNextItem);
    document.getElementById("irregularMasterBatchSend").addEventListener("click",sendPickerBatch);
  }

  function watchIrregularArea() {
    const irregularArea = document.getElementById("wizardIrregularArea");
    if (!irregularArea) return;
    const observer = new MutationObserver(function(){
      if (irregularArea.hidden) {closePicker();return;}
      if (panel() && !panel().hidden) {renderCategories();renderQueue();}
    });
    observer.observe(irregularArea,{attributes:true,attributeFilter:["hidden"]});
  }

  function init(){injectUi();watchIrregularArea()}
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded",init,{once:true});
  else init();
})(document, null);
