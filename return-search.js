(() => {
  'use strict';
  const dialog = document.createElement('dialog');
  dialog.id = 'returnLookup';
  dialog.setAttribute('aria-labelledby','rlTitle');
  dialog.innerHTML = `
    <style>
    #returnLookup{box-sizing:border-box;width:min(94vw,520px);max-height:92dvh;border:none;border-radius:18px;padding:18px;background:white;color:#17343b;overscroll-behavior:contain}
    #returnLookup::backdrop{background:#0b2636aa}
    #returnLookup [hidden]{display:none!important}
    #returnLookup header,#returnLookup nav{display:flex;align-items:center;gap:8px;justify-content:space-between;margin-bottom:14px}
    #returnLookup h2{font-size:21px;margin:0}
    #returnLookup button,#returnLookup input{box-sizing:border-box;font:inherit;font-size:16px;border:1px solid #b4caca;border-radius:10px;padding:10px 8px;background:white;color:#145959;min-height:46px;width:100%}
    #returnLookup header button{width:auto;font-size:14px}
    #returnLookup button[aria-pressed=true]{background:#086660;color:white}
    #returnLookup button:disabled{opacity:.55}
    #returnLookup video{width:100%;max-height:30dvh;object-fit:cover;border-radius:10px;background:#122d33}
    #rlList{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:7px;max-height:36vh;overflow:auto;margin-top:8px}
    #returnLookup #rlList button{overflow-wrap:anywhere;text-align:left;white-space:pre-line;font-size:15px;line-height:1.4}
    #rlList small{display:block;color:#506569;margin-top:3px}
    #returnLookup #rlPath{margin-bottom:8px;font-size:15px;text-align:left;background:#eff7f6}
    #rlList span{grid-column:1/-1}
    #rlStatus{font-size:14px;margin:10px 0;color:#405961}
    #rlCards article{margin-top:10px;padding:12px;background:#eff7f6;border-radius:10px;overflow-wrap:anywhere;line-height:1.6;white-space:pre-line}
    #rlCards strong{display:block;font-size:17px}
    </style>
    <header><h2 id="rlTitle">返却情報検索</h2><button id="rlClose">STARTに戻る</button></header>
    <nav><button id="rlScan">QR読取</button><button id="rlMaster">マスタから選択</button></nav>
    <video muted playsinline autoplay hidden></video>
    <section hidden id="rlPicker"><button id="rlPath" hidden></button><input type="search" placeholder="管理番号・機種名で絞り込み" aria-label="管理番号・機種名で絞り込み"><div id="rlList"></div></section>
    <div id="rlStatus" role="status"></div>
    <button id="rlRetry" hidden>再取得</button><div id="rlCards" aria-live="polite"></div>`;
  document.body.append(dialog);
  const $ = s => dialog.querySelector(s);
  const video=$('video'), status=$('#rlStatus'), cards=$('#rlCards'), input=$('input');
  const scan=$('#rlScan'), master=$('#rlMaster'), picker=$('#rlPicker'), retry=$('#rlRetry');
  let generation=0, stream, reader, rows=[], last='';
  function stop(){
    generation++;
    if(stream) stream.getTracks().forEach(t=>t.stop());
    if(reader) reader.reset();
    stream=reader=null;
    video.srcObject=null;
    video.hidden=true;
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
    const card=document.createElement('article'), title=document.createElement('strong');
    title.textContent=id+'　'+name;
    card.dataset.key=key;
    card.append(title, state==='未点検' ? getShipmentDestinationDisplay(id,state).text :
      '現在状態：'+(state || '不明')+'（未点検機のみ表示）');
    for(const old of Array.from(cards.children)) if(old.dataset.key===key) old.remove();
    cards.prepend(card);
    status.textContent=picker.hidden?'続けて次のQRを読み取れます。':'別の機械も選択できます。';
    dialog.scrollTop=0;
  }
  const CATEGORY_ORDER = [
    "解体機械","発電機","溶接機","照明系","散水機","高圧洗浄機",
    "荷役機械","コンプレッサー関連","水中ポンプ系","タンク類","足場系",
    "ハウス関連商品","トランシーバー関連商品","REC系","電動工具・汎用機械",
    "保安機材","販売品"
  ];

  function categorySort(a,b) {
    const ai = CATEGORY_ORDER.indexOf(a);
    const bi = CATEGORY_ORDER.indexOf(b);
    if (ai !== -1 || bi !== -1) return (ai === -1 ? 999 : ai) - (bi === -1 ? 999 : bi);
    return a.localeCompare(b,"ja");
  }

  let category='', model='';
  const path=$('#rlPath');
  function navigate(group='',code=''){
    category=group; model=code; input.value='';
    input.placeholder=model?'管理番号で絞り込み':category?'機種名・管理番号で検索':'管理番号・機種名で直接検索';
    path.hidden=!category;
    path.textContent=model?'← '+category+' の機種選択に戻る':'← 大分類に戻る';
    status.textContent=model?model+' の管理番号を選択してください。':category?category+' の機種を選択してください。':'大分類を選択してください。';
    dialog.scrollTop=0;
    list();
  }
  path.onclick=()=>navigate(model?category:'');
  function list(){
    const query=normalizeLookupKey(input.value);
    const target=$('#rlList');
    target.replaceChildren();
    const filtered=rows.filter(r=>(!category||r.category===category)&&(!model||r.code===model)&&(!query||r.search.includes(query)));
    function add(label,sub,action){
      const button=document.createElement('button');
      button.type='button';
      button.textContent=label;
      if(sub){
        const note=document.createElement('small');
        note.textContent=sub;
        button.append(note);
      }
      button.onclick=()=>{input.blur();action()};
      target.append(button);
    }
    if(!query && !category){
      for(const group of [...new Set(filtered.map(r=>r.category))].sort(categorySort))
        add(group,'',()=>navigate(group));
    }else if(!query && !model){
      const models=new Map(filtered.map(r=>[r.code,r.name]));
      for(const code of [...models.keys()].sort((a,b)=>a.localeCompare(b,'ja',{numeric:true})))
        add(models.get(code),code,()=>navigate(category,code));
    }else{
      for(const row of filtered){
        const item=findManagedItemLocal(row.id);
        const detail=item?[getLocalItemLocation(item.item),getLocalItemState(item.item)].filter(Boolean).join(' ／ '):'';
        add(row.id,model?detail:[row.name,detail].filter(Boolean).join('・'),()=>{
          last=''; show(row.id);
          picker.hidden=true;
          master.setAttribute('aria-pressed','false');
          status.textContent='続けて選ぶには「マスタから選択」を押してください。';
        });
      }
    }
    if(!filtered.length){
      const empty=document.createElement('span');
      empty.textContent='該当する機械がありません';
      target.append(empty);
    }
    target.scrollTop=0;
  }
  input.oninput=list;
  master.onclick=()=>{
    stop();
    picker.hidden=false;
    master.setAttribute('aria-pressed','true');
    const seen=new Set(), groups=new Map();
    rows=[];
    for(const map of [managedMasterItemMap,simpleItemMap,individualItemMap,recItemMap]){
      for(const [key,item] of map){
        const id=String(getFirstItemValue(item,['管理ID','管理番号','managedId','managementId','machineId','id']) || key).trim();
        const unique=normalizeManagedIdKey(id);
        if(!unique || seen.has(unique)) continue;
        seen.add(unique);
        const code=String(getFirstItemValue(item,['識別文字','機種コード','machineCode','modelCode','code'])||id.split('-')[0]).trim().toUpperCase();
        const group=getFirstItemValue(item,['大分類','majorCategory','major_category','categoryMajor']);
        const name=getFirstItemValue(item,['表示用','表示名','機種名','品名','商品名','名称','displayName','name'])||getManagedDisplayName(id,item);
        if(group && !groups.has(code)) groups.set(code,{category:group,name});
        rows.push({id,code,name,category:group});
      }
    }
    for(const row of rows){
      const info=groups.get(row.code);
      row.category=row.category||info?.category||'その他';
      row.name=info?.name||row.name||row.code;
      row.search=normalizeLookupKey(row.id+' '+row.name+' '+row.code);
    }
    const collator=new Intl.Collator('ja',{numeric:true});
    rows.sort((a,b)=>collator.compare(a.id,b.id));
    navigate(category,model);
  };
  scan.onclick=async()=>{
    stop();
    const token=generation;
    picker.hidden=true;
    master.setAttribute('aria-pressed','false');
    scan.setAttribute('aria-pressed','true');
    status.textContent='カメラ起動中…';
    try{
      const media=await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:'environment'}},audio:false});
      if(token!==generation){media.getTracks().forEach(t=>t.stop());return}
      stream=media;
      video.hidden=false;
      video.muted=true;
      reader=new ZXing.BrowserMultiFormatReader(new Map([[ZXing.DecodeHintType.POSSIBLE_FORMATS,[ZXing.BarcodeFormat.QR_CODE,ZXing.BarcodeFormat.DATA_MATRIX]]]));
      status.textContent='機械のQRを読み取ってください。';
      await reader.decodeFromStream(stream,video,result=>{
        if(token===generation && result) show(result.getText());
      });
    }catch(error){
      if(token!==generation) return;
      stop();
      status.textContent='カメラを起動できません。カメラの許可を確認するか、マスタから選択してください。';
    }
  };
  function clear(){
    stop(); category=model=''; rows=[]; picker.hidden=true; input.value='';
    master.setAttribute('aria-pressed','false');
    cards.replaceChildren(); $('#rlList').replaceChildren();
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
      stop(); status.textContent='再開するにはQR読取を押してください。';
    }
  });
  window.addEventListener('pagehide',()=>{if(dialog.open){clear();dialog.close()}});
  document.getElementById('returnSearchEntry').onclick=()=>{dialog.showModal();ready()};
})();
