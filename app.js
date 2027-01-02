const PREVIOUS_SETTINGS_STORAGE_KEY =
      "qrInventoryWizardPreviousSettingsV1";

    /*
     * 現行HTMLから移植した在庫データ基盤。
     * この段階ではカメラ・送信処理からはまだ使用しない。
     */
    const GAS_URL =
      "https://script.google.com/macros/s/AKfycbztguQj2mLmDPaddFF_upjvGOqlIUqXNcdvr3ILbORFbrJYQmm6Hopc_uPRNPEGofJ-0Q/exec";

    const INVENTORY_DB_NAME =
      "qrInventoryCache";

    const INVENTORY_STORE_NAME =
      "inventory";

    const INVENTORY_CACHE_KEY =
      "latest-all-individual-v1";

    let appInitialDataLoaded = false;
    let appInitialDataLoading = false;
    let appInitialDataError = "";
    let currentStateDataLoaded = false;
    let currentStateDataLoading = false;
    let inventoryMutationEpoch = 0;
    let inventoryFullReadInFlight = null;
    let inventoryBackgroundRefreshSerial = 0;
    const pendingInventoryStateOverlays = new Map();
    let latestMergeableStateBatch = null;
    let mergedBackgroundReadEpoch = -1;

    let individualItems = [];
    let simpleItems = [];
    let recItems = [];
    let quantityItems = [];
    let quantityInspectionBalances = [];
    let quantityStockBalances = [];
    let managedMasterItems = [];
    let shipmentDestinationItems = [];
    let managedMasterRevision = "";

    let individualItemMap = new Map();
    let simpleItemMap = new Map();
    let recItemMap = new Map();
    let quantityItemMap = new Map();
    let quantityStockMap = new Map();
    let managedMasterItemMap = new Map();
    let shipmentDestinationItemMap = new Map();

    let scannerCodeReader = null;
    let scannerStream = null;
    let scannerRunning = false;
    let scannerBusy = false;
    let scannedEntries = [];
    let scannerStatusTimer = null;
    let pendingWizardQuantityRecord = null;
    let pendingWizardQuantityCandidates = [];
    let resetAllArmed = false;
    let resetAllArmTimer = null;
    let wizardSendBusy = false;
    let wizardSendResultUnknown = false;
    let lastPendingSendId = "";
    let lastSuccessfulSend = null;
    let cancelSendExpiryTimer = null;
    const LAST_SUCCESSFUL_SEND_STORAGE_KEY =
      "qrInventoryWizardLastSuccessfulSendV1";
    const CANCEL_SEND_VALID_MS = 5 * 60 * 1000;
    const RECENT_WORK_STORAGE_KEY =
      "qrInventoryRecentSuccessfulWorks";
    const RECENT_WORK_BLOCK_MS = 5 * 60 * 1000;
    const AUTO_RELOAD_MINUTES = 30;
    const APP_VERSION_CHECK_MS = 60 * 1000;
    const APP_BUILD_VERSION = "2.2-master-code-order-v1";
    let appVersionCheckTimer = null;
    let latestAppVersion = "";
    let latestAppVersionRequired = false;
    let dismissedAppVersion = "";
    let appVersionCheckInFlight = false;
    let lastAppVersionCheckAt = -Infinity;
    let pendingAutoReload = false;
    let lastHiddenTime = null;
    let pendingInventoryRefresh = false;
    let lastInventoryRefreshAt = 0;
    const animatedDotsTimers = new Map();
    let activeProcessingStatus = null;
    let wizardPostSendContext = null;
    let wizardSelectedPhotos = [];
    let wizardCurrentSlipInfo = null;
    let wizardSlipAnalysisSource = null;
    let wizardSlipAnalysisTask = null;
    let wizardCollageTask = null;
    let wizardPendingPhotoSave = null;
    let wizardPostSendBusy = false;
    let wizardReturnMemoConfirmed = false;
    let wizardReturnMemo = "";
    let wizardReturnCaseId = "";
    let wizardIrregularRecord = null;
    let wizardIrregularDetected = null;
    let quantityInspectionSelections = [];
    let quantityInspectionBusy = false;
    const QUANTITY_INSPECTION_PENDING_KEY = "qrQuantityInspectionPendingV1";

    // 結果不明の内容は端末に残し、再起動後も同じIDで照会する。
    function readPendingQuantityInspection_() {
      try {
        const raw = localStorage.getItem(QUANTITY_INSPECTION_PENDING_KEY);
        if (!raw) return null;
        const value = JSON.parse(raw);
        if (!value || value.action !== "quantityInspection" ||
            !value.sendId || value.batchId !== value.sendId ||
            !Array.isArray(value.items) || !value.items.length) return {invalid:true};
        return value;
      } catch (_) {
        return {invalid:true};
      }
    }

    function clearPendingQuantityInspection_(sendId) {
      const pending = readPendingQuantityInspection_();
      if (pending && pending.sendId === sendId) {
        try { localStorage.removeItem(QUANTITY_INSPECTION_PENDING_KEY); }
        catch (_) { return false; }
        return readPendingQuantityInspection_() === null;
      }
      return pending === null;
    }

    function pendingInspectionMessage_(pending) {
      return pending && pending.invalid
        ? "前回の検品記録を確認できません。管理者にこの画面を見せてください。"
        : "前回の検品結果が未確認です。同じ内容を再送せず、保存結果を確認してください。\n送信ID：" + pending.sendId;
    }

    function stopAnimatedDots(elementId) {
      const timer = animatedDotsTimers.get(elementId);
      if (timer !== undefined) {
        clearInterval(timer);
        animatedDotsTimers.delete(elementId);
      }
      const previous = activeProcessingStatus && activeProcessingStatus.id === elementId
        ? activeProcessingStatus : null;
      if (previous) {
        activeProcessingStatus = null;
        if (previous.central) hideProcessingOverlay_();
      }
      const element = document.getElementById(elementId);
      if (element) {
        element.classList.remove("isProcessing", "isProcessingSource");
        element.removeAttribute("data-processing-elapsed");
        // 先に確定結果が描画された場合は消さず、処理中の古い文言だけ消す。
        if (previous && element.innerText === previous.message) {
          element.innerText = "";
          if (element.classList.contains("wizardSendStatus")) {
            element.classList.remove("isVisible", "isSending");
          }
        }
      }
    }

    let processingCompletionTimer = null;

    function hideProcessingOverlay_() {
      const overlay = document.getElementById("qrProcessingOverlay");
      if (!overlay) return;
      if (processingCompletionTimer !== null) {
        clearTimeout(processingCompletionTimer);
        processingCompletionTimer = null;
      }
      overlay.hidden = true;
      overlay.classList.remove("isComplete");
    }

    function showProcessingOverlay_(message, elapsed, complete) {
      const overlay = document.getElementById("qrProcessingOverlay");
      const label = document.getElementById("qrProcessingLabel");
      const clock = document.getElementById("qrProcessingElapsed");
      if (!overlay || !label || !clock) return false;
      hideProcessingOverlay_();
      label.innerText = message;
      clock.innerText = elapsed;
      overlay.hidden = false;
      if (complete) {
        overlay.classList.add("isComplete");
        // 完了は確定応答のみ。次の操作を遅らせず短時間で自動解除。
        processingCompletionTimer = setTimeout(function() {
          hideProcessingOverlay_();
        }, 900);
      }
      return true;
    }

    // 前面操作の進行表示は常に一つ。状態名は固定し、経過時間だけ更新する。
    // 操作・結果そのものには触れない。別の確定結果を消さない。
    function startAnimatedDots(elementId, baseMessage) {
      const element = document.getElementById(elementId);
      if (!element) return;
      const previous = activeProcessingStatus;
      if (previous && previous.id !== elementId) {
        stopAnimatedDots(previous.id);
      }
      stopAnimatedDots(elementId);
      const message = String(baseMessage || "").replace(/[.…]+$/, "");
      const started = Date.now();
      // カメラ起動は従来の画面内表示。送信・写真・取消等は中央に集約。
      const central = elementId !== "scannerStatus" &&
        showProcessingOverlay_(message, "0秒経過", false);
      if (!central) hideProcessingOverlay_();
      activeProcessingStatus = {id:elementId, message:message, central:central};
      element.innerText = message;
      element.classList.add("isProcessing");
      if (central) element.classList.add("isProcessingSource");
      if (element.classList.contains("wizardSendStatus")) {
        element.classList.add("isVisible", "isSending");
      }
      element.setAttribute("data-processing-elapsed", "0秒");
      const update = function() {
        // 別ルートが画面を更新したら旧タイマーを終了。結果を上書きしない。
        if (!element.classList.contains("isProcessing") ||
            element.innerText !== message) {
          stopAnimatedDots(elementId);
          return;
        }
        const seconds = Math.max(0, Math.floor((Date.now() - started) / 1000));
        element.setAttribute("data-processing-elapsed", seconds + "秒");
        if (central && activeProcessingStatus && activeProcessingStatus.id === elementId) {
          const elapsed = document.getElementById("qrProcessingElapsed");
          if (elapsed) elapsed.innerText = seconds + "秒経過";
        }
      };
      animatedDotsTimers.set(elementId, setInterval(update, 1000));
    }

       const MODE_OPTIONS = [
      {
        value:"出庫",
        label:"出庫",
        description:"機械を出庫するときに使用します。登録後、選択した拠点の在庫から「出庫中」へ変更されます。"
      },
      {
        value:"返却",
        label:"返却",
        description:"機械を返却するときに使用します。欠油の有無（ない場合も明記）・未入庫・破損状況などを追記へ入力します。"
      },
      {
        value:"完成機",
        label:"完成機",
        description:"点検・整備が完了し、出庫できる状態になった機械を完成機として登録します。"
      },
      {
        value:"修理中",
        label:"修理",
        description:"修理が必要な機械を修理中として登録します。"
      },
      {
        value:"拠点移動",
        label:"拠点移動",
        subText:"※受取側にて入力※",
        description:"機械を受け入れた拠点の担当者が入力します。実施拠点には、受入先の拠点を選択してください。"
      },
      {
        value:"出庫取消",
        label:"出庫取消",
        description:"出庫登録の誤りや貸出キャンセル時に使用します。取消対象の機械だけを読み取ってください。案件全体は自動で取り消されません。"
      },
      {
        value:"校正中",
        label:"校正中",
        description:"RECの騒音計または振動計を校正へ出したときに登録します。",
        kind:"special"
      },
      {
        value:"校正完了",
        label:"校正完了",
        description:"校正から戻ったRECの騒音計または振動計を登録します。校正実施日も入力します。",
        kind:"special"
      },
      {
        value:"交換完了",
        label:"交換完了",
        description:"RECの内部USB交換が完了したときに登録します。交換実施日も入力します。",
        kind:"special"
      },
      {
        value:"廃棄",
        label:"廃棄",
        description:"重量コーンなど、管理番号がなく個数で管理する品目を、破損・全損により在庫から減らします。",
        kind:"danger"
      },
      {
        value:"検品",
        label:"検品",
        description:"返却された重量コーンなどを、再使用できる数と廃棄する数に分けて登録します。QR読取は不要です。",
        kind:"special"
      }
    ];

    const LOCATION_OPTIONS = [
      "本社",
      "三郷",
      "MF"
    ];

    const USER_OPTIONS = [
      "奥",
      "滝島",
      "上野",
      "見﨑",
      "田之岡",
      "篠塚",
      "鈴木",
      "その他"
    ];

    const REC_TARGET_OPTIONS = [
      "騒音計",
      "振動計",
      "内部USB"
    ];

    const WIZARD_REC_MODES = [
      "校正中",
      "校正完了",
      "交換完了"
    ];

    const UNKNOWN_IRREGULAR_ALLOWED_MODES = [
      "出庫",
      "出庫取消",
      "返却",
      "完成機",
      "拠点移動"
    ];

    const REC_DATE_REQUIRED_MODES = [
      "校正完了",
      "交換完了"
    ];

    const STEP_IDS = {
     reception:"receptionStep",
     previous:"previousStep",
     mode:"modeStep",
     location:"locationStep",
     user:"userStep",
     rec:"recStep",
     complete:"completeStep"
    };

    const wizardState = {
     receptionType:"",
     receptionLabel:"",
     mode:"",
     modeLabel:"",
     location:"",
     user:"",
     recTarget:"",
     recDate:"",

     previousLocation:"",
     previousUser:"",
     hasPreviousSettings:false,
     usePreviousSettings:false,

     lastInputStep:"user",
     currentStep:"reception"
   };

    function createChoiceButton(options) {
      const data =
        options || {};

      const button =
        document.createElement("button");

      button.type =
        "button";

      button.className =
        "choiceButton";

      button.innerText =
        data.label ||
        data.value ||
        "";

      if (data.subText) {
        const subText =
          document.createElement("span");

        subText.className =
          "choiceSubText";

        subText.innerText =
          data.subText;

        button.appendChild(
          subText
        );
      }

      if (data.kind) {
        button.dataset.kind =
          data.kind;
      }

      button.addEventListener(
        "click",
        function(event) {
          if (
            button.dataset.longPressHandled ===
            "true"
          ) {
            button.dataset.longPressHandled =
              "false";
            event.preventDefault();
            return;
          }

          if (
            typeof data.onClick ===
            "function"
          ) {
            data.onClick();
          }
        }
      );

      if (data.description) {
        attachModeDescriptionLongPress(
          button,
          data
        );
      }

      return button;
    }

    let modeDescriptionHideTimer = null;

    function showModeDescription(data) {
      const popup = document.getElementById(
        "modeDescriptionPopup"
      );
      const title = document.getElementById(
        "modeDescriptionTitle"
      );
      const text = document.getElementById(
        "modeDescriptionText"
      );

      if (!popup || !title || !text) return;

      title.innerText = data.label || data.value || "作業区分";
      text.innerText = data.description || "";
      popup.hidden = false;
      popup.classList.add("isVisible");

      if (modeDescriptionHideTimer) {
        clearTimeout(modeDescriptionHideTimer);
      }

      modeDescriptionHideTimer = setTimeout(
        function() {
          popup.classList.remove("isVisible");
          popup.hidden = true;
        },
        4000
      );
    }

    function attachModeDescriptionLongPress(
      button,
      data
    ) {
      let pressTimer = null;

      function cancelPress() {
        if (pressTimer) {
          clearTimeout(pressTimer);
          pressTimer = null;
        }
        button.classList.remove("isLongPressing");
      }

      button.addEventListener(
        "pointerdown",
        function() {
          cancelPress();
          button.dataset.longPressHandled = "false";
          button.classList.add("isLongPressing");

          pressTimer = setTimeout(
            function() {
              pressTimer = null;
              button.classList.remove("isLongPressing");
              button.dataset.longPressHandled = "true";
              showModeDescription(data);
            },
            500
          );
        }
      );

      ["pointerup", "pointercancel", "pointerleave"].forEach(
        function(eventName) {
          button.addEventListener(eventName, cancelPress);
        }
      );

      button.addEventListener(
        "contextmenu",
        function(event) {
          event.preventDefault();
        }
      );

      ["selectstart", "dragstart"].forEach(
        function(eventName) {
          button.addEventListener(
            eventName,
            function(event) {
              event.preventDefault();
            }
          );
        }
      );
    }

    function getWizardRecTargetOptions() {
      if (wizardState.mode === "交換完了") {
        return ["内部USB"];
      }
      return ["騒音計", "振動計"];
    }

    function formatWizardLocalDate(date) {
      const value = date || new Date();
      const year = value.getFullYear();
      const month = String(value.getMonth() + 1).padStart(2, "0");
      const day = String(value.getDate()).padStart(2, "0");
      return year + "-" + month + "-" + day;
    }

    function getWizardRecDateLabel() {
      return wizardState.mode === "交換完了"
        ? "交換実施日"
        : "校正実施日";
    }

    function renderWizardRecTargetButtons() {
      const container = document.getElementById("recTargetButtons");
      container.replaceChildren();

      getWizardRecTargetOptions().forEach(function(target) {
        container.appendChild(
          createChoiceButton({
            label:target,
            value:target,
            kind:"special",
            onClick:function() {
              selectRecTarget(target);
            }
          })
        );
      });
    }

    function validateWizardRecSettings() {
      if (!WIZARD_REC_MODES.includes(wizardState.mode)) return true;

      if (!wizardState.recTarget) {
        alert("REC対象を選んでください");
        return false;
      }

      if (REC_DATE_REQUIRED_MODES.includes(wizardState.mode)) {
        const dateValue = String(
          wizardState.recDate ||
          document.getElementById("wizardRecDate").value ||
          ""
        ).trim();

        if (!dateValue) {
          alert(getWizardRecDateLabel() + "を入力してください");
          return false;
        }

        wizardState.recDate = dateValue;
      }

      return true;
    }

    function renderButtons() {
      const modeButtons =
        document.getElementById(
          "modeButtons"
        );

      MODE_OPTIONS.forEach(
        function(item) {
          modeButtons.appendChild(
            createChoiceButton({
              label:item.label,
              value:item.value,
              kind:item.kind,
              subText:item.subText,
              description:item.description,

              onClick:function() {
                selectMode(item);
              }
            })
          );
        }
      );

      const locationButtons =
        document.getElementById(
          "locationButtons"
        );

      LOCATION_OPTIONS.forEach(
        function(location) {
          locationButtons.appendChild(
            createChoiceButton({
              label:location,
              value:location,

              onClick:function() {
                selectLocation(location);
              }
            })
          );
        }
      );

      const userButtons =
        document.getElementById(
          "userButtons"
        );

      USER_OPTIONS.forEach(
        function(user) {
          userButtons.appendChild(
            createChoiceButton({
              label:user,
              value:user,

              onClick:function() {
                selectUser(user);
              }
            })
          );
        }
      );

      renderWizardRecTargetButtons();
    }

    function showStep(stepName) {
      wizardState.currentStep =
        stepName;

      Object.keys(
        STEP_IDS
      ).forEach(
        function(name) {
          const panel =
            document.getElementById(
              STEP_IDS[name]
            );

          panel.classList.toggle(
            "isActive",
            name === stepName
          );
        }
      );

      updateProgress(stepName);
      updateReceptionStatus();
      updateSummary();
      updateHeaderBackButton(stepName);
      renderAppUpdateNotice();

      window.scrollTo({
        top:0,
        behavior:"smooth"
      });
    }

    function updateHeaderBackButton(stepName) {
      const backButton =
        document.getElementById(
          "headerBackButton"
        );

      backButton.classList.toggle(
        "hidden",
        stepName === "reception"
      );
    }

    function updateProgress(stepName) {
      const progressIndex = {
       reception:0,
       previous:0,
       mode:1,
       location:2,
       user:3,
       rec:4,
       complete:5
      }[stepName] || 0;

      document
        .querySelectorAll(
          ".progressStep"
        )
        .forEach(
          function(step, index) {
            step.classList.toggle(
              "isDone",
              index < progressIndex
            );
          }
        );
    }

    function updateReceptionStatus() {
      const isIrregular =
        wizardState.receptionType ===
        "irregular";

      document
        .querySelectorAll(
          "[data-reception-status]"
        )
        .forEach(
          function(status) {
            status.innerText =
              wizardState.receptionLabel ||
              "通常受付";

            status.classList.toggle(
              "isIrregular",
              isIrregular
            );
          }
        );
    }

    function updateSummary() {
      const summary =
        document.getElementById(
          "selectionSummary"
        );

      const values = [];

      if (wizardState.modeLabel) {
        values.push(
          wizardState.modeLabel
        );
      }

      if (wizardState.location) {
        values.push(
          wizardState.location
        );
      }

      if (wizardState.user) {
        values.push(
          wizardState.user
        );
      }

      summary.classList.toggle(
        "isEmpty",
        values.length === 0
      );

      summary.innerHTML = "";

      values.forEach(
        function(value) {
          const chip =
            document.createElement(
              "div"
            );

          chip.className =
            "summaryChip";

          chip.innerText =
            value;

          summary.appendChild(
            chip
          );
        }
      );
    }

    function getPreviousSettings() {
  try {
    const raw =
      localStorage.getItem(
        PREVIOUS_SETTINGS_STORAGE_KEY
      );

    if (!raw) {
      return null;
    }

    const parsed =
      JSON.parse(raw);

    const location =
      String(
        parsed.location || ""
      ).trim();

    const user =
      String(
        parsed.user || ""
      ).trim();

    if (
      !LOCATION_OPTIONS.includes(location) ||
      !USER_OPTIONS.includes(user)
    ) {
      return null;
    }

    return {
      location:location,
      user:user
    };

  } catch (error) {
    console.warn(
      "前回設定の読込に失敗しました",
      error
    );

    return null;
  }
}

    function savePreviousSettings() {
  if (
    !LOCATION_OPTIONS.includes(
      wizardState.location
    ) ||
    !USER_OPTIONS.includes(
      wizardState.user
    )
  ) {
    return;
  }

  try {
    localStorage.setItem(
      PREVIOUS_SETTINGS_STORAGE_KEY,
      JSON.stringify({
        location:
          wizardState.location,

        user:
          wizardState.user
      })
    );

  } catch (error) {
    console.warn(
      "前回設定の保存に失敗しました",
      error
    );
  }
}

    function preparePreviousSettingsStep() {
  const previous =
    getPreviousSettings();

  wizardState.hasPreviousSettings =
    Boolean(previous);

  if (!previous) {
    wizardState.previousLocation = "";
    wizardState.previousUser = "";
    wizardState.usePreviousSettings =
      false;

    return false;
  }

  wizardState.previousLocation =
    previous.location;

  wizardState.previousUser =
    previous.user;

  document.getElementById(
    "previousLocationDisplay"
  ).innerText =
    previous.location;

  document.getElementById(
    "previousUserDisplay"
  ).innerText =
    previous.user;

  const receptionStatus =
    document.getElementById(
      "previousReceptionStatus"
    );

  receptionStatus.innerText =
    wizardState.receptionLabel;

  receptionStatus.classList.toggle(
    "isIrregular",
    wizardState.receptionType ===
      "irregular"
  );

  return true;
}
    
    function selectReceptionType(type) {
  wizardState.receptionType =
    type;

  wizardState.receptionLabel =
    type === "irregular"
      ? "イレギュラー受付"
      : type === "master"
        ? "マスタ選択受付"
        : "通常受付";

  wizardState.mode = "";
  wizardState.modeLabel = "";
  wizardState.location = "";
  wizardState.user = "";
  wizardState.recTarget = "";
  wizardState.recDate = "";

  wizardState.usePreviousSettings =
    false;

  if (
    preparePreviousSettingsStep()
  ) {
    showStep("previous");
    return;
  }

  showStep("mode");
}

    function usePreviousSettings() {
  wizardState.location =
    wizardState.previousLocation;

  wizardState.user =
    wizardState.previousUser;

  wizardState.usePreviousSettings =
    true;

  showStep("mode");
}

function changePreviousSettings() {
  wizardState.location = "";
  wizardState.user = "";

  wizardState.usePreviousSettings =
    false;

  showStep("mode");
}
    
   function selectMode(item) {
  if (item.value === "廃棄") {
    const proceed = window.confirm(
      "重量コーンなど、管理番号がなく個数で管理する品目の廃棄です。\n\n" +
      "破損・全損により使用できなくなった数量を、現在の在庫から減らします。\n\n" +
      "返却品を検品して一部廃棄する場合は、作業区分の「検品」を選択してください。\n\n" +
      "廃棄へ進みますか？"
    );

    if (!proceed) return;
  }

  if (item.value === "検品") {
    if (wizardState.receptionType === "irregular") {
      alert("検品は通常受付から選択してください。QR読取は行いません。");
      return;
    }
    alert(
      "返却された重量コーンなどの検品です。\n\n" +
      "QRは読み取りません。再使用できる数と廃棄する数を、品目ごとに入力します。"
    );
  }

  wizardState.mode =
    item.value;

  wizardState.modeLabel =
    item.label;

  wizardState.recTarget = "";
  wizardState.recDate = "";

  /*
   * 前回の拠点・担当者を使う場合は、
   * STEP2・STEP3を飛ばす。
   */
  if (
    wizardState.usePreviousSettings
  ) {
    if (
      WIZARD_REC_MODES.includes(
        wizardState.mode
      )
    ) {
      wizardState.lastInputStep =
        "rec";

      prepareRecStep();
      showStep("rec");
      return;
    }

    wizardState.lastInputStep =
      "mode";

    finishWizard();
    return;
  }

  /*
   * 前回設定を変更する場合は、
   * 通常どおり拠点→担当者へ進む。
   */
  wizardState.location = "";
  wizardState.user = "";

  showStep("location");
}
    
    function selectLocation(location) {
      wizardState.location =
        location;

      wizardState.user = "";
      wizardState.recTarget = "";
      wizardState.recDate = "";

      showStep("user");
    }

    function selectUser(user) {
      wizardState.user =
        user;

      if (
        WIZARD_REC_MODES.includes(
          wizardState.mode
        )
      ) {
        wizardState.lastInputStep =
          "rec";

        prepareRecStep();
        showStep("rec");
        return;
      }

      wizardState.lastInputStep =
        "user";

      finishWizard();
    }

    function prepareRecStep() {
      wizardState.recTarget = "";
      wizardState.recDate = "";

      renderWizardRecTargetButtons();

      const dateInput = document.getElementById("wizardRecDate");
      const dateBox = document.getElementById("wizardRecDateBox");
      const dateLabel = document.getElementById("wizardRecDateLabel");

      if (REC_DATE_REQUIRED_MODES.includes(wizardState.mode)) {
        const today = formatWizardLocalDate(new Date());
        wizardState.recDate = today;
        dateInput.value = today;
        dateLabel.innerText = getWizardRecDateLabel();
        dateBox.classList.remove("hidden");
      } else {
        dateInput.value = "";
        dateBox.classList.add("hidden");
      }
    }

    function selectRecTarget(target) {
      if (!getWizardRecTargetOptions().includes(target)) {
        alert("この作業区分では選択できないREC対象です");
        return;
      }

      wizardState.recTarget = target;

      if (REC_DATE_REQUIRED_MODES.includes(wizardState.mode)) {
        const dateBox = document.getElementById("wizardRecDateBox");
        const dateLabel = document.getElementById("wizardRecDateLabel");
        const dateInput = document.getElementById("wizardRecDate");

        dateLabel.innerText = getWizardRecDateLabel();
        dateBox.classList.remove("hidden");

        if (!dateInput.value) {
          dateInput.value = formatWizardLocalDate(new Date());
        }
        wizardState.recDate = dateInput.value;
        dateInput.focus();
        return;
      }

      wizardState.recDate = "";
      finishWizard();
    }

    function confirmRecSettings() {
      wizardState.recDate =
        document.getElementById("wizardRecDate").value;

      if (!validateWizardRecSettings()) return;

      finishWizard();
    }

    function buildWizardSettings() {
      return {
        receptionType:
          wizardState.receptionType,

        mode:
          wizardState.mode,

        location:
          wizardState.location,

        user:
          wizardState.user,

        recTarget:
          wizardState.recTarget,

        recDate:
          wizardState.recDate
      };
    }

    function finishWizard() {
     const settings =
       buildWizardSettings();

       savePreviousSettings();

       renderCompleteSettings(settings);
       showStep("complete");
       completeEntryWizard(settings);
    }
    

    function renderCompleteSettings(settings) {
      const list =
        document.getElementById(
          "completeList"
        );

      const rows = [
        [
          "受付方法",
          wizardState.receptionLabel
        ],

        [
          "作業区分",
          wizardState.modeLabel
        ],

        [
          "実施拠点",
          settings.location
        ],

        [
          "担当者",
          settings.user
        ]
      ];

      if (settings.recTarget) {
        rows.push([
          "REC対象",
          settings.recTarget
        ]);
      }

      if (settings.recDate) {
        rows.push([
          "実施日",
          settings.recDate
        ]);
      }

      list.innerHTML = "";

      rows.forEach(
        function(row) {
          const term =
            document.createElement(
              "dt"
            );

          const description =
            document.createElement(
              "dd"
            );

          term.innerText =
            row[0];

          description.innerText =
            row[1];

          list.appendChild(
            term
          );

          list.appendChild(
            description
          );
        }
      );

      const cameraPreview =
        document.getElementById(
          "cameraPreview"
        );

      const connectionNote =
        document.getElementById(
          "connectionNote"
        );

      const inspectionArea =
        document.getElementById("quantityInspectionArea");

      if (settings.mode === "検品") {
        cameraPreview.classList.remove("isActive");
        inspectionArea.hidden = false;
        connectionNote.hidden = false;
        connectionNote.innerText =
          "返却された品目を一覧から選び、再使用できる数と廃棄する数を入力します。QR読取は行いません。";
        prepareQuantityInspectionArea();
      } else if (
        settings.receptionType ===
        "irregular"
      ) {
        inspectionArea.hidden = true;
        cameraPreview.classList.remove(
          "isActive"
        );
        connectionNote.hidden = true;
        connectionNote.innerText = "";
      } else if (
        settings.receptionType ===
        "normal"
      ) {
        inspectionArea.hidden = true;
        cameraPreview.classList.add(
          "isActive"
        );
        connectionNote.hidden = false;
        connectionNote.innerText =
          "読み取った内容は、確認後にまとめて送信されます。";
      } else {
        inspectionArea.hidden = true;
        cameraPreview.classList.remove(
          "isActive"
        );
        connectionNote.hidden = true;
        connectionNote.innerText = "";
      }

    }

    function completeEntryWizard(settings) {
      syncWizardSettingsToLegacyFields(
        settings
      );

      scannedEntries = [];
      pendingWizardQuantityRecord = null;
      hideWizardQuantityInput();
      renderScannerResults();

      window.dispatchEvent(
        new CustomEvent(
          "entrywizard:complete",
          {
            detail:{
              ...settings
            }
          }
        )
      );

      console.log(
        "入口ウィザード設定完了",
        settings
      );

      if (
        settings.mode === "検品"
      ) {
        stopReadOnlyScanner();
      } else if (
        settings.receptionType ===
        "normal"
      ) {
        startReadOnlyScanner();
      } else if (
        settings.receptionType ===
        "irregular"
      ) {
        stopReadOnlyScanner();
        openWizardIrregularArea();
      } else {
        stopReadOnlyScanner();
      }
    }

    function getQuantityInspectionKey(itemCode, location) {
      return normalizeLookupKey(itemCode) + "||" + String(location || "").trim();
    }

    function getQuantityInspectionPending(itemCode, location) {
      const key = getQuantityInspectionKey(itemCode, location);
      const found = quantityInspectionBalances.find(function(item) {
        return getQuantityInspectionKey(item.itemCode, item.location) === key;
      });
      return Math.max(0, Number(found && found.pendingQuantity || 0));
    }

    function getQuantityInspectionMasterItems() {
      return quantityItems.map(function(item) {
        const itemCode = getFirstItemValue(
          item,
          ["品目コード", "itemCode", "商品コード", "コード"]
        );
        return {
          itemCode:itemCode,
          displayName:getFirstItemValue(
            item,
            ["表示名", "品名", "商品名", "名称", "displayName", "name"]
          ) || itemCode,
          category:getFirstItemValue(item, ["区分", "category"]),
          unit:getFirstItemValue(item, ["単位", "unit"]) || "個",
          pendingQuantity:getQuantityInspectionPending(
            itemCode,
            wizardState.location
          )
        };
      }).filter(function(item) {
        return item.itemCode && item.pendingQuantity > 0;
      });
    }

    function prepareQuantityInspectionArea() {
      quantityInspectionSelections = [];
      const select = document.getElementById("quantityInspectionItemSelect");
      select.replaceChildren();

      const availableItems = getQuantityInspectionMasterItems();
      availableItems.forEach(function(item) {
        const option = document.createElement("option");
        option.value = item.itemCode;
        option.textContent =
          item.displayName + "（未検品 " + item.pendingQuantity + item.unit + "）";
        select.appendChild(option);
      });

      select.disabled = availableItems.length === 0;
      document.getElementById("quantityInspectionAddButton").disabled =
        availableItems.length === 0;
      document.getElementById("quantityInspectionEmpty").hidden =
        availableItems.length > 0;
      document.getElementById("quantityInspectionStatus").className =
        "wizardSendStatus";
      document.getElementById("quantityInspectionStatus").innerText = "";
      renderQuantityInspectionRows();
      const pending = readPendingQuantityInspection_();
      if (pending) {
        const status = document.getElementById("quantityInspectionStatus");
        status.className = "wizardSendStatus isVisible isError";
        status.innerText = pendingInspectionMessage_(pending);
      }
    }

    function addQuantityInspectionItem() {
      if (quantityInspectionBusy || readPendingQuantityInspection_()) return;
      const itemCode =
        document.getElementById("quantityInspectionItemSelect").value;
      if (!itemCode) return;

      if (quantityInspectionSelections.some(function(item) {
        return item.itemCode === itemCode;
      })) {
        alert("この品目は追加済みです");
        return;
      }

      const item = getQuantityInspectionMasterItems().find(function(candidate) {
        return candidate.itemCode === itemCode;
      });
      if (!item) return;

      quantityInspectionSelections.push(Object.assign({}, item, {
        completedQuantity:0,
        discardedQuantity:0
      }));
      renderQuantityInspectionRows();
    }

    function renderQuantityInspectionRows() {
      const container = document.getElementById("quantityInspectionRows");
      container.replaceChildren();
      const pending = readPendingQuantityInspection_();
      const blocked = quantityInspectionBusy || Boolean(pending);

      quantityInspectionSelections.forEach(function(item, index) {
        const card = document.createElement("div");
        card.className = "quantityInspectionRow";

        const header = document.createElement("div");
        header.className = "quantityInspectionRowHeader";
        const titleBox = document.createElement("div");
        const title = document.createElement("div");
        title.className = "quantityInspectionRowName";
        title.textContent = item.displayName;
        const pending = document.createElement("div");
        pending.className = "quantityInspectionPending";
        pending.textContent = "未検品 " + item.pendingQuantity + item.unit;
        titleBox.append(title, pending);

        const remove = document.createElement("button");
        remove.type = "button";
        remove.className = "quantityInspectionRemove";
        remove.textContent = "削除";
        remove.disabled = blocked;
        remove.addEventListener("click", function() {
          if (quantityInspectionBusy || readPendingQuantityInspection_()) return;
          quantityInspectionSelections.splice(index, 1);
          renderQuantityInspectionRows();
        });
        header.append(titleBox, remove);

        const fields = document.createElement("div");
        fields.className = "quantityInspectionFields";
        [
          {key:"completedQuantity", label:"完成機にする数"},
          {key:"discardedQuantity", label:"全損で廃棄する数"}
        ].forEach(function(field) {
          const label = document.createElement("label");
          label.textContent = field.label;
          const input = document.createElement("input");
          input.className = "quantityInspectionInput";
          input.type = "number";
          input.inputMode = "numeric";
          input.min = "0";
          input.max = String(item.pendingQuantity);
          input.step = "1";
          input.value = item[field.key] || "";
          input.placeholder = "0";
          input.disabled = blocked;
          input.addEventListener("input", function() {
            if (quantityInspectionBusy || readPendingQuantityInspection_()) return;
            item[field.key] = Number(input.value || 0);
            updateQuantityInspectionRemaining(card, item);
          });
          label.appendChild(input);
          fields.appendChild(label);
        });

        const remaining = document.createElement("div");
        remaining.className = "quantityInspectionRemaining";
        remaining.dataset.inspectionRemaining = "true";
        card.append(header, fields, remaining);
        container.appendChild(card);
        updateQuantityInspectionRemaining(card, item);
      });

      const send = document.getElementById("quantityInspectionSendButton");
      send.innerText = pending ? "保存結果を確認" : "検品結果をまとめて送信";
      send.disabled = quantityInspectionBusy || (pending
        ? Boolean(pending.invalid) : quantityInspectionSelections.length === 0);
      const select = document.getElementById("quantityInspectionItemSelect");
      select.disabled = blocked || select.options.length === 0;
      document.getElementById("quantityInspectionAddButton").disabled = select.disabled;
    }

    function updateQuantityInspectionRemaining(card, item) {
      const used = Number(item.completedQuantity || 0) +
        Number(item.discardedQuantity || 0);
      const remaining = item.pendingQuantity - used;
      const element = card.querySelector("[data-inspection-remaining]");
      element.textContent = "検品後の未検品残り：" + remaining + item.unit;
      element.classList.toggle("isError", remaining < 0);
    }

    function inspectionExpectedRows_(payload) {
      return payload.items.reduce(function(count, item) {
        return count + (Number(item.completedQuantity) > 0 ? 1 : 0) +
          (Number(item.discardedQuantity) > 0 ? 1 : 0);
      }, 0);
    }

    function isInspectionWriteConfirmed_(payload, result) {
      if (!result || !result.ok || result.sendId !== payload.sendId ||
          result.status !== "INSPECTION_SAVED_MATCH" ||
          result.successCount !== inspectionExpectedRows_(payload) ||
          result.failedCount !== 0 || !Number.isFinite(result.savedAt) ||
          !Array.isArray(result.results) ||
          result.results.length !== result.successCount ||
          !Array.isArray(result.quantityInspectionBalances) ||
          !Array.isArray(result.quantityStockBalances)) return false;
      const expected = [];
      payload.items.forEach(function(item, index) {
        if (Number(item.completedQuantity) > 0) expected.push([index,item.itemCode,"completed",Number(item.completedQuantity)]);
        if (Number(item.discardedQuantity) > 0) expected.push([index,item.itemCode,"discarded",Number(item.discardedQuantity)]);
      });
      const ids = new Set();
      return result.results.every(function(row) {
        const idx = expected.findIndex(x => x[0] === row.index &&
          String(x[1]).toLowerCase() === String(row.qr).toLowerCase() &&
          x[2] === row.resultType && x[3] === row.quantity);
        if (idx < 0 || row.ok !== true || !row.logId || ids.has(row.logId)) return false;
        expected.splice(idx,1);
        ids.add(row.logId);
        return true;
      }) && expected.length === 0;
    }

    // 照会は読取専用で、送信そのものは決して自動再実行しない。
    async function checkQuantityInspectionSaved_(payload) {
      const controller = new AbortController();
      let timer;
      try {
        const deadline = new Promise(function(_, reject) {
          timer = setTimeout(function() {
            controller.abort();
            reject(new Error("照会の応答がありません"));
          }, 10000);
        });
        const operation = (async function() {
          const response = await fetch(GAS_URL, {
            method:"POST", headers:{"Content-Type":"text/plain"},
            body:JSON.stringify(Object.assign({},payload,{action:"verifyQuantityInspectionSaved"})),
            signal:controller.signal
          });
          if (!response.ok) return null;
          return JSON.parse(await response.text());
        })();
        const result = await Promise.race([operation,deadline]);
        if (!result || !result.ok || result.sendId !== payload.sendId) return null;
        if (result.savedConfirmed === false &&
            ["INSPECTION_NOT_RECEIVED","INSPECTION_NOT_SAVED"].includes(result.status)) return result;
        if (result.savedCount !== inspectionExpectedRows_(payload) ||
            !Number.isFinite(result.savedAt)) return null;
        if (result.status === "INSPECTION_SAVED_MATCH" &&
            result.savedConfirmed === true && result.cancelledCount === 0) return result;
        if (result.status === "INSPECTION_CANCELLED" &&
            result.savedConfirmed === false &&
            result.cancelledCount === result.savedCount) return result;
        if (result.status === "INSPECTION_PARTIALLY_CANCELLED" &&
            result.savedConfirmed === false &&
            Number.isInteger(result.cancelledCount) &&
            result.cancelledCount > 0 && result.cancelledCount < result.savedCount) return result;
        return null;
      } catch (_) {
        return null;
      } finally {
        clearTimeout(timer);
      }
    }

    function setInspectionStatus_(message, cls) {
      stopAnimatedDots("quantityInspectionStatus");
      const status = document.getElementById("quantityInspectionStatus");
      status.className = "wizardSendStatus isVisible " + cls;
      status.innerText = message;
    }

    function finishUnregisteredQuantityInspection_(payload, message) {
      if (!clearPendingQuantityInspection_(payload.sendId)) {
        setInspectionStatus_("未登録を確認しましたが、端末の記録を解除できません。管理者に確認してください。","isError");
        return;
      }
      setInspectionStatus_(message,"isError");
    }

    async function closeUnreceivedInspectionFromApp_(payload) {
      // 利用者が選択した場合のみ、受付記録を閉じる。新しい検品送信はしない。
      if (!confirm("前回の受付が見つかりません。元の送信IDを無効化して、入力し直せるようにしますか？")) return false;
      startAnimatedDots("quantityInspectionStatus","前回の送信を確認中");
      try {
        const {response,responseText} = await fetchInventoryWriteResponse_({
          action:"closeUnreceivedQuantityInspection", sendId:payload.sendId, confirmClose:true
        });
        const result = JSON.parse(responseText);
        return response.ok && result.ok && result.sendId === payload.sendId &&
          result.status === "INSPECTION_NOT_SAVED";
      } catch (_) {
        return false;
      }
    }

    async function finishConfirmedQuantityInspection_(payload, result, fromLookup) {
      const overlap = appInitialDataLoading || currentStateDataLoading || pendingInventoryRefresh;
      inventoryMutationEpoch++;
      if (fromLookup) {
        // 過去の結果照会は現時点の在庫とは別。必ず最新在庫を取得する。
        if (!await refreshInventoryInBackground()) {
          setInspectionStatus_("保存結果は確認できましたが、最新在庫の取得に失敗しました。もう一度保存結果を確認してください。\n送信ID：" + payload.sendId,"isError");
          return;
        }
      } else {
        quantityInspectionBalances = result.quantityInspectionBalances;
        quantityStockBalances = result.quantityStockBalances;
        quantityStockMap = createQuantityStockMap(quantityStockBalances);
      }
      const cancelled = result.status === "INSPECTION_CANCELLED";
      if (!cancelled && result.savedAt + CANCEL_SEND_VALID_MS > Date.now() &&
          (!lastSuccessfulSend || lastSuccessfulSend.sentAt <= result.savedAt)) {
        try {
          saveLastSuccessfulSend({
            sendId:payload.sendId, sentAt:result.savedAt,
            expiresAt:result.savedAt + CANCEL_SEND_VALID_MS,
            successCount:inspectionExpectedRows_(payload), snapshots:[], recentWorkKeys:[]
          });
        } catch (error) { console.warn("取消情報の保存失敗",error); }
      }
      if (cancelled && lastSuccessfulSend && lastSuccessfulSend.sendId === payload.sendId) {
        try { clearLastSuccessfulSend(); } catch (_) {}
      }
      if (!clearPendingQuantityInspection_(payload.sendId)) {
        setInspectionStatus_("保存結果は確認できましたが、端末記録を解除できません。管理者に確認してください。\n送信ID：" + payload.sendId,"isError");
        return;
      }
      try { await saveInventoryCache(); } catch (error) { console.warn("在庫キャッシュ保存失敗",error); }
      prepareQuantityInspectionArea();
      const message = cancelled ? "前回の検品は取消済みです ✔" :
        fromLookup ? "検品結果は登録済みです ✔ 再送不要" : "検品結果を送信しました ✔";
      setInspectionStatus_(message,"isSuccess");
      if (!fromLookup && overlap) void refreshInventoryInBackground();
    }

    async function sendQuantityInspection() {
      if (quantityInspectionBusy || wizardSendBusy || wizardPostSendBusy) return;
      let payload = readPendingQuantityInspection_();
      if (payload && payload.invalid) {
        setInspectionStatus_(pendingInspectionMessage_(payload),"isError");
        return;
      }
      const lookupOnly = Boolean(payload);
      if (!lookupOnly) {
        if (quantityInspectionSelections.length === 0) {
          alert("検品する品目を追加してください");
          return;
        }
        const invalid = quantityInspectionSelections.find(function(item) {
          const complete = Number(item.completedQuantity || 0);
          const discard = Number(item.discardedQuantity || 0);
          return !Number.isInteger(complete) || complete < 0 ||
            !Number.isInteger(discard) || discard < 0 ||
            complete + discard <= 0 ||
            complete + discard > item.pendingQuantity;
        });
        if (invalid) {
          alert(invalid.displayName + "の数量を確認してください");
          return;
        }
        const summary = quantityInspectionSelections.map(function(item) {
          return item.displayName + "：完成 " + item.completedQuantity +
            item.unit + "／廃棄 " + item.discardedQuantity + item.unit;
        }).join("\n");
        if (!confirm("次の検品結果を送信します。\n\n" + summary)) return;
        const sendId = "inspection-" + createBatchId();
        payload = {
          action:"quantityInspection", batchId:sendId, sendId:sendId,
          location:wizardState.location, user:wizardState.user,
          items:quantityInspectionSelections.map(function(item) {
            return {itemCode:item.itemCode, completedQuantity:Number(item.completedQuantity || 0),
              discardedQuantity:Number(item.discardedQuantity || 0)};
          })
        };
        try {
          // 既に別の未確認送信がある場合は上書きしない。
          if (readPendingQuantityInspection_()) throw new Error("未確認の検品があります");
          localStorage.setItem(QUANTITY_INSPECTION_PENDING_KEY,JSON.stringify(payload));
          if (readPendingQuantityInspection_()?.sendId !== sendId) throw new Error("記録確認失敗");
        } catch (_) {
          setInspectionStatus_("端末に送信記録を保存できないため、送信を中止しました。管理者に確認してください。","isError");
          return;
        }
      }

      inventoryMutationEpoch++;
      quantityInspectionBusy = true;
      renderCancelSendButton();
      renderQuantityInspectionRows();
      try {
        if (!lookupOnly) {
          startAnimatedDots("quantityInspectionStatus","検品結果を送信中");
          let responseResult = null;
          try {
            const {response,responseText} = await fetchInventoryWriteResponse_(payload);
            if (response.ok) responseResult = JSON.parse(responseText);
          } catch (_) {}
          if (isInspectionWriteConfirmed_(payload,responseResult)) {
            await finishConfirmedQuantityInspection_(payload,responseResult,false);
            return;
          }
          if (responseResult && responseResult.ok === false &&
              responseResult.sendId === payload.sendId &&
              responseResult.status === "INSPECTION_REJECTED") {
            // 在庫未登録・元ID無効化が確定した場合だけ修正を許可。
            if (clearPendingQuantityInspection_(payload.sendId)) {
              setInspectionStatus_("登録していません\n" + responseResult.message,"isError");
              return;
            }
          }
        }
        startAnimatedDots("quantityInspectionStatus","検品の保存結果を確認中");
        const result = await checkQuantityInspectionSaved_(payload);
        if (result && result.status === "INSPECTION_NOT_SAVED") {
          finishUnregisteredQuantityInspection_(payload,"前回の検品は未登録です。入力内容を確認して送信してください。");
        } else if (result && result.status === "INSPECTION_NOT_RECEIVED") {
          if (lookupOnly && await closeUnreceivedInspectionFromApp_(payload)) {
            finishUnregisteredQuantityInspection_(payload,"前回の送信を無効にしました。未登録です。入力内容を確認して送信してください。");
          } else {
            setInspectionStatus_("前回の受付が見つかりません。保存結果を再確認してください。\n送信ID：" + payload.sendId,"isError");
          }
        } else if (result && result.status !== "INSPECTION_PARTIALLY_CANCELLED") {
          await finishConfirmedQuantityInspection_(payload,result,true);
        } else {
          setInspectionStatus_((result ? "一部が取消済みです。管理者に確認してください。\n" : "") +
            pendingInspectionMessage_(payload),"isError");
        }
      } catch (error) {
        setInspectionStatus_(pendingInspectionMessage_(payload),"isError");
      } finally {
        stopAnimatedDots("quantityInspectionStatus");
        quantityInspectionBusy = false;
        renderQuantityInspectionRows();
        renderCancelSendButton();
      }
    }

    function getScannerItemDetails(
      qrText
    ) {
      const lookupKey =
        normalizeLookupKey(qrText);

      const managedLookupKey =
        normalizeManagedIdKey(qrText);

      const isRecWork =
        ["校正中", "校正完了", "交換完了"]
          .includes(wizardState.mode);

      const baseManaged =
        findManagedItemLocal(qrText);

      const recLogItem =
        recItemMap.get(lookupKey) ||
        recItemMap.get(managedLookupKey) ||
        null;

      const isRecManagedId =
        /^rec[a-z0-9]*-\d+$/i.test(
          normalizeLookupKey(qrText)
        );

      /*
       * REC機器は通常作業では個体管理機として扱う。
       * REC専用作業を選択した場合だけRECデータ側を参照する。
       */
      let managed = baseManaged;

      if (isRecWork && recLogItem) {
        managed = {
          managementType:"rec",
          item:recLogItem
        };

      } else if (
        isRecWork &&
        baseManaged &&
        isRecManagedId
      ) {
        /*
         * RECログがまだ1件もない機械も、
         * 個体マスタに存在するREC管理IDなら初回登録を許可する。
         */
        managed = {
          managementType:"rec",
          item:baseManaged.item
        };
      }

      if (managed) {
        const typeLabels = {
          individual:"個体",
          simple:"簡易個体",
          rec:"個体（REC対象）"
        };

        return {
          qrText:qrText,
          managementType:
            managed.managementType,
          managementLabel:
            typeLabels[
              managed.managementType
            ] || "管理品",
          displayName:getManagedDisplayName(
            qrText,
            managed.item
          ),
          currentState:getFirstItemValue(
            managed.item,
            [
              "現在状態",
              "最新状態",
              "状態",
              "作業区分",
              "status"
            ]
          ) || "状態なし",
          sourceItem:managed.item
        };
      }

      const quantity =
        findQuantityItemLocal(qrText);

      if (quantity) {
        return {
          qrText:qrText,
          managementType:"quantity",
          managementLabel:"数量管理",
          displayName:getFirstItemValue(
            quantity,
            [
              "表示名",
              "品名",
              "商品名",
              "displayName"
            ]
          ) || "名称なし",
          currentState:getFirstItemValue(
            quantity,
            [
              "現在状態",
              "状態",
              "status"
            ]
          ) || "数量管理品",
          sourceItem:quantity
        };
      }

      return null;
    }

    /*
     * 読取結果を、現行HTMLのscannedRecordsと同じ形へ変換する。
     * この段階ではGASへ送信しない。
     */
    function buildWizardScanRecord(details) {
      const isQuantity =
        details.managementType === "quantity";

      const machineCode =
        isQuantity
          ? ""
          : (
              getFirstItemValue(
                details.sourceItem || {},
                [
                  "機種コード",
                  "機種CD",
                  "機種ＣＤ",
                  "machineCode",
                  "machine_code"
                ]
              ) ||
              String(
                details.qrText || ""
              )
                .split("-")[0]
                .trim()
            );

      const record = {
        key:
          normalizeManagedIdKey(details.qrText) +
          "__" +
          wizardState.mode +
          (WIZARD_REC_MODES.includes(wizardState.mode)
            ? "__" + wizardState.recTarget
            : ""),

        qrText:details.qrText,
        mode:wizardState.mode,
        user:wizardState.user,
        location:wizardState.location,
        recTarget:WIZARD_REC_MODES.includes(
          wizardState.mode
        ) ? wizardState.recTarget : "",
        recDate:REC_DATE_REQUIRED_MODES.includes(
          wizardState.mode
        ) ? wizardState.recDate : "",

        recordType:isQuantity
          ? "quantity"
          : "managed",
        managementType:details.managementType,
        machineCode:machineCode,
        managedItem:isQuantity
          ? null
          : details.sourceItem,

        displayName:details.displayName,
        displayText:WIZARD_REC_MODES.includes(
          wizardState.mode
        )
          ? details.qrText + " / " + wizardState.recTarget
          : details.qrText,

        currentState:details.currentState,
        managementLabel:details.managementLabel
      };

      if (isQuantity) {
        record.itemCode = getFirstItemValue(
          details.sourceItem,
          [
            "品目コード",
            "itemCode",
            "商品コード",
            "コード"
          ]
        ) || details.qrText;

        record.category = getFirstItemValue(
          details.sourceItem,
          ["区分", "category"]
        );

        record.unit = getFirstItemValue(
          details.sourceItem,
          ["単位", "unit"]
        );

        /* 数量は次工程の数量入力画面で設定する。 */
        record.quantity = null;
      }

      return record;
    }

    /*
     * 現行HTMLのbuildBatchRecordData()と同じ送信用形式を返す。
     * 次工程の送信ボタン接続時に、この配列をそのまま使用する。
     */
    function getWizardPreparedBatchRecords() {
      return scannedEntries.map(function(record) {
        const data = {
          mode:record.mode,
          qr:record.qrText,
          user:record.user,
          location:record.location,
          recTarget:record.recTarget || "",
          recDate:record.recDate || "",
          recordType:record.recordType || "",
          managementType:record.managementType || "",
          machineCode:record.machineCode || "",
          displayName:record.displayName || ""
        };

        if (record.recordType === "quantity") {
          data.itemCode = record.itemCode;
          data.quantity = record.quantity;
          data.unit = record.unit;
          data.category = record.category;
          data.sourceQuantityLogId =
            record.sourceQuantityLogId || "";
        }

        return data;
      });
    }

    /*
     * 「マスタから選ぶ」で作成したキューを、
     * 通常QRと同じ一括送信経路へ引き渡す。
     * GAS送信・在庫検証・送信後処理はsendWizardBatch()へ集約する。
     */
    window.sendIrregularMasterPickerBatch =
      async function(records) {
        if (!Array.isArray(records) || !records.length) {
          alert("送信する品目がありません");
          return false;
        }

        const imported = [];
        const existingKeys = new Set(
          scannedEntries.map(function(record) {
            return record.key;
          })
        );

        for (const selected of records) {
          if (selected && selected.preview) {
            alert("UI確認用データは送信できません");
            return false;
          }

          const lookupCode =
            selected.type === "machine"
              ? selected.managedId
              : selected.code;

          const details =
            getScannerItemDetails(lookupCode);

          if (!details) {
            alert(
              (lookupCode || "対象品目") +
              "を最新の初期データから確認できません。\n" +
              "画面を再読み込みして、もう一度選択してください。"
            );
            return false;
          }

          if (!isScannerModeAllowed(
            details.managementType,
            wizardState.mode
          )) {
            alert(
              details.displayName +
              "は「" + wizardState.modeLabel +
              "」では送信できません"
            );
            return false;
          }

          if (details.managementType !== "quantity") {
            const knownState =
              details.currentState === "状態なし"
                ? ""
                : details.currentState;

            const stateCheck =
              validateStateTransition(
                knownState,
                wizardState.mode
              );

            if (!stateCheck.ok) {
              alert(
                stateCheck.message +
                "\n現在状態：" +
                (knownState || "状態なし")
              );
              return false;
            }
          }

          const record =
            buildWizardScanRecord(details);

          if (record.recordType === "quantity") {
            const quantity = Number(
              selected.quantity
            );

            if (
              !Number.isInteger(quantity) ||
              quantity < 1
            ) {
              alert("数量は1以上の整数で入力してください");
              return false;
            }

            record.quantity = quantity;
            record.sourceQuantityLogId =
              String(selected.sourceQuantityLogId || "").trim();

            if (
              wizardState.mode === "出庫取消" &&
              !record.sourceQuantityLogId
            ) {
              alert("取消対象の出庫履歴を選択してください");
              return false;
            }

            if (record.sourceQuantityLogId) {
              record.key += "__" + record.sourceQuantityLogId;
            }
          }

          if (
            existingKeys.has(record.key) ||
            imported.some(function(item) {
              return item.key === record.key;
            })
          ) {
            alert(
              record.displayName +
              "はすでに追加済みです"
            );
            return false;
          }

          imported.push(record);
        }

        scannedEntries.push.apply(
          scannedEntries,
          imported
        );
        renderScannerResults();

        return await sendWizardBatch();
      };

    function isScannerModeAllowed(
      managementType,
      mode
    ) {
      if (
        ["校正中", "校正完了", "交換完了"]
          .includes(mode)
      ) {
        return managementType === "rec";
      }

      if (mode === "廃棄") {
        return managementType === "quantity";
      }

      if (mode === "修理中") {
        return managementType !== "quantity";
      }

      return true;
    }

    function renderScannerResults() {
      const list =
        document.getElementById(
          "scannerResultList"
        );

      list.innerHTML = "";

      scannedEntries.forEach(function(details, index) {
        const item = document.createElement("li");
        const number = document.createElement("div");
        const body = document.createElement("div");
        const name = document.createElement("div");
        const meta = document.createElement("div");

        item.className = "scannerResultItem";
        number.className = "scannerResultNumber";
        name.className = "scannerResultName";
        meta.className = "scannerResultMeta";

        number.innerText = String(index + 1);
        name.innerText = details.displayName;
        const quantityText =
          details.recordType === "quantity"
            ? " ／ 数量：" +
              details.quantity +
              (details.unit || "")
            : "";

        meta.innerText =
          details.qrText + " ／ " +
          details.managementLabel + " ／ " +
          details.currentState +
          quantityText;

        body.appendChild(name);
        body.appendChild(meta);

        if (
          (wizardState.mode === "返却" || details.currentState === "未点検") &&
          details.recordType !== "quantity"
        ) {
          const destinationInfo =
            getShipmentDestinationDisplay(
              details.qrText, details.currentState
            );

          const destination =
            document.createElement(
              "div"
            );

          destination.className =
            "scannerResultDestination";

          destination.innerText =
            destinationInfo.text;

          body.appendChild(destination);
        }

        item.appendChild(number);
        item.appendChild(body);
        list.appendChild(item);
      });

      const count = scannedEntries.length;

      document.getElementById("scannerResultCount")
        .innerText = count + "件";

      document.getElementById("scannerResult")
        .classList.toggle("isVisible", count > 0);

      document.getElementById("cancelLastScanButton")
        .classList.toggle("isVisible", count > 0);

      document.getElementById("resetAllScansButton")
        .classList.toggle("isVisible", count > 0);

      const sendButton =
        document.getElementById(
          "wizardSendBatchButton"
        );

      sendButton.classList.toggle(
        "isVisible",
        count > 0
      );

      sendButton.innerText =
        WIZARD_REC_MODES.includes(
          wizardState.mode
        )
          ? "REC読取分を送信"
          : wizardState.mode === "返却"
            ? "返却内容を確認"
            : "読取分をまとめて送信";
    }

    function setTemporaryScannerStatus(message, duration) {
      stopAnimatedDots("scannerStatus");

      const status = document.getElementById("scannerStatus");

      if (scannerStatusTimer) {
        clearTimeout(scannerStatusTimer);
      }

      status.innerText = message;

      scannerStatusTimer = setTimeout(function() {
        if (!scannerRunning) return;

        status.innerText =
          "続けてQRを読み取ってください\n読取件数：" +
          scannedEntries.length + "件";
      }, duration || 900);
    }

    function cancelLastScan() {
      if (wizardSendBusy || wizardSendResultUnknown || !scannedEntries.length) return;

      scannerBusy = true;

      const removed = scannedEntries.pop();
      renderScannerResults();
      setTemporaryScannerStatus(
        "最後の読取を取り消しました\n" + removed.displayName,
        1100
      );

      /*
       * 取り消し直後、まだ同じQRが画面内にある間の
       * 即時再登録を防ぐ。少しカメラを離せば再読取できる。
       */
      setTimeout(function() {
        scannerBusy = false;
      }, 900);
    }

    function resetAllScans() {
      if (wizardSendBusy || wizardSendResultUnknown) return;
      const count = scannedEntries.length;

      if (!count) return;

      const button = document.getElementById(
        "resetAllScansButton"
      );

      /*
       * iPhoneでは、カメラ起動中のconfirm()によって
       * 映像だけ静止することがある。
       * ネイティブ確認画面を使わず、3秒以内の2回押しで確認する。
       */
      if (!resetAllArmed) {
        resetAllArmed = true;
        button.innerText =
          "もう一度押すと" + count + "件すべて削除";

        setTemporaryScannerStatus(
          "全件リセットの確認中\n赤いボタンをもう一度押してください",
          3000
        );

        if (resetAllArmTimer) {
          clearTimeout(resetAllArmTimer);
        }

        resetAllArmTimer = setTimeout(function() {
          resetAllArmed = false;
          resetAllArmTimer = null;
          button.innerText = "読取をすべてリセット";
        }, 3000);

        return;
      }

      resetAllArmed = false;

      if (resetAllArmTimer) {
        clearTimeout(resetAllArmTimer);
        resetAllArmTimer = null;
      }

      button.innerText = "読取をすべてリセット";

      scannerBusy = true;
      scannedEntries = [];
      renderScannerResults();

      setTemporaryScannerStatus(
        "読み取った内容をすべてリセットしました",
        1100
      );

      /*
       * リセット直後に、カメラ内へ残っているQRが
       * 意図せず即時登録されるのを防ぐ。
       */
      setTimeout(function() {
        scannerBusy = false;

        const video = document.getElementById(
          "scannerVideo"
        );

        if (video && video.srcObject) {
          const playResult = video.play();

          if (
            playResult &&
            typeof playResult.catch === "function"
          ) {
            playResult.catch(function() {});
          }
        }
      }, 900);
    }

    function hideWizardQuantityInput() {
      document.getElementById(
        "scannerQuantityInput"
      ).classList.remove("isVisible");

      document.getElementById(
        "scannerQuantityValue"
      ).value = "";

      const checkoutBox =
        document.getElementById(
          "scannerQuantityCheckoutBox"
        );

      if (checkoutBox) {
        checkoutBox.hidden = true;
      }

      const checkoutSelect =
        document.getElementById(
          "scannerQuantityCheckoutSelect"
        );

      if (checkoutSelect) {
        checkoutSelect.replaceChildren();
      }

      pendingWizardQuantityCandidates = [];
    }

    function formatQuantityCheckoutDate(value) {
      const date = new Date(value);

      if (isNaN(date.getTime())) {
        return String(value || "日時不明");
      }

      return new Intl.DateTimeFormat(
        "ja-JP",
        {
          month:"2-digit",
          day:"2-digit",
          hour:"2-digit",
          minute:"2-digit",
          hour12:false
        }
      ).format(date);
    }

    function formatQuantityCheckoutCandidate(candidate) {
      return (
        formatQuantityCheckoutDate(candidate.timestamp) +
        " ／ " +
        (candidate.user || "担当者不明") +
        " ／ 出庫" +
        candidate.originalQuantity +
        (candidate.unit || "個") +
        " ／ 取消可能" +
        candidate.remainingQuantity +
        (candidate.unit || "個")
      );
    }

    async function getQuantityCheckoutCandidates(
      itemCode,
      location
    ) {
      const response = await fetch(GAS_URL, {
        method:"POST",
        headers:{
          "Content-Type":"text/plain"
        },
        body:JSON.stringify({
          action:"getQuantityCheckoutCandidates",
          itemCode:itemCode,
          location:location
        })
      });

      const result = await response.json();

      if (!response.ok || !result || result.ok !== true) {
        throw new Error(
          result && result.message
            ? result.message
            : "出庫履歴を取得できませんでした"
        );
      }

      return Array.isArray(result.candidates)
        ? result.candidates
        : [];
    }

    window.getQuantityCheckoutCandidates =
      getQuantityCheckoutCandidates;

    async function showWizardQuantityInput(record) {
      pendingWizardQuantityRecord = record;

      document.getElementById(
        "scannerQuantityName"
      ).innerText =
        record.displayName || record.itemCode;

      const stockLocation =
        String(
          record.location ||
          wizardState.location ||
          ""
        ).trim();

      const currentStock =
        getQuantityCurrentStock(
          record.itemCode,
          stockLocation
        );

      const checkoutBox =
        document.getElementById(
          "scannerQuantityCheckoutBox"
        );

      const checkoutSelect =
        document.getElementById(
          "scannerQuantityCheckoutSelect"
        );

      const checkoutStatus =
        document.getElementById(
          "scannerQuantityCheckoutStatus"
        );

      const quantityInput =
        document.getElementById(
          "scannerQuantityValue"
        );

      const addButton =
        document.getElementById(
          "addQuantityButton"
        );

      const isCheckoutCancel =
        wizardState.mode === "出庫取消";

      if (checkoutBox) {
        checkoutBox.hidden = !isCheckoutCancel;
      }

      if (checkoutSelect) {
        checkoutSelect.replaceChildren();
      }

      pendingWizardQuantityCandidates = [];
      record.sourceQuantityLogId = "";

      document.getElementById(
        "scannerQuantityInfo"
      ).innerText =
        "品目コード：" + record.itemCode +
        "\n区分：" + (record.category || "未設定") +
        (
          isCheckoutCancel
            ? "\n処理拠点：" + (stockLocation || "拠点未設定")
            : (
                "\n現在庫（" +
                (stockLocation || "拠点未設定") +
                "）：" +
                currentStock +
                (record.unit || "")
              )
        );

      document.getElementById(
        "scannerQuantityUnit"
      ).innerText = record.unit || "";

      const area = document.getElementById(
        "scannerQuantityInput"
      );

      area.classList.add("isVisible");

      if (isCheckoutCancel) {
        quantityInput.disabled = true;
        addButton.disabled = true;

        if (checkoutStatus) {
          checkoutStatus.innerText =
            "取消可能な出庫履歴を確認中...";
        }

        try {
          const candidates =
            await getQuantityCheckoutCandidates(
              record.itemCode,
              stockLocation
            );

          if (
            pendingWizardQuantityRecord !== record
          ) {
            return;
          }

          pendingWizardQuantityCandidates =
            candidates;

          if (!candidates.length) {
            if (checkoutStatus) {
              checkoutStatus.innerText =
                "この品目・拠点には取消可能な出庫履歴がありません。";
            }
            quantityInput.value = "";
            return;
          }

          const placeholder =
            document.createElement("option");

          placeholder.value = "";
          placeholder.textContent =
            "取消対象の出庫履歴を選択";
          checkoutSelect.appendChild(placeholder);

          candidates.forEach(function(candidate) {
            const option =
              document.createElement("option");

            option.value = candidate.logId;
            option.textContent =
              formatQuantityCheckoutCandidate(candidate);

            checkoutSelect.appendChild(option);
          });

          if (checkoutStatus) {
            checkoutStatus.innerText =
              "どの出庫分を取り消すか選択してください。";
          }

          checkoutSelect.onchange = function() {
            const selected =
              pendingWizardQuantityCandidates.find(
                function(candidate) {
                  return candidate.logId ===
                    checkoutSelect.value;
                }
              );

            record.sourceQuantityLogId =
              selected ? selected.logId : "";

            quantityInput.value = "";
            quantityInput.disabled = !selected;
            addButton.disabled = !selected;

            if (selected) {
              quantityInput.max =
                String(selected.remainingQuantity);

              quantityInput.placeholder =
                "最大" + selected.remainingQuantity;

              if (checkoutStatus) {
                checkoutStatus.innerText =
                  formatQuantityCheckoutCandidate(selected);
              }

              quantityInput.focus();
            }
          };
        } catch (error) {
          if (checkoutStatus) {
            checkoutStatus.innerText =
              "出庫履歴取得失敗：" +
              (error.message || String(error));
          }
        }
      } else {
        quantityInput.disabled = false;
        quantityInput.removeAttribute("max");
        quantityInput.placeholder = "数量";
        addButton.disabled = false;
      }

      document.getElementById(
        "scannerStatus"
      ).innerText =
        isCheckoutCancel
          ? "取消対象の出庫履歴を選んでください\n" +
            (record.displayName || record.itemCode)
          : "数量を入力してください\n" +
            (record.displayName || record.itemCode);

      area.scrollIntoView({
        behavior:"smooth",
        block:"center"
      });

      if (!isCheckoutCancel) {
        setTimeout(function() {
          quantityInput.focus();
        }, 250);
      }
    }

    function addWizardQuantityItem() {
      if (!pendingWizardQuantityRecord) return;

      const quantity = Number(
        document.getElementById(
          "scannerQuantityValue"
        ).value
      );

      if (
        !Number.isInteger(quantity) ||
        quantity <= 0
      ) {
        alert("数量を1以上の整数で入力してください");
        return;
      }

      const record = pendingWizardQuantityRecord;

      if (wizardState.mode === "出庫取消") {
        const selected =
          pendingWizardQuantityCandidates.find(
            function(candidate) {
              return candidate.logId ===
                record.sourceQuantityLogId;
            }
          );

        if (!selected) {
          alert("取消対象の出庫履歴を選択してください");
          return;
        }

        if (quantity > selected.remainingQuantity) {
          alert(
            "取消可能数は" +
            selected.remainingQuantity +
            (selected.unit || record.unit || "個") +
            "です"
          );
          return;
        }

        record.key += "__" + selected.logId;
      }

      record.quantity = quantity;
      record.displayText =
        (record.displayName || record.itemCode) +
        " × " +
        quantity +
        (record.unit || "");

      pendingWizardQuantityRecord = null;
      hideWizardQuantityInput();
      commitWizardScanRecord(record);
    }

    function cancelWizardQuantityInput() {
      pendingWizardQuantityRecord = null;
      hideWizardQuantityInput();

      setTemporaryScannerStatus(
        "数量入力を取り消しました\nQRは再読取できます",
        900
      );

      setTimeout(function() {
        scannerBusy = false;
      }, 500);
    }

    function playWizardScanBeep(type) {
      try {
        const AudioContextClass =
          window.AudioContext || window.webkitAudioContext;

        if (!AudioContextClass) return;

        const context = new AudioContextClass();

        function startSound() {
          if (type === "success") {
            const oscillator = context.createOscillator();
            const gain = context.createGain();

            oscillator.connect(gain);
            gain.connect(context.destination);
            oscillator.type = "sine";
            oscillator.frequency.value = 1600;
            gain.gain.value = 0.8;

            const start = context.currentTime;
            oscillator.start(start);
            oscillator.stop(start + 0.3);

            setTimeout(function() {
              context.close().catch(function() {});
            }, 500);
            return;
          }

          for (let index = 0; index < 3; index++) {
            const oscillator = context.createOscillator();
            const gain = context.createGain();

            oscillator.connect(gain);
            gain.connect(context.destination);
            oscillator.type = "square";
            oscillator.frequency.value = 200;
            gain.gain.value = 0.9;

            const start =
              context.currentTime + 0.05 + (index * 0.20);

            oscillator.start(start);
            oscillator.stop(start + 0.12);
          }

          setTimeout(function() {
            context.close().catch(function() {});
          }, 900);
        }

        if (context.state === "suspended") {
          context.resume()
            .then(startSound)
            .catch(function(error) {
              console.warn("読取音を再開できませんでした", error);
            });
        } else {
          startSound();
        }
      } catch (error) {
        console.warn("読取音を再生できませんでした", error);
      }
    }

    function flashWizardScanError() {
      const oldOverlay =
        document.getElementById("wizardScanErrorFlashOverlay");

      if (oldOverlay) oldOverlay.remove();

      const overlay = document.createElement("div");
      overlay.id = "wizardScanErrorFlashOverlay";
      Object.assign(overlay.style, {
        position:"fixed",
        left:"4px",
        top:"4px",
        right:"4px",
        bottom:"4px",
        border:"8px solid #d00000",
        borderRadius:"12px",
        boxSizing:"border-box",
        pointerEvents:"none",
        zIndex:"999999",
        opacity:"1"
      });

      document.body.appendChild(overlay);

      setTimeout(function() {
        overlay.style.opacity = "0";
        overlay.style.transition = "opacity 0.15s";
      }, 450);

      setTimeout(function() {
        overlay.remove();
      }, 650);
    }

    function notifyWizardScanError(message, duration) {
      playWizardScanBeep("error");

      if (navigator.vibrate) {
        navigator.vibrate([120, 80, 120, 80, 120]);
      }

      flashWizardScanError();
      setTemporaryScannerStatus(message, duration || 1500);
    }

    function commitWizardScanRecord(record) {
      if (wizardSendBusy || wizardSendResultUnknown) return;
      const frame =
        document.getElementById(
          "scannerFrame"
        );

      frame.classList.add("isSuccess");
      playWizardScanBeep("success");

      if (navigator.vibrate) {
        navigator.vibrate(80);
      }

      scannedEntries.push(record);
      renderScannerResults();

      setTemporaryScannerStatus(
        "読取成功 ✔\n" +
        (
          record.recordType === "quantity"
            ? record.displayText
            : record.displayName
        ),
        850
      );

      setTimeout(function() {
        frame.classList.remove("isSuccess");
        scannerBusy = false;
      }, 650);
    }

    function addWizardQuantityItem() {
      if (!pendingWizardQuantityRecord) return;

      const quantity = Number(
        document.getElementById(
          "scannerQuantityValue"
        ).value
      );

      if (
        !Number.isInteger(quantity) ||
        quantity <= 0
      ) {
        alert("数量を1以上の整数で入力してください");
        return;
      }

      const record = pendingWizardQuantityRecord;
      record.quantity = quantity;
      record.displayText =
        (record.displayName || record.itemCode) +
        " × " +
        quantity +
        (record.unit || "");

      pendingWizardQuantityRecord = null;
      hideWizardQuantityInput();
      commitWizardScanRecord(record);
    }

    function cancelWizardQuantityInput() {
      pendingWizardQuantityRecord = null;
      hideWizardQuantityInput();

      setTemporaryScannerStatus(
        "数量入力を取り消しました\nQRは再読取できます",
        900
      );

      setTimeout(function() {
        scannerBusy = false;
      }, 500);
    }

    function createWizardReturnCaseId() {
      return (
        "RET-" +
        new Date().toISOString()
          .replace(/[-:.TZ]/g, "")
          .slice(0, 14)
      );
    }

    function resetWizardReturnMemoState(hideArea) {
      wizardReturnMemoConfirmed = false;
      wizardReturnMemo = "";
      wizardReturnCaseId = "";

      const area = document.getElementById("wizardReturnMemoArea");
      const text = document.getElementById("wizardReturnMemoText");

      document
        .querySelectorAll('input[name="wizardReturnMemoType"]')
        .forEach(function(radio) {
          radio.checked = false;
        });

      if (text) {
        text.value = "";
        text.hidden = true;
      }

      if (area && hideArea !== false) {
        area.hidden = true;
      }
    }

    function openWizardReturnMemoArea() {
      resetWizardReturnMemoState(false);
      const area = document.getElementById("wizardReturnMemoArea");
      area.hidden = false;
      area.scrollIntoView({behavior:"smooth", block:"center"});
    }

    function updateWizardReturnMemoInput() {
      const selected = document.querySelector(
        'input[name="wizardReturnMemoType"]:checked'
      );
      const text = document.getElementById("wizardReturnMemoText");
      text.hidden = !selected || selected.value !== "あり";
      if (text.hidden) text.value = "";
      if (!text.hidden) text.focus();
    }

    function confirmWizardReturnMemo() {
      const selected = document.querySelector(
        'input[name="wizardReturnMemoType"]:checked'
      );

      if (!selected) {
        alert("追記なし／追記ありを選択してください");
        return;
      }

      const memo = document
        .getElementById("wizardReturnMemoText")
        .value.trim();

      if (selected.value === "あり" && !memo) {
        alert("追記内容を入力してください");
        document.getElementById("wizardReturnMemoText").focus();
        return;
      }

      wizardReturnMemo =
        selected.value === "あり" ? memo : "";
      wizardReturnCaseId = createWizardReturnCaseId();
      wizardReturnMemoConfirmed = true;
      document.getElementById("wizardReturnMemoArea").hidden = true;

      void sendWizardBatch();
    }

    function createBatchId() {
      const prefix = "BATCH-" + new Date()
        .toISOString()
        .replace(/[-:.TZ]/g, "")
        .slice(0, 14) + "-";

      // 新規まとめ送信のみUUID化。既存の日時プレフィックスと送信経路を維持。
      const secureRandom = globalThis.crypto;
      if (secureRandom) {
        if (typeof secureRandom.randomUUID === "function") {
          try { return prefix + secureRandom.randomUUID(); } catch (error) {}
        }
        if (typeof secureRandom.getRandomValues === "function") {
          try {
            const bytes = secureRandom.getRandomValues(new Uint8Array(16));
            bytes[6] = (bytes[6] & 0x0f) | 0x40;
            bytes[8] = (bytes[8] & 0x3f) | 0x80;
            const hex = Array.from(bytes, b => b.toString(16).padStart(2, "0")).join("");
            return prefix + hex.slice(0,8) + "-" + hex.slice(8,12) + "-" +
              hex.slice(12,16) + "-" + hex.slice(16,20) + "-" + hex.slice(20);
          } catch (error) {}
        }
      }

      // 暗号乱数が利用できない旧ブラウザーでも既存動作を維持する。
      return prefix + Math.floor(Math.random() * 1000);
    }

    function buildBatchRecordData(record) {
      const data = {
        mode:record.mode,
        qr:record.qr,
        user:record.user,
        location:record.location,
        recTarget:record.recTarget || "",
        recDate:record.recDate || "",
        recordType:record.recordType || "",
        managementType:record.managementType || "",
        machineCode:record.machineCode || "",
        displayName:record.displayName || ""
      };

      if (record.recordType === "quantity") {
        data.itemCode = record.itemCode;
        data.quantity = record.quantity;
        data.unit = record.unit;
        data.category = record.category;
        data.sourceQuantityLogId =
          record.sourceQuantityLogId || "";
      }

      return data;
    }

    function getLocalManagedItem(qrText, managementType) {
      const key = normalizeLookupKey(qrText);
      const managedKey = normalizeManagedIdKey(qrText);
      const map = managementType === "simple"
        ? simpleItemMap
        : managementType === "rec"
          ? recItemMap
          : individualItemMap;

      return (
        map.get(key) ||
        map.get(managedKey) ||
        managedMasterItemMap.get(key) ||
        managedMasterItemMap.get(managedKey) ||
        null
      );
    }

    function getLocalItemState(item) {
      return getFirstItemValue(item || {}, [
        "現在状態", "最新状態", "状態", "作業区分", "status"
      ]) || "";
    }

    function getLocalItemLocation(item) {
      return getFirstItemValue(item || {}, [
        "現在拠点", "拠点", "保管拠点", "location"
      ]) || "";
    }

    function setFirstLocalValue(item, keys, value, fallbackKey) {
      if (!item) return;
      const existingKey = keys.find(function(key) {
        return Object.prototype.hasOwnProperty.call(item, key);
      });
      item[existingKey || fallbackKey] = value;
    }

    function getNextLocalState(mode) {
      const states = {
        "出庫":"出庫中",
        "返却":"未点検",
        "修理中":"修理中",
        "完成機":"完成機",
        "校正中":"校正中",
        "校正完了":"校正完了",
        "交換完了":"交換完了"
      };
      return states[mode] || "";
    }

    function validateStateTransition(currentState, mode) {
      const state = String(currentState || "").trim();
      const action = String(mode || "").trim();

      if (!state) {
        if (action === "出庫取消") {
          return {
            ok:false,
            warning:false,
            message:
              "この機械は出庫中であることを確認できません。\n" +
              "現在状態を取得できないため出庫取消できません。"
          };
        }

        return {
          ok:true,
          warning:true,
          message:"現在状態を取得できませんでした"
        };
      }

      if (action === "出庫") {
        if (state === "出庫" || state === "出庫中") {
          return {
            ok:false,
            warning:false,
            message:
              "この機械はすでに出庫中です。\n" +
              "二重出庫の可能性があるため登録できません。"
          };
        }
        return {ok:true, warning:false, message:""};
      }

      if (action === "返却" || action === "出庫取消") {
        if (state !== "出庫" && state !== "出庫中") {
          return {
            ok:false,
            warning:false,
            message:
              "この機械は出庫中ではありません。\n" +
              "現在状態が「" + state + "」のため" +
              action + "登録できません。"
          };
        }
        return {ok:true, warning:false, message:""};
      }

      return {ok:true, warning:false, message:""};
    }

    function getRecentSuccessfulWorks() {
      try {
        const parsed = JSON.parse(
          localStorage.getItem(RECENT_WORK_STORAGE_KEY) || "[]"
        );
        if (!Array.isArray(parsed)) return [];
        const now = Date.now();
        const active = parsed.filter(function(item) {
          return (
            item &&
            now - Number(item.sentAt || 0) < RECENT_WORK_BLOCK_MS
          );
        });
        localStorage.setItem(
          RECENT_WORK_STORAGE_KEY,
          JSON.stringify(active)
        );
        return active;
      } catch (error) {
        console.warn("直近送信記録の取得失敗", error);
        return [];
      }
    }

    function isRecentSuccessfulWork(qrText, mode) {
      const qrKey = normalizeLookupKey(qrText || "");
      const modeKey = String(mode || "").trim();
      if (!qrKey || !modeKey) return false;
      return getRecentSuccessfulWorks().some(function(item) {
        return item.qrKey === qrKey && item.mode === modeKey;
      });
    }

    function rememberRecentSuccessfulWorks(records, successfulIndexes) {
      const source = Array.isArray(records) ? records : [];
      const successSet = new Set(
        Array.isArray(successfulIndexes) ? successfulIndexes : []
      );
      const now = Date.now();
      let recent = getRecentSuccessfulWorks();
      const savedKeys = [];

      source.forEach(function(record, index) {
        if (!record || !successSet.has(index)) return;
        if (record.recordType === "quantity") return;

        const qrText = String(record.qrText || record.qr || "").trim();
        const qrKey = normalizeLookupKey(qrText);
        const mode = String(record.mode || "").trim();
        if (!qrKey || !mode) return;

        const workKey = qrKey + "||" + mode;
        recent = recent.filter(function(item) {
          return item.qrKey + "||" + item.mode !== workKey;
        });
        recent.push({qrKey:qrKey, mode:mode, sentAt:now});
        savedKeys.push(workKey);
      });

      try {
        localStorage.setItem(
          RECENT_WORK_STORAGE_KEY,
          JSON.stringify(recent)
        );
      } catch (error) {
        console.warn("直近送信記録の保存失敗", error);
      }
      return savedKeys;
    }

    function clearRecentSuccessfulWorkRecords(workKeys) {
      const keys = Array.isArray(workKeys) ? workKeys : [];
      if (!keys.length) return;
      const keySet = new Set(keys);
      const recent = getRecentSuccessfulWorks().filter(function(item) {
        return !keySet.has(item.qrKey + "||" + item.mode);
      });
      try {
        localStorage.setItem(
          RECENT_WORK_STORAGE_KEY,
          JSON.stringify(recent)
        );
      } catch (error) {
        console.warn("直近送信記録の解除失敗", error);
      }
    }

    function getSuccessfulResultIndexes(result, recordCount) {
      const results =
        result && Array.isArray(result.results)
          ? result.results
          : [];
      const indexes = [];

      results.forEach(function(item, position) {
        const itemSucceeded =
          Boolean(
            item &&
            (
              item.ok === true ||
              item.success === true
            )
          );

        if (!itemSucceeded) return;
        const suppliedIndex = Number(item.index);
        const index = Number.isInteger(suppliedIndex)
          ? suppliedIndex
          : position;
        if (index >= 0 && index < recordCount) indexes.push(index);
      });

      const uniqueIndexes =
        Array.from(new Set(indexes));

      /*
       * 数量管理の一括処理では、GASが全体成功を返しても
       * results明細を返さない場合がある。
       *
       * 全体ok・失敗0件・成功件数が送信件数と一致する場合だけ、
       * 全件成功として補完する。
       * 部分失敗や結果不明では補完しない。
       */
      if (
        uniqueIndexes.length === 0 &&
        result &&
        result.ok === true &&
        Number(result.failedCount || 0) === 0 &&
        (
          Number(result.successCount || 0) === recordCount ||
          (
            results.length === 0 &&
            Number(result.successCount || 0) === 0
          )
        )
      ) {
        return Array.from(
          {length:recordCount},
          function(_, index) {
            return index;
          }
        );
      }

      return uniqueIndexes;
    }

    function captureLocalState(record) {
      if (!record || record.recordType === "quantity") return null;
      // スキャン元はqrText、送信用形式はqr。どちらも同一の管理番号を取得する。
      const qr = String(record.qr || record.qrText || "").trim();
      if (!qr) return null;
      const item = getLocalManagedItem(qr, record.managementType);
      return {
        qr:qr,
        managementType:record.managementType,
        previousState:getLocalItemState(item),
        previousLocation:getLocalItemLocation(item),
        mode:record.mode
      };
    }

    function applySuccessfulLocalState(record) {
      if (!record || record.recordType === "quantity") return;
      const item = getLocalManagedItem(record.qr, record.managementType);
      const nextState = getNextLocalState(record.mode);
      if (nextState) {
        setFirstLocalValue(
          item,
          ["現在状態", "最新状態", "状態", "作業区分", "status"],
          nextState,
          "現在状態"
        );
      }
      if (record.mode === "拠点移動" && record.location) {
        setFirstLocalValue(
          item,
          ["現在拠点", "拠点", "保管拠点", "location"],
          record.location,
          "現在拠点"
        );
      }
    }

    function restoreLocalState(snapshot) {
      if (!snapshot) return;
      const item = getLocalManagedItem(
        snapshot.qr,
        snapshot.managementType
      );
      setFirstLocalValue(
        item,
        ["現在状態", "最新状態", "状態", "作業区分", "status"],
        snapshot.previousState || "",
        "現在状態"
      );
      setFirstLocalValue(
        item,
        ["現在拠点", "拠点", "保管拠点", "location"],
        snapshot.previousLocation || "",
        "現在拠点"
      );
    }

    function saveLastSuccessfulSend(transaction) {
      lastSuccessfulSend = transaction;
      localStorage.setItem(
        LAST_SUCCESSFUL_SEND_STORAGE_KEY,
        JSON.stringify(transaction)
      );
      renderCancelSendButton();
    }

    function clearLastSuccessfulSend() {
      lastSuccessfulSend = null;
      localStorage.removeItem(LAST_SUCCESSFUL_SEND_STORAGE_KEY);
      renderCancelSendButton();
    }

    function renderCancelSendButton() {
      const buttons = [
        document.getElementById("wizardPostSendCancelButton"),
        document.getElementById("quantityInspectionCancelSendButton")
      ].filter(Boolean);
      if (buttons.length === 0) return;
      if (cancelSendExpiryTimer) clearTimeout(cancelSendExpiryTimer);

      const remaining = lastSuccessfulSend
        ? Number(lastSuccessfulSend.expiresAt || 0) - Date.now()
        : 0;
      const remainingMinutes =
        Math.max(
          1,
          Math.ceil(remaining / 60000)
        );

      buttons.forEach(function(button) {
        button.classList.toggle("isVisible", remaining > 0);
        button.disabled =
          wizardSendBusy || quantityInspectionBusy || !appInitialDataLoaded || wizardPostSendBusy ||
          (button.id === "quantityInspectionCancelSendButton" && Boolean(readPendingQuantityInspection_())) ||
          Boolean(wizardPendingPhotoSave && wizardPendingPhotoSave.saveAttempted && !wizardPendingPhotoSave.saveConfirmed);

        if (remaining > 0) {
          button.innerText =
            remainingMinutes >= 5
              ? "直前送信を取消（5分間有効）"
              : (
                  remaining < 60000
                    ? "直前送信を取消（有効時間：1分未満）"
                    : (
                        "直前送信を取消（有効時間：約" +
                        remainingMinutes +
                        "分）"
                      )
                );
        } else {
          button.innerText =
            "直前送信を取消（期限切れ）";
        }
      });

      const postSendArea =
        document.getElementById("wizardPostSendArea");

      /*
       * 写真・追記フローが終わった後は取消ボタンだけを残し、
       * 期限切れになった時点で空のpost-send領域も閉じる。
       */
      const hasVisiblePostSendCard = [
        "wizardIrregularArea",
        "wizardRecMemoArea",
        "wizardPhotoArea",
        "wizardPhotoTitleArea"
      ].some(function(id) {
        const element = document.getElementById(id);
        return Boolean(element && element.hidden === false);
      });

      /*
       * マスタ選択・写真・追記を操作中は、在庫データ更新完了時の
       * 取消ボタン再描画で親領域を閉じない。
       */
      if (
        postSendArea &&
        !wizardPostSendContext &&
        !hasVisiblePostSendCard
      ) {
        postSendArea.hidden = remaining <= 0;
      }

      if (remaining > 0) {
        cancelSendExpiryTimer = setTimeout(function() {
          renderCancelSendButton();
        }, Math.min(remaining + 50, 30000));
      }
    }

    function getCancelSendStatusElementId() {
      return wizardState.mode === "検品"
        ? "quantityInspectionStatus"
        : "wizardSendStatus";
    }

    function setCancelSendStatus(message, stateClass) {
      const id = getCancelSendStatusElementId();
      const element = document.getElementById(id);
      if (!element) return;
      stopAnimatedDots(id);
      element.innerText = message || "";
      element.className =
        "wizardSendStatus isVisible " + (stateClass || "");
      if (stateClass === "isSending") startAnimatedDots(id, message);
    }

    function restoreLastSuccessfulSend() {
      try {
        const value = JSON.parse(
          localStorage.getItem(LAST_SUCCESSFUL_SEND_STORAGE_KEY) || "null"
        );
        if (value && Number(value.expiresAt || 0) > Date.now()) {
          lastSuccessfulSend = value;
        } else {
          localStorage.removeItem(LAST_SUCCESSFUL_SEND_STORAGE_KEY);
        }
      } catch (error) {
        localStorage.removeItem(LAST_SUCCESSFUL_SEND_STORAGE_KEY);
      }
      renderCancelSendButton();
    }

    // 受信途中の古い在庫読取りが新しい操作を上書きしないようにする。
    // 送信そのものは待たせず、再取得要求だけを直列化する。
    function inventoryOverlayKey_(operation) {
      if (!operation || operation.recordType === "quantity") return "";
      const id = normalizeManagedIdKey(operation.qr);
      return id ? String(operation.managementType || "individual") + "|" + id : "";
    }

    function queueInventoryStateOverlays_(records) {
      for (const record of Array.isArray(records) ? records : []) {
        const key = inventoryOverlayKey_(record);
        if (!key) continue;
        // 出庫取消等、端末で確実な次状態を作れない処理は最新のサーバー状態を使う。
        if (!getNextLocalState(record.mode) &&
            !(record.mode === "拠点移動" && record.location)) {
          pendingInventoryStateOverlays.delete(key);
          continue;
        }
        const entry = pendingInventoryStateOverlays.get(key) || {};
        if (getNextLocalState(record.mode)) entry.stateRecord = Object.assign({}, record);
        if (record.mode === "拠点移動" && record.location) entry.locationRecord = Object.assign({}, record);
        entry.at = Date.now();
        pendingInventoryStateOverlays.set(key, entry);
      }
    }

    function discardInventoryStateOverlays_(snapshots) {
      for (const snapshot of Array.isArray(snapshots) ? snapshots : []) {
        pendingInventoryStateOverlays.delete(inventoryOverlayKey_(snapshot));
      }
    }

    function applyPendingInventoryStateOverlays_() {
      const now = Date.now();
      for (const [key, item] of pendingInventoryStateOverlays) {
        // 取得失敗や長時間の中断で以前の状態を再適用しない。
        if (now - item.at > 60000 || now < item.at) {
          pendingInventoryStateOverlays.delete(key);
          continue;
        }
        if (item.stateRecord) applySuccessfulLocalState(item.stateRecord);
        if (item.locationRecord) applySuccessfulLocalState(item.locationRecord);
      }
    }

    // 追加通信なしで合成するのは、同一拠点の個体・完成機/修理中・全件成功の
    // 1バッチだけ。新規ID、REC、数量、出庫/返却、取消は従来どおり取得し直す。
    function rememberMergeableStateBatch_(startedEpoch, records, snapshots, allSucceeded) {
      latestMergeableStateBatch = null;
      if (!allSucceeded || !records.length || records.length !== snapshots.length) return;
      const entries = new Map();
      for (let i = 0; i < records.length; i++) {
        const record = records[i], snap = snapshots[i];
        if (!snap || record.recordType === "quantity" || record.managementType !== "individual" ||
            !["完成機","修理中"].includes(record.mode) ||
            /^rec/i.test(String(record.qr || ""))) return;
        const id = String(record.qr || "").trim();
        const key = inventoryOverlayKey_(record);
        const oldState = String(snap.previousState || "").trim();
        const oldLocation = String(snap.previousLocation || "").trim();
        // 拠点が違う/不明、送信前状態なし、正確なIDが確認できない機械は再取得。
        if (!id || !key || entries.has(key) || !oldState || !oldLocation ||
            oldLocation !== String(record.location || "").trim() ||
            String(snap.qr || "").trim() !== id ||
            snap.managementType !== "individual") return;
        entries.set(key, {id, oldState, oldLocation, mode:record.mode});
      }
      latestMergeableStateBatch = {startedEpoch, endEpoch:inventoryMutationEpoch, entries, at:Date.now()};
    }

    function mergeableBackgroundResponse_(readEpoch, result) {
      const batch = latestMergeableStateBatch;
      if (!batch || batch.endEpoch !== inventoryMutationEpoch ||
          ![batch.startedEpoch - 1, batch.startedEpoch].includes(readEpoch) ||
          Date.now()-batch.at > 60000 || Date.now()<batch.at ||
          !Array.isArray(result.individualItems) ||
          !Array.isArray(result.shipmentDestinationItems)) return false;
      const items = new Map();
      const duplicates = new Set();
      for (const item of result.individualItems) {
        const id = getFirstItemValue(item, ["管理ID","管理ＩＤ","管理番号"]);
        const key = normalizeManagedIdKey(id);
        if (items.has(key)) duplicates.add(key);
        items.set(key, item);
      }
      for (const [key, entry] of batch.entries) {
        const normalized = normalizeManagedIdKey(entry.id);
        const item = items.get(normalized), overlay = pendingInventoryStateOverlays.get(key);
        if (!item || duplicates.has(normalized) || !overlay || !overlay.stateRecord ||
            overlay.stateRecord.mode !== entry.mode ||
            getFirstItemValue(item, ["管理ID","管理ＩＤ","管理番号"]) !== entry.id ||
            getLocalItemLocation(item) !== entry.oldLocation) return false;
        const state = getLocalItemState(item);
        // 見知らぬ状態（別端末で変わった可能性）を上書きせず再取得する。
        const expected = entry.mode === "完成機" ? ["完成機","在庫あり"] : ["修理中"];
        if (state !== entry.oldState && !expected.includes(state)) return false;
      }
      // 完成機/修理中になったIDだけ古い未点検/出庫先情報を表示対象から除外。
      const ids = new Set(Array.from(batch.entries.values(), entry => normalizeManagedIdKey(entry.id)));
      result.shipmentDestinationItems = result.shipmentDestinationItems.filter(item =>
        !ids.has(normalizeManagedIdKey(item.managementId)));
      return true;
    }

    async function refreshInventoryInBackground(successfulRecords) {
      queueInventoryStateOverlays_(successfulRecords);
      const serial = ++inventoryBackgroundRefreshSerial;
      const epoch = inventoryMutationEpoch;
      try {
        // 起動・検索などの全体取得が実行中なら完了を待つ。
        // 待機中に新しい送信が完了した場合、最新の要求だけが再取得する。
        while (inventoryFullReadInFlight) {
          await inventoryFullReadInFlight;
          if (serial !== inventoryBackgroundRefreshSerial ||
              epoch !== inventoryMutationEpoch) return false;
        }
        if (serial !== inventoryBackgroundRefreshSerial ||
            epoch !== inventoryMutationEpoch) return false;
        if (mergedBackgroundReadEpoch === epoch) {
          mergedBackgroundReadEpoch = -1;
          pendingInventoryStateOverlays.clear();
          return true;
        }
        const refreshed = await loadAppInitialData(false, null, true);
        if (serial === inventoryBackgroundRefreshSerial &&
            epoch === inventoryMutationEpoch) {
          pendingInventoryStateOverlays.clear();
        }
        return refreshed;
      } catch (error) {
        if (serial === inventoryBackgroundRefreshSerial &&
            epoch === inventoryMutationEpoch) {
          pendingInventoryStateOverlays.clear();
        }
        console.warn("バックグラウンド状態更新失敗", error);
        return false;
      }
    }

    async function cancelLastSuccessfulSend() {
      if (wizardSendBusy || wizardPostSendBusy || !lastSuccessfulSend ||
        (wizardPendingPhotoSave && wizardPendingPhotoSave.saveAttempted && !wizardPendingPhotoSave.saveConfirmed)) return;
      if (Date.now() >= Number(lastSuccessfulSend.expiresAt || 0)) {
        clearLastSuccessfulSend();
        alert("直前送信の取消可能時間（5分）を過ぎています");
        return;
      }
      if (!confirm(
        "直前の送信1回分を取り消します。\n\n" +
        "対象：この端末から最後に送信した" +
        lastSuccessfulSend.successCount + "件\n" +
        "今日のその他の登録は取り消されません。\n\n" +
        "取り消しますか？"
      )) return;

      inventoryMutationEpoch++;
      wizardSendBusy = true;
      scannerBusy = true;
      renderCancelSendButton();
      const cancelStatusElementId =
        getCancelSendStatusElementId();
      setCancelSendStatus("取消中", "isSending");

      try {
        /*
         * 取消POSTは自動再送しない。
         * サーバー側で取消済みなのに応答だけ途切れた場合、
         * 同じ取消を重ねて送らないため。
         */
        const {response, responseText} = await fetchInventoryWriteResponse_({
          action:"cancelSend",
          sendId:lastSuccessfulSend.sendId,
          sentAt:lastSuccessfulSend.sentAt
        });
        let result;

        try {
          result = JSON.parse(responseText);
        } catch (parseError) {
          const error = new Error(
            "取消結果を確認できませんでした。"
          );
          error.cancelResultUnknown = true;
          throw error;
        }

        if (!response.ok || !result.ok) {
          const error = new Error(
            result.error ||
            result.message ||
            ("HTTP " + response.status + "：取消失敗")
          );
          error.cancelResultKnown = true;
          throw error;
        }

        inventoryMutationEpoch++;
        discardInventoryStateOverlays_(lastSuccessfulSend.snapshots || []);
        (lastSuccessfulSend.snapshots || []).forEach(restoreLocalState);
        clearRecentSuccessfulWorkRecords(
          lastSuccessfulSend.recentWorkKeys || []
        );
        await saveInventoryCache();
        const cancelMessage =
          "直前送信を取消しました ✔\n" +
          result.cancelCount + "件\n送信ID：" + result.sendId;
        const cancelledActivePostSend =
          Boolean(
            wizardPostSendContext &&
            String(wizardPostSendContext.sendId || "") ===
              String(lastSuccessfulSend.sendId || "")
          );

        if (cancelledActivePostSend) {
          wizardPostSendContext = null;
          wizardSelectedPhotos = [];
          wizardCurrentSlipInfo = null;
          invalidateWizardSlipAnalysis();
          wizardPendingPhotoSave = null;
          document.getElementById("wizardPostSendArea").hidden = true;
          document.getElementById("wizardRecMemoArea").hidden = true;
          document.getElementById("wizardPhotoArea").hidden = true;
          document.getElementById("wizardPhotoTitleArea").hidden = true;
        }
        clearLastSuccessfulSend();

        if (wizardState.mode === "検品") {
          const refreshed = await refreshInventoryInBackground();
          prepareQuantityInspectionArea();
          setCancelSendStatus(
            cancelMessage +
              (refreshed ? "" : "\n未検品一覧の更新に失敗しました。最初から開き直してください。"),
            refreshed ? "isSuccess" : "isError"
          );
        } else {
          setCancelSendStatus(cancelMessage, "isSuccess");
          setTemporaryScannerStatus(
            "取消完了 ✔\n同じQRを再読取できます",
            1400
          );
          void refreshInventoryInBackground();

          if (cancelledActivePostSend) {
            await resumeWizardContinuousScan(
              "取消完了 ✔\n同じQRを再読取できます"
            );
          }
        }
      } catch (error) {
        inventoryMutationEpoch++;
        discardInventoryStateOverlays_(lastSuccessfulSend?.snapshots || []);
        const sendId = String(lastSuccessfulSend?.sendId || "");
        const message = error.cancelResultKnown
          ? "取消失敗\n" + (error.message || String(error))
          : (
              "取消結果不明\n" +
              (error.message || "通信が完了したか確認できませんでした。") +
              "\n再度取り消さず、管理者にこの画面を見せてください。" +
              (sendId ? "\n送信ID：" + sendId : "")
            );

        setCancelSendStatus(message, "isError");
      } finally {
        stopAnimatedDots(cancelStatusElementId);
        wizardSendBusy = false;
        scannerBusy = false;
        renderCancelSendButton();
      }
    }

const BATCH_ERROR_PREFIX = "qrBatchErrorV1:";
let batchErrorFlushBusy_ = false;
let batchErrorFlushTimer_ = null;
function queueBatchErrors_(payload, result, transportError) {
  try {
    const records = Array.isArray(payload.records) ? payload.records : [];
    const results = result && Array.isArray(result.results) ? result.results : null;
    const byIndex = new Map();
    if (results) results.forEach((item) => {
      if (item && Number.isInteger(item.index) && item.index >= 0 && item.index < records.length) byIndex.set(item.index, item);
    });
    const failures = results ? [...byIndex.entries()].filter(([,item]) => item.ok === false) : [];
    // 結果不明は「失敗」と断定しない。管理番号ごとに結果不明として記録する。
    // 結果配列が不完全な場合、未確認レコードは「結果不明」で残す。
    const complete = results && results.length === records.length && byIndex.size === records.length &&
      results.every(item => item && typeof item.ok === "boolean");
    const indexes = complete ? failures.map(([index]) => index)
      : records.map((_,index) => index);
    const now = new Date().toISOString();
    indexes.forEach((index) => {
      const record = records[index] || {};
      const item = byIndex.get(index);
      const eventId = String(payload.sendId || payload.batchId || "") + ":" + index;
      const event = {
        eventId, sendId:String(payload.sendId || payload.batchId || ""),
        recordIndex:index, managementId:String(record.qr || record.managementId || record.id || ""),
        mode:String(record.mode || ""), user:String(record.user || ""),
        location:String(record.location || ""), userAgent:String(navigator.userAgent || "").slice(0,500),
        failedAt:now, status:complete && item && item.ok === false ? "失敗" : "結果不明",
        message:String(item && (item.message || item.error) || (transportError && transportError.message) || (result && result.message) || "送信結果不明").slice(0,3000)
      };
      localStorage.setItem(BATCH_ERROR_PREFIX + eventId, JSON.stringify(event));
    });
    scheduleBatchErrorFlush_();
  } catch (_) { /* 記録失敗が在庫登録結果に影響しない */ }
}
function scheduleBatchErrorFlush_() {
  if (batchErrorFlushTimer_) return;
  batchErrorFlushTimer_ = setTimeout(() => {
    batchErrorFlushTimer_ = null;
    void flushBatchErrors_();
  }, 5000);
}
async function flushBatchErrors_() {
  if (batchErrorFlushBusy_ || navigator.onLine === false) return;
  const entries = [];
  try {
    for (let i=0;i<localStorage.length;i++) {
      const key=localStorage.key(i);
      if (key && key.startsWith(BATCH_ERROR_PREFIX)) {
        try { entries.push(JSON.parse(localStorage.getItem(key))); } catch (_) {}
      }
    }
  } catch (_) { return; }
  if (!entries.length) return;
  batchErrorFlushBusy_ = true;
  const events=entries.slice(0,20);
  const controller=new AbortController();
  const timeout=setTimeout(() => controller.abort(),10000);
  try {
    const response=await fetch(GAS_URL,{
      method:"POST",headers:{"Content-Type":"text/plain"},signal:controller.signal,
      body:JSON.stringify({action:"recordBatchErrors",events})
    });
    const result=await response.json();
    if (response.ok && result && result.ok === true && Array.isArray(result.acceptedIds)) {
      result.acceptedIds.forEach((id) => {
        const event=events.find(e => e.eventId === id);
        if (event && localStorage.getItem(BATCH_ERROR_PREFIX + id) === JSON.stringify(event)) {
          localStorage.removeItem(BATCH_ERROR_PREFIX + id);
        }
      });
    }
  } catch (_) { /* 次回再送。登録本体は再送しない */ }
  finally {clearTimeout(timeout);batchErrorFlushBusy_=false;}
  if (entries.length) batchErrorFlushTimer_=setTimeout(() => {batchErrorFlushTimer_=null;void flushBatchErrors_();},60000);
}
window.addEventListener("online",scheduleBatchErrorFlush_);
scheduleBatchErrorFlush_();

// 端末計測だけを端末に退避し、在庫送信とは別に再送する。
const CLIENT_METRIC_PREFIX = "qrClientMetricV1:";
const CLIENT_METRIC_MAX = 200;
const CLIENT_METRIC_RETENTION_MS = 14 * 24 * 60 * 60 * 1000;
let clientMetricBusy_ = false;
let clientMetricTimer_ = null;
let clientInventoryRequests_ = 0;
function clientMetricEntries_() {
  const entries = [];
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (!key || !key.startsWith(CLIENT_METRIC_PREFIX)) continue;
      try {
        const e = JSON.parse(localStorage.getItem(key));
        const age = Date.now() - Date.parse(e && e.startedAt);
        if (!e || !e.eventId || !Number.isFinite(age) ||
            age > CLIENT_METRIC_RETENTION_MS) {
          localStorage.removeItem(key);
          i--;
          continue;
        }
        entries.push(e);
      } catch (_) { localStorage.removeItem(key); i--; }
    }
  } catch (_) { /* 診断失敗は在庫操作に影響させない */ }
  return entries.sort((a,b) => String(a.startedAt).localeCompare(String(b.startedAt)));
}
function saveClientMetric_(event) {
  try {
    localStorage.setItem(CLIENT_METRIC_PREFIX + event.eventId, JSON.stringify(event));
    const entries = clientMetricEntries_();
    entries.slice(0, Math.max(0, entries.length - CLIENT_METRIC_MAX))
      .forEach(e => localStorage.removeItem(CLIENT_METRIC_PREFIX + e.eventId));
  } catch (_) { /* 保存できない端末でも在庫送信を継続 */ }
}
function scheduleClientMetrics_() {
  if (clientMetricTimer_) return;
  clientMetricTimer_ = setTimeout(() => {
    clientMetricTimer_ = null;
    void flushClientMetrics_();
  }, 5000);
}
async function flushClientMetrics_() {
  if (clientMetricBusy_ || clientInventoryRequests_ || navigator.onLine === false) {
    if (clientMetricEntries_().length && !clientMetricTimer_) {
      clientMetricTimer_ = setTimeout(() => {
        clientMetricTimer_ = null;
        void flushClientMetrics_();
      }, 60000);
    }
    return;
  }
  const entries = clientMetricEntries_();
  const events = entries.filter(e => !e.pending ||
    Date.now() - Date.parse(e.startedAt) > 600000).slice(0, 20);
  if (!events.length) {
    // 画面終了でpendingのまま残った記録も10分後に回収する。
    if (entries.length && !clientMetricTimer_) {
      clientMetricTimer_ = setTimeout(() => {
        clientMetricTimer_ = null;
        void flushClientMetrics_();
      }, 60000);
    }
    return;
  }
  clientMetricBusy_ = true;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10000);
  try {
    const response = await fetch(GAS_URL, {
      method:"POST", headers:{"Content-Type":"text/plain"},
      signal:controller.signal,
      body:JSON.stringify({action:"recordClientTelemetry",events})
    });
    const result = await response.json();
    if (response.ok && result && result.ok === true &&
        Array.isArray(result.acceptedIds)) {
      result.acceptedIds.forEach(id => {
        const event = events.find(e => e.eventId === id);
        if (event && localStorage.getItem(CLIENT_METRIC_PREFIX + id) ===
            JSON.stringify(event)) {
          localStorage.removeItem(CLIENT_METRIC_PREFIX + id);
        }
      });
    }
  } catch (_) { /* 結果不明でも診断IDを維持して後日再送 */ }
  finally { clearTimeout(timeout); clientMetricBusy_ = false; }
  if (clientMetricEntries_().length && !clientMetricTimer_) {
    clientMetricTimer_ = setTimeout(() => {
      clientMetricTimer_ = null;
      void flushClientMetrics_();
    }, 60000);
  }
}
async function measureClientBatch_(payload, send) {
  const body = JSON.stringify(payload);
  const first = (payload.records || [])[0] || {};
  const event = {
    eventId:"CT-" + (globalThis.crypto && crypto.randomUUID ?
      crypto.randomUUID() : Date.now() + "-" + Math.random().toString(36).slice(2)),
    startedAt:new Date().toISOString(), sendId:payload.sendId || payload.batchId || "",
    user:String(first.user || ""), location:String(first.location || ""),
    mode:String(first.mode || ""), recordCount:(payload.records || []).length,
    bodyBytes:new Blob([body]).size, elapsedMs:null,
    outcome:"結果未確定（画面終了など）", successCount:null, failedCount:null,
    detail:"", online:navigator.onLine === false ? "offline" : "online（電波品質は不明）",
    userAgent:String(navigator.userAgent || "").slice(0,250),
    version:"client-v1", source:"batchWrite", pending:true
  };
  saveClientMetric_(event);
  const started = performance.now();
  clientInventoryRequests_++;
  try {
    const result = await send();
    event.successCount = Number.isFinite(Number(result.successCount)) ?
      Number(result.successCount) : null;
    event.failedCount = Number.isFinite(Number(result.failedCount)) ?
      Number(result.failedCount) : null;
    event.outcome = event.failedCount > 0 ?
      (event.successCount > 0 ? "一部失敗" : "GAS拒否・エラー") :
      (result.ok === false ? "GAS拒否・エラー" : "成功");
    event.detail = String(result.message || "").slice(0,1500);
    return result;
  } catch (error) {
    event.outcome = "通信・応答エラー（登録結果不明）";
    event.detail = String(error && error.message || error).slice(0,1500);
    throw error;
  } finally {
    event.elapsedMs = Math.max(0, Math.round(performance.now() - started));
    event.pending = false;
    saveClientMetric_(event);
    clientInventoryRequests_--;
    scheduleClientMetrics_();
  }
}
window.addEventListener("online", scheduleClientMetrics_);
scheduleClientMetrics_();

    // 通信エラー時のみ、元の送信IDで個体機の保存結果を一度だけ照会する。
    async function lookupUncertainIndividualBatch_(payload) {
      const records = payload.records;
      if (navigator.onLine === false || !Array.isArray(records) ||
          records.length < 1 || records.length > 300 ||
          !records.every(function(record) {
            return record.managementType === "individual" &&
              record.recordType === "managed" &&
              ["出庫", "返却", "完成機", "修理中", "拠点移動"].includes(record.mode);
          })) return null;

      const controller = new AbortController();
      const timeout = setTimeout(function() { controller.abort(); }, 12000);
      try {
        setWizardSendStatus("通信エラー：保存結果を確認中…", "isSending");
        const response = await fetch(GAS_URL, {
          method:"POST",
          headers:{"Content-Type":"text/plain"},
          signal:controller.signal,
          body:JSON.stringify({
            action:"verifyIndividualBatchSaved",
            sendId:payload.sendId,
            records:records.map(function(record) {
              return {qr:record.qr, mode:record.mode,
                managementType:record.managementType, recordType:record.recordType};
            })
          })
        });
        if (!response.ok) return null;
        const result = await response.json();
        if (!result || result.ok !== true || result.sendId !== payload.sendId ||
            result.savedCount !== records.length ||
            !Array.isArray(result.savedRecords) || result.savedRecords.length !== records.length ||
            !Number.isInteger(result.cancelledCount)) return null;

        // 件数だけでなく、元の番号・作業・ログID・取消区分を端末でも照合。
        // 3桁／4桁の追加補正はしない。
        const normalize = value => String(value || "").trim().toUpperCase();
        const remaining = result.savedRecords.slice();
        const logIds = new Set();
        let cancelledCount = 0;
        for (const record of records) {
          const index = remaining.findIndex(row => row &&
            row.sheet === "個体機管理ログ" &&
            normalize(row.managementId) === normalize(record.qr) &&
            String(row.mode || "").trim() === String(record.mode || "").trim());
          if (index < 0) return null;
          const row = remaining.splice(index, 1)[0];
          const logId = String(row.logId || "").trim();
          if (!logId || logIds.has(logId) ||
              (row.cancelType !== "" && row.cancelType !== "取消済")) return null;
          logIds.add(logId);
          if (row.cancelType === "取消済") cancelledCount++;
        }
        if (cancelledCount !== result.cancelledCount) return null;
        if (result.savedConfirmed === true && result.status === "INDIVIDUAL_SAVED_MATCH" &&
            cancelledCount === 0) return {status:"saved", count:records.length};
        if (result.savedConfirmed === false && result.status === "INDIVIDUAL_CANCELLED" &&
            cancelledCount === records.length) return {status:"cancelled", count:records.length};
        if (result.savedConfirmed === false && result.status === "INDIVIDUAL_PARTIALLY_CANCELLED" &&
            cancelledCount > 0 && cancelledCount < records.length) {
          return {status:"partialCancelled", count:records.length, cancelledCount:cancelledCount};
        }
        return null;
      } catch (_) {
        // 照会自体が不明なら、元の送信は再試行しない。
        return null;
      } finally {
        clearTimeout(timeout);
      }
    }

    // 通常の在庫書込・直前送信取消の端末待機上限。
    // 応答ヘッダだけでなく本文を受け取るまでを対象にする。
    // GAS処理自体を取り消すものではないため、タイムアウトは結果不明。
    async function fetchInventoryWriteResponse_(payload) {
      const controller = new AbortController();
      const body = JSON.stringify(payload);
      let timeout;
      let timedOut = false;
      const deadline = new Promise(function(_, reject) {
        timeout = setTimeout(function() {
          timedOut = true;
          controller.abort();
          const error = new Error("60秒以内に応答がありませんでした。");
          error.inventoryResponseTimedOut = true;
          reject(error);
        }, 60000);
      });
      try {
        const operation = (async function() {
          const response = await fetch(GAS_URL, {
            method:"POST",
            headers:{"Content-Type":"text/plain"},
            body:body,
            signal:controller.signal
          });
          const responseText = await response.text();
          return {response, responseText};
        })();
        return await Promise.race([operation, deadline]);
      } catch (error) {
        if (timedOut) {
          const timeoutError = new Error("60秒以内に応答がありませんでした。");
          timeoutError.inventoryResponseTimedOut = true;
          throw timeoutError;
        }
        throw error;
      } finally {
        clearTimeout(timeout);
      }
    }

    function sendBatchRecords(records, options) {
      const batchId = createBatchId();
      lastPendingSendId = batchId;

      const recordsWithIds = records.map(
        function(record) {
          return Object.assign({}, record, {
            batchId:batchId,
            sendId:batchId
          });
        }
      );

      const payload = {
        action:"batchWrite",
        batchId:batchId,
        sendId:batchId,
        initialDataVersion:"status-light-v2",
        stateValidationVersion:"known-state-v2",
        records:recordsWithIds
      };

      if (options) {
        Object.assign(payload, options);
      }

      /*
       * 在庫送信は自動再送しない。
       * GASで登録済みなのに応答だけ失われた場合の
       * 二重登録を避けるため、結果不明として止める。
       */
      return measureClientBatch_(payload, () => fetchInventoryWriteResponse_(payload).then(function({response, responseText}) {
        let result;

        try {
          result = JSON.parse(responseText);
        } catch (error) {
          const unknownError = new Error(
            "送信結果を確認できませんでした"
          );
          unknownError.sendId = batchId;
          unknownError.responseExcerpt = responseText.slice(0, 200);
          throw unknownError;
        }

        if (!result || typeof result.ok !== "boolean") {
          const unknownError = new Error(
            "送信結果の形式を確認できませんでした"
          );
          unknownError.sendId = batchId;
          throw unknownError;
        }

        // 明示的なレコード別結果だけを確定とする。
        // 不完全な応答は、保存後に応答が途切れた可能性がある。
        const resultItems = Array.isArray(result.results) ? result.results : null;
        const indexes = new Set();
        const validItems = resultItems && resultItems.length === recordsWithIds.length &&
          resultItems.every(function(item) {
            if (!item || typeof item.ok !== "boolean" || !Number.isInteger(item.index) ||
                item.index < 0 || item.index >= recordsWithIds.length || indexes.has(item.index)) return false;
            indexes.add(item.index);
            return true;
          });
        const successCount = validItems ? resultItems.filter(item => item.ok).length : -1;
        if (!response.ok || !validItems || result.successCount !== successCount ||
            result.failedCount !== recordsWithIds.length - successCount ||
            result.ok !== (successCount === recordsWithIds.length) ||
            (result.sendId && result.sendId !== batchId)) {
          const unknownError = new Error("送信結果の明細を確定できませんでした");
          unknownError.sendId = batchId;
          throw unknownError;
        }

        if (!result.sendId) {
          result.sendId = batchId;
        }

        if (result.ok === false || Number(result.failedCount) > 0) {
          queueBatchErrors_(payload, result, null);
        }
        return result;
      }).catch(function(error) {
        queueBatchErrors_(payload, null, error);
        throw error;
      })).catch(async function(error) {
        // 計測・通信エラー履歴は元の通信結果のまま。照会は別の読み取り。
        const unknown = new Error(String(error && error.message || error));
        unknown.sendId = batchId;
        unknown.inventoryResponseTimedOut = Boolean(error && error.inventoryResponseTimedOut);
        unknown.lookupResult = await lookupUncertainIndividualBatch_(payload);
        throw unknown;
      });
    }

    function setWizardSendStatus(message, state) {
      const status = document.getElementById(
        "wizardSendStatus"
      );

      stopAnimatedDots("wizardSendStatus");
      status.innerText = message || "";
      status.className = "wizardSendStatus";

      if (!message) return;

      status.classList.add("isVisible");

      if (state) {
        status.classList.add(state);
      }
      if (state === "isSending") startAnimatedDots("wizardSendStatus", message);
      else if (state === "isSuccess" && String(message).startsWith("送信完了 ✔")) {
        showProcessingOverlay_("送信完了", "", true);
      }
    }

    function startWizardSendLoading() {
      const status = document.getElementById(
        "wizardSendStatus"
      );

      status.className =
        "wizardSendStatus isVisible isSending";

      startAnimatedDots(
        "wizardSendStatus",
        "送信中"
      );
    }

    function getWizardBatchFailures(result) {
      const results =
        result && Array.isArray(result.results)
          ? result.results
          : [];

      return results.filter(function(item) {
        return !item.ok;
      });
    }

    function createWizardIrregularCaseId() {
      return "IRR-" + new Date().toISOString()
        .replace(/[-:.TZ]/g, "").slice(0, 14) + "-" +
        String(Math.floor(Math.random() * 1000)).padStart(3, "0");
    }

    function openWizardIrregularArea() {
      wizardIrregularRecord = null;
      wizardIrregularDetected = null;
      document.getElementById("wizardPostSendArea").hidden = false;
      document.getElementById("wizardIrregularArea").hidden = false;
      document.getElementById("wizardIrregularNote").value = "";
      document.getElementById("wizardIrregularCheckResult").innerText = "";
      scrollToWizardPostSend("wizardIrregularArea");
    }
    function buildWizardIrregularRecord() {
      const note = document.getElementById("wizardIrregularNote").value.trim();

      if (!note) {
        throw new Error("状況・理由・機械の特徴を入力してください");
      }

      if (!UNKNOWN_IRREGULAR_ALLOWED_MODES.includes(wizardState.mode)) {
        throw new Error(
          "対象不明では「" + wizardState.modeLabel +
          "」を使用できません。\n出庫・出庫取消・返却・完成機・拠点移動から選び直してください。"
        );
      }

      return {
        irregularCaseId:createWizardIrregularCaseId(),
        qrText:"番号不明",
        numberType:"番号不明",
        mode:wizardState.mode,
        user:wizardState.user,
        location:wizardState.location,
        recTarget:wizardState.recTarget || "",
        recDate:wizardState.recDate || "",
        irregularNote:note,
        slipStatus:"任意",
        readMethod:"イレギュラーQR（番号不明）",
        managementType:"unknown",
        displayName:"番号不明",
        currentState:""
      };
    }
    function confirmWizardIrregularInput() {
      try {
        const record = buildWizardIrregularRecord();
        wizardIrregularRecord = record;
        document.getElementById("wizardIrregularCheckResult").innerText =
          "受付内容\n" + record.displayName + "\n" + record.qrText +
          " ／ " + (record.managementType === "unknown" ? "番号不明" : record.managementType) +
          (record.quantity ? " ／ 数量：" + record.quantity + (record.unit || "") : "") +
          "\n追記：" + record.irregularNote;
        if (!confirm(
          "イレギュラー受付内容を確認してください\n\n" +
          "番号：" + record.qrText + "\n品名：" + record.displayName +
          "\n作業区分：" + record.mode + "\n拠点：" + record.location +
          "\n担当者：" + record.user + "\n伝票：" + record.slipStatus +
          "\n追記：" + record.irregularNote + "\n\n写真登録へ進みます。"
        )) return;
        document.getElementById("wizardIrregularArea").hidden = true;
        openWizardIrregularPhotoArea(record);
      } catch (error) {
        alert(error.message || String(error));
      }
    }

    function sanitizeWizardPhotoTitlePart(value) {
      return String(value || "").normalize("NFKC").trim()
        .replace(/[\\/:*?"<>|]/g, " ").replace(/\s+/g, " ");
    }

    function buildWizardPhotoTitle(customerName, siteName) {
      return [customerName, siteName]
        .map(sanitizeWizardPhotoTitlePart).filter(Boolean).join("_");
    }

    function createWizardPhotoRequestId() {
      return "PHOTO-" + (
        window.crypto && typeof window.crypto.randomUUID === "function"
          ? window.crypto.randomUUID()
          : Date.now() + "-" + Math.random().toString(36).slice(2, 10)
      );
    }

    function scrollToWizardPostSend(elementId) {
      setTimeout(function() {
        const element = document.getElementById(elementId);
        if (element) element.scrollIntoView({behavior:"smooth", block:"start"});
      }, 120);
    }

    async function resumeWizardContinuousScan(message) {
      invalidateWizardSlipAnalysis();
      if (
        typeof finishWizardSessionAfterSend === "function" &&
        await finishWizardSessionAfterSend(message)
      ) {
        return;
      }
      wizardPostSendContext = null;
      wizardSelectedPhotos = [];
      wizardCurrentSlipInfo = null;
      invalidateWizardSlipAnalysis();
      wizardPendingPhotoSave = null;
      /*
       * 写真・追記の完了後も、直前送信の取消期限内は
       * post-send領域を取消ボタンの置き場として残す。
       */
      const cancelStillValid =
        Boolean(lastSuccessfulSend) &&
        Number(lastSuccessfulSend.expiresAt || 0) > Date.now();
      document.getElementById("wizardPostSendArea").hidden =
        !cancelStillValid;
      document.getElementById("wizardRecMemoArea").hidden = true;
      document.getElementById("wizardPhotoArea").hidden = true;
      document.getElementById("wizardPhotoTitleArea").hidden = true;
      scannerBusy = false;
      // マスタ選択・イレギュラー・検品に戻る場合はQRカメラを起動しない。
      if (wizardState.receptionType !== "normal" || wizardState.mode === "検品") {
        await stopReadOnlyScanner();
        return;
      }
      setTemporaryScannerStatus(message || "完了 ✔\n続けてQRを読み取れます", 1400);
      if (!scannerRunning) await startReadOnlyScanner();
    }

    function successfulWizardSendContext(sourceEntries, sendRecords, result, indexes) {
      const resultItems = Array.isArray(result.results) ? result.results : [];

      function getResultItem(index) {
        const indexed = resultItems.find(function(row) {
          return Number(row.index) === index;
        });
        return indexed || resultItems[index] || null;
      }

      return {
        mode:wizardState.mode,
        modeLabel:wizardState.modeLabel,
        sendId:String(result.sendId || lastPendingSendId || ""),
        sentAt:new Date().toISOString(),
        returnCaseId:String(result.returnCaseId || ""),
        batchMemo:String(result.batchMemo || ""),
        entries:indexes
          .map(function(index) { return sourceEntries[index]; })
          .filter(Boolean),
        records:indexes
          .map(function(index) { return sendRecords[index]; })
          .filter(Boolean),
        logIds:indexes
          .map(function(index) {
            const item = getResultItem(index);
            return item && item.logId ? item.logId : "";
          })
          .filter(Boolean)
      };
    }

    function hideWizardPostSendCards() {
      [
        "wizardIrregularArea",
        "wizardRecMemoArea",
        "wizardPhotoArea",
        "wizardPhotoTitleArea"
      ].forEach(function(id) {
        const element = document.getElementById(id);
        if (element) element.hidden = true;
      });
    }

    async function beginWizardPostSendFlow(context) {
      if (!context || !context.records.length) return;
      invalidateWizardSlipAnalysis();
      wizardPostSendContext = context;
      await stopReadOnlyScanner();
      scannerBusy = true;
      hideWizardPostSendCards();
      document.getElementById("wizardPostSendArea").hidden = false;

      if (["校正中", "校正完了", "交換完了"].includes(context.mode)) {
        const names = context.entries.map(function(entry) {
          return entry.displayText || entry.displayName || entry.qrText;
        }).join("\n");
        document.getElementById("wizardRecMemoTarget").innerText =
          "送信済：" + context.records.length + "件\n" + names;
        document.getElementById("wizardRecMemoText").value = "";
        document.getElementById("wizardRecMemoArea").hidden = false;
        scrollToWizardPostSend("wizardRecMemoArea");
        return;
      }

      if (context.mode === "出庫" || context.mode === "返却") {
        openWizardPhotoArea(context);
        return;
      }

      await resumeWizardContinuousScan();
    }

    function openWizardPhotoArea(context) {
      wizardSelectedPhotos = [];
      wizardCurrentSlipInfo = null;
      invalidateWizardSlipAnalysis();
      document.getElementById("wizardSkipPhotosButton").hidden = false;
      document.getElementById("wizardPhotoHeading").innerText =
        context.mode === "出庫" ? "出庫写真の添付" : "返却写真の添付";
      document.getElementById("wizardPhotoSummary").innerText =
        context.mode + "送信完了：" + context.records.length + "件\n送信ID：" + context.sendId;
      document.getElementById("wizardPhotoPreview").innerText =
        "写真はまだ選択されていません。最大6枚まで追加できます。";
      document.getElementById("wizardSavePhotosButton").hidden = true;
      document.getElementById("wizardPhotoArea").hidden = false;
      scrollToWizardPostSend("wizardPhotoArea");
    }

    function openWizardIrregularPhotoArea(record) {
      wizardPostSendContext = {
        isIrregular:true,
        mode:record.mode,
        records:[record],
        entries:[],
        logIds:[],
        sendId:"",
        sentAt:new Date().toISOString(),
        irregularRecord:record
      };
      wizardSelectedPhotos = [];
      wizardCurrentSlipInfo = null;
      invalidateWizardSlipAnalysis();
      document.getElementById("wizardPhotoHeading").innerText = "イレギュラー受付写真";
      document.getElementById("wizardIrregularSlipChoice").hidden = false;
      document.querySelectorAll('input[name="wizardIrregularSlipChoice"]').forEach(function(radio) {
        radio.checked = radio.value === "伝票あり";
      });
      document.getElementById("wizardPhotoSummary").innerText =
        "伝票がある場合は1枚目に伝票写真を選択してください。\n" +
        "伝票がない場合は機械全体・管理番号・状態などの写真を選択してください。\n" +
        "写真は1枚以上必須・最大6枚です。";
      document.getElementById("wizardPhotoPreview").innerText = "写真はまだ選択されていません。";
      document.getElementById("wizardSavePhotosButton").hidden = true;
      document.getElementById("wizardSkipPhotosButton").hidden = true;
      document.getElementById("wizardPhotoArea").hidden = false;
      scrollToWizardPostSend("wizardPhotoArea");
    }

    function invalidateWizardSlipAnalysis() {
      invalidateWizardCollageTask();
      const task = wizardSlipAnalysisTask;
      wizardSlipAnalysisTask = null;
      wizardSlipAnalysisSource = null;
      wizardCurrentSlipInfo = null;
      if (task && !task.settled) task.controller.abort();
    }

    function wizardHasSlipForAnalysis(context) {
      if (!context || !context.isIrregular) return Boolean(context);
      const choice = document.querySelector('input[name="wizardIrregularSlipChoice"]:checked');
      return !choice || choice.value === "伝票あり";
    }

    function startWizardSlipAnalysis(foreground = false) {
      const context = wizardPostSendContext;
      const file = wizardSelectedPhotos[0];
      if (!context || !file || !wizardHasSlipForAnalysis(context)) return null;
      // Irregular intake may contain only machine photos; wait for explicit confirmation.
      if (context.isIrregular && !foreground) return null;
      const photoType = context.isIrregular ? "irregular" :
        context.mode === "出庫" ? "shipment" : "return";
      const existing = wizardSlipAnalysisTask;
      if (existing && existing.context === context && existing.file === file &&
          existing.photoType === photoType) return existing;
      if (wizardSlipAnalysisSource === file) return null;
      // Old cached AI scripts still work through the original foreground entry point.
      if (typeof window.requestWizardSlipPhoto !== "function") return null;
      if (existing) invalidateWizardSlipAnalysis();
      let resolveImageReady;
      const task = {context, file, photoType, controller:new AbortController(),
        settled:false, promise:null, imageReady:new Promise(resolve => { resolveImageReady = resolve; })};
      wizardSlipAnalysisTask = task;
      task.promise = Promise.resolve().then(function() {
        if (task.controller.signal.aborted) return null;
        return window.requestWizardSlipPhoto(file, photoType, task.controller, resolveImageReady);
      }).catch(function(error) {
        console.warn("伝票情報取得失敗（先行解析）", error);
        return null;
      }).then(function(result) {
        task.settled = true;
        resolveImageReady(); // also release on failure or older cached AI script
        return result;
      });
      return task;
    }

    function addWizardPhotos(fileList) {
      if (wizardPostSendBusy || (wizardPendingPhotoSave && wizardPendingPhotoSave.saveAttempted)) return;
      const files = Array.from(fileList || []);
      if (!files.length) return;
      if (wizardSelectedPhotos.length + files.length > 6) {
        alert("写真は最大6枚までです\n現在：" + wizardSelectedPhotos.length + "枚");
        return;
      }
      invalidateWizardCollageTask();
      wizardSelectedPhotos.push.apply(wizardSelectedPhotos, files);
      wizardPendingPhotoSave = null;
      document.getElementById("wizardPhotoPreview").innerText =
        wizardSelectedPhotos.length + "枚追加済み\n最大6枚まで。1枚のコラージュ画像にして保存します。";
      document.getElementById("wizardSavePhotosButton").hidden = false;
      startWizardSlipAnalysis();
    }

    function clearWizardPhotos() {
      if (wizardPostSendBusy || (wizardPendingPhotoSave && wizardPendingPhotoSave.saveAttempted)) return;
      wizardSelectedPhotos = [];
      wizardCurrentSlipInfo = null;
      invalidateWizardSlipAnalysis();
      wizardPendingPhotoSave = null;
      document.getElementById("wizardPhotoCameraInput").value = "";
      document.getElementById("wizardPhotoLibraryInput").value = "";
      document.getElementById("wizardPhotoPreview").innerText = "写真はまだ選択されていません。";
      document.getElementById("wizardSavePhotosButton").hidden = true;
    }

    function loadWizardPhotoImage(file) {
      return new Promise(function(resolve, reject) {
        const reader = new FileReader();
        reader.onerror = reject;
        reader.onload = function(event) {
          const image = new Image();
          image.onerror = reject;
          image.onload = function() { resolve(image); };
          image.src = event.target.result;
        };
        reader.readAsDataURL(file);
      });
    }

    async function fetchWithRetry(url, options, retryCount = 1, retryDelayMs = 1200) {
      let lastError = null;

      for (let attempt = 0; attempt <= retryCount; attempt++) {
        try {
          const response = await fetch(url, options);

          if (!response.ok) {
            throw new Error("HTTP " + response.status);
          }

          return response;
        } catch (error) {
          lastError = error;

          if (attempt >= retryCount) break;

          console.warn("通信失敗。再試行します。", error);
          await new Promise(resolve => setTimeout(resolve, retryDelayMs));
        }
      }

      throw lastError;
    }

    function drawWizardImageCover(context, image, x, y, width, height) {
      const scale = Math.max(width / image.width, height / image.height);
      const drawWidth = image.width * scale;
      const drawHeight = image.height * scale;
      context.drawImage(image, x + (width - drawWidth) / 2, y + (height - drawHeight) / 2, drawWidth, drawHeight);
    }

    function sameWizardCollageFiles(a, b) {
      return a.length === b.length && a.every((file, index) => file === b[index]);
    }

    function invalidateWizardCollageTask() {
      const task = wizardCollageTask;
      wizardCollageTask = null;
      if (!task) return;
      task.cancelled = true;
      if (task.canvas) {
        task.canvas.width = 0;
        task.canvas = null;
      }
    }

    function isWizardCollageTaskCurrent(task) {
      return task && task === wizardCollageTask && !task.cancelled &&
        task.context === wizardPostSendContext &&
        sameWizardCollageFiles(task.files, wizardSelectedPhotos);
    }

    // Paint only the photo cells. Keep just one decoded original in memory at a time.
    async function prepareWizardCollageCanvas(files, isCurrent) {
      const cellWidth = 800, cellHeight = 600, headerHeight = 150;
      const canvas = document.createElement("canvas");
      canvas.width = cellWidth * 3;
      canvas.height = cellHeight * 2 + headerHeight;
      try {
        const context = canvas.getContext("2d");
        if (!context) throw new Error("画像合成を開始できません");
        context.fillStyle = "#fff";
        context.fillRect(0, 0, canvas.width, canvas.height);
        for (let index = 0; index < files.length; index++) {
          if (!isCurrent()) throw new Error("写真選択が変更されました");
          const image = await loadWizardPhotoImage(files[index]);
          if (!isCurrent()) throw new Error("写真選択が変更されました");
          const x = (index % 3) * cellWidth;
          const y = Math.floor(index / 3) * cellHeight + headerHeight;
          context.save();
          context.beginPath(); context.rect(x, y, cellWidth, cellHeight); context.clip();
          drawWizardImageCover(context, image, x, y, cellWidth, cellHeight);
          context.restore();
        }
        return canvas;
      } catch (error) {
        canvas.width = 0;
        throw error;
      }
    }

    function startWizardCollageTask(imageReady) {
      const context = wizardPostSendContext;
      const files = wizardSelectedPhotos.slice();
      if (!context || !files.length) return null;
      if (isWizardCollageTaskCurrent(wizardCollageTask)) return wizardCollageTask;
      invalidateWizardCollageTask();
      const task = {context, files, cancelled:false, canvas:null, promise:null};
      wizardCollageTask = task;
      task.promise = Promise.resolve(imageReady).then(async function() {
        if (!isWizardCollageTaskCurrent(task)) return null;
        const canvas = await prepareWizardCollageCanvas(files, () => isWizardCollageTaskCurrent(task));
        if (!isWizardCollageTaskCurrent(task)) {
          canvas.width = 0;
          return null;
        }
        task.canvas = canvas;
        return canvas;
      }).catch(function(error) {
        if (isWizardCollageTaskCurrent(task)) console.warn("写真の先行合成に失敗（確定時に通常の合成を試行）", error);
        return null;
      });
      return task;
    }

    // Draw the header and encode only at explicit confirmation. No early upload.
    async function makeWizardPhotoCollage(files, info, task) {
      let canvas = null;
      if (isWizardCollageTaskCurrent(task) && sameWizardCollageFiles(files, task.files)) {
        canvas = await task.promise;
        if (!isWizardCollageTaskCurrent(task)) canvas = null;
      }
      if (!canvas) canvas = await prepareWizardCollageCanvas(files, () => true);
      try {
        const context = canvas.getContext("2d");
        context.fillStyle = "#000";
        context.font = "28px sans-serif";
        context.fillText(info.mode + "写真", 16, 36);
        context.font = "20px sans-serif";
        context.fillText("日時：" + new Date().toLocaleString("ja-JP"), 16, 72);
        context.fillText("担当：" + (info.user || "") + "　拠点：" + (info.location || ""), 16, 106);
        context.fillText("送信ID：" + (info.sendId || ""), 580, 72);
        context.fillText("QR：" + (info.ids || []).join(" ").slice(0, 120), 580, 106);
        return canvas.toDataURL("image/jpeg", 0.85);
      } finally {
        canvas.width = 0;
        if (task && task === wizardCollageTask) invalidateWizardCollageTask();
      }
    }

    function buildWizardPhotoInfo(context) {
      const first = context.records[0] || {};
      const confirmedTitle = wizardCurrentSlipInfo
        ? wizardCurrentSlipInfo.confirmedTitle
        : "";
      const photoType = context.isIrregular
        ? "irregular"
        : context.mode === "出庫"
          ? "shipment"
          : "return";

      const info = {
        mode:context.mode,
        photoType:photoType,
        photoCount:wizardSelectedPhotos.length,
        ids:context.records.map(function(record) {
          return record.qr || record.qrText;
        }),
        user:first.user || wizardState.user,
        location:first.location || wizardState.location,
        sendId:context.sendId,
        logIds:context.logIds.slice(),
        createdAt:context.sentAt,
        slipInfo:wizardCurrentSlipInfo,
        saveTitleCandidate:confirmedTitle,
        confirmedTitle:confirmedTitle,
        returnCaseId:context.returnCaseId || "",
        memo:context.batchMemo || ""
      };

      if (context.isIrregular) {
        info.irregularCaseId =
          context.irregularRecord.irregularCaseId;
        info.irregularRecord = Object.assign(
          {},
          context.irregularRecord,
          {photoCount:wizardSelectedPhotos.length}
        );
        info.slipStatus = context.irregularRecord.slipStatus;
        info.photoRequired = true;
      }

      return info;
    }

    function setWizardPhotoBusy(busy) {
      wizardPostSendBusy = busy;
      [
        "wizardPhotoCameraButton", "wizardPhotoLibraryButton",
        "wizardPhotoCameraInput", "wizardPhotoLibraryInput",
        "wizardClearPhotosButton", "wizardSavePhotosButton",
        "wizardSkipPhotosButton", "wizardBackToPhotosButton",
        "wizardConfirmPhotoTitleButton", "wizardPhotoCustomerName",
        "wizardPhotoSiteName", "wizardPostSendCancelButton", "headerBackButton", "restartButton"
      ].forEach(function(id) {
        const element = document.getElementById(id);
        if (element) element.disabled = busy;
      });
      // Once a save has been sent, retries must keep the same files and ID.
      if (!busy && wizardPendingPhotoSave && wizardPendingPhotoSave.saveAttempted) {
        ["wizardBackToPhotosButton", "wizardPhotoCustomerName", "wizardPhotoSiteName",
          "wizardPhotoCameraButton", "wizardPhotoLibraryButton", "wizardPhotoCameraInput",
          "wizardPhotoLibraryInput", "wizardClearPhotosButton", "wizardSkipPhotosButton", "wizardPostSendCancelButton", "headerBackButton", "restartButton"].forEach(function(id) {
          document.getElementById(id).disabled = true;
        });
      }
    }

    async function finishWizardSavedPhoto(pending) {
      // Hide save controls before any camera/session cleanup can fail.
      document.getElementById("wizardPhotoArea").hidden = true;
      document.getElementById("wizardPhotoTitleArea").hidden = true;
      try {
        if (pending.photoInfo.photoType === "irregular") {
          await finishWizardIrregularFlow();
        } else {
          await resumeWizardContinuousScan("写真保存完了 ✔\n続けてQRを読み取れます");
        }
      } catch (error) {
        console.error("写真は保存済みですが、受付画面への復帰に失敗しました", error);
        // Never turn a successful save into a save-failure/retry prompt.
        wizardPendingPhotoSave = null;
        wizardSelectedPhotos = [];
        wizardCurrentSlipInfo = null;
        invalidateWizardSlipAnalysis();
        wizardPostSendContext = null;
        try { resetWizard(); } catch (resetError) {
          console.error("受付画面の復帰に失敗しました", resetError);
        }
        setWizardSendStatus("写真は保存済みです。再送信は不要です。\n受付画面に戻れない場合は画面を再読み込みしてください。", "isSuccess");
      }
    }

    // 通信エラー時のみ、写真本体を送信せず受付IDと送信IDで一度照会。
    async function lookupUncertainWizardPhoto_(pending) {
      const info = pending.photoInfo || {};
      const requestId = String(pending.photoRequestId || "").trim();
      const sendId = String(info.photoType === "irregular" ? info.irregularCaseId : info.sendId || "").trim();
      if (navigator.onLine === false || !requestId || !sendId ||
          !["shipment", "return", "irregular"].includes(info.photoType)) return null;
      const controller = new AbortController();
      let timeout;
      try {
        document.getElementById("wizardPhotoTitleCandidate").innerText =
          "通信エラー：写真の保存結果を確認中…";
        const deadline = new Promise(function(_,reject) {
          timeout = setTimeout(function() {
            controller.abort();
            reject(new Error("照会の応答がありません"));
          },12000);
        });
        const operation=(async function() {
          const response=await fetch(GAS_URL,{
            method:"POST",headers:{"Content-Type":"text/plain"},signal:controller.signal,
            body:JSON.stringify({action:"lookupPhotoSaveResult",
              photoRequestId:requestId,sendId:sendId,photoType:info.photoType,mode:info.mode})
          });
          return response.ok ? await response.json() : null;
        })();
        const result=await Promise.race([operation,deadline]);
        if (!result || result.ok !== true || result.photoRequestId !== requestId ||
            result.sendId !== sendId || result.photoType !== info.photoType ||
            !["SAVED","NOT_FOUND","CANCELLED","CONFLICT","IN_PROGRESS"].includes(result.status)) return null;
        return result.status;
      } catch (_) {
        return null;
      } finally {
        clearTimeout(timeout);
      }
    }

    async function showWizardPhotoLookupResult_(pending, button, error) {
      startAnimatedDots("wizardPhotoTitleCandidate", "保存結果を確認中");
      let status;
      try {
        status = await lookupUncertainWizardPhoto_(pending);
      } finally {
        stopAnimatedDots("wizardPhotoTitleCandidate");
      }
      const target = document.getElementById("wizardPhotoTitleCandidate");
      if (status === "SAVED") {
        pending.saveConfirmed = true;
        if (pending.photoInfo.photoType === "irregular") inventoryMutationEpoch++;
        target.innerText = "写真は保存済みです ✔（再送不要）";
        try {
          await finishWizardSavedPhoto(pending);
          alert("写真は保存済みでした。再送は不要です。");
        } catch (_) {
          alert("写真は保存済みです。再送信は不要です。受付画面に戻れない場合は再読み込みしてください。");
        }
        return;
      }
      if (status === "CANCELLED" || status === "CONFLICT" || status === "IN_PROGRESS") pending.photoLookupOnly = true;
      if (pending.photoLookupOnly) {
        target.innerText = status === "CANCELLED"
          ? "写真の送信は取消済みです。再送せず管理者に確認してください。"
          : status === "IN_PROGRESS"
            ? "写真は受付済みですが、保存完了を確認できません。少し待って保存結果を再確認してください。再送は不要です。"
            : "写真の保存記録に不一致があるか、照会結果を確認できません。再送せず管理者に確認してください。";
        button.innerText = "保存結果を再確認";
        return;
      }
      if (status === "NOT_FOUND") {
        target.innerText = "写真の保存記録がまだ確認できません。\n元の処理が続いている可能性もあります。少し待ってから同じ内容で再試行してください。";
      } else {
        target.innerText = "写真の保存結果を確認できませんでした。\n保存済みの可能性があります。同じ内容で再試行できます。" +
          (error ? "\n" + (error.message || String(error)) : "");
      }
      button.innerText = "同じ内容で保存を再試行";
    }

    async function saveWizardPhotoNow() {
      if (wizardPostSendBusy || !wizardPendingPhotoSave) return;
      const pending = wizardPendingPhotoSave;
      if (pending.saveConfirmed) return;
      setWizardPhotoBusy(true);
      const button = document.getElementById("wizardConfirmPhotoTitleButton");
      startAnimatedDots("wizardPhotoTitleCandidate", "写真を保存中");
      try {
        if (pending.photoLookupOnly) {
          stopAnimatedDots("wizardPhotoTitleCandidate");
          await showWizardPhotoLookupResult_(pending, button);
          return;
        }
        const photoInfo = pending.photoInfo;
        // Freeze the exact request for retry, including the collage and title.
        if (!pending.requestBody) {
          const collage = await makeWizardPhotoCollage(pending.files, photoInfo, pending.collageTask);
          const action = photoInfo.photoType === "irregular"
            ? "saveIrregularRegistration"
            : photoInfo.photoType === "shipment" ? "saveShipmentPhoto" : "saveReturnPhoto";
          const extraPayload = photoInfo.photoType === "irregular"
            ? {record:photoInfo.irregularRecord, irregularCaseId:photoInfo.irregularCaseId}
            : {};
          pending.requestBody = JSON.stringify({
            action:action,
            photoRequestId:pending.photoRequestId,
            photoBase64:collage,
            photoInfo:photoInfo,
            slipInfo:photoInfo.slipInfo,
            saveTitleCandidate:photoInfo.confirmedTitle,
            confirmedTitle:photoInfo.confirmedTitle,
            ...extraPayload
          });
        }
        pending.saveAttempted = true;
        // Explicit retries use the same frozen request. No automatic resend.
        const {response,responseText:text} = await fetchInventoryWriteResponse_(JSON.parse(pending.requestBody));
        let result;
        try { result = JSON.parse(text); } catch (parseError) {
          throw new Error("保存結果を確認できませんでした");
        }
        if (!response.ok || !result || result.ok !== true) {
          if (result && ["PHOTO_IN_PROGRESS","PHOTO_CONFLICT","PHOTO_CANCELLED"].includes(result.status)) pending.photoLookupOnly = true;
          throw new Error(result && result.message ? result.message : "写真の保存結果を確認できませんでした");
        }
        pending.saveConfirmed = true;
        if (photoInfo.photoType === "irregular") inventoryMutationEpoch++;
        stopAnimatedDots("wizardPhotoTitleCandidate");
        document.getElementById("wizardPhotoTitleCandidate").innerText = "写真保存完了 ✔";
        await finishWizardSavedPhoto(pending);
        alert(photoInfo.photoType === "irregular" ? "イレギュラー受付を保存しました" : photoInfo.mode + "写真を保存しました");
      } catch (error) {
        stopAnimatedDots("wizardPhotoTitleCandidate");
        if (pending.saveConfirmed) {
          document.getElementById("wizardPhotoArea").hidden = true;
          document.getElementById("wizardPhotoTitleArea").hidden = true;
          console.error("保存済み写真の完了表示に失敗しました", error);
          alert("写真は保存済みです。再送信は不要です。受付画面に戻れない場合は再読み込みしてください。");
          return;
        }
        if (pending.saveAttempted && ["shipment","return","irregular"].includes(pending.photoInfo.photoType)) {
          await showWizardPhotoLookupResult_(pending, button, error);
          return;
        }
        const message = pending.saveAttempted
          ? "写真の保存完了を確認できませんでした。\n保存済みの可能性があります。下のボタンから同じ内容で再試行できます。"
          : "写真の準備に失敗しました。下のボタンから再試行してください。";
        document.getElementById("wizardPhotoTitleCandidate").innerText =
          message + "\n" + (error.message || String(error));
        button.innerText = "同じ内容で保存を再試行";
      } finally {
        stopAnimatedDots("wizardPhotoTitleCandidate");
        setWizardPhotoBusy(false);
      }
    }

    async function prepareWizardPhotoSave() {
      if (!wizardPostSendContext || !wizardSelectedPhotos.length || wizardPostSendBusy) return;
      if (wizardPendingPhotoSave && wizardPendingPhotoSave.saveAttempted) {
        return await saveWizardPhotoNow();
      }
      setWizardPhotoBusy(true);
      const slipRadios = document.querySelectorAll('input[name="wizardIrregularSlipChoice"]');
      slipRadios.forEach(function(radio) { radio.disabled = true; });
      try {
        const isIrregular = Boolean(wizardPostSendContext.isIrregular);
        const slipChoice = isIrregular
          ? document.querySelector('input[name="wizardIrregularSlipChoice"]:checked')
          : null;
        const hasSlip = !isIrregular || !slipChoice || slipChoice.value === "伝票あり";
        if (isIrregular) {
          const selectedSlipStatus = hasSlip ? "伝票あり" : "伝票なし";
          if (wizardPostSendContext.irregularRecord.slipStatus !== selectedSlipStatus) {
            // The current task is keyed to the actual radio selection, not the stored default.
            wizardSlipAnalysisSource = null;
            wizardCurrentSlipInfo = null; // keep valid prefetched task
          }
          wizardPostSendContext.irregularRecord.slipStatus = selectedSlipStatus;
        }
        const firstPhoto = wizardSelectedPhotos[0];
        let collageTask = null;
        if (!hasSlip) invalidateWizardSlipAnalysis();
        if (hasSlip && wizardSlipAnalysisSource !== firstPhoto) {
          const context = wizardPostSendContext;
          const task = startWizardSlipAnalysis(true);
          if (task) {
            collageTask = startWizardCollageTask(task.imageReady);
            if (!task.settled) startAnimatedDots("wizardPhotoPreview", "伝票情報を確認しています");
            let info;
            try { info = await task.promise; }
            finally { stopAnimatedDots("wizardPhotoPreview"); }
            if (task !== wizardSlipAnalysisTask || context !== wizardPostSendContext ||
                firstPhoto !== wizardSelectedPhotos[0] || !wizardHasSlipForAnalysis(context)) return;
            wizardCurrentSlipInfo = info;
            wizardSlipAnalysisSource = firstPhoto;
          } else {
            wizardSlipAnalysisSource = firstPhoto;
            await analyzeWizardSlipPhoto(firstPhoto, isIrregular ? "irregular" :
              context.mode === "出庫" ? "shipment" : "return");
          }
        }
        if (!hasSlip || !wizardCurrentSlipInfo) {
          wizardCurrentSlipInfo = {
            customerName:"", siteName:"", originalSiteName:"",
            acquisitionMethod:hasSlip ? "manual_after_analysis_failure" : "manual_no_slip",
            siteNameEdited:true, confirmedTitle:"", acquiredAt:new Date().toISOString()
          };
        }
        const photoInfo = buildWizardPhotoInfo(wizardPostSendContext);
        if (!collageTask) collageTask = startWizardCollageTask();
        wizardPendingPhotoSave = {
          collageTask:collageTask,
          files:wizardSelectedPhotos.slice(), photoInfo:photoInfo,
          photoRequestId:wizardPendingPhotoSave ? wizardPendingPhotoSave.photoRequestId : createWizardPhotoRequestId(),
          saveAttempted:false, saveConfirmed:false, requestBody:null
        };
        document.getElementById("wizardPhotoCustomerName").value = wizardCurrentSlipInfo.customerName || "";
        document.getElementById("wizardPhotoSiteName").value = wizardCurrentSlipInfo.siteName || "";
        document.getElementById("wizardPhotoTitleCandidate").innerText =
          wizardCurrentSlipInfo.acquisitionMethod === "manual_after_analysis_failure"
            ? "AIで読み取れませんでした。顧客名・現場名を入力してください。写真は保持しています。"
            : wizardCurrentSlipInfo.confirmedTitle || "顧客名・現場名を入力してください。";
        document.getElementById("wizardConfirmPhotoTitleButton").innerText = "この内容で保存";
        document.getElementById("wizardPhotoArea").hidden = true;
        document.getElementById("wizardPhotoTitleArea").hidden = false;
        scrollToWizardPostSend("wizardPhotoTitleArea");
      } catch (error) {
        document.getElementById("wizardPhotoPreview").innerText =
          "写真の準備に失敗しました。もう一度操作してください。\n" + (error.message || String(error));
      } finally {
        slipRadios.forEach(function(radio) { radio.disabled = false; });
        setWizardPhotoBusy(false);
      }
    }

    async function confirmWizardPhotoTitle() {
      if (wizardPostSendBusy || !wizardPendingPhotoSave || !wizardCurrentSlipInfo) return;
      if (wizardPendingPhotoSave.saveAttempted) return await saveWizardPhotoNow();

      const customerName = sanitizeWizardPhotoTitlePart(
        document.getElementById("wizardPhotoCustomerName").value
      );
      const siteName = sanitizeWizardPhotoTitlePart(
        document.getElementById("wizardPhotoSiteName").value
      );
      const isIrregular =
        wizardPendingPhotoSave.photoInfo.photoType === "irregular";

      if (isIrregular && !customerName) {
        alert("顧客名を入力してください");
        document.getElementById("wizardPhotoCustomerName").focus();
        return;
      }

      if (isIrregular && !siteName) {
        alert("現場名を入力してください");
        document.getElementById("wizardPhotoSiteName").focus();
        return;
      }

      const confirmedTitle = buildWizardPhotoTitle(
        customerName,
        siteName
      );

      if (!confirmedTitle) {
        alert(
          "保存タイトルがありません\n" +
          "顧客名または現場名を入力してください"
        );
        document.getElementById("wizardPhotoCustomerName").focus();
        return;
      }

      wizardCurrentSlipInfo.customerName = customerName;
      wizardCurrentSlipInfo.siteName = siteName;
      wizardCurrentSlipInfo.siteNameEdited = true;
      wizardCurrentSlipInfo.confirmedTitle = confirmedTitle;

      Object.assign(wizardPendingPhotoSave.photoInfo, {
        slipInfo:wizardCurrentSlipInfo,
        saveTitleCandidate:confirmedTitle,
        confirmedTitle:confirmedTitle
      });

      await saveWizardPhotoNow();
    }

    async function finishWizardIrregularFlow() {
      wizardIrregularRecord = null;
      wizardIrregularDetected = null;
      wizardPostSendContext = null;
      wizardSelectedPhotos = [];
      wizardCurrentSlipInfo = null;
      invalidateWizardSlipAnalysis();
      wizardPendingPhotoSave = null;
      document.getElementById("wizardPostSendArea").hidden = true;
      document.getElementById("wizardIrregularArea").hidden = true;
      document.getElementById("wizardPhotoArea").hidden = true;
      document.getElementById("wizardPhotoTitleArea").hidden = true;
      resetWizard();
      void refreshInventoryInBackground();
    }

    async function saveWizardRecMemo() {
      if (!wizardPostSendContext || wizardPostSendBusy) return;
      const memo = document.getElementById("wizardRecMemoText").value.trim();
      if (!memo) { alert("追記内容を入力してください"); return; }
      wizardPostSendBusy = true;
      const button = document.getElementById("wizardSaveRecMemoButton");
      button.disabled = true;
      startAnimatedDots("wizardRecMemoTarget", "追記保存中");
      try {
        const context = wizardPostSendContext;
        const results = await Promise.all(context.records.map(async function(record, index) {
          const entry = context.entries[index] || {};
          /*
           * 追記保存は書込み処理なので自動再送しない。
           * 応答だけ失われた場合の重複追記を避ける。
           */
          const response = await fetch(GAS_URL, {
            method:"POST", headers:{"Content-Type":"text/plain"},
            body:JSON.stringify({
              action:"addMemo", kanriNo:record.qr,
              kubun:record.managementType || record.recordType || "",
              kishu:record.displayName || entry.displayName || record.qr,
              sendId:context.sendId, logId:context.logIds[index] || "",
              memo:memo, user:record.user || wizardState.user
            })
          });
          const text = await response.text();
          let result;
          try {
            result = JSON.parse(text);
          } catch (parseError) {
            throw new Error(
              (record.qr || "不明") +
              "：追記保存結果を読み取れませんでした"
            );
          }
          if (!result.ok) throw new Error((record.qr || "不明") + "：" + (result.message || "追記保存失敗"));
          return result;
        }));
        alert("REC追記を保存しました\n" + results.length + "件");
        await resumeWizardContinuousScan("REC追記保存完了 ✔\n続けてQRを読み取れます");
      } catch (error) {
        alert("REC追記保存失敗\n" + (error.message || String(error)));
      } finally {
        stopAnimatedDots("wizardRecMemoTarget");
        wizardPostSendBusy = false;
        button.disabled = false;
      }
    }

    /*
     * 出庫時の付属品確認。未選択では送信できない。
     * 「いいえ」や閉じる操作では既存の読取内容を保持する。
     */
    let accessoryConfirmationOpen = false;

    function confirmWizardShipmentAccessories(recordCount) {
      if (accessoryConfirmationOpen) {
        return Promise.resolve(false);
      }
      accessoryConfirmationOpen = true;

      return new Promise(function(resolve) {
        const overlay = document.createElement("div");
        overlay.setAttribute("role", "presentation");
        overlay.style.cssText =
          "position:fixed;inset:0;z-index:100000;background:rgba(0,0,0,.65);" +
          "display:flex;align-items:center;justify-content:center;padding:16px;";

        const dialog = document.createElement("div");
        dialog.setAttribute("role", "dialog");
        dialog.setAttribute("aria-modal", "true");
        dialog.setAttribute("aria-labelledby", "accessoryConfirmTitle");
        dialog.style.cssText =
          "box-sizing:border-box;width:min(100%,420px);max-height:90dvh;overflow:auto;" +
          "background:#fff;color:#222;border-radius:14px;padding:22px 18px;" +
          "box-shadow:0 10px 36px rgba(0,0,0,.3);font-size:16px;line-height:1.6;";
        dialog.innerHTML = [
          '<h2 id="accessoryConfirmTitle" style="font-size:21px;text-align:center;margin:0 0 8px;">出庫前の最終確認</h2>',
          '<p style="text-align:center;font-weight:bold;margin:0 0 16px;">' + recordCount + '件まとめて出庫します。</p>',
          '<p style="font-size:18px;text-align:center;font-weight:bold;margin:0 0 14px;">付属品は良いですか？</p>',
          '<div style="background:#f4f5f7;padding:12px;border-radius:8px;margin-bottom:18px;">',
          '<div style="font-size:13px;margin-bottom:6px;">確認例</div>',
          '<div>発電機 → アース棒</div>',
          '<div>洗浄機類 → ガン・ホース類</div>',
          '<div>ポンプ類 → 吸水ホース類</div>',
          '</div>',
          '<div role="radiogroup" aria-label="付属品確認" style="display:flex;justify-content:space-around;gap:16px;margin:16px 0;">',
          '<label style="display:flex;align-items:center;gap:8px;cursor:pointer;"><input type="radio" name="accessoryConfirmAnswer" value="yes" style="width:22px;height:22px;">はい</label>',
          '<label style="display:flex;align-items:center;gap:8px;cursor:pointer;"><input type="radio" name="accessoryConfirmAnswer" value="no" style="width:22px;height:22px;">いいえ</label>',
          '</div>',
          '<button type="button" disabled style="width:100%;padding:12px;border:0;border-radius:8px;background:#1769aa;color:white;font-size:16px;font-weight:bold;opacity:.45;">選択してください</button>'
        ].join("");

        const radios = Array.from(dialog.querySelectorAll('input[type="radio"]'));
        const proceedButton = dialog.querySelector("button");
        const previouslyFocused = document.activeElement;
        let settled = false;

        function finish(accepted) {
          if (settled) return;
          settled = true;
          document.removeEventListener("keydown", onKeyDown, true);
          overlay.remove();
          accessoryConfirmationOpen = false;
          if (previouslyFocused && previouslyFocused.isConnected &&
              typeof previouslyFocused.focus === "function") {
            previouslyFocused.focus();
          }
          resolve(accepted);
        }

        function onKeyDown(event) {
          if (event.key === "Escape") {
            event.preventDefault();
            finish(false);
          }
        }

        radios.forEach(function(radio) {
          radio.addEventListener("change", function() {
            proceedButton.disabled = false;
            proceedButton.style.opacity = "1";
            proceedButton.textContent =
              radio.value === "yes" ? "確認して送信へ進む" : "送信せず戻る";
          });
        });

        proceedButton.addEventListener("click", function() {
          const selected = dialog.querySelector('input[name="accessoryConfirmAnswer"]:checked');
          if (!selected) return;
          finish(selected.value === "yes");
        });

        overlay.appendChild(dialog);
        document.body.appendChild(overlay);
        document.addEventListener("keydown", onKeyDown, true);
        radios[0].focus();
      });
    }

    async function sendWizardBatch(options) {
      const sendOptions =
        options && typeof options === "object"
          ? options
          : {};

      if (wizardSendBusy || wizardSendResultUnknown) return false;

      const records =
        getWizardPreparedBatchRecords();

      if (!records.length) {
        alert("送信するQRがありません");
        return false;
      }

      const invalidQuantity = records.some(
        function(record) {
          return (
            record.recordType === "quantity" &&
            (
              !Number.isInteger(record.quantity) ||
              record.quantity <= 0
            )
          );
        }
      );

      if (invalidQuantity) {
        alert("数量が未入力の品目があります");
        return false;
      }

      if (!validateWizardRecSettings()) {
        return false;
      }

      if (
        wizardState.mode === "返却" &&
        !wizardReturnMemoConfirmed
      ) {
        openWizardReturnMemoArea();
        return false;
      }

      if (wizardState.mode === "出庫") {
        if (!await confirmWizardShipmentAccessories(records.length)) {
          return false;
        }
      } else if (!confirm(
        wizardState.modeLabel + "を " +
        records.length +
        "件まとめて送信します。よろしいですか？"
      )) {
        return false;
      }

      if (
        typeof sendOptions.onAccepted ===
        "function"
      ) {
        sendOptions.onAccepted();
      }

      const mutationStartedEpoch = ++inventoryMutationEpoch;
      wizardSendBusy = true;
      scannerBusy = true;

      const button = document.getElementById(
        "wizardSendBatchButton"
      );

      button.disabled = true;
      startWizardSendLoading();
      let blockedButtonLabel = "送信結果不明（管理者確認）";

      try {
        const sentAt = new Date().toISOString();
        const sourceEntries = scannedEntries.slice();
        const snapshots = sourceEntries.map(captureLocalState);
        const sendRecords = records.map(
          buildBatchRecordData
        );

        const batchOptions =
          wizardState.mode === "返却"
            ? {
                batchMemo:wizardReturnMemo,
                memoUser:sendRecords[0]
                  ? sendRecords[0].user
                  : wizardState.user,
                returnCaseId:wizardReturnCaseId
              }
            : null;

        const result = await sendBatchRecords(
          sendRecords,
          batchOptions
        );

        if (batchOptions) {
          result.batchMemo = wizardReturnMemo;
          result.returnCaseId = wizardReturnCaseId;
        }

        const failures = getWizardBatchFailures(
          result
        );

        const successCount = Number(
          result.successCount || 0
        );

        const failedCount = Number(
          result.failedCount || failures.length || 0
        );

        const resultItems = Array.isArray(result.results)
          ? result.results
          : [];
        const successfulIndexes = getSuccessfulResultIndexes(
          result,
          sourceEntries.length
        );
        if (successfulIndexes.length) inventoryMutationEpoch++;
        const successfulSet = new Set(successfulIndexes);
        const successfulRecords = successfulIndexes
          .map(function(index) { return sendRecords[index]; })
          .filter(Boolean);
        const recentWorkKeys = rememberRecentSuccessfulWorks(
          sourceEntries,
          successfulIndexes
        );
        const postSendContext = successfulWizardSendContext(
          sourceEntries,
          sendRecords,
          result,
          successfulIndexes
        );

        if (wizardState.mode === "返却") {
          resetWizardReturnMemoState();
        }

        successfulIndexes.forEach(function(index) {
          applySuccessfulLocalState(sendRecords[index]);
        });
        queueInventoryStateOverlays_(successfulRecords);
        rememberMergeableStateBatch_(mutationStartedEpoch, successfulRecords, snapshots,
          result.ok === true && failedCount === 0 && successfulIndexes.length === sendRecords.length);

        if (successfulIndexes.length > 0) {
  await saveInventoryCache();

  if (wizardState.mode === "出庫取消") {
    clearLastSuccessfulSend();
  } else {
    saveLastSuccessfulSend({
      sendId:result.sendId || lastPendingSendId,
      sentAt:sentAt,
      expiresAt:Date.now() + CANCEL_SEND_VALID_MS,
      successCount:successfulIndexes.length,
      logIds:resultItems
        .filter(function(item) { return item.ok && item.logId; })
        .map(function(item) { return item.logId; }),
      snapshots:successfulIndexes
        .map(function(index) { return snapshots[index]; })
        .filter(Boolean),
      recentWorkKeys:recentWorkKeys
    });
  }
}

        scannedEntries = sourceEntries.filter(function(entry, index) {
          return !successfulSet.has(index);
        });
        renderScannerResults();

        if (!result.ok || failedCount > 0) {
          const failureText = failures.map(
            function(item) {
              return (
                (item.qr || "不明") + "：" +
                (item.message || "送信失敗")
              );
            }
          ).join("\n");

          setWizardSendStatus(
            "一部送信失敗\n" +
            "成功：" + successCount + "件\n" +
            "失敗：" + failedCount + "件" +
            (failureText ? "\n\n" + failureText : "") +
            "\n\n送信ID：" +
            (result.sendId || lastPendingSendId),
            "isError"
          );

          scannerBusy = false;
          void refreshInventoryInBackground(successfulRecords);
          if (successfulIndexes.length > 0) {
            await beginWizardPostSendFlow(postSendContext);
          }
          return true;
        }

        setWizardSendStatus(
          "送信完了 ✔\n" +
          successCount + "件\n" +
          "送信ID：" +
          (result.sendId || lastPendingSendId),
          "isSuccess"
        );

        setTemporaryScannerStatus(
          "送信完了 ✔\n続けてQRを読み取れます",
          1400
        );

        scannerBusy = false;
        void refreshInventoryInBackground(successfulRecords);
        await beginWizardPostSendFlow(postSendContext);
      } catch (error) {
        const sendId =
          error.sendId ||
          lastPendingSendId ||
          "不明";

        // 照会は保存結果の表示に限定する。成功応答を捏造せず、
        // 再送・状態書換え・写真保存・取消ボタンの復元は行わない。
        wizardSendResultUnknown = true;
        inventoryMutationEpoch++;
        pendingInventoryStateOverlays.clear();
        const lookup = error.lookupResult;
        let message = "送信結果不明\n" +
          "同じ内容を再送せず、管理者にこの画面を見せてください。";
        let state = "isError";
        if (lookup && lookup.status === "saved") {
          message = "登録済みを確認しました ✔\n" + lookup.count + "件。再送は不要です。";
          if (wizardState.mode === "出庫" || wizardState.mode === "返却") {
            message += "\n伝票写真が必要な場合は管理者に送信IDを伝えてください。";
          }
          state = "isSuccess";
          blockedButtonLabel = "登録済み（再送不要）";
        } else if (lookup && lookup.status === "cancelled") {
          message = "全件取消済みを確認しました\n" + lookup.count + "件。再送しないでください。";
          blockedButtonLabel = "取消済み（再送しない）";
        } else if (lookup && lookup.status === "partialCancelled") {
          message = "一部取消済みを確認しました\n" +
            lookup.cancelledCount + " / " + lookup.count +
            "件が取消済みです。同じ内容を再送せず、管理者にこの画面を見せてください。";
          blockedButtonLabel = "一部取消済み（管理者確認）";
        }
        setWizardSendStatus(
          (error.inventoryResponseTimedOut ? "60秒以内に応答がありませんでした。\n" : "") +
          message + "\n\n送信ID：" + sendId +
          "\n\n確認後は「最初から」で戻り、「更新」で最新データを取得してください。",
          state
        );
        scannerBusy = false;
      } finally {
        stopAnimatedDots("wizardSendStatus");
        wizardSendBusy = false;
        button.disabled = wizardSendResultUnknown;
        button.innerText = wizardSendResultUnknown
          ? blockedButtonLabel
          : (
              wizardState.mode === "返却"
                ? "返却内容を確認"
                : "読取分をまとめて送信"
            );
      }

      return true;
    }

    async function handleReadOnlyDecoded(text) {
      if (scannerBusy || wizardSendBusy || wizardSendResultUnknown) return;

      scannerBusy = true;

      const qrText =
        String(text || "").trim();

      const duplicateKey =
        normalizeManagedIdKey(qrText);

      const alreadyScanned = scannedEntries.some(
        function(entry) {
          return normalizeManagedIdKey(entry.qrText) === duplicateKey;
        }
      );

      if (alreadyScanned) {
        notifyWizardScanError(
          "このQRは読取済みです\n重複のため追加しません",
          1200
        );

        setTimeout(function() {
          scannerBusy = false;
        }, 750);
        return;
      }

      const details =
        getScannerItemDetails(qrText);

      if (!details) {
        notifyWizardScanError(
          "登録データに見つかりません\n" + qrText,
          1400
        );

        setTimeout(function() {
          scannerBusy = false;
        }, 900);
        return;
      }

      if (
        !isScannerModeAllowed(
          details.managementType,
          wizardState.mode
        )
      ) {
        notifyWizardScanError(
          "この管理区分では「" +
          wizardState.modeLabel +
          "」を使用できません",
          1400
        );

        setTimeout(function() {
          scannerBusy = false;
        }, 1000);
        return;
      }
      /*
       * 個体・簡易個体・RECは、直近送信と現在状態を確認する。
       * 数量管理品は同じ品目を続けて扱う可能性があるため、
       * 5分ブロックと状態遷移判定の対象外。
       */
      if (details.managementType !== "quantity") {
        if (
          isRecentSuccessfulWork(
            qrText,
            wizardState.mode
          )
        ) {
          notifyWizardScanError(
            "この作業は5分以内に登録済みです\n" +
            "二重登録の可能性があるため登録できません",
            1800
          );

          setTimeout(function() {
            scannerBusy = false;
          }, 1600);
          return;
        }

        const knownState =
          details.currentState === "状態なし"
            ? ""
            : details.currentState;

        const stateCheck = validateStateTransition(
          knownState,
          wizardState.mode
        );

        if (!stateCheck.ok) {
          notifyWizardScanError(
            stateCheck.message +
            "\n現在状態：" + (knownState || "状態なし"),
            1900
          );

          setTimeout(function() {
            scannerBusy = false;
          }, 1700);
          return;
        }
      }
      const scanRecord =
        buildWizardScanRecord(details);

      if (scanRecord.recordType === "quantity") {
        showWizardQuantityInput(scanRecord);
        return;
      }

      commitWizardScanRecord(scanRecord);
    }

    async function applyReadOnlyCameraSettings() {
      try {
        const video =
          document.getElementById(
            "scannerVideo"
          );

        const source = video.srcObject;

        if (!source) return;

        scannerStream = source;

        const track =
          source.getVideoTracks()[0];

        if (!track) return;

        const capabilities =
          track.getCapabilities
            ? track.getCapabilities()
            : {};

        if (capabilities.zoom) {
          await track.applyConstraints({
            advanced:[{
              zoom:Math.min(
                1.8,
                capabilities.zoom.max
              )
            }]
          });
        }

        try {
          await track.applyConstraints({
            advanced:[{
              focusMode:"continuous"
            }]
          });
        } catch (error) {
          console.log(
            "継続フォーカス未対応",
            error
          );
        }
      } catch (error) {
        console.log(
          "カメラ設定未対応",
          error
        );
      }
    }

    async function startReadOnlyScanner() {
      // カメラを使用するのは通常QR受付だけ。取消・写真後など別経路からも保護。
      if (wizardState.receptionType !== "normal" || wizardState.mode === "検品") return;
      if (scannerRunning) return;

      if (!currentStateDataLoaded) {
        document.getElementById(
          "scannerStatus"
        ).innerText =
          "最新の現在状態を取得後に、もう一度お試しください";
        return;
      }

      scannerBusy = false;

      document.getElementById(
        "scannerViewport"
      ).hidden = false;

      document.getElementById(
        "scannerFrame"
      ).classList.remove("isSuccess");

      startAnimatedDots(
        "scannerStatus",
        "カメラ起動中"
      );

      try {
        const hints = new Map();

        hints.set(
          ZXing.DecodeHintType.POSSIBLE_FORMATS,
          [
            ZXing.BarcodeFormat.QR_CODE,
            ZXing.BarcodeFormat.DATA_MATRIX
          ]
        );

        scannerCodeReader =
          new ZXing.BrowserMultiFormatReader(
            hints
          );

        const devices =
          await scannerCodeReader
            .listVideoInputDevices();

        if (!devices || !devices.length) {
          throw new Error(
            "カメラが見つかりません"
          );
        }

        const backCamera = devices.find(
          function(device) {
            const label = String(
              device.label || ""
            ).toLowerCase();

            return (
              label.includes("back") ||
              label.includes("rear") ||
              label.includes("environment") ||
              label.includes("背面")
            );
          }
        );

        const deviceId = backCamera
          ? backCamera.deviceId
          : devices[devices.length - 1].deviceId;

        scannerCodeReader.decodeFromVideoDevice(
          deviceId,
          "scannerVideo",
          function(result) {
            if (result) {
              handleReadOnlyDecoded(
                result.getText()
              );
            }
          }
        );

        scannerRunning = true;

        stopAnimatedDots("scannerStatus");

        document.getElementById(
          "scannerStatus"
        ).innerText =
          "QRを読み取ってください\n読取件数：" +
          scannedEntries.length + "件";

        /*
         * 現行HTMLと同じく、カメラ起動後に
         * 読取画面まで滑らかに自動スクロールする。
         */
        setTimeout(function() {
          document.getElementById(
            "scannerViewport"
          ).scrollIntoView({
            behavior:"smooth",
            block:"start"
          });
        }, 300);

        setTimeout(
          applyReadOnlyCameraSettings,
          500
        );

        setTimeout(
          applyReadOnlyCameraSettings,
          1200
        );
        setTimeout(
          applyReadOnlyCameraSettings,
          2000
        );
      } catch (error) {
        stopAnimatedDots("scannerStatus");
        scannerRunning = false;
        scannerBusy = false;

        document.getElementById(
          "scannerStatus"
        ).innerText =
          "カメラ起動失敗\n" +
          (error && error.message
            ? error.message
            : String(error));
      }
    }

    async function stopReadOnlyScanner() {
      stopAnimatedDots("scannerStatus");

      if (scannerCodeReader) {
        try {
          scannerCodeReader.reset();
        } catch (error) {}

        scannerCodeReader = null;
      }

      if (scannerStream) {
        scannerStream
          .getTracks()
          .forEach(function(track) {
            track.stop();
          });

        scannerStream = null;
      }

      scannerRunning = false;
    }

    function emitInventoryDataStatusEvent(type, detail) {
      window.dispatchEvent(
        new CustomEvent(
          "inventorydata:" + type,
          {
            detail:detail || {}
          }
        )
      );
    }

    function normalizeLookupKey(value) {
      return String(value || "")
        .normalize("NFKC")
        .trim()
        .replace(/[‐-‒–—―ー−]/g, "-")
        .replace(/\s+/g, "")
        .toLowerCase();
    }

    /*
     * 管理IDの3桁／4桁表記差を吸収する。
     * 例：REC01-001 と REC01-0001 は同じ検索キーにする。
     */
    function normalizeManagedIdKey(value) {
      const normalized =
        normalizeLookupKey(value);

      const matched = normalized.match(
        /^([a-z0-9]+)-(\d+)$/
      );

      if (!matched) return normalized;

      return matched[1] +
        "-" +
        String(Number(matched[2]));
    }

    function isManagedId(value) {
      return /^[A-Za-z0-9]+-\d{3,4}$/.test(
        String(value || "").trim()
      );
    }

    function getFirstItemValue(
      item,
      keyCandidates
    ) {
      if (
        !item ||
        typeof item !== "object"
      ) {
        return "";
      }

      for (
        let index = 0;
        index < keyCandidates.length;
        index++
      ) {
        const key = keyCandidates[index];

        if (
          Object.prototype.hasOwnProperty.call(
            item,
            key
          ) &&
          item[key] !== null &&
          item[key] !== undefined &&
          String(item[key]).trim() !== ""
        ) {
          return String(item[key]).trim();
        }
      }

      return "";
    }

    function createItemMap(
      items,
      keyCandidates
    ) {
      const map = new Map();

      items.forEach(function(item) {
        const key = getFirstItemValue(
          item,
          keyCandidates
        );

        const normalizedKey =
          normalizeLookupKey(key);

        if (normalizedKey) {
          map.set(normalizedKey, item);
        }
      });

      return map;
    }

    function createManagedItemMap(items) {
      const map = new Map();

      items.forEach(function(item) {
        if (
          !item ||
          typeof item !== "object"
        ) {
          return;
        }

        let managedId = getFirstItemValue(
          item,
          [
            "管理ID",
            "管理ＩＤ",
            "管理Id",
            "管理id",
            "管理番号",
            "QR",
            "qr",
            "managementId",
            "id"
          ]
        );

        /*
         * RECデータなどで、機種コードと管理番号が
         * 別項目になっている場合は管理IDを組み立てる。
         */
        const machineCode = getFirstItemValue(
          item,
          [
            "機種コード",
            "機種CD",
            "機種ＣＤ",
            "modelCode",
            "機種"
          ]
        );

        const managementNumber =
          getFirstItemValue(
            item,
            [
              "管理番号",
              "管理No",
              "管理NO",
              "管理Ｎｏ",
              "番号",
              "No",
              "no"
            ]
          );

        if (
          machineCode &&
          managementNumber &&
          !String(managedId || "").includes("-")
        ) {
          managedId =
            machineCode +
            "-" +
            managementNumber;
        }

        if (!managedId) {
          const values = Object.values(item);

          for (
            let index = 0;
            index < values.length;
            index++
          ) {
            const value =
              String(values[index] || "").trim();

            if (isManagedId(value)) {
              managedId = value;
              break;
            }
          }
        }

        const normalizedKey =
          normalizeLookupKey(managedId);

        if (normalizedKey) {
          map.set(normalizedKey, item);

          map.set(
            normalizeManagedIdKey(managedId),
            item
          );
        }
      });

      return map;
    }

    function buildAppInitialDataMaps() {
      individualItemMap =
        createManagedItemMap(
          individualItems
        );

      simpleItemMap =
        createManagedItemMap(
          simpleItems
        );

      recItemMap =
        createManagedItemMap(recItems);

      quantityItemMap = createItemMap(
        quantityItems,
        [
          "品目コード",
          "itemCode",
          "商品コード",
          "コード"
        ]
      );

      quantityStockMap =
        createQuantityStockMap(
          quantityStockBalances
        );

      managedMasterItemMap =
        createManagedItemMap(
          managedMasterItems
        );

      shipmentDestinationItemMap =
        createManagedItemMap(
          shipmentDestinationItems
        );
    }

    function formatShipmentDate(value) {
      if (typeof value !== "string" || !value.trim()) {
        return "不明";
      }

      const date = new Date(value);
      if (Number.isNaN(date.getTime())) {
        return "不明";
      }

      return new Intl.DateTimeFormat("ja-JP", {
        timeZone:"Asia/Tokyo",
        year:"numeric",
        month:"2-digit",
        day:"2-digit"
      }).format(date);
    }

    function getShipmentDestinationDisplay(
      managementId, currentState
    ) {
      const key =
        normalizeLookupKey(
          managementId
        );

      const managedKey =
        normalizeManagedIdKey(
          managementId
        );

      const item =
        shipmentDestinationItemMap.get(key) ||
        shipmentDestinationItemMap.get(
          managedKey
        ) ||
        null;

      if (currentState === "未点検") {
        const info = item && item.returnedAt ? item : {};
        const customerName = String(info.customerName || "").trim();
        const siteName = String(info.siteName || "").trim();
        return {customerName, siteName, hasDestination:Boolean(customerName || siteName),
          text:["返却日：" + formatShipmentDate(info.returnedAt),
            "客先名：" + (customerName || "不明"),
            "現場名：" + (siteName || "不明")].join("\n")};
      }
      if (!item || item.returnedAt) {
        return {
          hasDestination:false,
          customerName:"",
          siteName:"",
          text:"出庫日：不明\n出庫先データがありません"
        };
      }

      const customerName =
        String(
          item.customerName || ""
        ).trim();

      const siteName =
        String(
          item.siteName || ""
        ).trim();

      const hasDestination =
        item.hasDestination === true ||
        Boolean(
          customerName ||
          siteName
        );

      const lines = [
        "出庫日：" + formatShipmentDate(item.shippedAt)
      ];

      if (!hasDestination) {
        lines.push("出庫先データがありません");
      } else {
        if (customerName) {
          lines.push("客先名：" + customerName);
        }

        if (siteName) {
          lines.push("現場名：" + siteName);
        }
      }

      return {
        hasDestination:hasDestination,
        customerName:hasDestination ? customerName : "",
        siteName:hasDestination ? siteName : "",
        text:lines.join("\n")
      };
    }

    window.getShipmentDestinationDisplay =
      getShipmentDestinationDisplay;

    function findManagedItemLocal(qrText) {
      const key =
        normalizeLookupKey(qrText);

      const managedKey =
        normalizeManagedIdKey(qrText);

      if (!key) return null;

      if (
        simpleItemMap.has(key) ||
        simpleItemMap.has(managedKey)
      ) {
        return {
          managementType:"simple",
          item:
            simpleItemMap.get(key) ||
            simpleItemMap.get(managedKey)
        };
      }

      if (
        individualItemMap.has(key) ||
        individualItemMap.has(managedKey)
      ) {
        return {
          managementType:"individual",
          item:
            individualItemMap.get(key) ||
            individualItemMap.get(managedKey)
        };
      }

      if (
        managedMasterItemMap.has(key) ||
        managedMasterItemMap.has(managedKey)
      ) {
        const item =
          managedMasterItemMap.get(key) ||
          managedMasterItemMap.get(managedKey);
        const managementCategory = String(
          getFirstItemValue(item, ["管理区分", "managementType"]) || ""
        ).trim();

        return {
          managementType:
            managementCategory === "数量"
              ? "simple"
              : "individual",
          item:item
        };
      }

      /*
       * REC管理ログはREC専用作業の参照用フォールバック。
       * REC01-001等の通常作業は、個体状態または管理マスタを
       * 優先して個体管理品として扱う。
       */
      if (
        recItemMap.has(key) ||
        recItemMap.has(managedKey)
      ) {
        return {
          managementType:"rec",
          item:
            recItemMap.get(key) ||
            recItemMap.get(managedKey)
        };
      }

      return null;
    }

    /*
     * 状態データ側に名称がない場合だけ、
     * 同じ管理IDの別データから表示名を補完する。
     * 管理区分・状態・検索順には影響させない。
     */
    function getManagedDisplayName(
      qrText,
      primaryItem
    ) {
      const key =
        normalizeLookupKey(qrText);

      const managedKey =
        normalizeManagedIdKey(qrText);

      const candidates = [
        primaryItem,
        simpleItemMap.get(key),
        simpleItemMap.get(managedKey),
        individualItemMap.get(key),
        individualItemMap.get(managedKey),
        recItemMap.get(key),
        recItemMap.get(managedKey),
        managedMasterItemMap.get(key),
        managedMasterItemMap.get(managedKey)
      ];

      const nameKeys = [
        "機種表示",
        "表示名",
        "機種名",
        "機械名",
        "名称",
        "品名",
        "商品名",
        "機種",
        "displayName",
        "name"
      ];

      for (
        let index = 0;
        index < candidates.length;
        index++
      ) {
        const displayName =
          getFirstItemValue(
            candidates[index],
            nameKeys
          );

        if (displayName) {
          return displayName;
        }
      }

      return String(qrText || "名称なし");
    }

    function findQuantityItemLocal(itemCode) {
      const key =
        normalizeLookupKey(itemCode);

      if (!key) return null;

      return quantityItemMap.get(key) || null;
    }

    function makeQuantityStockKeyLocal(
      itemCode,
      location
    ) {
      return (
        normalizeLookupKey(itemCode) +
        "||" +
        String(location || "").trim()
      );
    }

    function createQuantityStockMap(items) {
      const map = new Map();
      const stockByLocation = {};

      (Array.isArray(items) ? items : [])
        .forEach(function(item) {
          const itemCode =
            String(
              item.itemCode || ""
            ).trim();

          const location =
            String(
              item.location || ""
            ).trim();

          if (!itemCode || !location) {
            return;
          }

          const currentStock =
            Number(
              item.currentStock || 0
            );

          map.set(
            makeQuantityStockKeyLocal(
              itemCode,
              location
            ),
            currentStock
          );

          const normalizedCode =
            normalizeLookupKey(
              itemCode
            );

          if (!stockByLocation[normalizedCode]) {
            stockByLocation[normalizedCode] = {};
          }

          stockByLocation[normalizedCode][location] =
            currentStock;
        });

      /*
       * マスタから選ぶ画面の既存モジュールへ、
       * 品目コード×拠点別現在庫を公開する。
       */
      window.quantityStockByLocation =
        stockByLocation;

      if (
        typeof window
          .refreshIrregularQuantityStockInfo ===
          "function"
      ) {
        window
          .refreshIrregularQuantityStockInfo();
      }

      return map;
    }

    function getQuantityCurrentStock(
      itemCode,
      location
    ) {
      return Number(
        quantityStockMap.get(
          makeQuantityStockKeyLocal(
            itemCode,
            location
          )
        ) || 0
      );
    }

    function openInventoryDb() {
      return new Promise(
        function(resolve, reject) {
          const request = indexedDB.open(
            INVENTORY_DB_NAME,
            1
          );

          request.onupgradeneeded =
            function(event) {
              const db =
                event.target.result;

              if (
                !db.objectStoreNames.contains(
                  INVENTORY_STORE_NAME
                )
              ) {
                db.createObjectStore(
                  INVENTORY_STORE_NAME
                );
              }
            };

          request.onsuccess =
            function(event) {
              resolve(event.target.result);
            };

          request.onerror =
            function(event) {
              reject(event.target.error);
            };
        }
      );
    }

    async function saveInventoryCache() {
      const db = await openInventoryDb();

      const cacheData = {
        updatedAt:
          new Date().toISOString(),
        individualItems:individualItems,
        simpleItems:simpleItems,
        recItems:recItems,
        quantityItems:quantityItems,
        quantityInspectionBalances:quantityInspectionBalances,
        quantityStockBalances:quantityStockBalances,
        managedMasterItems:managedMasterItems,
        shipmentDestinationItems:shipmentDestinationItems,
        managedMasterRevision:managedMasterRevision
      };

      return new Promise(
        function(resolve, reject) {
          const transaction = db.transaction(
            INVENTORY_STORE_NAME,
            "readwrite"
          );

          const request = transaction
            .objectStore(INVENTORY_STORE_NAME)
            .put(
              cacheData,
              INVENTORY_CACHE_KEY
            );

          request.onsuccess = function() {
            resolve(cacheData);
          };

          request.onerror = function(event) {
            reject(event.target.error);
          };

          transaction.oncomplete = function() {
            db.close();
          };
        }
      );
    }

    async function loadInventoryCache() {
      const db = await openInventoryDb();

      return new Promise(
        function(resolve, reject) {
          const transaction = db.transaction(
            INVENTORY_STORE_NAME,
            "readonly"
          );

          const request = transaction
            .objectStore(INVENTORY_STORE_NAME)
            .get(INVENTORY_CACHE_KEY);

          request.onsuccess = function() {
            resolve(request.result || null);
          };

          request.onerror = function(event) {
            reject(event.target.error);
          };

          transaction.oncomplete = function() {
            db.close();
          };
        }
      );
    }

    async function restoreInventoryCache() {
      try {
        const cache =
          await loadInventoryCache();

        if (!cache) return null;

        individualItems = Array.isArray(
          cache.individualItems
        ) ? cache.individualItems : [];

        simpleItems = Array.isArray(
          cache.simpleItems
        ) ? cache.simpleItems : [];

        recItems = Array.isArray(
          cache.recItems
        ) ? cache.recItems : [];

        quantityItems = Array.isArray(
          cache.quantityItems
        ) ? cache.quantityItems : [];

        quantityInspectionBalances = Array.isArray(
          cache.quantityInspectionBalances
        ) ? cache.quantityInspectionBalances : [];

        quantityStockBalances = Array.isArray(
          cache.quantityStockBalances
        ) ? cache.quantityStockBalances : [];

        managedMasterItems = Array.isArray(
          cache.managedMasterItems
        ) ? cache.managedMasterItems : [];

        shipmentDestinationItems = Array.isArray(
          cache.shipmentDestinationItems
        ) ? cache.shipmentDestinationItems : [];

        managedMasterRevision =
          managedMasterItems.length > 0
            ? String(
                cache.managedMasterRevision ||
                ""
              ).trim()
            : "";

        buildAppInitialDataMaps();
        appInitialDataLoaded = true;
        renderCancelSendButton();

        return cache;

      } catch (error) {
        console.warn(
          "在庫データキャッシュ復元失敗",
          error
        );

        return null;
      }
    }

    function mergeCurrentStateRowsIntoItems(
      items,
      stateRows
    ) {
      const sourceItems =
        Array.isArray(items)
          ? items
          : [];

      const sourceRows =
        Array.isArray(stateRows)
          ? stateRows
          : [];

      const itemMap = new Map();

      sourceItems.forEach(function(item) {
        const managementId =
          getFirstItemValue(
            item,
            [
              "管理ID",
              "管理ＩＤ",
              "管理番号"
            ]
          );

        const key =
          normalizeManagedIdKey(
            managementId
          );

        if (key) {
          itemMap.set(key, item);
        }
      });

      sourceRows.forEach(function(row) {
        if (!Array.isArray(row)) return;

        const managementId =
          String(row[0] || "").trim();

        if (!managementId) return;

        const state =
          String(row[1] || "").trim();

        const location =
          String(row[2] || "").trim();

        const key =
          normalizeManagedIdKey(
            managementId
          );

        const existing =
          itemMap.get(key);

        if (existing) {
          existing["状態"] = state;
          existing["現在状態"] = state;
          existing["現在拠点"] = location;
          existing["拠点"] = location;
          return;
        }

        const added = {
          "管理ID":managementId,
          "状態":state,
          "現在状態":state,
          "現在拠点":location,
          "拠点":location
        };

        sourceItems.push(added);
        itemMap.set(key, added);
      });

      return sourceItems;
    }

    // 起動中の2応答を、受信順や fetchedAt ではなく全IDの実値で照合。
    // 取得時刻は応答生成時のため、状態を読んだ順序の保証には使わない。
    function startupStateSnapshot_(result, light) {
      if (!result || !result.counts) return null;
      const makeMap = function(items, count) {
        if (!Array.isArray(items) || count !== items.length) return null;
        const map = new Map();
        const normalizedIds = new Set();
        for (const item of items) {
          if (light ? !Array.isArray(item) || item.length !== 3 :
              !item || typeof item !== "object" || Array.isArray(item)) return null;
          const id = light ? String(item[0] || "").trim() :
            getFirstItemValue(item, ["管理ID", "管理ＩＤ", "管理番号"]);
          const normalizedId = normalizeManagedIdKey(id);
          if (!id || !normalizedId || map.has(id) || normalizedIds.has(normalizedId)) return null;
          normalizedIds.add(normalizedId);
          if (!light &&
              (!["現在状態", "状態"].some(key => Object.prototype.hasOwnProperty.call(item, key)) ||
               !["現在拠点", "拠点"].some(key => Object.prototype.hasOwnProperty.call(item, key)))) return null;
          const state = light ? String(item[1] || "").trim() :
            getFirstItemValue(item, ["現在状態", "状態"]);
          const location = light ? String(item[2] || "").trim() :
            getFirstItemValue(item, ["現在拠点", "拠点"]);
          map.set(id, JSON.stringify([state, location]));
        }
        return map;
      };
      const individual = makeMap(light ? result.individualStates : result.individualItems,
        result.counts.individual);
      const simple = makeMap(light ? result.simpleStates : result.simpleItems,
        result.counts.simple);
      return individual && individual.size && simple ? [individual, simple] : null;
    }

    function startupStateSnapshotsEqual_(a, b) {
      return Boolean(a && b && a.every(function(map, index) {
        const other = b[index];
        return map.size === other.size &&
          Array.from(map).every(function(entry) {
            return other.get(entry[0]) === entry[1];
          });
      }));
    }

    async function loadCurrentStateData(startupComparison) {
      if (currentStateDataLoading) {
        return false;
      }

      currentStateDataLoading = true;
      const readEpoch = inventoryMutationEpoch;

      try {
        let response = null;
        let responseText = "";

        response = await fetchWithRetry(
          GAS_URL +
            "?t=" + Date.now() +
            "&stateRequest=1",
          {
              method:"POST",
              headers:{
                "Content-Type":"text/plain"
              },
              cache:"no-store",
              body:JSON.stringify({
                action:"getCurrentStateData"
              })
            }
        );

        responseText =
          await response.text();

        let result = null;

        try {
          result =
            JSON.parse(responseText);
        } catch (error) {
          throw new Error(
            "現在状態データの解析に失敗しました"
          );
        }

        if (!result.success && !result.ok) {
          throw new Error(
            result.error ||
            result.message ||
            "現在状態データを取得できませんでした"
          );
        }

        if (readEpoch !== inventoryMutationEpoch) {
          pendingInventoryRefresh = true;
          return false;
        }
        if (startupComparison) {
          startupComparison.light = startupStateSnapshot_(result, true);
        }

        individualItems =
          mergeCurrentStateRowsIntoItems(
            individualItems,
            result.individualStates
          );

        simpleItems =
          mergeCurrentStateRowsIntoItems(
            simpleItems,
            result.simpleStates
          );

        buildAppInitialDataMaps();
        applyPendingInventoryStateOverlays_();
        currentStateDataLoaded = true;
        renderCancelSendButton();

        emitInventoryDataStatusEvent(
          "ready",
          {
            updatedAt:
              result.fetchedAt ||
              new Date().toISOString()
          }
        );

        void saveInventoryCache()
          .catch(function(error) {
            console.warn(
              "現在状態キャッシュ保存失敗",
              error
            );
          });

        return true;

      } catch (error) {
        console.error(
          "現在状態データ取得失敗",
          error
        );

        return false;

      } finally {
        currentStateDataLoading = false;
      }
    }

    function loadAppInitialData(showLoading, startupComparison, backgroundOnly) {
      if (inventoryFullReadInFlight) return Promise.resolve(false);
      const read = loadAppInitialDataOnce_(showLoading, startupComparison, backgroundOnly);
      inventoryFullReadInFlight = read;
      const clear = function() {
        if (inventoryFullReadInFlight === read) inventoryFullReadInFlight = null;
      };
      read.then(clear, clear);
      return read;
    }

    async function loadAppInitialDataOnce_(
      showLoading,
      startupComparison,
      backgroundOnly
    ) {
      if (appInitialDataLoading) {
        return false;
      }

      appInitialDataLoading = true;
      const readEpoch = inventoryMutationEpoch;
      appInitialDataError = "";

      if (showLoading) {
        emitInventoryDataStatusEvent("loading");
      }

      try {
        let response = null;
        let responseText = "";

        response = await fetchWithRetry(
          GAS_URL +
            "?t=" + Date.now() +
            "&fullRequest=1",
          {
              method:"POST",
              headers:{
                "Content-Type":"text/plain"
              },
              cache:"no-store",
              body:JSON.stringify({
                action:"getAppInitialData",
                initialDataVersion:"status-light-v2",
                inventoryPayloadVersion:"compact-fields-v1",

                /*
                 * 索引と一緒に保存したrevisionを送る。
                 * 索引がない場合は空文字を送り、
                 * GASから最新索引を受け取る。
                 */
                clientManagedMasterRevision:
                  managedMasterItems.length > 0
                    ? managedMasterRevision
                    : ""
              })
            }
        );

        responseText =
          await response.text();

        let result = null;

        try {
          result = JSON.parse(responseText);
        } catch (error) {
          throw new Error(
            "在庫データの解析に失敗しました"
          );
        }

        if (!result.success && !result.ok) {
          throw new Error(
            result.error ||
            result.message ||
            "初期データを取得できませんでした"
          );
        }

        const merged = readEpoch !== inventoryMutationEpoch &&
          backgroundOnly === true && mergeableBackgroundResponse_(readEpoch, result);
        if (readEpoch !== inventoryMutationEpoch && !merged) {
          pendingInventoryRefresh = true;
          return false;
        }
        const acceptedEpoch = inventoryMutationEpoch;
        if (startupComparison) {
          startupComparison.full = startupStateSnapshot_(result, false);
        }

        individualItems = Array.isArray(
          result.individualItems
        ) ? result.individualItems : [];

        simpleItems = Array.isArray(
          result.simpleItems
        ) ? result.simpleItems : [];

        recItems = Array.isArray(
          result.recItems
        ) ? result.recItems : [];

        quantityItems = Array.isArray(
          result.quantityItems
        ) ? result.quantityItems : [];

        quantityInspectionBalances = Array.isArray(
          result.quantityInspectionBalances
        ) ? result.quantityInspectionBalances : [];

        quantityStockBalances = Array.isArray(
          result.quantityStockBalances
        ) ? result.quantityStockBalances : [];

        shipmentDestinationItems = Array.isArray(
          result.shipmentDestinationItems
        ) ? result.shipmentDestinationItems : [];

        const responseManagedMasterRevision =
          String(
            result.managedMasterRevision ||
            ""
          ).trim();

        /*
         * revision不一致でGASが索引を返した場合だけ、
         * 索引とrevisionを同時に更新する。
         *
         * revision一致で索引が省略された場合は、
         * IndexedDBから復元した索引を維持する。
         */
        if (
          result.managedMasterIncluded !== false
        ) {
          const returnedManagedMasterItems =
            Array.isArray(
              result.managedMasterItems
            )
              ? result.managedMasterItems
              : [];

          if (
            returnedManagedMasterItems.length === 0
          ) {
            throw new Error(
              "最新の索引が空です"
            );
          }

          managedMasterItems =
            returnedManagedMasterItems;

          managedMasterRevision =
            responseManagedMasterRevision;

        } else if (
          responseManagedMasterRevision &&
          managedMasterItems.length > 0
        ) {
          managedMasterRevision =
            responseManagedMasterRevision;
        }

        buildAppInitialDataMaps();
        applyPendingInventoryStateOverlays_();
        appInitialDataLoaded = true;
        currentStateDataLoaded = true;
        renderCancelSendButton();

        const cache =
          await saveInventoryCache();

        if (acceptedEpoch !== inventoryMutationEpoch) {
          pendingInventoryRefresh = true;
          return false;
        }
        if (merged) mergedBackgroundReadEpoch = acceptedEpoch;
        emitInventoryDataStatusEvent(
          "ready",
          {updatedAt:cache.updatedAt}
        );

        lastInventoryRefreshAt = Date.now();
        pendingInventoryRefresh = false;

        return true;

      } catch (error) {
        appInitialDataError =
          error && error.message
            ? error.message
            : String(error);

        console.error(
          "在庫データ取得失敗",
          error
        );

        emitInventoryDataStatusEvent(
          "error",
          {
            message:appInitialDataError,
            hasCachedData:appInitialDataLoaded
          }
        );

        return false;

      } finally {
        appInitialDataLoading = false;
        renderAppUpdateNotice();
      }
    }

    async function initializeInventoryDataFoundation() {
      const cache =
        await restoreInventoryCache();

      if (cache) {
        emitInventoryDataStatusEvent("loading");

        /*
         * 起動高速化：
         * 軽量な現在状態取得と全体同期を同時に開始する。
         *
         * ① 現在状態が先に完了した時点で受付を開始可能にする。
         * ② 全体同期はバックグラウンドで継続する。
         * ③ 全ID・状態・拠点が一致し、途中で送信操作もなければ終了。
         *    不一致・取得失敗・送信操作時は従来どおり再取得する。
         */
        const startupComparison = {light:null, full:null};
        const startedMutationEpoch = inventoryMutationEpoch;
        const startedDuringMutation = wizardSendBusy || quantityInspectionBusy;
        const currentStatePromise =
          loadCurrentStateData(startupComparison);

        const fullDataPromise =
          loadAppInitialData(false, startupComparison);

        const currentStateReady =
          await currentStatePromise;

        if (currentStateReady) {
          startScannerAfterInventoryReady();
        } else {
          const fullDataReady =
            await fullDataPromise;

          if (fullDataReady) {
            startScannerAfterInventoryReady();
          }
        }

        void (async function() {
          try {
            const fullDataReady =
              await fullDataPromise;

            /*
             * 初回の現在状態取得がまだ終わっている最中に
             * ③を開始すると currentStateDataLoading で弾かれるため、
             * 必ず①の終了も待つ。
             */
            await currentStatePromise;

            if (!fullDataReady || startedMutationEpoch !== inventoryMutationEpoch) {
              return;
            }

            if (currentStateReady &&
                !startedDuringMutation &&
                startedMutationEpoch === inventoryMutationEpoch &&
                !wizardSendBusy && !quantityInspectionBusy &&
                startupStateSnapshotsEqual_(startupComparison.light, startupComparison.full)) {
              return;
            }

            const finalStateReady =
              await loadCurrentStateData();

            if (finalStateReady) {
              startScannerAfterInventoryReady();
            }
          } catch (error) {
            console.warn(
              "起動後の最終現在状態更新に失敗",
              error
            );
          }
        })();

        return;
      }

      /*
       * 初回端末などキャッシュが存在しない場合は、
       * 現在状態だけでは機種名・管理区分等が不足するため
       * 従来どおり全体同期を待ってから使用可能にする。
       */
      await loadAppInitialData(true);
      startScannerAfterInventoryReady();
    }

    /*
     * 初期データ取得中にウィザードを完了した場合も、
     * 取得完了後に通常受付のカメラを自動で開始する。
     */
    function startScannerAfterInventoryReady() {
      if (
        appInitialDataLoaded &&
        wizardState.currentStep === "complete" &&
        wizardState.mode === "検品"
      ) {
        prepareQuantityInspectionArea();
        return;
      }

      if (
        currentStateDataLoaded &&
        wizardState.currentStep === "complete" &&
        wizardState.receptionType === "normal" &&
        wizardState.mode !== "検品" &&
        !scannerRunning
      ) {
        startReadOnlyScanner();
      }
    }

    /*
     * 現行HTMLの各処理は、mode・location・user・recTarget・recDateを
     * getElementById()で参照している。移植中も既存処理を書き換えずに
     * 利用できるよう、ウィザード確定値を同じIDのフィールドへ同期する。
     */
    function syncWizardSettingsToLegacyFields(settings) {
      const modeSelect =
        document.getElementById("mode");

      modeSelect.innerHTML = "";

      const modeOption =
        document.createElement("option");

      modeOption.value = settings.mode || "";
      modeOption.textContent = settings.mode || "";
      modeOption.selected = true;
      modeSelect.appendChild(modeOption);

      document.getElementById("location").value =
        settings.location || "";

      document.getElementById("user").value =
        settings.user || "";

      document.getElementById("recTarget").value =
        settings.recTarget || "騒音計";

      document.getElementById("recDate").value =
        settings.recDate || "";
    }

   function goBackFromCurrentStep() {
     if (wizardSendBusy || wizardSendResultUnknown) return;
     if (wizardPostSendBusy || (wizardPendingPhotoSave && wizardPendingPhotoSave.saveAttempted && !wizardPendingPhotoSave.saveConfirmed)) return;
  const currentStep =
    wizardState.currentStep;

  /*
   * 前回設定確認
   * ↓
   * 受付方法
   */
  if (
    currentStep ===
    "previous"
  ) {
    showStep(
      "reception"
    );
    return;
  }

  /*
   * 作業区分
   *
   * 前回設定がある場合は
   * 前回設定確認へ戻る。
   *
   * 前回設定がない場合は
   * 受付方法へ戻る。
   */
  if (
    currentStep ===
    "mode"
  ) {
    if (
      wizardState.hasPreviousSettings
    ) {
      showStep(
        "previous"
      );
      return;
    }

    showStep(
      "reception"
    );
    return;
  }

  /*
   * 拠点
   * ↓
   * 作業区分
   */
  if (
    currentStep ===
    "location"
  ) {
    showStep(
      "mode"
    );
    return;
  }

  /*
   * 担当者
   * ↓
   * 拠点
   */
  if (
    currentStep ===
    "user"
  ) {
    showStep(
      "location"
    );
    return;
  }

  /*
   * REC追加設定
   *
   * 前回設定を使用した場合は
   * 作業区分へ戻る。
   *
   * 前回設定を変更した場合は
   * 担当者へ戻る。
   */
  if (
    currentStep ===
    "rec"
  ) {
    if (
      wizardState.usePreviousSettings
    ) {
      showStep(
        "mode"
      );
      return;
    }

    showStep(
      "user"
    );
    return;
  }

  /*
   * 設定完了画面から戻る。
   */
  if (
    currentStep ===
    "complete"
  ) {
    stopReadOnlyScanner();

    showStep(
      wizardState.lastInputStep ||
      "user"
    );
  }
}

    function resetWizard() {
      resetWizardReturnMemoState();

  wizardSendResultUnknown = false;
  const sendButton = document.getElementById("wizardSendBatchButton");
  if (sendButton) {
    sendButton.disabled = false;
    sendButton.innerText = "読取分をまとめて送信";
  }

  stopReadOnlyScanner();

  wizardIrregularRecord = null;
  wizardIrregularDetected = null;
  quantityInspectionSelections = [];
  quantityInspectionBusy = false;
  document.getElementById("quantityInspectionArea").hidden = true;
  wizardPostSendContext = null;
  wizardSelectedPhotos = [];
  wizardCurrentSlipInfo = null;
  invalidateWizardSlipAnalysis();
  wizardPendingPhotoSave = null;
  
  document.getElementById("wizardIrregularArea").hidden = true;
  document.getElementById("wizardRecMemoArea").hidden = true;
  document.getElementById("wizardPhotoArea").hidden = true;
  document.getElementById("wizardPhotoTitleArea").hidden = true;

  scannedEntries = [];
  pendingWizardQuantityRecord = null;
  hideWizardQuantityInput();
  renderScannerResults();

  wizardState.receptionType = "";
  wizardState.receptionLabel = "";

  wizardState.mode = "";
  wizardState.modeLabel = "";

  wizardState.location = "";
  wizardState.user = "";

  wizardState.recTarget = "";
  wizardState.recDate = "";

  wizardState.previousLocation = "";
  wizardState.previousUser = "";

  wizardState.hasPreviousSettings =
    false;

  wizardState.usePreviousSettings =
    false;

  wizardState.lastInputStep =
    "user";

  wizardState.currentStep =
    "reception";

  document.getElementById(
    "wizardRecDate"
  ).value = "";

  document.getElementById(
    "wizardRecDateBox"
  ).classList.add(
    "hidden"
  );

  showStep(
    "reception"
  );
}
  document
  .querySelectorAll(
    "[data-reception-type]"
  )
  .forEach(
    function(button) {
      button.addEventListener(
        "click",
        function() {
          selectReceptionType(
            button.dataset
              .receptionType
          );
        }
      );
    }
  );

document
  .getElementById(
    "usePreviousSettingsButton"
  )
  .addEventListener(
    "click",
    usePreviousSettings
  );

document
  .getElementById(
    "changePreviousSettingsButton"
  )
  .addEventListener(
    "click",
    changePreviousSettings
  );

document
  .getElementById(
    "confirmRecButton"
  )
  .addEventListener(
    "click",
    confirmRecSettings
  );

document
  .getElementById(
    "headerBackButton"
  )
  .addEventListener(
    "click",
    goBackFromCurrentStep
  );

document
  .getElementById(
    "restartButton"
  )
  .addEventListener(
    "click",
    function() {
      if (wizardSendBusy) return;
      if (wizardPostSendBusy || (wizardPendingPhotoSave && wizardPendingPhotoSave.saveAttempted && !wizardPendingPhotoSave.saveConfirmed)) return;
      if (
        wizardState.currentStep ===
        "reception"
      ) {
        resetWizard();
        return;
      }

      const confirmed =
        confirm(
          "設定を最初からやり直しますか？"
        );

      if (!confirmed) {
        return;
      }

      resetWizard();
    }
  );

document
  .getElementById(
    "cancelLastScanButton"
  )
  .addEventListener(
    "click",
    cancelLastScan
  );

document
  .getElementById(
    "resetAllScansButton"
  )
  .addEventListener(
    "click",
    resetAllScans
  );

document
  .getElementById(
    "addQuantityButton"
  )
  .addEventListener(
    "click",
    addWizardQuantityItem
  );

document
  .getElementById(
    "cancelQuantityButton"
  )
  .addEventListener(
    "click",
    cancelWizardQuantityInput
  );

document
  .querySelectorAll(
    'input[name="wizardReturnMemoType"]'
  )
  .forEach(function(radio) {
    radio.addEventListener(
      "change",
      updateWizardReturnMemoInput
    );
  });

document
  .getElementById(
    "wizardConfirmReturnMemoButton"
  )
  .addEventListener(
    "click",
    confirmWizardReturnMemo
  );

document
  .getElementById(
    "wizardCancelReturnMemoButton"
  )
  .addEventListener(
    "click",
    function() {
      resetWizardReturnMemoState();
      setTemporaryScannerStatus(
        "返却内容の確認を中止しました\n読取内容は残っています",
        1200
      );
    }
  );

document
  .getElementById(
    "wizardSendBatchButton"
  )
  .addEventListener(
    "click",
    sendWizardBatch
  );

document
  .getElementById("wizardPostSendCancelButton")
  .addEventListener("click", cancelLastSuccessfulSend);

document.getElementById("quantityInspectionAddButton")
  .addEventListener("click", addQuantityInspectionItem);
document.getElementById("quantityInspectionSendButton")
  .addEventListener("click", sendQuantityInspection);
document.getElementById("quantityInspectionCancelSendButton")
  .addEventListener("click", cancelLastSuccessfulSend);

document.getElementById("wizardPhotoCameraButton").addEventListener("click", function() {
  document.getElementById("wizardPhotoCameraInput").click();
});
document.getElementById("wizardPhotoLibraryButton").addEventListener("click", function() {
  document.getElementById("wizardPhotoLibraryInput").click();
});
document.getElementById("wizardPhotoCameraInput").addEventListener("change", function(event) {
  addWizardPhotos(event.target.files); event.target.value = "";
});
document.getElementById("wizardPhotoLibraryInput").addEventListener("change", function(event) {
  addWizardPhotos(event.target.files); event.target.value = "";
});
document.querySelectorAll('input[name="wizardIrregularSlipChoice"]').forEach(function(radio) {
  radio.addEventListener("change", function() {
    if (!radio.checked || wizardPostSendBusy || !wizardPostSendContext ||
        !wizardPostSendContext.isIrregular ||
        (wizardPendingPhotoSave && wizardPendingPhotoSave.saveAttempted)) return;
    invalidateWizardSlipAnalysis();
  });
});
document.getElementById("wizardClearPhotosButton").addEventListener("click", clearWizardPhotos);
document.getElementById("wizardSavePhotosButton").addEventListener("click", prepareWizardPhotoSave);
document.getElementById("wizardSkipPhotosButton").addEventListener("click", function() {
  if (wizardPostSendBusy || (wizardPendingPhotoSave && wizardPendingPhotoSave.saveAttempted)) return;
  resumeWizardContinuousScan("写真なしで完了 ✔\n続けてQRを読み取れます");
});
document.getElementById("wizardConfirmPhotoTitleButton").addEventListener("click", confirmWizardPhotoTitle);
document.getElementById("wizardBackToPhotosButton").addEventListener("click", function() {
  if (wizardPostSendBusy || (wizardPendingPhotoSave && wizardPendingPhotoSave.saveAttempted)) return;
  if (wizardCurrentSlipInfo) {
    wizardCurrentSlipInfo.customerName = document.getElementById("wizardPhotoCustomerName").value;
    wizardCurrentSlipInfo.siteName = document.getElementById("wizardPhotoSiteName").value;
    wizardCurrentSlipInfo.confirmedTitle = buildWizardPhotoTitle(wizardCurrentSlipInfo.customerName, wizardCurrentSlipInfo.siteName);
  }
  document.getElementById("wizardPhotoTitleArea").hidden = true;
  document.getElementById("wizardPhotoArea").hidden = false;
  scrollToWizardPostSend("wizardPhotoArea");
});
document.getElementById("wizardSaveRecMemoButton").addEventListener("click", saveWizardRecMemo);
document.getElementById("wizardSkipRecMemoButton").addEventListener("click", function() {
  resumeWizardContinuousScan("REC追記なしで完了 ✔\n続けてQRを読み取れます");
});
document.getElementById("wizardConfirmIrregularButton").addEventListener("click", confirmWizardIrregularInput);
document.getElementById("wizardCancelIrregularButton").addEventListener("click", function() {
  if (confirm("イレギュラー受付を取り消して最初に戻りますか？")) {
    finishWizardIrregularFlow();
  }
});

function canRefreshInventoryAutomatically() {
  return (
    !appInitialDataLoading &&
    !wizardSendBusy &&
    !wizardPostSendBusy &&
    !scannerBusy &&
    scannedEntries.length === 0 &&
    quantityInspectionSelections.length === 0
  );
}

function isAutomaticReloadSafe() {
  const reception = document.getElementById("receptionStep");
  const postSendArea = document.getElementById("wizardPostSendArea");

  return (
    wizardState.currentStep === "reception" &&
    Boolean(reception && reception.classList.contains("isActive")) &&
    !document.querySelector("dialog[open], [aria-modal='true']:not([hidden])") &&
    !appInitialDataLoading &&
    !wizardSendBusy &&
    !wizardSendResultUnknown &&
    !wizardPostSendBusy &&
    !quantityInspectionBusy &&
    !scannerRunning &&
    !scannerBusy &&
    scannedEntries.length === 0 &&
    quantityInspectionSelections.length === 0 &&
    !pendingWizardQuantityRecord &&
    !wizardIrregularRecord &&
    !wizardPostSendContext &&
    wizardSelectedPhotos.length === 0 &&
    !wizardPendingPhotoSave &&
    !(postSendArea && postSendArea.hidden === false)
  );
}

function reloadAppWithCacheBust(requiredVersion) {
  const url = new URL(window.location.href);
  if (requiredVersion) url.searchParams.set("requiredVersion", requiredVersion);
  url.searchParams.set("v", String(Date.now()));
  window.location.replace(url.toString());
}

function tryRequiredAppReload() {
  if (!latestAppVersionRequired || !latestAppVersion ||
      latestAppVersion === APP_BUILD_VERSION || !isAutomaticReloadSafe()) return false;
  const url = new URL(window.location.href);
  // 同じ必須版の再読込を繰り返さない。未反映の場合は更新ボタンを残す。
  if (url.searchParams.get("requiredVersion") === latestAppVersion) return false;
  reloadAppWithCacheBust(latestAppVersion);
  return true;
}

function renderAppUpdateNotice() {
  if (tryRequiredAppReload()) return;
  let notice = document.getElementById("appUpdateNotice");
  const reception = document.getElementById("receptionStep");
  const show = latestAppVersion &&
    latestAppVersion !== APP_BUILD_VERSION &&
    (latestAppVersionRequired || latestAppVersion !== dismissedAppVersion) &&
    isAutomaticReloadSafe();

  if (!show || !reception) {
    if (notice) notice.hidden = true;
    return;
  }

  if (!notice) {
    notice = document.createElement("section");
    notice.id = "appUpdateNotice";
    notice.setAttribute("aria-label", "アプリの更新");
    notice.style.cssText = "margin:0 0 16px;padding:14px;border:1px solid #d7aa36;border-radius:10px;background:#fff7df;color:#332700;";
    const message = document.createElement("p");
    message.id = "appUpdateNoticeMessage";
    message.setAttribute("role", "status");
    message.style.cssText = "margin:0 0 10px;font-weight:700;line-height:1.5;";
    message.textContent = "新しいバージョンがあります。アップデートしてください。";
    const actions = document.createElement("div");
    actions.style.cssText = "display:flex;gap:8px;flex-wrap:wrap;";

    const update = document.createElement("button");
    update.type = "button";
    update.textContent = "今すぐ更新";
    update.style.cssText = "flex:1;min-width:120px;min-height:44px;border:0;border-radius:8px;background:#1764b0;color:#fff;font-weight:700;font-size:16px;";
    update.addEventListener("click", function() {
      if (!isAutomaticReloadSafe()) {
        renderAppUpdateNotice();
        return;
      }
      update.disabled = true;
      reloadAppWithCacheBust();
    });

    const later = document.createElement("button");
    later.type = "button";
    later.id = "appUpdateNoticeLater";
    later.textContent = "あとで";
    later.style.cssText = "min-width:84px;min-height:44px;border:1px solid #b5b5b5;border-radius:8px;background:#fff;color:#333;font-size:16px;";
    later.addEventListener("click", function() {
      dismissedAppVersion = latestAppVersion;
      notice.hidden = true;
    });

    actions.append(update, later);
    notice.append(message, actions);
    reception.prepend(notice);
  }

  const message = document.getElementById("appUpdateNoticeMessage");
  const later = document.getElementById("appUpdateNoticeLater");
  if (message) message.textContent = latestAppVersionRequired
    ? "必須アップデートがあります。今すぐ更新してください。"
    : "新しいバージョンがあります。アップデートしてください。";
  if (later) later.hidden = latestAppVersionRequired;
  notice.hidden = false;
}

/* GitHub Pagesの静的JSONのみ確認。GAS/在庫登録には通信しない。 */
async function checkAppVersion() {
  if (document.visibilityState === "hidden" || appVersionCheckInFlight ||
      Date.now() - lastAppVersionCheckAt < 3000) {
    renderAppUpdateNotice();
    return;
  }
  appVersionCheckInFlight = true;
  lastAppVersionCheckAt = Date.now();
  let timeout;
  try {
    const controller = new AbortController();
    timeout = setTimeout(function() { controller.abort(); }, 5000);
    const response = await fetch("./version.json?t=" + Date.now(), {
      cache: "no-store",
      signal: controller.signal
    });
    if (!response.ok) throw new Error("HTTP " + response.status);
    const data = await response.json();
    const version = typeof data.version === "string" ? data.version.trim() : "";
    if (!version || version.length > 120) throw new Error("versionが不正です");

    if (latestAppVersion !== version) dismissedAppVersion = "";
    latestAppVersion = version;
    latestAppVersionRequired = data.required === true;
    renderAppUpdateNotice();

    // 長時間離席後の従来の再読込は、最新版で安全な場合だけ維持する。
    // 通常更新は本人の操作、必須更新は安全な受付画面で一度だけ再読込。
    if (pendingAutoReload && version === APP_BUILD_VERSION && isAutomaticReloadSafe()) {
      pendingAutoReload = false;
      reloadAppWithCacheBust();
    }
  } catch (error) {
    // オフラインでも既存の在庫アプリを止めない。
    console.warn("アプリ更新確認失敗", error);
  } finally {
    if (timeout) clearTimeout(timeout);
    appVersionCheckInFlight = false;
  }
}

function startAppVersionCheckTimer() {
  if (appVersionCheckTimer) clearInterval(appVersionCheckTimer);
  void checkAppVersion();
  appVersionCheckTimer = setInterval(checkAppVersion, APP_VERSION_CHECK_MS);
}

document.addEventListener("visibilitychange", function() {
  if (document.visibilityState === "hidden") {
    lastHiddenTime = Date.now();
    return;
  }
  if (document.visibilityState !== "visible") return;
  const elapsed = lastHiddenTime === null ? 0 : Date.now() - lastHiddenTime;
  lastHiddenTime = null;
  dismissedAppVersion = "";
  if (elapsed >= AUTO_RELOAD_MINUTES * 60 * 1000) pendingAutoReload = true;
  renderAppUpdateNotice();
  void checkAppVersion();
});

window.addEventListener("pageshow", function(event) {
  if (event.persisted) {
    dismissedAppVersion = "";
    renderAppUpdateNotice();
    void checkAppVersion();
  }
});


renderButtons();
resetWizard();
restoreLastSuccessfulSend();
initializeInventoryDataFoundation();
startAppVersionCheckTimer();

/*
 * 一時的な実機通信テスト。URLに ?errorLogTest=1 があるときだけ表示。
 * 在庫登録APIは呼ばず、エラー記録専用APIのみ送信する。
 */
if (new URLSearchParams(window.location.search).get("errorLogTest") === "1") {
  const testArea = document.createElement("section");
  testArea.style.cssText = "margin:24px 12px;padding:16px;border:2px solid #777;border-radius:10px";
  const testButton = document.createElement("button");
  testButton.type = "button";
  testButton.textContent = "エラーログ通信テスト（在庫変更なし）";
  testButton.style.cssText = "display:block;width:100%;padding:14px;font-size:16px";
  const testStatus = document.createElement("p");
  testStatus.textContent = "このテストでは出庫・返却を登録しません。";
  testButton.addEventListener("click", async function() {
    testButton.disabled = true;
    const sendId = "MOBILE-ERROR-TEST-" + Date.now();
    const payload = {
      sendId,
      records:[{qr:"TEST-ONLY",mode:"通信テスト",user:"実機テスト",location:"テスト"}]
    };
    queueBatchErrors_(payload, {
      ok:false,failedCount:1,
      results:[{index:0,ok:false,message:"実機テスト用の意図的な失敗"}]
    }, null);
    testStatus.textContent = "記録ID: " + sendId + ":0 ／送信中。記録の成否はシートで確認します。";
    try {
      await flushBatchErrors_();
    } finally {
      testButton.disabled = false;
    }
  });
  testArea.appendChild(testButton);
  testArea.appendChild(testStatus);
  document.body.appendChild(testArea);
}
