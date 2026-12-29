import React,{useCallback,useEffect,useMemo,useRef,useState} from 'react';
import CardScanner from './scanner/CardScanner.jsx';
import {NavLink,navigate,ROUTES} from './router.js';
import {formatRiftatlasDeck} from './deck-export.js';

async function api(path,options={}){
  const response=await fetch(path,{...options,cache:'no-store',headers:{'Content-Type':'application/json',...(options.headers||{})}});
  const result=await response.json().catch(()=>({}));
  if(!response.ok)throw new Error(result.error||`HTTP ${response.status}`);
  return result;
}

function sourceKey(card){
  return `${card.container_id}\0${card.printing_id}\0${card.finish}\0${card.zone}`;
}

function ownedGroupKey(card){
  if(String(card.type_line||'').toLowerCase().includes('rune')){
    return `rune\0${card.definition_key}\0${Number(card.alternate_art)?card.printing_id:'normal'}`;
  }
  return `card\0${card.definition_key}\0${card.finish}`;
}

export default function DeckBuilder({mode='deckBuilder',deckId=null}){
  const [collection,setCollection]=useState([]);
  const [decks,setDecks]=useState([]);
  const [deckDetails,setDeckDetails]=useState(null);
  const [newLegendKey,setNewLegendKey]=useState('');
  const [newDeckName,setNewDeckName]=useState('');
  const [nameDraft,setNameDraft]=useState('');
  const [query,setQuery]=useState('');
  const [quantity,setQuantity]=useState({});
  const [sourceSelection,setSourceSelection]=useState({});
  const [riftatlasText,setRiftatlasText]=useState('');
  const [preview,setPreview]=useState(null);
  const [previewError,setPreviewError]=useState('');
  const [scannerOpen,setScannerOpen]=useState(false);
  const [mobileTab,setMobileTab]=useState('add');
  const [importOpen,setImportOpen]=useState(false);
  const [exportOpen,setExportOpen]=useState(false);
  const [exportText,setExportText]=useState(null);
  const [takeTarget,setTakeTarget]=useState('main');
  const [pendingScan,setPendingScan]=useState(null);
  const [pendingScanSource,setPendingScanSource]=useState('');
  const [pendingScanQuantity,setPendingScanQuantity]=useState(1);
  const [loading,setLoading]=useState(true);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const [notice,setNotice]=useState('');
  const reservedCardsRef=useRef(null);
  const previousReservedCount=useRef(0);

  const load=useCallback(async(showLoading=true)=>{
    if(showLoading)setLoading(true);
    try{
      const [collectionResult,deckResult,deckResultById]=await Promise.all([
        api('/api/deck-builder/collection'),
        api('/api/deck-builder/decks'),
        deckId?api(`/api/deck-builder/decks/${encodeURIComponent(deckId)}`):Promise.resolve(null)
      ]);
      setCollection(collectionResult.cards||[]);
      setDecks(deckResult.decks||[]);
      setDeckDetails(deckResultById?.deck||null);
      setError('');
    }catch(loadError){setError(loadError.message)}
    finally{if(showLoading)setLoading(false)}
  },[]);
  useEffect(()=>{load()},[load]);
  useEffect(()=>{
    const timer=window.setInterval(()=>{
      if(document.visibilityState==='visible')void load(false);
    },15000);
    return ()=>window.clearInterval(timer);
  },[load]);

  const legends=useMemo(()=>[...new Map(collection
    .filter(card=>String(card.type_line||'').toLowerCase().includes('legend'))
    .map(card=>[card.definition_key,{...card,domains:Array.isArray(card.domains)?card.domains:[]}])).values()], [collection]);
  const activeLegendKeys=useMemo(()=>new Set(decks.map(deck=>deck.legend_key)),[decks]);
  const availableLegends=legends.filter(card=>!activeLegendKeys.has(card.definition_key));
  const currentDeck=deckDetails||decks.find(deck=>deck.deck_id===deckId)||null;
  useEffect(()=>{
    if(currentDeck){setNameDraft(currentDeck.name);setExportText(null)}
  },[currentDeck?.deck_id,currentDeck?.name]);
  const legend=legends.find(card=>card.definition_key===currentDeck?.legend_key)||null;
  const allowedDomains=currentDeck?.legend_domains||[];
  const isBattlefield=card=>String(card.type_line||'').toLowerCase().includes('battlefield');
  const isAllowed=card=>{
    if(!currentDeck)return false;
    if(isBattlefield(card))return true;
    const domains=Array.isArray(card.domains)?card.domains:[];
    return Boolean(allowedDomains.length&&(!domains.length||domains.every(domain=>allowedDomains.includes(domain))));
  };
  const isReservable=card=>!String(card.type_line||'').toLowerCase().includes('legend');
  const available=card=>Math.max(0,Number(card.current_quantity)-Number(card.reserved_quantity||0));
  const activeCards=currentDeck?.cards||[];
  useEffect(()=>{
    const list=reservedCardsRef.current;
    if(activeCards.length>previousReservedCount.current&&list)list.scrollTop=list.scrollHeight;
    previousReservedCount.current=activeCards.length;
  },[activeCards.length]);
  const isRune=card=>String(card.type_line||'').toLowerCase().includes('rune');
  const ownedRows=collection.filter(card=>
    isReservable(card)&&isAllowed(card)&&available(card)>0&&
    (takeTarget==='main'||(!isBattlefield(card)&&!isRune(card)))
  );
  const ownedGroups=[...ownedRows.reduce((groups,card)=>{
    const identity=ownedGroupKey(card);
    const group=groups.get(identity)||{identity,card,sources:[]};
    group.sources.push(card);
    groups.set(identity,group);
    return groups;
  },new Map()).values()].filter(group=>group.sources.some(card=>
    `${card.card_name} ${card.container_name} ${card.set_code}`.toLowerCase().includes(query.trim().toLowerCase())
  ));
  const importedRows=preview?.cards||[];

  const createDeck=async event=>{
    event.preventDefault();
    if(busy||!newLegendKey||!newDeckName.trim())return;
    setBusy(true);setError('');setNotice('');
    try{
      const result=await api('/api/deck-builder/decks',{method:'POST',body:JSON.stringify({name:newDeckName,legend_key:newLegendKey})});
      navigate(ROUTES.editDeck(result.deck_id));
    }catch(actionError){setError(actionError.message)}
    finally{setBusy(false)}
  };

  const renameDeck=async()=>{
    if(!currentDeck||!nameDraft.trim()||nameDraft.trim()===currentDeck.name)return;
    await runAction(async()=>{
      await api(`/api/deck-builder/decks/${encodeURIComponent(currentDeck.deck_id)}`,{
        method:'PUT',body:JSON.stringify({name:nameDraft})
      });
      setNotice('Deck name updated.');
    });
  };

  const runAction=async action=>{
    setBusy(true);setError('');setNotice('');
    try{await action();await load(false)}
    catch(actionError){setError(actionError.message)}
    finally{setBusy(false)}
  };

  const battlefieldCount=activeCards.filter(isBattlefield).length;
  const sideboardCount=activeCards.filter(card=>card.deck_zone==='sideboard').length;
  const reserveCard=async(card,count=1,importId=null,deckZone=takeTarget)=>{
    if(!currentDeck)return;
    if(deckZone==='sideboard'&&(isBattlefield(card)||isRune(card))){setError('Battlefields and runes cannot go in the sideboard.');return;}
    if(deckZone==='sideboard'&&sideboardCount>=10){setError('A deck can have at most 10 sideboard cards. Mark one returned before taking another.');return;}
    if(isBattlefield(card)&&battlefieldCount>=3){setError('A deck can have at most 3 battlefields. Mark one returned before taking another.');return;}
    const reserved=Math.min(available(card),Math.max(1,Math.floor(Number(count)||1)),
      isBattlefield(card)?3-battlefieldCount:deckZone==='sideboard'?10-sideboardCount:Number.MAX_SAFE_INTEGER);
    if(!reserved)return;
    await runAction(async()=>{
      await api(`/api/deck-builder/decks/${encodeURIComponent(currentDeck.deck_id)}/cards`,{
        method:'POST',
        body:JSON.stringify({
          container_id:card.container_id,printing_id:card.printing_id,
          finish:card.finish,zone:card.zone,deck_zone:deckZone,quantity:reserved,import_id:importId
        })
      });
      setNotice(`Reserved ${reserved} × ${card.card_name} for ${currentDeck.name}${deckZone==='sideboard'?' sideboard':''}. Collection inventory is unchanged.`);
    });
  };

  const returnCard=async item=>{
    await runAction(async()=>{
      await api(`/api/deck-builder/decks/${encodeURIComponent(currentDeck.deck_id)}/cards/${encodeURIComponent(item.item_id)}/return`,{method:'POST'});
      setNotice(`Marked ${item.card_name} as returned to ${item.container_name||'its original location'}.`);
    });
  };

  const moveCard=async(item,targetZone)=>{
    const target=targetZone||(item.deck_zone==='sideboard'?'main':'sideboard');
    if(target==='sideboard'&&(isBattlefield(item)||isRune(item))){setError('Battlefields and runes cannot go in the sideboard.');return;}
    if(target==='sideboard'&&sideboardCount>=10){setError('A deck can have at most 10 sideboard cards. Move one to the main deck or mark one returned first.');return;}
    await runAction(async()=>{
      await api(`/api/deck-builder/decks/${encodeURIComponent(currentDeck.deck_id)}/cards/${encodeURIComponent(item.item_id)}/move`,{
        method:'POST',body:JSON.stringify({deck_zone:target})
      });
      setNotice(target==='champion'?`${item.card_name} is now the chosen champion.`:`Moved ${item.card_name} to the ${target==='sideboard'?'sideboard':'main deck'}.`);
    });
  };

  const restoreDeck=async deck=>{
    setBusy(true);setError('');setNotice('');
    try{
      await api(`/api/deck-builder/decks/${encodeURIComponent(deck.deck_id)}/restore`,{method:'POST'});
      navigate(ROUTES.deckBuilder);
    }catch(actionError){setError(actionError.message)}
    finally{setBusy(false)}
  };

  const previewImport=async()=>{
    if(!currentDeck)return;
    setPreview(null);setPreviewError('');
    try{
      const result=await api('/api/deck-builder/riftatlas/preview',{
        method:'POST',body:JSON.stringify({text:riftatlasText})
      });
      setPreview(result);
      setSourceSelection({});
      setQuantity({});
    }catch(importError){setPreviewError(importError.message)}
  };

  const chosenChampion=activeCards.find(card=>card.item_id===currentDeck?.chosen_champion_item_id)||null;
  const character=String(currentDeck?.legend_name||'').split(',')[0].trim().toLowerCase();
  const isChampionEligible=card=>card.deck_zone==='main'&&
    String(card.type_line||'').toLowerCase()==='unit'&&
    String(card.card_name).replace(/\s*\([^()]*\)\s*$/,'').split(',')[0].trim().toLowerCase()===character;
  const generateExport=()=>{
    if(!currentDeck)return;
    if(!chosenChampion){setError('Choose a chosen champion in the deck board before exporting.');return}
    setExportText(formatRiftatlasDeck(currentDeck));
  };
  const copyExport=async()=>{
    if(exportText==null)return;
    try{
      await navigator.clipboard.writeText(exportText);
      setNotice('Riftatlas list copied to clipboard.');
    }catch{
      setError('Copy failed — select the export text and copy it manually.');
    }
  };

  const takeImported=async(card,index)=>{
    const importId=`${card.definition_key}-${card.zone}-${index}`;
    const alreadyTaken=activeCards.filter(item=>item.import_id===importId).length;
    const remaining=Math.max(0,Number(card.quantity)-alreadyTaken);
    const sources=collection.filter(row=>row.definition_key===card.definition_key&&
      (!String(card.type_line||'').toLowerCase().includes('rune')||
        Number(row.alternate_art)===Number(card.alternate_art))&&isAllowed(row)&&available(row)>0);
    const source=sources.find(row=>sourceKey(row)===sourceSelection[importId])||sources[0];
    if(source&&remaining>0)await reserveCard(source,card.deck_zone==='champion'?1:Math.min(remaining,available(source),Number(quantity[importId])||1),importId,card.deck_zone||card.zone);
  };

  const scannedSources=pendingScan?collection.filter(card=>
    card.definition_key===pendingScan.definition.definition_key&&card.finish===pendingScan.finish&&
    (!String(pendingScan.definition.type_line||'').toLowerCase().includes('rune')||
      Number(card.alternate_art)===Number(pendingScan.printing.alternate_art))&&
    isReservable(card)&&isAllowed(card)&&available(card)>0
  ).sort((a,b)=>Number(b.printing_id===pendingScan.printing.printing_id)-Number(a.printing_id===pendingScan.printing.printing_id)):[];
  const selectedScannedSource=scannedSources.find(card=>sourceKey(card)===pendingScanSource)||scannedSources[0];
  const acceptScannedCard=async()=>{
    if(!selectedScannedSource||!pendingScan)return;
    await reserveCard(selectedScannedSource,Math.min(available(selectedScannedSource),pendingScanQuantity));
    setPendingScan(null);
    setPendingScanSource('');
  };

  return <section className="space-y-6">
    <div>
      <h1 className="text-3xl font-bold">{mode==='restoreDeck'&&currentDeck?`Restore — ${currentDeck.name}`:mode==='editDeck'&&currentDeck?`Edit — ${currentDeck.name}`:'Deck Builder'}</h1>
      <p className="mt-1 text-slate-600">{mode==='restoreDeck'?'Review each card’s original location before confirming restoration.':mode==='editDeck'?'Update this deck and its reserved cards. Reservations are shared with every active deck.':'Create multiple saved decks. Reserved cards remain in their collection containers and are unavailable to every other active deck.'}</p>
    </div>
    {mode!=='deckBuilder'&&<NavLink href={ROUTES.deckBuilder} className="inline-flex rounded-lg border border-slate-700 px-3 py-2 text-sm">← Back to decks</NavLink>}
    {error&&<div role="alert" className="flex items-start justify-between gap-3 rounded-lg border border-red-800 bg-red-50 p-3 text-sm font-medium text-red-900"><span>{error}</span><button type="button" onClick={()=>setError('')} aria-label="Dismiss error">×</button></div>}
    {notice&&<div role="status" className="rounded-lg border border-emerald-800 bg-emerald-50 p-3 text-sm text-emerald-900">{notice}</div>}
    {loading?<div className="text-slate-500">Loading decks and collection…</div>:<>
      {mode==='deckBuilder'&&<>
      <section className="glass space-y-4 rounded-xl p-4">
        <div className="flex items-center justify-between gap-3">
          <h2 className="font-semibold">Current decks</h2>
          <button type="button" disabled={busy} onClick={()=>load()} className="rounded-lg border border-slate-700 px-3 py-2 text-sm">Refresh</button>
        </div>
        {!decks.length?<p className="text-sm text-slate-500">No active decks yet. Create one below.</p>:<div className="space-y-3">
          {decks.map(deck=><article key={deck.deck_id} className="flex flex-wrap items-center gap-3 border border-slate-700 p-3">
            {deck.legend_image_url&&<img src={deck.legend_image_url} alt={`${deck.legend_name} card artwork`} className="h-16 w-11 object-cover"/>}
            <div className="min-w-0 flex-1">
              <div className="font-semibold">{deck.name}</div>
              <div className="text-sm text-slate-500">{deck.legend_name} · {deck.cards.length} cards reserved</div>
            </div>
            <NavLink href={ROUTES.editDeck(deck.deck_id)} className="rounded-lg bg-indigo-500 px-3 py-2 text-sm text-white">Edit</NavLink>
            <NavLink href={ROUTES.restoreDeck(deck.deck_id)} className="rounded-lg border border-emerald-800 px-3 py-2 text-sm text-emerald-900">Restore</NavLink>
          </article>)}
        </div>}
      </section>

      <section className="glass space-y-3 rounded-xl p-4">
        <h2 className="font-semibold">Create a deck</h2>
        <form className="flex flex-wrap items-end gap-3" onSubmit={createDeck}>
          <label className="min-w-52 flex-1 text-sm text-slate-600">Deck name
            <input required value={newDeckName} onChange={event=>setNewDeckName(event.target.value)} placeholder="e.g. Order deck" className="mt-1 w-full rounded-lg border border-slate-700 bg-white px-3 py-2"/>
          </label>
          <label className="min-w-52 flex-1 text-sm text-slate-600">Legend
            <select required value={newLegendKey} onChange={event=>setNewLegendKey(event.target.value)} className="mt-1 w-full rounded-lg border border-slate-700 bg-white px-3 py-2">
              <option value="">Choose a legend</option>
              {legends.map(card=><option key={card.definition_key} value={card.definition_key} disabled={activeLegendKeys.has(card.definition_key)}>{card.card_name}{card.domains.length?` — ${card.domains.join(', ')}`:' — domains unavailable'}{activeLegendKeys.has(card.definition_key)?' — already in an active deck':''}</option>)}
            </select>
          </label>
          <button type="submit" disabled={busy||!availableLegends.length} className="rounded-lg bg-indigo-500 px-4 py-2 disabled:opacity-50">Create deck</button>
        </form>
        {!legends.length&&<p className="text-sm font-semibold text-amber-900">No owned legend was found in the collection.</p>}
        {legends.length>0&&!availableLegends.length&&<p className="text-sm font-semibold text-amber-900">All owned legends are already assigned to active decks. Restore a deck before using its legend again.</p>}
      </section>
      </>}

      {mode==='editDeck'&&currentDeck&&<section className="space-y-5">
        <section className="glass space-y-3 rounded-xl p-4">
          <div className="flex flex-wrap items-start gap-3">
            {(legend?.image_url||currentDeck.legend_image_url)&&<img src={legend?.image_url||currentDeck.legend_image_url} alt={`${currentDeck.legend_name} card artwork`} className="h-24 w-16 shrink-0 object-cover"/>}
            <div className="min-w-0 flex-1">
              <div className="font-semibold">{currentDeck.legend_name}</div>
              {allowedDomains.length
                ?<p className="mt-1 text-sm text-slate-600">Allowed domains: {allowedDomains.join(', ')}</p>
                :<p role="status" className="mt-1 text-sm font-semibold text-amber-900">The catalog has no domain data for this legend. Sync the catalog before taking cards.</p>}
            </div>
          </div>
          <div className="flex flex-wrap items-end gap-2">
            <label className="min-w-52 flex-1 text-sm text-slate-600">Deck name
              <input value={nameDraft} onChange={event=>setNameDraft(event.target.value)} onBlur={renameDeck} className="mt-1 w-full rounded-lg border border-slate-700 bg-white px-3 py-2"/>
            </label>
          </div>
        </section>

        {pendingScan&&<section className="glass space-y-3 rounded-xl border border-indigo-300 p-4" aria-live="polite">
          <h2 className="font-semibold">Scanned card: {pendingScan.definition.card_name}</h2>
          <p className="text-sm text-slate-600">{pendingScan.printing.set_code} · #{pendingScan.printing.collector_num} · {pendingScan.finish}</p>
          {!scannedSources.length?<p className="text-sm font-semibold text-amber-900">No available owned copy of this card is allowed by this legend.</p>:<>
            <label className="block text-sm text-slate-600">Take this copy from
              <select value={sourceKey(selectedScannedSource)} onChange={event=>setPendingScanSource(event.target.value)} className="mt-1 w-full rounded-lg border border-slate-700 bg-white px-3 py-2">
                {scannedSources.map(source=><option key={sourceKey(source)} value={sourceKey(source)}>{source.container_name} · {source.card_name} · {source.finish} · {source.zone} · {source.set_code} #{source.collector_num} ({available(source)} available)</option>)}
              </select>
            </label>
            <label className="block text-sm text-slate-600">Quantity
              <input type="number" min="1" max={available(selectedScannedSource)} value={pendingScanQuantity} onChange={event=>setPendingScanQuantity(Math.max(1,Number(event.target.value)||1))} className="mt-1 block w-24 rounded-lg border border-slate-700 bg-white px-3 py-2"/>
            </label>
            <button type="button" disabled={busy} onClick={acceptScannedCard} className="rounded-lg bg-indigo-500 px-4 py-2">Take scanned card</button>
          </>}
          <button type="button" onClick={()=>setPendingScan(null)} className="ml-2 rounded-lg border border-slate-700 px-4 py-2">Cancel</button>
        </section>}


        {(()=>{const zoneCards={
          champion:chosenChampion?[chosenChampion]:[],
          main:activeCards.filter(c=>c.deck_zone==='main'&&c.item_id!==currentDeck.chosen_champion_item_id&&!isBattlefield(c)&&!isRune(c)),
          sideboard:activeCards.filter(c=>c.deck_zone==='sideboard'),
          battlefields:activeCards.filter(isBattlefield),
          runes:activeCards.filter(isRune)};
          const mainTotal=zoneCards.champion.length+zoneCards.main.length;
          const copyCounts={};for(const c of activeCards){const n=String(c.card_name).replace(/\s*\([^()]*\)\s*$/,'');copyCounts[n]=(copyCounts[n]||0)+1}
          const overCopies=Object.entries(copyCounts).filter(([n,q])=>q>3&&!/rune|battlefield/i.test(n));
          const zone=(title,count,limit,cards,actions)=>(
            <section key={title} className="glass min-w-0 space-y-2 rounded-xl p-3">
              <div className="flex items-center justify-between"><h3 className="text-xs font-bold uppercase tracking-wide text-slate-500">{title}</h3><span className="text-xs text-slate-500">{count}{limit?`/${limit}`:''}</span></div>
              {!cards.length?<p className="text-sm text-slate-500">Empty</p>:cards.map(item=>(
                <article key={item.item_id||item.card_name} className="flex items-center gap-2 border border-slate-700 p-1.5">
                  {item.image_url&&<img src={item.image_url} alt="" className="h-10 w-7 shrink-0 object-cover"/>}
                  <span className="min-w-0 flex-1 truncate text-sm font-medium">{item.card_name}</span>
                  <span className="flex shrink-0 flex-wrap justify-end gap-1">{actions(item)}</span>
                </article>))}
            </section>);
          const btn=(label,onClick)=><button key={label} type="button" disabled={busy} onClick={onClick} className="rounded-md border border-indigo-800 px-2 py-1 text-xs text-indigo-900">{label}</button>;
          return <section className="space-y-3" aria-label="Deck board">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-semibold">Deck board</h2>
              <span className="text-sm text-slate-500">Main {mainTotal}/40 (incl. champion) · Sideboard {zoneCards.sideboard.length}/10 · Battlefields {zoneCards.battlefields.length}/3</span>
            </div>
            {!chosenChampion&&<p role="alert" className="rounded-lg border border-amber-800 bg-amber-50 p-3 text-sm font-semibold text-amber-900">No chosen champion yet. Use “Make champion” on a main-deck unit of {currentDeck.legend_name.split(',')[0]}.</p>}
            {mainTotal!==40&&<p className="text-sm font-semibold text-amber-900">Main deck is {mainTotal}/40 including the chosen champion.</p>}
            {overCopies.map(([n,q])=><p key={n} role="alert" className="text-sm font-semibold text-red-900">{n}: {q} copies exceeds the 3-copy limit (champion and sideboard included).</p>)}
            <div className="grid items-start gap-3 sm:grid-cols-2 xl:grid-cols-3">
              {zone('Legend',1,1,[{card_name:currentDeck.legend_name,image_url:currentDeck.legend_image_url}],()=>null)}
              {zone('Champion',zoneCards.champion.length,1,zoneCards.champion,item=>btn('Move to main',()=>moveCard(item,'main')))}
              {zone('Main deck',zoneCards.main.length,39,zoneCards.main,item=><>
                {isChampionEligible(item)&&btn('Make champion',()=>moveCard(item,'champion'))}
                {btn('Sideboard',()=>moveCard(item,'sideboard'))}
              </>)}
              {zone('Sideboard',zoneCards.sideboard.length,10,zoneCards.sideboard,item=>btn('Move to main',()=>moveCard(item,'main')))}
              {zone('Battlefields',zoneCards.battlefields.length,3,zoneCards.battlefields,item=>btn('Return',()=>returnCard(item)))}
              {zone('Runes',zoneCards.runes.length||12,12,zoneCards.runes.length?zoneCards.runes:allowedDomains.map(d=>({card_name:`${Math.floor(12/Math.max(1,allowedDomains.length))}× ${d} Rune (default)`})),item=>item.item_id?btn('Return',()=>returnCard(item)):null)}
            </div>
          </section>})()}
        <div className="flex gap-2 lg:hidden" role="tablist" aria-label="Deck editor">
          {[['add','Add cards'],['deck',`Deck (${activeCards.length})`],['import','Import/Export']].map(([tab,label])=><button key={tab} type="button" role="tab" aria-selected={mobileTab===tab} onClick={()=>setMobileTab(tab)} className={`flex-1 rounded-lg px-3 py-2 text-sm ${mobileTab===tab?'bg-indigo-500 text-white':'border border-slate-700'}`}>{label}</button>)}
        </div>
        <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_400px]">
        <div className="min-w-0 space-y-5">
        <section className={`glass space-y-4 rounded-xl p-4 ${mobileTab==='import'?'':'hidden lg:block'}`}>
          <div className="flex flex-wrap items-center justify-between gap-3"><div><h2 className="font-semibold">Export to Riftatlas</h2><p className="mt-1 text-sm text-slate-500">Generate a Riftatlas list for this deck. Runes default to 6/6 across the legend&apos;s domains unless runes are reserved.</p></div><button type="button" onClick={()=>setExportOpen(open=>!open)} className="rounded-lg border border-slate-700 px-3 py-2 text-sm">{exportOpen?'Hide':'Show'}</button></div>{exportOpen&&<>
          <p className="text-sm text-slate-600">Chosen champion: {chosenChampion?<strong>{chosenChampion.card_name}</strong>:<span className="font-semibold text-amber-900">none chosen — pick one in the deck board above</span>}</p>
          <div className="flex flex-wrap gap-2">
            <button type="button" disabled={busy} onClick={generateExport} className="rounded-lg bg-indigo-500 px-4 py-2 disabled:opacity-50">Generate Riftatlas list</button>
            <button type="button" disabled={exportText==null} onClick={copyExport} className="rounded-lg border border-slate-700 px-4 py-2 disabled:opacity-50">Copy to clipboard</button>
          </div>
          {exportText!=null&&<textarea rows="14" aria-label="Riftatlas export" className="w-full rounded-lg border border-slate-700 bg-white p-3 font-mono text-sm" value={exportText} onChange={event=>setExportText(event.target.value)}/>}
        </>}</section>
        <section className={`glass space-y-4 rounded-xl p-4 ${mobileTab==='import'?'':'hidden lg:block'}`}>
          <div className="flex flex-wrap items-center justify-between gap-3"><div><h2 className="font-semibold">Import a Riftatlas list</h2><p className="mt-1 text-sm text-slate-500">Preview a list, then reserve available owned cards for this deck.</p></div><button type="button" onClick={()=>setImportOpen(open=>!open)} className="rounded-lg border border-slate-700 px-3 py-2 text-sm">{importOpen?'Hide':'Show'}</button></div>{importOpen&&<>
          <textarea rows="8" aria-label="Riftatlas decklist" className="w-full rounded-lg border border-slate-700 bg-white p-3 font-mono text-sm" placeholder={'Legend:\n1 Example Legend\n\nChampion:\n1 Example Champion\n\nMainDeck:\n3 Example Card\n\nBattlefields:\n1 Example Battlefield\n\nRunes:\n6 Example Rune\n\nSideboard:'} value={riftatlasText} onChange={event=>{setRiftatlasText(event.target.value);setPreview(null)}}/>
          <button disabled={!riftatlasText.trim()||busy} onClick={previewImport} className="rounded-lg bg-indigo-500 px-4 py-2 disabled:opacity-50">Preview Riftatlas list</button>
          {previewError&&<div role="alert" className="text-sm text-red-900">{previewError}</div>}
          {preview&&<div className="space-y-3" aria-live="polite">
            {preview.errors.map(message=><div key={message} className="text-sm text-red-900">{message}</div>)}
            {preview.missing.map((card,index)=><div key={`missing-${index}`} className="rounded-lg border border-amber-800 p-3 text-sm font-semibold text-amber-900">Not in the local card database: {card.quantity} × {card.card_name} ({card.section}).</div>)}
            {importedRows.map((card,index)=>{
              const importId=`${card.definition_key}-${card.zone}-${index}`;
              const rows=collection.filter(row=>row.definition_key===card.definition_key);
              const isLegend=String(card.type_line||'').toLowerCase().includes('legend');
              const isRune=String(card.type_line||'').toLowerCase().includes('rune');
              const validRows=isLegend?[]:rows.filter(row=>isReservable(row)&&isAllowed(row)&&
                (!isRune||Number(row.alternate_art)===Number(card.alternate_art)));
              const owned=validRows.reduce((sum,row)=>sum+Number(row.current_quantity),0);
              const alreadyTaken=activeCards.filter(item=>item.import_id===importId).length;
              const remaining=Math.max(0,Number(card.quantity)-alreadyTaken);
              const sources=validRows.filter(row=>available(row)>0);
              const selectedSource=sources.find(row=>sourceKey(row)===sourceSelection[importId])||sources[0];
              return <article key={importId} className="border border-slate-700 p-3">
                <div className="flex flex-wrap justify-between gap-2"><span className="font-medium">{card.card_name} × {card.quantity} · {card.zone}</span><span className="text-sm">{isLegend?<span className="text-slate-600">Deck legend</span>:owned<card.quantity?<span className="font-semibold text-amber-900">Missing {card.quantity-owned}</span>:<span>Owned {owned}</span>}</span></div>
                {!rows.length&&!isLegend&&<p className="mt-2 text-sm font-semibold text-amber-900">Not in your collection.</p>}
                {isLegend&&<p className="mt-2 text-sm text-slate-600">This deck uses its selected legend; legend cards are not reserved from collection storage.</p>}
                {rows.length>0&&!validRows.length&&<p className="mt-2 text-sm font-semibold text-amber-900">Not available in this legend&apos;s domains.</p>}
                {!isLegend&&selectedSource&&remaining>0&&<div className="mt-3 flex flex-wrap items-end gap-2">
                  <label className="min-w-52 flex-1 text-xs text-slate-600">Take from
                    <select className="mt-1 w-full rounded-lg border border-slate-700 bg-white px-2 py-2" value={sourceKey(selectedSource)} onChange={event=>setSourceSelection(current=>({...current,[importId]:event.target.value}))}>
                      {sources.map(source=><option key={sourceKey(source)} value={sourceKey(source)}>{source.container_name} · {source.finish} · {source.zone} ({available(source)} available)</option>)}
                    </select>
                  </label>
                  <label className="text-xs text-slate-600">Quantity
                    <input type="number" min="1" max={Math.min(remaining,available(selectedSource))} value={quantity[importId]||1} onChange={event=>setQuantity(current=>({...current,[importId]:event.target.value}))} className="mt-1 block w-20 rounded-lg border border-slate-700 bg-white px-2 py-2"/>
                  </label>
                  <button type="button" disabled={busy} onClick={()=>takeImported(card,index)} className="rounded-lg bg-indigo-500 px-3 py-2 text-sm">Take {Math.min(remaining,available(selectedSource))}</button>
                </div>}
                {alreadyTaken>0&&<p className="mt-2 text-sm text-emerald-800">Taken for this list: {alreadyTaken} / {card.quantity}</p>}
              </article>;
            })}
          </div>}
        </>}</section>
        <section className={`glass space-y-3 rounded-xl p-4 ${mobileTab==='add'?'':'hidden lg:block'}`}>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div><h2 className="font-semibold">Add owned cards</h2><p className="mt-1 text-sm text-slate-500">Only unreserved copies that match this legend are available. Cards remain in their original containers.</p></div>
            <button type="button" disabled={busy||!window.isSecureContext} onClick={()=>setScannerOpen(true)} className="rounded-lg bg-indigo-500 px-4 py-2 disabled:opacity-50">Scan a card to take</button>
          </div>
          {!window.isSecureContext&&<p className="text-xs font-semibold text-amber-900">Card scanning requires HTTPS or localhost.</p>}
          <div className="flex gap-2" role="tablist" aria-label="Take cards into">
            {[['main','Main deck'],['sideboard',`Sideboard (${sideboardCount}/10)`]].map(([target,label])=><button key={target} type="button" role="tab" aria-selected={takeTarget===target} onClick={()=>setTakeTarget(target)} className={`rounded-lg px-3 py-2 text-sm ${takeTarget===target?'bg-indigo-500 text-white':'border border-slate-700'}`}>{label}</button>)}
          </div>
          <input aria-label="Search owned cards" value={query} onChange={event=>setQuery(event.target.value)} placeholder="Search cards or containers…" className="w-full rounded-lg border border-slate-700 bg-white px-3 py-2"/>
          {!ownedGroups.length?<p className="text-sm text-slate-500">No available owned cards match this search and legend&apos;s domains.</p>:<div className="h-[calc(100dvh-21rem)] min-h-80 space-y-2 overflow-y-auto lg:h-[calc(100dvh-17.5rem)]">
            {ownedGroups.map(group=>{
            const {identity,sources,card}=group;
            const selectionKey=`owned:${identity}`;
            const selectedSource=sources.find(source=>sourceKey(source)===sourceSelection[selectionKey])||sources[0];
            return <article key={identity} className="flex items-center gap-3 border border-slate-700 p-2">
              {card.image_url&&<img src={card.image_url} alt="" className="h-12 w-9 shrink-0 object-cover"/>}
              <div className="min-w-0 flex-1">
                <div className="truncate font-medium">{card.card_name}</div>
                {sources.length>1&&<label className="mt-1 block text-xs text-slate-600">Take from
                  <select aria-label={`Source for ${card.card_name}`} value={sourceKey(selectedSource)} onChange={event=>setSourceSelection(current=>({...current,[selectionKey]:event.target.value}))} className="mt-1 w-full rounded-lg border border-slate-700 bg-white px-2 py-1">
                    {sources.map(source=><option key={sourceKey(source)} value={sourceKey(source)}>{source.container_name} · {source.finish} · {source.zone} · {source.set_code} #{source.collector_num} ({available(source)} available)</option>)}
                  </select>
                </label>}
                <div className="text-xs text-slate-500">{sources.length===1?`${selectedSource.container_name} · ${selectedSource.finish} · ${selectedSource.zone} · ${selectedSource.set_code} #${selectedSource.collector_num} · `:''}{available(selectedSource)} available from selected source{sources.length>1?` · ${sources.length} sources`:''}</div>
              </div>
              <label className="text-xs text-slate-600">Qty<input aria-label={`Quantity of ${card.card_name} from ${selectedSource.container_name}`} type="number" min="1" max={available(selectedSource)} value={quantity[selectionKey]||1} onChange={event=>setQuantity(current=>({...current,[selectionKey]:event.target.value}))} className="mt-1 block w-16 rounded-lg border border-slate-700 bg-white px-2 py-1"/></label>
              <button type="button" disabled={busy} onClick={()=>reserveCard(selectedSource,quantity[selectionKey])} className="rounded-lg bg-indigo-500 px-3 py-2 text-sm">Take</button>
              </article>;
            })}
          </div>}
        </section>
        </div>
        <section className={`glass space-y-3 rounded-xl p-4 lg:sticky lg:top-24 lg:flex lg:h-[calc(100dvh-7rem)] lg:flex-col ${mobileTab==='deck'?'':'hidden lg:flex'}`}>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div><h2 className="font-semibold">Reserved cards</h2><p className="mt-1 text-sm text-slate-500">When changing this deck, mark removed cards returned before taking replacements.</p></div>
            <span className="text-sm text-slate-500">{activeCards.length} cards reserved · Battlefields {battlefieldCount}/3 · Sideboard {sideboardCount}/10</span>
          </div>
          <div ref={reservedCardsRef} className="h-[calc(100dvh-23rem)] min-h-64 space-y-2 overflow-y-auto lg:h-auto lg:min-h-0 lg:flex-1">
            {!activeCards.length?<p className="text-sm text-slate-500">No cards reserved in this deck yet.</p>:activeCards.map(item=><article key={item.item_id} className="flex items-center gap-3 border border-slate-700 p-2">
              {item.image_url&&<img src={item.image_url} alt="" className="h-14 w-10 object-cover"/>}
              <div className="min-w-0 flex-1">
                <div className="font-medium">{item.card_name}</div>
                <div className="text-xs text-slate-500">Return to {item.container_name||'original container'} · {item.finish} · {item.zone} · {item.set_code} #{item.collector_num}{item.deck_zone==='sideboard'?' · Sideboard':''}</div>
              </div>
              <div className="flex shrink-0 flex-col gap-2">
                <button type="button" disabled={busy} onClick={()=>moveCard(item)} className="rounded-lg border border-indigo-800 px-3 py-2 text-sm text-indigo-900">{item.deck_zone==='sideboard'?'Move to main':'Move to sideboard'}</button>
                <button type="button" disabled={busy} onClick={()=>returnCard(item)} className="rounded-lg border border-emerald-800 px-3 py-2 text-sm text-emerald-900">Mark returned</button>
              </div>
            </article>)}
          </div>
        </section>

        </div>
      </section>}
      {mode==='restoreDeck'&&currentDeck&&<section className="glass space-y-4 rounded-xl p-4">
        <div>
          <h2 className="font-semibold">Return these cards to their original locations</h2>
          <p className="mt-1 text-sm text-slate-600">Put each card back in the listed container and zone, then mark it returned individually. After all cards are returned, confirm below to close the deck and release its remaining reservations; inventory quantities are not changed.</p>
        </div>
        {!activeCards.length?<p className="text-sm text-slate-500">All cards have been marked returned.</p>:<div className="space-y-2">
          {activeCards.map(item=><article key={item.item_id} className="flex items-center gap-3 border border-slate-700 p-3">
            {item.image_url&&<img src={item.image_url} alt="" className="h-16 w-12 object-cover"/>}
            <div className="min-w-0 flex-1">
              <div className="font-semibold">{item.card_name}</div>
              <div className="text-sm text-slate-600">Return to <strong>{item.container_name||'original container (no longer available)'}</strong> · {item.zone} · {item.finish}</div>
              <div className="text-xs text-slate-500">{item.set_code} #{item.collector_num}</div>
            </div>
            <button type="button" disabled={busy} onClick={()=>returnCard(item)} className="shrink-0 rounded-lg border border-emerald-800 px-3 py-2 text-sm text-emerald-900 disabled:opacity-50">I returned this card</button>
          </article>)}
        </div>}
        <button type="button" disabled={busy||activeCards.length>0} onClick={()=>restoreDeck(currentDeck)} className="rounded-lg border border-emerald-800 px-4 py-2 font-semibold text-emerald-900 disabled:opacity-50">{busy?'Restoring…':'Complete deck restore'}</button>
      </section>}
      {!currentDeck&&mode!=='deckBuilder'&&<div role="alert" className="rounded-lg border border-amber-800 bg-amber-50 p-3 text-sm font-semibold text-amber-900">This deck is not active or could not be found.</div>}
    </>}
    {scannerOpen&&<CardScanner
      initialQuantity={1}
      onDone={()=>setScannerOpen(false)}
      onSelectCard={async scanned=>{
        setPendingScan(scanned);
        setPendingScanQuantity(scanned.quantity);
        setPendingScanSource('');
        setScannerOpen(false);
      }}
    />}
  </section>;
}
