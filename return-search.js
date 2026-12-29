(() => {
  'use strict';
  const dialog = document.createElement('dialog');
  dialog.id = 'returnLookup';
  dialog.setAttribute('aria-labelledby','rlTitle');
  dialog.innerHTML = `
    <style>
    #returnLookup{margin:0 auto;padding:0;border:0;width:100%;max-width:430px;height:100%;max-height:100%;background:var(--background);color:inherit;overscroll-behavior:contain}
    #returnLookup::backdrop{background:var(--background)}
    #returnLookup [hidden]{display:none!important}
    #returnLookup .scannerResultItem>div{min-width:0;overflow-wrap:anywhere}
    #returnLookup .scannerResultDestination{white-space:pre-line}
    #returnLookup input{width:100%;padding:10px;font-size:16px;border:1px solid #ccd4dd;border-radius:8px}
    </style>
    <div class="app">
    <header class="appHeader"><div class="brandTitle" id="rlTitle">返却情報検索</div><button class="restartButton" id="rlClose">最初に戻る</button></header>
    <div class="panel isActive">
    <div id="rlModes" class="buttonGrid singleColumn"><button class="choiceButton" id="rlScan">QR読取<span class="choiceSubText">管理QRをカメラで読み取る</span></button><button class="choiceButton" id="rlMaster">マスタから選択<span class="choiceSubText">大分類 → 機種 → 管理番号</span></button></div>
    <div id="rlStatus" class="scannerStatus" role="status"></div>
    <button class="secondaryButton" id="rlRetry" hidden>再取得</button>
    <div id="rlCamera" class="scannerViewport" hidden><video class="scannerVideo" muted playsinline autoplay></video><div class="scannerFrame"></div></div>
    <div hidden id="rlPicker"><div id="rlMasterRoot"></div><details><summary>管理番号・機種名で直接検索</summary><input type="search" aria-label="管理番号・機種名"><div class="buttonGrid singleColumn" id="rlMatches"></div></details></div>
    <div class="scannerResult isVisible" hidden id="rlResults"><div class="scannerResultTitle">検索結果<span id="rlCount"></span></div><ol class="scannerResultList" id="rlCards" aria-live="polite"></ol></div>
    <button class="secondaryButton" id="rlBack" hidden>検索方法に戻る</button>
    </div></div>`;
  document.body.append(dialog);
  const $ = s => dialog.querySelector(s);
  const video=$('video'), status=$('#rlStatus'), cards=$('#rlCards'), input=$('input');
  const scan=$('#rlScan'), master=$('#rlMaster'), picker=$('#rlPicker'), retry=$('#rlRetry');
  let generation=0, stream, reader, last='';
  function stop(){
    generation++;
    if(stream) stream.getTracks().forEach(t=>t.stop());
    if(reader) reader.reset();
    stream=reader=null;
    video.srcObject=null;
    $('#rlCamera').hidden=true;
    scan.setAttribute('aria-pressed','false');
    last='';
  }
  function show(raw){
    const id=String(raw || '').trim(), key=normalizeManagedIdKey(id);
    if(!key || last===key) return;
    last=key;
    const found=findManagedItemLocal(id);
    if(!found){
      status.textContent='管理番号が見つかりません。別のQRを読み取ってください。';
      return;
    }
    const state=getLocalItemState(found.item);
    const name=getManagedDisplayName(id,found.item);
    const card=document.createElement('li');
    card.className='scannerResultItem';
    card.innerHTML='<div class="scannerResultNumber"></div><div><div class="scannerResultName"></div><div class="scannerResultMeta"></div><div class="scannerResultDestination"></div></div>';
    card.dataset.key=key;
    card.querySelector('.scannerResultName').textContent=name;
    card.querySelector('.scannerResultMeta').textContent=id+' ／ '+(state||'状態不明');
    card.querySelector('.scannerResultDestination').textContent=state==='未点検' ? getShipmentDestinationDisplay(id,state).text : '未点検機のみ返却情報を表示できます';
    for(const old of Array.from(cards.children)) if(old.dataset.key===key) old.remove();
    cards.prepend(card);
    Array.from(cards.children).forEach((el,i)=>el.firstElementChild.textContent=String(i+1));
    $('#rlCount').textContent=cards.children.length+'件';
    $('#rlResults').hidden=false;
    status.textContent='続けて次のQRを読み取れます。';
    dialog.scrollTop=0;
  }
  const modes=$('#rlModes'),back=$('#rlBack');
  let render;
  function menu(){
    stop(); $('#rlResults').hidden=!cards.childElementCount; picker.hidden=true; modes.hidden=false; back.hidden=true;
    status.textContent=''; dialog.scrollTop=0;
  }
  back.onclick=menu;
  function select(id){
    menu(); show(id);
    status.textContent='続けて検索できます。';
    $('#rlResults').scrollIntoView({block:'nearest'});
  }
  // 通常受付のマスタ用CSSだけを検索用の親要素にも適用。
  const shared=document.createElement('style');
  dialog.append(shared);
  function syncStyles(){
    let css='';
    for(const sheet of Array.from(document.styleSheets)){
      if(sheet.ownerNode===shared) continue;
      try{
        for(const rule of Array.from(sheet.cssRules)){
          if(rule.cssText.includes('#irregularMasterPickerDev'))
            css+=rule.cssText.replaceAll('#irregularMasterPickerDev','#rlMasterRoot')+'\n';
        }
      }catch(e){ /* 外部スタイルシートは対象外 */ }
    }
    shared.textContent=css;
  }
  master.onclick=()=>{
    stop();
    if(!window.createReturnPicker){status.textContent='マスタ画面の準備中です。少し待って再度お試しください。';return}
    syncStyles();
    if(!render) render=window.createReturnPicker($('#rlMasterRoot'),select);
    input.value=''; $('#rlMatches').replaceChildren(); $('details').open=false;
    modes.hidden=true; back.hidden=false; picker.hidden=false;
    $('#rlResults').hidden=true; status.textContent='';
    render();
    for(const button of $('#rlMasterRoot').querySelectorAll('.irregularMasterCategoryGrid button')){
      const label=button.firstChild;
      if(label && ['ハウス関連商品','トランシーバー関連商品'].includes(label.textContent)) label.textContent=label.textContent.slice(0,-2);
    }
    dialog.scrollTop=0;
  };
  input.oninput=()=>{
    const q=normalizeLookupKey(input.value), matches=$('#rlMatches');
    matches.replaceChildren();
    if(!q) return;
    const seen=new Set();
    for(const map of [simpleItemMap,managedMasterItemMap,individualItemMap,recItemMap]){
      for(const [key,item] of map){
        const id=String(getFirstItemValue(item,['管理ID','管理番号','managedId','managementId','machineId','id'])||key);
        const unique=normalizeManagedIdKey(id);
        if(seen.has(unique)) continue;
        seen.add(unique);
        const name=getManagedDisplayName(id,item);
        const alias=map===simpleItemMap ? id.replace(/-0(\d{3})$/, '-$1') : '';
        if(!normalizeLookupKey(id+' '+name).includes(q) && !normalizeLookupKey(alias).includes(q)) continue;
        const button=document.createElement('button');
        button.className='choiceButton';
        button.textContent=id+'　'+name;
        button.onclick=()=>select(id);
        matches.append(button);
      }
    }
    if(!matches.childElementCount) matches.textContent='該当する機械がありません';
  };
  scan.onclick=async()=>{
    stop();
    const token=generation;
    picker.hidden=true;
    modes.hidden=true; back.hidden=false;
    scan.setAttribute('aria-pressed','true');
    status.textContent='カメラ起動中…';
    try{
      const media=await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:'environment'}},audio:false});
      if(token!==generation){media.getTracks().forEach(t=>t.stop());return}
      stream=media;
      $('#rlCamera').hidden=false;
      video.muted=true;
      reader=new ZXing.BrowserMultiFormatReader(new Map([[ZXing.DecodeHintType.POSSIBLE_FORMATS,[ZXing.BarcodeFormat.QR_CODE,ZXing.BarcodeFormat.DATA_MATRIX]]]));
      status.textContent='機械のQRを読み取ってください。';
      await reader.decodeFromStream(stream,video,result=>{
        if(token===generation && result) show(result.getText());
      });
    }catch(error){
      if(token!==generation) return;
      menu();
      status.textContent='カメラを起動できません。カメラの許可を確認するか、マスタから選択してください。';
    }
  };
  function clear(){
    menu(); input.value='';
    cards.replaceChildren(); $('#rlResults').hidden=true; $('#rlMatches').replaceChildren();
  }
  async function ready(){
    clear();
    const token=generation;
    scan.disabled=master.disabled=true;
    retry.hidden=true;
    status.textContent='返却情報を取得中…';
    while(appInitialDataLoading && token===generation) await new Promise(resolve=>setTimeout(resolve,150));
    if(token!==generation) return;
    const ok=(lastInventoryRefreshAt && Date.now()-lastInventoryRefreshAt<60000 && !pendingInventoryRefresh) || await loadAppInitialData(false);
    if(token!==generation) return;
    if(!ok){status.textContent='返却情報を取得できませんでした。';retry.hidden=false;return}
    scan.disabled=master.disabled=false;
    status.textContent='QR読取またはマスタから選択してください。';
  }
  retry.onclick=ready;
  $('#rlClose').onclick=()=>dialog.close();
  dialog.onclose=clear;
  document.addEventListener('visibilitychange',()=>{
    if(document.hidden && dialog.open && scan.getAttribute('aria-pressed')==='true'){
      menu(); status.textContent='再開するにはQR読取を押してください。';
    }
  });
  window.addEventListener('pagehide',()=>{if(dialog.open){clear();dialog.close()}});
  document.getElementById('returnSearchEntry').onclick=()=>{dialog.showModal();ready()};
})();
