import React, {useCallback, useEffect, useRef, useState} from 'react';
import QRCode from 'qrcode';
import {createRoot} from 'react-dom/client';
import './index.css';
import {NavLink, ROUTES, getRoute, isValidContainerId, navigate} from './router.js';
import CardScanner from './scanner/CardScanner.jsx';
import {addInventoryCard} from './scanner/inventory.js';
import {zoneForCard} from './scanner/zone.js';

const secureContextWarning='Camera scanning and PWA installation require a secure browser context. Because this app intentionally supports plain HTTP on a home LAN, use your phone’s native camera to scan the sticker QR code or access the app through HTTPS when available.';
const secureContextDocs='https://github.com/Lennskie/riftbound-local-collection/blob/main/docs/GETTING_STARTED.md#enable-https-for-phone-camera-access';

const tabs=[['dashboard','Dashboard'],['cards','Cards'],['search','Location Search'],['containers','Containers'],['deckBuilder','Deck Builder'],['scan','QR Scanner']];
const routeNames={dashboard:'dashboard',cards:'cards',search:'search',containers:'containers',deckBuilder:'deckBuilder',scan:'scanner'};

const api = async (path, options={}) => {
  const r = await fetch(path, {...options, cache:'no-store', headers:{'Content-Type':'application/json', ...(options.headers||{})}});
  const data = await r.json().catch(()=>({}));
  if (!r.ok) throw new Error(data.error || `HTTP ${r.status}`);
  return data;
};

function App(){
  const [route,setRoute]=useState(() => getRoute(`${window.location.pathname}${window.location.search}`));
  const [mobileMenuOpen,setMobileMenuOpen]=useState(false);
  const [containers,setContainers]=useState([]);
  const [catalog,setCatalog]=useState({status:'empty'});
  const [error,setError]=useState('');

  useEffect(()=>{
    const handlePopState=()=>setRoute(getRoute(`${window.location.pathname}${window.location.search}`));
    window.addEventListener('popstate',handlePopState);
    return ()=>window.removeEventListener('popstate',handlePopState);
  },[]);

  const refresh=async()=>{try{setError(''); const [c,s]=await Promise.all([api('/api/containers'),api('/api/catalog/status')]); setContainers(c.containers);setCatalog(s);}catch(e){setError(e.message)}};
  useEffect(()=>{refresh()},[]);

  const navigation=()=>tabs.map(([id,label])=>{
    const href=ROUTES[id === 'dashboard' ? 'dashboard' : (id === 'scan' ? 'scanner' : (id==='deckBuilder'?'deckBuilder':id))];
    const active=route.name===routeNames[id];
    return <NavLink key={id} href={href} active={active} onClick={()=>setMobileMenuOpen(false)} className={`flex min-h-11 items-center px-3 py-2 text-sm ${active?'bg-indigo-500 text-white':'text-slate-300 hover:bg-slate-800'}`}>{label}</NavLink>;
  });

  if (route.name === 'not-found') return <NotFoundPage/>;

  return <div className="min-h-screen">
    <header className="sticky top-0 z-20 border-b border-slate-800 bg-slate-950/95 backdrop-blur"><div className="mx-auto max-w-7xl px-4"><div className="flex items-center gap-4 py-4"><div><div className="text-xl font-bold">Riftbound</div><div className="text-xs text-slate-400">Local Collection Manager</div></div><nav aria-label="Main navigation" className="ml-auto hidden flex-wrap gap-1 md:flex">{navigation()}</nav><button type="button" className="ml-auto flex h-11 w-11 flex-col items-center justify-center gap-1.5 border border-slate-700 text-slate-300 md:hidden" aria-label={mobileMenuOpen?'Close navigation menu':'Open navigation menu'} aria-expanded={mobileMenuOpen} aria-controls="mobile-navigation" onClick={()=>setMobileMenuOpen(open=>!open)}><span className="h-px w-6 bg-current"/><span className="h-px w-6 bg-current"/><span className="h-px w-6 bg-current"/></button></div>{mobileMenuOpen&&<nav id="mobile-navigation" aria-label="Mobile navigation" className="grid gap-1 border-t border-slate-800 py-2 md:hidden">{navigation()}</nav>}</div></header>
    {error&&<div className="mx-auto max-w-7xl px-4 pt-4"><div className="rounded-lg border border-red-900 bg-red-950/60 p-3 text-sm text-red-200">{error}</div></div>}
    <main className="mx-auto max-w-7xl p-4">{route.name==='box'&&<BoxPage key={route.id} id={route.id}/>} {route.name==='dashboard'&&<Dashboard containers={containers} catalog={catalog} refresh={refresh}/>} {route.name==='cards'&&<Cards containers={containers} refresh={refresh}/>} {route.name==='search'&&<LocationSearch/>} {route.name==='containers'&&<Containers containers={containers} refresh={refresh}/>} {route.name==='deckBuilder'&&<DeckBuilder/>} {route.name==='scanner'&&<Scanner/>}</main>
  </div>
}

function cardDomains(card){
  if(Array.isArray(card.domains))return card.domains;
  if(typeof card.domains==='string'){
    try{return JSON.parse(card.domains)}catch{return ['(invalid domain metadata)']}
  }
  return [];
}

function DeckBuilder(){
  const [savedSession]=useState(()=>{
    try{
      const saved=window.sessionStorage.getItem('riftbound-deck-builder-session');
      const restored=saved?JSON.parse(saved):{};
      return restored&&typeof restored==='object'?restored:{};
    }catch(error){
      console.error('Could not restore the temporary deck-builder session:',error);
      return {};
    }
  });
  const [collection,setCollection]=useState([]);
  const [legendKey,setLegendKey]=useState(savedSession.legendKey||'');
  const [query,setQuery]=useState('');
  const [riftatlasText,setRiftatlasText]=useState('');
  const [preview,setPreview]=useState(null);
  const [previewError,setPreviewError]=useState('');
  const [loading,setLoading]=useState(true);
  const [error,setError]=useState('');
  const [sessionError,setSessionError]=useState('');
  const [taken,setTaken]=useState(Array.isArray(savedSession.taken)?savedSession.taken:[]);
  const [sourceSelection,setSourceSelection]=useState({});
  const [takeQuantity,setTakeQuantity]=useState({});

  const load=useCallback(async()=>{
    setLoading(true);
    try{
      const result=await api('/api/deck-builder/collection');
      setCollection(result.cards||[]);
      setError('');
    }catch(e){setError(e.message)}
    finally{setLoading(false)}
  },[]);
  useEffect(()=>{load()},[load]);
  useEffect(()=>{
    try{
      window.sessionStorage.setItem('riftbound-deck-builder-session',JSON.stringify({legendKey,taken}));
      setSessionError('');
    }catch(storageError){
      setSessionError(`Could not save the temporary deck-builder session: ${storageError.message}`);
    }
  },[legendKey,taken]);

  const legends=[...new Map(collection.filter(card=>String(card.type_line||'').toLowerCase().includes('legend'))
    .map(card=>[card.definition_key,{...card,domains:cardDomains(card)}])).values()];
  const legend=legends.find(card=>card.definition_key===legendKey)||null;
  const allowedDomains=legend?.domains||[];
  const isAllowed=card=>{
    const domains=cardDomains(card);
    return Boolean(legend&&allowedDomains.length&&(!domains.length||domains.every(domain=>allowedDomains.includes(domain))));
  };
  const sourceKey=card=>`${card.container_id}\0${card.printing_id}\0${card.finish}\0${card.zone}`;
  const available=card=>Number(card.current_quantity)-taken.filter(item=>!item.returned&&item.source_key===sourceKey(card)).length;
  const addTaken=(card,quantity=1,importId=null)=>{
    const availableCount=available(card);
    const count=Math.max(0,Math.min(Number(quantity)||0,availableCount));
    if(!count)return;
    const additions=Array.from({length:count},()=>({
      id:globalThis.crypto?.randomUUID?.()||`${Date.now()}-${Math.random()}`,
      ...card,
      source_key:sourceKey(card),
      import_id:importId,
      returned:false
    }));
    setTaken(current=>[...current,...additions]);
  };
  const confirmReturn=id=>setTaken(current=>current.map(item=>item.id===id?{...item,returned:!item.returned}:item));
  const ownedRows=collection.filter(card=>isAllowed(card)&&available(card)>0&&
    `${card.card_name} ${card.container_name} ${card.set_code}`.toLowerCase().includes(query.trim().toLowerCase()));
  const importedRows=preview?.cards||[];
  const previewImport=async()=>{
    setPreview(null);setPreviewError('');
    try{
      const result=await api('/api/deck-builder/riftatlas/preview',{method:'POST',body:JSON.stringify({text:riftatlasText})});
      setPreview(result);
      setSourceSelection({});
      setTakeQuantity({});
      const importedLegend=result.cards.find(card=>String(card.type_line||'').toLowerCase().includes('legend'));
      if(importedLegend&&collection.some(card=>card.definition_key===importedLegend.definition_key)){
        setLegendKey(importedLegend.definition_key);
      }
    }catch(e){setPreviewError(e.message)}
  };
  const takeImported=(card,index)=>{
    const importId=`${card.definition_key}-${card.zone}-${index}`;
    const alreadyTaken=taken.filter(item=>item.import_id===importId).length;
    const remaining=Math.max(0,Number(card.quantity)-alreadyTaken);
    const sources=collection.filter(row=>row.definition_key===card.definition_key&&isAllowed(row)&&available(row)>0);
    const source=sources.find(row=>sourceKey(row)===sourceSelection[importId])||sources[0];
    if(!source)return;
    const quantity=Math.min(remaining,available(source),Math.max(1,Number(takeQuantity[importId])||1));
    addTaken(source,quantity,importId);
  };
  const missingOwned=card=>collection.filter(row=>row.definition_key===card.definition_key&&isAllowed(row))
    .reduce((sum,row)=>sum+Number(row.current_quantity),0);

  return <section className="space-y-6">
    <div><h1 className="text-3xl font-bold">{legend?`Deck Builder — ${legend.card_name}`:'Deck Builder'}</h1><p className="mt-1 text-slate-400">Choose a legend, gather cards from your collection, then use the return checklist to put every copy back where it belongs. This page never changes container inventory.</p></div>
    {error&&<div role="alert" className="rounded-lg border border-red-900 bg-red-950/60 p-3 text-sm text-red-200">{error}<button onClick={load} className="ml-3 underline">Retry</button></div>}
    {sessionError&&<div role="alert" className="rounded-lg border border-red-900 bg-red-950/60 p-3 text-sm text-red-200">{sessionError}</div>}
    {loading?<div className="text-slate-400">Loading your owned cards…</div>:<>
      <section className="glass space-y-3 rounded-xl p-4">
        <label className="block text-sm text-slate-400">Legend
          <select className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-white" value={legendKey} onChange={event=>setLegendKey(event.target.value)}>
            <option value="">Choose a legend you own</option>
            {legends.map(card=><option key={card.definition_key} value={card.definition_key}>{card.card_name}{card.domains.length?` — ${card.domains.join(', ')}`:' — domains unavailable'}</option>)}
          </select>
        </label>
        {legend&&<div className="flex items-start gap-3">
          {legend.image_url&&<img src={legend.image_url} alt={`${legend.card_name} card artwork`} className="h-24 w-16 shrink-0 object-cover"/>}
          <div className="min-w-0">
            <div className="font-semibold">{legend.card_name}</div>
            {!allowedDomains.length
              ?<p role="status" className="mt-1 text-sm font-semibold text-amber-900">The catalog has no domain data for this legend yet. Sync the catalog, then reload the Deck Builder to apply its deck restrictions.</p>
              :<p className="mt-1 text-sm text-slate-700">Allowed domains: {allowedDomains.join(', ')}</p>}
          </div>
        </div>}
        {!legends.length&&<p className="text-sm font-semibold text-amber-900">No owned legend was found in the collection.</p>}
        {collection.length>0&&collection.every(card=>!card.domains.length)&&<p className="text-xs text-slate-500">Domain metadata is missing from this local catalog. Use Catalog synchronization on the Dashboard before building a domain-restricted deck.</p>}
      </section>

      <section className="glass space-y-4 rounded-xl p-4">
        <div><h2 className="font-semibold">Import a Riftatlas list</h2><p className="mt-1 text-sm text-slate-400">The preview matches names against the local catalog and your owned copies. Cards not in your collection are listed; nothing is imported into a container.</p></div>
        <textarea rows="10" aria-label="Riftatlas decklist" className="w-full rounded-lg border border-slate-700 bg-slate-900 p-3 font-mono text-sm" placeholder={'Legend:\n1 Example Legend\n\nChampion:\n1 Example Champion\n\nMainDeck:\n3 Example Card\n\nBattlefields:\n1 Example Battlefield\n\nRunes:\n6 Example Rune\n\nSideboard:'} value={riftatlasText} onChange={event=>{setRiftatlasText(event.target.value);setPreview(null)}}/>
        <button disabled={!riftatlasText.trim()} onClick={previewImport} className="rounded-lg bg-indigo-500 px-4 py-2 disabled:opacity-50">Preview Riftatlas list</button>
        {previewError&&<div role="alert" className="text-sm text-red-300">{previewError}</div>}
        {preview&&<div className="space-y-3" aria-live="polite">
          {preview.errors.map(message=><div key={message} className="text-sm text-red-300">{message}</div>)}
          {preview.missing.map((card,index)=><div key={`missing-${index}`} className="rounded-lg border border-amber-800 p-3 text-sm font-semibold text-amber-900">Not in the local card database: {card.quantity} × {card.card_name} ({card.section}).</div>)}
          {importedRows.map((card,index)=>{
            const importId=`${card.definition_key}-${card.zone}-${index}`;
            const rows=collection.filter(row=>row.definition_key===card.definition_key);
            const validRows=rows.filter(row=>isAllowed(row));
            const owned=validRows.reduce((sum,row)=>sum+Number(row.current_quantity),0);
            const alreadyTaken=taken.filter(item=>item.import_id===importId).length;
            const remaining=Math.max(0,Number(card.quantity)-alreadyTaken);
            const sources=validRows.filter(row=>available(row)>0);
            const selectedSource=sources.find(row=>sourceKey(row)===sourceSelection[importId])||sources[0];
            return <div key={importId} className="rounded-lg border border-slate-700 p-3">
              <div className="flex flex-wrap items-center justify-between gap-2"><div className="font-medium">{card.card_name} <span className="text-sm text-slate-400">× {card.quantity} · {card.zone}</span></div><div className="text-sm">{owned<card.quantity?<span className="font-semibold text-amber-900">Missing {card.quantity-owned}</span>:<span className="text-emerald-300">Owned {owned}</span>}</div></div>
              {legend&&!isAllowed(card)&&<p className="mt-2 text-sm font-semibold text-amber-900">Outside {legend.card_name}&apos;s allowed domains; cannot be selected.</p>}
              {!rows.length&&<p className="mt-2 text-sm font-semibold text-amber-900">Not in your collection.</p>}
              {rows.length>0&&!validRows.length&&legend&&<p className="mt-2 text-sm font-semibold text-amber-900">Not available in the selected legend&apos;s domains.</p>}
              {selectedSource&&remaining>0&&<div className="mt-3 flex flex-wrap items-end gap-2">
                <label className="min-w-52 flex-1 text-xs text-slate-400">Take from<select className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-900 px-2 py-2 text-white" value={sourceKey(selectedSource)} onChange={event=>setSourceSelection(current=>({...current,[importId]:event.target.value}))}>{sources.map(source=><option key={sourceKey(source)} value={sourceKey(source)}>{source.card_name} · {source.container_name} · {source.finish} · {source.zone} ({available(source)} available)</option>)}</select></label>
                <label className="text-xs text-slate-400">Quantity<input type="number" min="1" max={Math.min(remaining,available(selectedSource))} value={takeQuantity[importId]||1} onChange={event=>setTakeQuantity(current=>({...current,[importId]:event.target.value}))} className="mt-1 block w-20 rounded-lg border border-slate-700 bg-slate-900 px-2 py-2 text-white"/></label>
                <button onClick={()=>takeImported(card,index)} className="rounded-lg bg-indigo-500 px-3 py-2 text-sm">Take {Math.min(remaining,available(selectedSource))}</button>
              </div>}
              {alreadyTaken>0&&<p className="mt-2 text-sm text-emerald-300">Taken for this list: {alreadyTaken} / {card.quantity}</p>}
            </div>;
          })}
        </div>}
      </section>

      <section className="glass space-y-3 rounded-xl p-4">
        <div><h2 className="font-semibold">Add owned cards</h2><p className="mt-1 text-sm text-slate-400">Only cards you currently own in a container are shown. Each source row remains separate so you can track split copies.</p></div>
        <input aria-label="Search owned cards" value={query} onChange={event=>setQuery(event.target.value)} placeholder="Search owned cards or container…" className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2"/>
        {!legend&&<p className="text-sm text-slate-500">Choose a legend to see cards allowed in its domains.</p>}
        {legend&&allowedDomains.length>0&&<div className="max-h-96 space-y-2 overflow-y-auto">{ownedRows.map(card=><div key={sourceKey(card)} className="flex items-center gap-3 rounded-lg border border-slate-700 p-2">
          {card.image_url&&<img src={card.image_url} alt="" className="h-16 w-12 object-cover"/>}
          <div className="min-w-0 flex-1"><div className="truncate font-medium">{card.card_name}</div><div className="text-xs text-slate-400">{card.container_name} · {card.finish} · {card.zone} · {card.set_code} #{card.collector_num} · {available(card)} available</div></div>
          <label className="text-xs text-slate-400">Qty<input aria-label={`Quantity of ${card.card_name} from ${card.container_name}`} type="number" min="1" max={available(card)} value={takeQuantity[sourceKey(card)]||1} onChange={event=>setTakeQuantity(current=>({...current,[sourceKey(card)]:event.target.value}))} className="mt-1 block w-16 rounded-lg border border-slate-700 bg-slate-900 px-2 py-1 text-white"/></label>
          <button onClick={()=>addTaken(card,Math.min(available(card),Math.max(1,Number(takeQuantity[sourceKey(card)])||1)))} className="rounded-lg bg-indigo-500 px-3 py-2 text-sm">Take</button>
        </div>)}{!ownedRows.length&&<p className="text-sm text-slate-500">No available owned cards match this search and legend&apos;s domains.</p>}</div>}
      </section>
    </>}

    <section className="glass space-y-3 rounded-xl p-4">
      <div className="flex flex-wrap items-center justify-between gap-2"><div><h2 className="font-semibold">Cards taken</h2><p className="mt-1 text-sm text-slate-400">Confirm each individual copy after returning it to its original container and zone.</p></div><span className="text-sm text-slate-400">{taken.filter(item=>!item.returned).length} still out · {taken.length} total</span></div>
      {!taken.length?<p className="text-sm text-slate-500">No cards taken yet.</p>:<div className="space-y-2">{taken.map((item,index)=><div key={item.id} className={`flex items-center gap-3 rounded-lg border p-2 ${item.returned?'border-emerald-900 opacity-70':'border-slate-700'}`}>
        {item.image_url&&<img src={item.image_url} alt="" className="h-14 w-10 object-cover"/>}
        <div className="min-w-0 flex-1"><div className="font-medium">{item.card_name} <span className="text-xs text-slate-500">copy {index+1}</span></div><div className="text-xs text-slate-400">Return to {item.container_name} · {item.finish} · {item.zone} · {item.set_code} #{item.collector_num}</div></div>
        <button aria-pressed={item.returned} onClick={()=>confirmReturn(item.id)} className={`rounded-lg px-3 py-2 text-sm ${item.returned?'bg-emerald-800':'bg-slate-700'}`}>{item.returned?'Returned ✓':'Confirm returned'}</button>
      </div>)}</div>}
      {!!taken.length&&<button onClick={()=>{setTaken([]);setPreview(null)}} className="rounded-lg border border-slate-700 px-3 py-2 text-sm">Clear checklist</button>}
    </section>
  </section>;
}

function NotFoundPage(){
  return <main className="mx-auto max-w-xl p-6"><div className="glass rounded-2xl p-6 text-center"><h1 className="text-3xl font-bold">404</h1><p className="mt-3 text-slate-500">Page not found.</p><NavLink href="/" className="mt-5 inline-flex rounded-lg bg-indigo-500 px-4 py-2 text-white">Return to Dashboard</NavLink></div></main>;
}

function BoxPage({id}){
  const [data,setData]=useState(null);
  const [locations,setLocations]=useState([]);
  const [err,setErr]=useState('');
  const [busy,setBusy]=useState(false);
  const [moveTarget,setMoveTarget]=useState('');
  const [moveZone,setMoveZone]=useState('sideboard');
  const [scanMessage,setScanMessage]=useState('');
  const [scannerOpen,setScannerOpen]=useState(false);
  const [notice,setNotice]=useState('');
  const [riftatlasText,setRiftatlasText]=useState('');
  const [riftatlasPreview,setRiftatlasPreview]=useState(null);
  const destinationScannerProcessingRef=useRef(false);
  const load=useCallback(async()=>{
    try{const [next,all]=await Promise.all([api(`/api/containers/${id}`),api('/api/containers')]);setData(next);setLocations(all.containers);setErr('');return true}
    catch(e){setErr(e.message);return false}
  },[id]);
  useEffect(()=>{setData(null);setErr('');load()},[load]);
  const label=async()=>{if(!data)return;const payload=String(data.container.container_id);const canvas=document.createElement('canvas');await QRCode.toCanvas(canvas,payload,{width:600,margin:2});const a=document.createElement('a');a.href=canvas.toDataURL('image/png');a.download=`${data.container.name}-qr.png`;a.click()};
  const addCard=async(printing_id,quantity,finish,zone)=>{
    setBusy(true);
    try{
      await api(`/api/containers/${id}/inventory/bulk`,{method:'POST',body:JSON.stringify({cards:[{printing_id,quantity,finish,zone}]})});
      await load();
      return true;
    }catch(e){setErr(e.message);return false}finally{setBusy(false)}
  };
  const changeQuantity=async(card,quantity)=>{
    setBusy(true);
    try{
      await api(`/api/containers/${id}/inventory`,{method:'PUT',body:JSON.stringify({printing_id:card.printing_id,finish:card.finish,zone:card.zone,quantity})});
      await load();
    }catch(e){setErr(e.message)}finally{setBusy(false)}
  };
  const changeFinish=async card=>{
    setBusy(true);
    try{
      await api(`/api/containers/${id}/inventory`,{method:'PUT',body:JSON.stringify({printing_id:card.printing_id,finish:card.finish,to_finish:card.finish==='foil'?'normal':'foil',zone:card.zone})});
      await load();
    }catch(e){setErr(e.message)}finally{setBusy(false)}
  };
  const removeCard=async card=>{
    setBusy(true);
    try{
      await api(`/api/containers/${id}/inventory?printing_id=${encodeURIComponent(card.printing_id)}&finish=${encodeURIComponent(card.finish)}&zone=${encodeURIComponent(card.zone)}`,{method:'DELETE'});
      await load();
    }catch(e){setErr(e.message)}finally{setBusy(false)}
  };
  const lockDeck=async()=>{
    setBusy(true);setNotice('');
    try{const result=await api(`/api/containers/${id}/lock`,{method:'POST'});await load();setNotice(`Deck list locked with ${result.requirements} card definitions.`)}
    catch(e){setErr(e.message)}finally{setBusy(false)}
  };
  const previewImport=async()=>{
    setBusy(true);setErr('');setNotice('');setRiftatlasPreview(null);
    try{setRiftatlasPreview(await api(`/api/containers/${id}/riftatlas/preview`,{method:'POST',body:JSON.stringify({text:riftatlasText})}))}
    catch(e){setErr(e.message)}finally{setBusy(false)}
  };
  const importDeck=async()=>{
    if(!riftatlasPreview?.ready)return;
    if(!window.confirm('Replace this container inventory with the pasted Riftatlas deck and lock its main-deck list?'))return;
    setBusy(true);setErr('');setNotice('');
    try{const result=await api(`/api/containers/${id}/riftatlas/import`,{method:'POST',body:JSON.stringify({text:riftatlasText})});await load();setNotice(`Imported ${result.imported} card definitions and locked the premade deck.`);setRiftatlasPreview(null);setRiftatlasText('')}
    catch(e){setErr(e.message)}finally{setBusy(false)}
  };
  const transfer=async({from,to,printing_id,finish,from_zone='main',to_zone='main',quantity})=>{
    setBusy(true);setErr('');
    try{await api('/api/transfer',{method:'POST',body:JSON.stringify({from_container_id:from,to_container_id:to,printing_id,finish,from_zone,to_zone,quantity})});await load();return true}
    catch(e){setErr(e.message);return false}finally{setBusy(false)}
  };
  const restoreSource=async(source,shortfall)=>{
    const quantity=Math.min(source.quantity,shortfall.shortfall);
    if(await transfer({from:source.container_id,to:id,printing_id:source.printing_id,finish:source.finish,from_zone:source.zone,to_zone:'main',quantity}))setNotice(`Moved ${quantity} × ${shortfall.card_name} from ${source.container_name}.`);
  };
  const destination = data ? locations.find(container=>String(container.container_id)===String(moveTarget))||null : null;
  const currentDeckMove = !!data && (moveTarget===''||String(moveTarget)===String(id));
  const canMoveCards = Boolean(data) && (data.container.type === 'bulk' || Boolean(data.deck_rules));
  const moveEnabled=()=>{
    if(!data || !canMoveCards) return false;
    if(data.container.type === 'bulk') return Boolean(moveTarget) && String(moveTarget)!==String(id) && Boolean(destination);
    if(currentDeckMove) return true;
    return Boolean(destination);
  };
  const buildMoveRequest=(card)=>{
    if(!data) throw new Error('Container data is still loading.');
    const quantity=1;
    if(data.container.type === 'bulk'){
      if(!moveTarget||String(moveTarget)===String(id)||!destination){throw new Error('Choose another box as the destination before moving from a bulk box.');}
      return {from:id,to:destination.container_id,printing_id:card.printing_id,finish:card.finish,from_zone:card.zone,to_zone:'main',quantity};
    }
    if(currentDeckMove){
      const toZone=card.zone==='main'?'sideboard':'main';
      return {from:id,to:id,printing_id:card.printing_id,finish:card.finish,from_zone:card.zone,to_zone:toZone,quantity};
    }
    if(!destination){throw new Error('Choose a valid destination container first.');}
    const toZone=destination.type==='bulk'?'main':moveZone;
    return {from:id,to:destination.container_id,printing_id:card.printing_id,finish:card.finish,from_zone:card.zone,to_zone:toZone,quantity};
  };
  const moveCard=async card=>{
    if(!data){setErr('Container data is still loading.');return;}
    if(!moveEnabled()){
      setErr(data.container.type === 'bulk' ? 'Choose another container before moving from a bulk box.' : 'Choose a destination container first.');
      return;
    }
    try{
      const request=buildMoveRequest(card);
      if(!request.to || !String(request.to).trim())throw new Error('Destination container is missing.');
      if(request.to===request.from && request.from_zone===request.to_zone)throw new Error('The selected move would not change the card location.');
      if(await transfer(request)){
        const destinationName = request.to === request.from ? data.container.name : (locations.find(container=>String(container.container_id)===String(request.to))?.name || 'destination');
        const destinationZone = request.to === request.from ? (request.to_zone === 'main' ? 'main deck' : 'sideboard') : (request.to_zone === 'main' ? 'main deck' : 'sideboard');
        setNotice(`Moved ${request.quantity} × ${card.card_name} to ${destinationName}${request.to === request.from ? '' : ` (${destinationZone})`}.`);
      }
    }catch(error){
      setErr(error.message);
    }
  };

  useEffect(()=>{
    if(!scannerOpen)return undefined;
    let active=true;
    let scanner=null;
    let startPromise;
    let scannerStates;
    import('html5-qrcode').then(({Html5Qrcode,Html5QrcodeScannerState})=>{
      if(!active||!scannerOpen||!window.isSecureContext)return;
      scannerStates=Html5QrcodeScannerState;
      const targetId=`destination-qr-reader-${id}`;
      scanner=new Html5Qrcode(targetId);
      startPromise=scanner.start({facingMode:'environment'},{fps:10,qrbox:{width:240,height:240}},async decoded=>{
        if(destinationScannerProcessingRef.current)return;
        destinationScannerProcessingRef.current=true;
        const rawValue=String(decoded||'').trim();
        const normalizedValue=String(rawValue);
        if(!normalizedValue||!isValidContainerId(normalizedValue)){
          setScanMessage('This QR code is not a valid container ID.');
          destinationScannerProcessingRef.current=false;
          return;
        }
        const matched=locations.find(container=>String(container.container_id)===normalizedValue);
        if(!matched){
          setScanMessage('That QR code does not match one of the containers on this page.');
          destinationScannerProcessingRef.current=false;
          return;
        }
        const selectedId=String(matched.container_id);
        const sameContainer=selectedId===String(id);
        setMoveTarget(sameContainer ? '' : selectedId);
        setMoveZone('sideboard');
        setScanMessage(sameContainer ? `Selected the current deck for zone movement.` : `Selected destination: ${matched.name}.`);
        setNotice('');
        setErr('');
        try{
          if(scanner.getState()===scannerStates.SCANNING||scanner.getState()===scannerStates.PAUSED){
            await scanner.stop();
          }
        }finally{
          setScannerOpen(false);
          destinationScannerProcessingRef.current=false;
        }
      },()=>{}).catch(error=>{
        if(active){setScanMessage(`Camera unavailable: ${error.message}`);}
      });
    }).catch(error=>{
      if(active){setScanMessage(`Camera unavailable: ${error.message}`);}
    });
    return()=>{
      active=false;
      if(scanner){
        void (async()=>{
          if(startPromise) await startPromise;
          if(scanner.getState()===scannerStates.SCANNING||scanner.getState()===scannerStates.PAUSED)await scanner.stop();
          if(scanner.isScanning) await scanner.stop();
        })().catch(error=>console.error('Failed to stop destination QR scanner:',error));
      }
    };
  },[scannerOpen,id,locations]);

  const openDestinationScanner=()=>{
    if(!window.isSecureContext){
      setScanMessage(secureContextWarning);
      return;
    }
    setScanMessage('');
    setScannerOpen(true);
  };
  if(!data)return <div className="space-y-4"><div>{err&&<div role="alert" className="flex items-start justify-between gap-4 rounded-lg border border-red-900 bg-red-950/60 p-3 text-sm text-red-200"><span>{err}</span><button aria-label="Dismiss error" onClick={()=>setErr('')} className="text-red-200 hover:text-white">×</button></div>}<div>{err?<button onClick={load} className="rounded-lg bg-slate-800 px-3 py-2">Retry</button>:'Loading…'}</div></div></div>;
  return <div className="flex flex-col space-y-6">
    {err&&<div role="alert" className="flex items-start justify-between gap-4 rounded-lg border border-red-900 bg-red-950/60 p-3 text-sm text-red-200"><span>{err}</span><button aria-label="Dismiss error" onClick={()=>setErr('')} className="text-red-200 hover:text-white">×</button></div>}
    {notice&&<div role="status" className="flex items-start justify-between gap-4 rounded-lg border border-emerald-900 bg-emerald-950/40 p-3 text-sm text-emerald-200"><span>{notice}</span><button aria-label="Dismiss message" onClick={()=>setNotice('')} className="text-emerald-200 hover:text-white">×</button></div>}
    <div className="flex flex-wrap items-center gap-3"><NavLink href="/" className="text-indigo-300">← Home</NavLink><div className="ml-auto flex gap-2"><button onClick={label} className="rounded-lg bg-indigo-500 px-3 py-2 text-sm">Generate 2&quot; QR label</button><button onClick={()=>window.print()} className="rounded-lg bg-slate-800 px-3 py-2 text-sm">Print</button></div></div>    <section className="glass rounded-2xl p-5"><h1 className="text-3xl font-bold">{data.container.name}</h1><p className="text-slate-400">{data.container.type} · {data.container.description||'No description'}</p></section>
    {data.container.type==='premade'&&<section className="glass order-7 rounded-xl p-4 space-y-3">
      <h2 className="mb-3 font-semibold">Import Riftatlas decklist</h2>
      <p className="mt-1 text-sm text-slate-400">Paste the complete Riftatlas text export. Preview checks card names and limits before replacing this container and locking its main deck.</p>
      <textarea rows="14" className="w-full rounded-lg border border-slate-700 bg-slate-900 p-3 font-mono text-sm" placeholder={'Legend:\n1 Lux, Lady of Luminosity\n\nChampion:\n1 Lux, Crownguard\n\nMainDeck:\n3 Back to Back\n\nBattlefields:\n1 Abandoned Hall\n\nRunes:\n6 Mind Rune\n\nSideboard:'} value={riftatlasText} onChange={e=>{setRiftatlasText(e.target.value);setRiftatlasPreview(null)}}/><div className="flex flex-wrap gap-3"><button disabled={busy||!riftatlasText.trim()} onClick={previewImport} className="rounded-lg bg-slate-700 px-4 py-2 font-medium disabled:opacity-50">Preview list</button>{riftatlasPreview?.ready&&<button disabled={busy} onClick={importDeck} className="rounded-lg bg-indigo-500 px-4 py-2 font-medium disabled:opacity-50">Replace contents and import</button>}</div>      {riftatlasPreview&&<div className="space-y-2 rounded-lg border border-slate-700 p-3" aria-live="polite"><div className={riftatlasPreview.ready?'text-emerald-300':'font-semibold text-amber-900'}>{riftatlasPreview.ready?`Ready: ${riftatlasPreview.cards.length} card definitions matched.`:'Import needs attention.'}</div>{riftatlasPreview.deck_rules&&<div className="text-sm text-slate-300">Main {riftatlasPreview.deck_rules.summary.main}/40 · Runes {riftatlasPreview.deck_rules.summary.runes}/12 · Legends {riftatlasPreview.deck_rules.summary.legends}/1 · Battlefields {riftatlasPreview.deck_rules.summary.battlefields}/3 · Sideboard {riftatlasPreview.deck_rules.summary.sideboard}/10</div>}{riftatlasPreview.deck_rules.warnings.map(message=><div key={message} className="text-sm font-semibold text-amber-900">{message}</div>)}{riftatlasPreview.missing.length>0&&<div className="text-sm font-semibold text-amber-900">Not found in catalog: {riftatlasPreview.missing.map(card=>card.card_name).join(', ')}</div>}{riftatlasPreview.errors.map(message=><div key={message} className="text-sm text-red-300">{message}</div>)}{riftatlasPreview.deck_rules.violations.map(message=><div key={message} className="text-sm text-red-300">{message}</div>)}</div>}</section>}
    {data.deck_rules&&<section className="glass order-5 rounded-xl p-4"><div className="flex flex-wrap items-center justify-between gap-3"><div><h2 className="font-semibold">Locked deck list</h2><p className="mt-1 text-sm text-slate-400">{data.container.deck_locked_at?`Locked ${new Date(data.container.deck_locked_at).toLocaleString()}. Scanning this QR shows missing cards and their current locations.`:'Lock the current main deck as its expected list. Sideboard cards are not included.'}</p></div><button disabled={busy||data.inventory.filter(card=>card.zone==='main'&&card.current_quantity>0).length===0} onClick={lockDeck} className="rounded-lg bg-indigo-500 px-4 py-2 font-medium disabled:opacity-50">{data.container.deck_locked_at?'Update locked list':'Lock current deck'}</button></div></section>}
    {data.deck_rules&&<section className="glass order-2 rounded-xl p-4"><h2 className="mb-3 font-semibold">Deck limits</h2>{data.deck_rules.warnings.length>0&&<div role="status" className="mb-3 rounded-lg border border-amber-800 bg-amber-950/40 p-3 text-sm text-amber-200">Review deck size: {data.deck_rules.warnings.join(' ')}</div>}<div className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-5"><DeckCount label="Main deck" count={data.deck_rules.summary.main} limit={40}/><DeckCount label="Runes" count={data.deck_rules.summary.runes} limit={12}/><DeckCount label="Legends" count={data.deck_rules.summary.legends} limit={1}/><DeckCount label="Battlefields" count={data.deck_rules.summary.battlefields} limit={3}/><DeckCount label="Sideboard" count={data.deck_rules.summary.sideboard} limit={10}/></div>{data.deck_rules.violations.length>0&&<ul className="mt-3 list-disc space-y-1 pl-5 text-sm text-red-300">{data.deck_rules.violations.map(rule=><li key={rule}>{rule}</li>)}</ul>}</section>}
    {canMoveCards&&<section className="glass order-3 rounded-xl p-4"><h2 className="font-semibold">Move cards</h2><p className="mt-1 text-sm text-slate-400">Choose a destination, then use the button beside the card.</p><div className="mt-3 flex flex-wrap items-end gap-3"><label className="min-w-52 flex-1 text-sm text-slate-400">Destination container<select aria-label="Move destination" className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-white" value={moveTarget} onChange={e=>{const next=e.target.value;setMoveTarget(next);if(!next)setMoveZone('sideboard');}}><option value="">{data.container.type==='bulk'?'This box (choose another box)':'This deck (Sideboard default)'}</option>{locations.filter(location=>String(location.container_id)!==String(id)).map(location=><option key={location.container_id} value={location.container_id}>{location.name} ({location.type})</option>)}</select></label><button type="button" aria-label="Scan destination box QR" title="Scan destination box QR" onClick={openDestinationScanner} className="flex h-10 w-10 items-center justify-center rounded-lg border border-indigo-400 bg-indigo-600 text-white hover:bg-indigo-500"><svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="h-5 w-5"><path d="M4 7h3l1.5-2h7L17 7h3v12H4z"/><circle cx="12" cy="13" r="3.5"/></svg></button>{data.container.type==='bulk'&&destination?<p className="text-sm text-slate-400">Destination zone: Cards</p>:data.container.type!=='bulk'&&(moveTarget===''||String(moveTarget)===String(id))?null:destination?.type==='bulk'?<p className="text-sm text-slate-400">Destination zone: Cards</p>:data.container.type!=='bulk'&&<label className="text-sm text-slate-400">Destination zone<select aria-label="Move destination zone" className="mt-1 block rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-white" value={moveZone} onChange={e=>setMoveZone(e.target.value)}><option value="main">Main deck</option><option value="sideboard">Sideboard</option></select></label>}</div>{scannerOpen&&<div className="mt-4 rounded-xl border border-slate-700 bg-slate-950 p-3" role="region" aria-label="Destination box QR scanner"><div className="mb-2 flex items-center justify-between gap-3"><strong className="text-sm">Scan destination box QR</strong><button type="button" onClick={()=>{setScannerOpen(false);setScanMessage('');}} className="rounded-lg border border-slate-700 px-3 py-2 text-sm text-slate-300">Cancel scan</button></div><div id={`destination-qr-reader-${id}`} className="overflow-hidden rounded-xl bg-black min-h-64" aria-label="Camera view for destination QR code" /><p className="mt-2 text-sm text-slate-300" role="status" aria-live="polite">{scanMessage||'Waiting for QR code…'}</p></div>}{scanMessage&&!scannerOpen&&<p className="mt-3 text-sm text-slate-300" role="status" aria-live="polite">{scanMessage}</p>}</section>}
    {(data.container.type==='bulk'?['main']:['main','sideboard']).map(zone=>{const cards=data.inventory.filter(card=>card.zone===zone&&card.current_quantity>0).sort((a,b)=>{if(zone==='main'){const rank=type=>{const value=String(type||'').toLowerCase();return value.includes('legend')?0:value.includes('rune')?2:value.includes('battlefield')?3:1};const difference=rank(a.type_line)-rank(b.type_line);if(difference)return difference}return a.card_name.localeCompare(b.card_name)});const zoneName=data.container.type==='bulk'?'Cards':(moveTarget===''||String(moveTarget)===String(id))?(zone==='main'?'Sideboard':'Main deck'):destination?.type==='bulk'?'Cards':moveZone==='main'?'Main deck':'Sideboard';const moveLabel=(moveTarget===''||String(moveTarget)===String(id))?`Move 1 to ${zoneName}`:`Move 1 to ${destination?.name||'destination'} · ${zoneName}`;return <section key={zone} className="order-4"><h2 className="mb-3 font-semibold">{zone==='main'?(data.container.type==='bulk'?'Cards':'Main deck'):'Sideboard'} <span className="text-sm font-normal text-slate-500">({cards.reduce((total,card)=>total+card.current_quantity,0)} cards)</span></h2><div className="space-y-2">{cards.map(x=><div key={`${x.printing_id}-${x.finish}-${x.zone}`} className="glass rounded-xl p-3 flex flex-wrap items-center gap-3"><img src={x.image_url} className="h-20 w-14 object-cover rounded"/><div className="min-w-0 flex-1"><div className="font-medium">{x.card_name}</div><div className="text-xs text-slate-500">{x.printing_id} · {x.finish} · {x.current_quantity} copies</div></div>{canMoveCards&&<button disabled={busy||!moveEnabled()} onClick={()=>moveCard(x)} className="rounded-lg bg-amber-700 px-3 py-2 text-sm font-medium disabled:opacity-50">{moveLabel}</button>}<div className="flex gap-2"><button disabled={busy} onClick={()=>changeFinish(x)} className="rounded-lg bg-slate-800 px-3 py-2 text-sm disabled:opacity-50">{x.finish==='foil'?'Make normal':'Make foil'}</button><button disabled={busy} onClick={()=>changeQuantity(x,x.current_quantity-1)} className="rounded-lg bg-slate-800 px-3 py-2 text-sm disabled:opacity-50">Remove 1</button><button disabled={busy} onClick={()=>removeCard(x)} className="rounded-lg border border-red-900 px-3 py-2 text-sm text-red-200 hover:bg-red-950/60 disabled:opacity-50">Remove all</button></div></div>)}{!cards.length&&<div className="text-slate-500">No cards in this {data.container.type==='bulk'?'container':zone==='main'?'deck':'sideboard'}.</div>}</div></section>})}
    {data.container.deck_locked_at&&<section className="order-1 space-y-3"><div><h2 className="font-semibold">Missing from locked list</h2><p className="text-sm text-slate-400">Available copies elsewhere are listed below. Move them here to restore the deck.</p></div>{data.shortfalls?.length>0?data.shortfalls.map(item=><div key={item.definition_key} className="glass rounded-xl p-4"><div className="flex items-start justify-between gap-3"><div><div className="font-medium">{item.card_name}</div><div className="text-sm text-amber-300">Missing {item.shortfall} of {item.required_quantity}</div></div></div>{item.sources.length>0?<div className="mt-3 space-y-2">{item.sources.map(source=>{const quantity=Math.min(source.quantity,item.shortfall);return <div key={`${source.container_id}-${source.printing_id}-${source.finish}-${source.zone}`} className="flex flex-wrap items-center gap-3 rounded-lg border border-slate-800 p-2"><div className="min-w-0 flex-1 text-sm"><span className="font-medium">{source.container_name}</span><span className="text-slate-500"> · {source.quantity} available · {source.finish}{source.zone==='sideboard'?' · sideboard':''} · {source.set_code} #{source.collector_num}</span></div><button disabled={busy} onClick={()=>restoreSource(source,item)} className="rounded-lg bg-emerald-700 px-3 py-2 text-sm font-medium disabled:opacity-50">Move {quantity} to deck</button></div>})}</div>:<p className="mt-3 text-sm text-slate-500">No matching copies are currently stored in another container.</p>}</div>):<div className="rounded-lg border border-emerald-900 bg-emerald-950/40 p-3 text-sm text-emerald-200">The locked main deck is complete.</div>}</section>}
  </div>;
}

function DeckCount({label,count,limit}){return <div><div className="text-slate-400">{label}</div><div className={count>limit?'text-red-300':'font-medium'}>{count} / {limit}</div></div>}

function CardSearch({onAdd,disabled=false,deckType='custom'}){
  const [query,setQuery]=useState('');
  const [rows,setRows]=useState([]);
  const [quantity,setQuantity]=useState(1);
  const [zone,setZone]=useState('main');
  const [adding,setAdding]=useState('');
  const [message,setMessage]=useState('');
  useEffect(()=>{
    if(query.trim().length<2){setRows([]);return}
    const timer=setTimeout(()=>api(`/api/cards?q=${encodeURIComponent(query)}&limit=20`).then(d=>setRows(d.cards||[])).catch(e=>setMessage(e.message)),250);
    return()=>clearTimeout(timer);
  },[query]);
  const submit=async card=>{
    setAdding(card.printing_id);setMessage('');
    const cardZone=zoneForCard(card.type_line,zone,deckType);
    const ok=await onAdd(card.printing_id,quantity,card.is_foil?'foil':'normal',cardZone);
    setMessage(ok?`Added ${quantity} × ${card.card_name}.`:'Could not add card.');
    setAdding('');
  };
  return <div className="space-y-3">
    <input className="w-full rounded-lg bg-slate-900 border border-slate-700 px-3 py-2" placeholder="Search card name…" value={query} onChange={e=>setQuery(e.target.value)}/>
    <div className="grid gap-3 sm:grid-cols-[140px_160px_180px]">
      <label className="text-sm text-slate-400">Quantity<input type="number" min="1" step="1" className="mt-1 w-full rounded-lg bg-slate-900 border border-slate-700 px-3 py-2 text-white" value={quantity} onChange={e=>setQuantity(Math.max(1,Number(e.target.value)||1))}/></label>
      {deckType!=='bulk'&&<label className="text-sm text-slate-400">Zone<select className="mt-1 w-full rounded-lg bg-slate-900 border border-slate-700 px-3 py-2 text-white" value={zone} onChange={e=>setZone(e.target.value)}><option value="main">Main deck</option><option value="sideboard">Sideboard</option></select></label>}
    </div>
    {message&&<div className="text-sm text-slate-300" role="status">{message}</div>}
    {rows.length>0&&<div className="max-h-96 space-y-2 overflow-y-auto">{rows.map(card=><div key={card.printing_id} className="flex items-center gap-3 rounded-lg border border-slate-800 p-2"><img src={card.image_url||''} alt="" className="h-16 w-12 rounded object-cover"/><div className="min-w-0 flex-1"><div className="truncate text-sm font-medium">{card.card_name}</div><div className="text-xs text-slate-500">{card.set_code} #{card.collector_num} · {card.printing_id}</div></div><button disabled={disabled||adding===card.printing_id} onClick={()=>submit(card)} className="rounded-lg bg-indigo-500 px-3 py-2 text-sm font-medium disabled:opacity-50">{adding===card.printing_id?'Adding…':'Add'}</button></div>)}</div>}
    {query.trim().length>=2&&!rows.length&&!message&&<div className="text-sm text-slate-500">No matching cards.</div>}
  </div>;
}

function LocationSearch(){
  const [query,setQuery]=useState('');
  const [results,setResults]=useState([]);
  const [error,setError]=useState('');
  const [selection,setSelection]=useState(null);
  useEffect(()=>{
    if(query.trim().length<2){setResults([]);setSelection(null);return}
    const timer=setTimeout(()=>api(`/api/search?q=${encodeURIComponent(query)}`).then(r=>{const owned=(r.results||[]).filter(row=>row.container_id && Number(row.current_quantity ?? 0)>0);setResults(owned);setSelection(null);}).catch(e=>setError(e.message)),250);
    return()=>clearTimeout(timer);
  },[query]);
  const groups=Object.values(results.reduce((acc,row)=>{
    const finish=row.finish||'normal';
    const key=`${row.printing_id||`${row.card_name}-${row.set_code}-${row.collector_num}`}-${finish}`;
    if(!acc[key]){
      acc[key]={
        key,
        card_name:row.card_name,
        set_code:row.set_code,
        collector_num:row.collector_num,
        printing_id:row.printing_id,
        image_url:row.image_url,
        finish,
        owned_quantity:0,
        containers:[]
      };
    }
    acc[key].owned_quantity+=Number(row.current_quantity)||0;
    const existing=acc[key].containers.find(c=>c.id===row.container_id);
    if(!existing){acc[key].containers.push({id:row.container_id,name:row.container_name,type:row.container_type});}
    return acc;
  },{}));
  return <section className="max-w-5xl space-y-5"><h1 className="text-3xl font-bold">Location-aware card search</h1><p className="text-slate-400">Search by card name or definition key to find which containers currently hold matching copies.</p><input value={query} onChange={e=>setQuery(e.target.value)} placeholder="Search card name or definition key…" className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-3" />{error&&<div className="rounded-lg border border-red-900 bg-red-950/60 p-3 text-sm text-red-200">{error}</div>}{query.trim().length>=2&&groups.length===0&&!error&&<div className="rounded-lg border border-slate-800 bg-slate-900/60 p-3 text-sm text-slate-400">No owned matches found for “{query}”.</div>}{groups.length>0&&<div className="space-y-3">{groups.map(item=><button key={item.key} type="button" onClick={()=>{if(item.containers.length===1){navigate(`/box/${item.containers[0].id}`);return;}setSelection({card_name:item.card_name,containers:item.containers});}} className="glass block w-full rounded-xl p-3 text-left"><div className="flex items-center gap-3"><img src={item.image_url||''} alt={item.card_name} className="h-20 w-14 rounded object-cover"/><div className="min-w-0 flex-1"><div className="font-medium">{item.card_name}</div><div className="text-xs text-slate-500">{item.set_code} #{item.collector_num} · {item.printing_id}</div></div></div><div className="mt-3 flex flex-wrap gap-2 text-sm text-slate-300"><span className="rounded-full bg-slate-800 px-2.5 py-1">{item.owned_quantity} {item.owned_quantity===1?'copy':'copies'} owned</span><span className="rounded-full bg-slate-800 px-2.5 py-1 capitalize">{item.finish}</span><span className="rounded-full bg-slate-800 px-2.5 py-1">{item.containers.length} storage location{item.containers.length===1?'':'s'}</span>{item.containers.map(container=><span key={`${item.key}-${container.id}`} className="rounded-full bg-slate-800 px-2.5 py-1">{container.name}</span>)}</div></button>)}</div>}{selection&&<div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-4"><div className="w-full max-w-md rounded-2xl border border-slate-700 bg-slate-900 p-5"><h2 className="text-xl font-semibold">Choose a storage box</h2><p className="mt-2 text-sm text-slate-400">{selection.card_name} is stored in multiple containers.</p><div className="mt-4 space-y-2">{selection.containers.map(container=><button key={container.id} type="button" onClick={()=>{navigate(`/box/${container.id}`);}} className="w-full rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-left hover:border-indigo-500">{container.name} <span className="text-slate-400">({container.type})</span></button>)}</div><button type="button" onClick={()=>setSelection(null)} className="mt-4 rounded-lg bg-slate-700 px-3 py-2 text-sm">Cancel</button></div></div>}</section>;
}

function Dashboard({containers,catalog,refresh}){const [syncing,setSyncing]=useState(false); const sync=async()=>{setSyncing(true);try{await api('/api/catalog/sync',{method:'POST'});await refresh()}finally{setSyncing(false)}}; return <div className="space-y-6"><section><h1 className="text-3xl font-bold">Collection dashboard</h1><p className="mt-1 text-slate-400">Everything stays on this machine. Catalog artwork remains remote.</p></section><div className="grid gap-4 md:grid-cols-3"><Stat title="Containers" value={containers.length}/><Stat title="Catalog" value={catalog.status}/><Stat title="Last sync" value={catalog.last_sync||'Never'}/></div><section className="glass rounded-2xl p-5"><div className="flex items-center justify-between gap-4"><div><h2 className="font-semibold">Catalog synchronization</h2><p className="text-sm text-slate-400 mt-1">Rifthunt bulk data is fetched into the local SQLite catalog.</p></div><button disabled={syncing} onClick={sync} className="rounded-lg bg-indigo-500 px-4 py-2 font-medium disabled:opacity-50">{syncing?'Syncing…':'Sync now'}</button></div></section><section><h2 className="mb-3 font-semibold">Your boxes and decks</h2><div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{containers.map(c=><ContainerCard key={c.container_id} c={c}/>)}{!containers.length&&<div className="text-sm text-slate-500">No containers yet. Create a bulk box, premade deck, or custom deck.</div>}</div></section></div>}
function Stat({title,value}){return <div className="glass rounded-2xl p-5"><div className="text-sm text-slate-400">{title}</div><div className="mt-2 text-2xl font-bold">{value}</div></div>}
function ContainerCard({c}){return <NavLink href={`/box/${c.container_id}`} className="glass block rounded-xl p-4 hover:border-indigo-500/50"><div className="flex items-center gap-3">{c.type!=='bulk'&&c.legend_image_url&&<img src={c.legend_image_url} alt={c.legend_name?`${c.legend_name}, deck legend`:'Deck legend'} title={c.legend_name||'Deck legend'} loading="lazy" className="h-24 w-16 shrink-0 rounded object-cover"/>}<div className="min-w-0"><div className="font-semibold">{c.name}</div><div className="mt-1 text-xs uppercase tracking-wide text-slate-500">{c.type}</div><div className="mt-3 text-sm text-slate-300">{c.total_cards} cards</div></div></div></NavLink>}

function Cards({containers,refresh}){
  const [q,setQ]=useState('');
  const [setCode,setSetCode]=useState('');
  const [rows,setRows]=useState([]);
  const [sets,setSets]=useState([]);
  const [container,setContainer]=useState('');
  const [zone,setZone]=useState('main');
  const [finish,setFinish]=useState('normal');
  const [quantity,setQuantity]=useState(1);
  const [adding,setAdding]=useState('');
  const [message,setMessage]=useState('');
  const [scannerOpen,setScannerOpen]=useState(false);
  const containerSelectRef=useRef(null);
  const selectedContainer=containers.find(item=>item.container_id===container);
  useEffect(()=>{api('/api/cards?limit=1').then(d=>setSets(d.sets||[])).catch(()=>{})},[]);
  useEffect(()=>{const t=setTimeout(()=>api(`/api/cards?q=${encodeURIComponent(q)}&set=${encodeURIComponent(setCode)}&limit=60`).then(d=>setRows(d.cards)).catch(()=>{}),250);return()=>clearTimeout(t)},[q,setCode]);
  const focusContainer=()=>{
    containerSelectRef.current?.scrollIntoView({behavior:'smooth',block:'center'});
    containerSelectRef.current?.focus({preventScroll:true});
  };
  const openScanner=()=>{
    setMessage('');
    if(!container){
      setMessage('Choose a container to add scanned cards to.');
      focusContainer();
      return;
    }
    if(!selectedContainer){
      setContainer('');
      setMessage('That container is no longer available. Choose another container.');
      focusContainer();
      return;
    }
    if(!window.isSecureContext){
      setMessage(secureContextWarning);
      return;
    }
    setScannerOpen(true);
  };
  const add=async card=>{
    if(!container)return;
    setAdding(card.printing_id);setMessage('');
    try{
      const cardZone=zoneForCard(card.type_line,zone,selectedContainer?.type);
      await addInventoryCard(container,{printing_id:card.printing_id,quantity,finish,zone:cardZone});
      setMessage(`Added ${quantity} × ${card.card_name} to ${selectedContainer?.name||'container'}.`);
    }catch(e){setMessage(e.message)}finally{setAdding('')}
  };
  return <section>
    <h1 className="text-3xl font-bold">Card catalog</h1>
    <div className="my-5 grid grid-cols-[minmax(0,1fr)_48px] gap-3 md:grid-cols-[minmax(0,1fr)_48px_220px]">
      <input className="min-w-0 rounded-lg border border-slate-700 bg-slate-900 px-3 py-3" placeholder="Search card or definition…" value={q} onChange={e=>setQ(e.target.value)}/>
      <button type="button" onClick={openScanner} aria-label="Scan cards with camera" title="Scan cards with camera" className="flex min-h-12 min-w-12 items-center justify-center rounded-lg bg-indigo-500">
        <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="h-6 w-6"><path d="M4 7h3l1.5-2h7L17 7h3v12H4z"/><circle cx="12" cy="13" r="3.5"/></svg>
      </button>
      <select className="col-span-2 rounded-lg border border-slate-700 bg-slate-900 px-3 py-3 md:col-span-1" value={setCode} onChange={e=>setSetCode(e.target.value)}><option value="">All sets</option>{sets.map(s=><option key={s.set_code} value={s.set_code}>{s.set_code} — {s.set_label}</option>)}</select>
    </div>
    <div className="mb-5 flex flex-wrap items-end gap-3 rounded-xl border border-slate-800 p-3">
      <label className="min-w-52 flex-1 text-sm text-slate-400">Add to container<select ref={containerSelectRef} className="mt-1 w-full rounded-lg bg-slate-900 border border-slate-700 px-3 py-2 text-white" value={container} onChange={e=>setContainer(e.target.value)}><option value="">Choose a container</option>{containers.map(c=><option key={c.container_id} value={c.container_id}>{c.name} ({c.type})</option>)}</select></label>
      <label className="text-sm text-slate-400">Quantity<input type="number" min="1" step="1" className="mt-1 w-24 rounded-lg bg-slate-900 border border-slate-700 px-3 py-2 text-white" value={quantity} onChange={e=>setQuantity(Math.max(1,Number(e.target.value)||1))}/></label>
      <label className="text-sm text-slate-400">Finish<select className="mt-1 w-28 rounded-lg bg-slate-900 border border-slate-700 px-3 py-2 text-white" value={finish} onChange={e=>setFinish(e.target.value)}><option value="normal">Normal</option><option value="foil">Foil</option></select></label>
      {containers.find(c=>c.container_id===container)?.type!=='bulk'&&<label className="text-sm text-slate-400">Zone<select className="mt-1 w-36 rounded-lg bg-slate-900 border border-slate-700 px-3 py-2 text-white" value={zone} onChange={e=>setZone(e.target.value)}><option value="main">Main deck</option><option value="sideboard">Sideboard</option></select></label>}
      {message&&<div className="basis-full text-sm text-slate-300" role="status">{message}{message===secureContextWarning&&<> <a className="underline" href={secureContextDocs} target="_blank" rel="noreferrer">HTTPS setup instructions</a>.</>}</div>}
    </div>
    {!scannerOpen&&<div className="card-grid">{rows.map(r=><article key={r.printing_id} className="glass rounded-xl p-2"><img className="card-art" loading="lazy" decoding="async" src={r.image_url||''} alt={r.card_name}/><div className="p-2"><div className="font-medium text-sm">{r.card_name}</div><div className="text-xs text-slate-500">{r.set_code} #{r.collector_num} · {r.rarity||'—'}</div><button disabled={!container||adding===r.printing_id} onClick={()=>add(r)} className="mt-2 w-full rounded-lg bg-indigo-500 px-3 py-2 text-sm font-medium disabled:opacity-40">{adding===r.printing_id?'Adding…':'Add to container'}</button></div></article>)}</div>}
    {scannerOpen&&selectedContainer&&<CardScanner
      container={selectedContainer}
      initialQuantity={quantity}
      initialZone={zone}
      onDone={()=>{setScannerOpen(false);if(refresh)void refresh()}}
    />}
  </section>;
}

function Containers({containers,refresh}){
  const [form,setForm]=useState({name:'',type:'bulk',description:''});
  const [error,setError]=useState('');
  const [busy,setBusy]=useState('');
  const [editId,setEditId]=useState('');
  const [editForm,setEditForm]=useState({name:'',description:''});
  const create=async e=>{e.preventDefault();setError('');try{await api('/api/containers',{method:'POST',body:JSON.stringify(form)});setForm({name:'',type:'bulk',description:''});await refresh()}catch(e){setError(e.message)}};
  const beginEdit=container=>{setEditId(container.container_id);setEditForm({name:container.name,description:container.description||''});setError('');};
  const saveEdit=async()=>{if(!editId)return;setError('');try{await api(`/api/containers/${editId}`,{method:'PUT',body:JSON.stringify({name:editForm.name,description:editForm.description})});setEditId('');setEditForm({name:'',description:''});await refresh()}catch(e){setError(e.message)}};
  const cancelEdit=()=>{setEditId('');setEditForm({name:'',description:''});};
  const remove=async container=>{
    if(!window.confirm(`Delete “${container.name}”? This permanently removes the container and all ${container.total_cards} cards currently tracked in it.`))return;
    setBusy(container.container_id);setError('');
    try{await api(`/api/containers/${container.container_id}?force=true`,{method:'DELETE'});await refresh()}
    catch(e){setError(e.message)}finally{setBusy('')}
  };
  return <section className="space-y-6"><h1 className="text-3xl font-bold">Containers</h1>{error&&<div role="alert" className="rounded-lg border border-red-900 bg-red-950/60 p-3 text-sm text-red-200">{error}</div>}<form onSubmit={create} className="glass rounded-2xl p-5 grid gap-3 md:grid-cols-4"><input required className="rounded-lg bg-slate-900 border border-slate-700 px-3 py-2" placeholder="Name" value={form.name} onChange={e=>setForm({...form,name:e.target.value})}/><select className="rounded-lg bg-slate-900 border border-slate-700 px-3 py-2" value={form.type} onChange={e=>setForm({...form,type:e.target.value})}><option value="bulk">Bulk</option><option value="custom">Custom deck</option><option value="premade">Premade deck</option></select><input className="rounded-lg bg-slate-900 border border-slate-700 px-3 py-2" placeholder="Description" value={form.description} onChange={e=>setForm({...form,description:e.target.value})}/><button className="rounded-lg bg-indigo-500 px-4 py-2">Create</button></form><div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{containers.map(c=><div key={c.container_id} className="space-y-2">{editId===c.container_id?<div className="glass rounded-xl p-4 space-y-3"><input value={editForm.name} onChange={e=>setEditForm({...editForm,name:e.target.value})} className="w-full rounded-lg bg-slate-900 border border-slate-700 px-3 py-2" placeholder="Name"/><input value={editForm.description} onChange={e=>setEditForm({...editForm,description:e.target.value})} className="w-full rounded-lg bg-slate-900 border border-slate-700 px-3 py-2" placeholder="Description"/><div className="flex gap-2"><button onClick={saveEdit} className="flex-1 rounded-lg bg-indigo-500 px-3 py-2 text-sm">Save</button><button onClick={cancelEdit} className="flex-1 rounded-lg border border-slate-700 px-3 py-2 text-sm">Cancel</button></div></div>:<ContainerCard c={c}/>}<div className="flex gap-2">{editId!==c.container_id&&<button onClick={()=>beginEdit(c)} className="flex-1 rounded-lg bg-slate-800 px-3 py-2 text-sm">Edit</button>}<button disabled={busy===c.container_id} onClick={()=>remove(c)} className="flex-1 rounded-lg border border-red-900 px-3 py-2 text-sm text-red-200 hover:bg-red-950/60 disabled:opacity-50">{busy===c.container_id?'Deleting…':'Delete container'}</button></div></div>)}</div></section>;
}

function Scanner(){
  const [secure,setSecure]=useState(window.isSecureContext);
  const [message,setMessage]=useState('');
  useEffect(()=>{
    let scanner;
    let active=true;
    let processing=false;
    let startPromise;
    let scannerStates;
    import('html5-qrcode').then(({Html5Qrcode,Html5QrcodeScannerState})=>{
      if(!secure||!active)return;
      scannerStates=Html5QrcodeScannerState;
      scanner=new Html5Qrcode('qr-reader');
      startPromise=scanner.start({facingMode:'environment'},{fps:10,qrbox:{width:240,height:240}},async decoded=>{
        if(processing)return;
        const containerId=String(decoded).trim();
        if(!isValidContainerId(containerId)){
          setMessage('This QR code is not a valid container ID.');
          return;
        }
        processing=true;
        try{
          await api(`/api/containers/${encodeURIComponent(containerId)}`);
          if(!active)return;
          if(scanner.getState()===scannerStates.SCANNING||scanner.getState()===scannerStates.PAUSED)await scanner.stop();
          navigate(`/box/${encodeURIComponent(containerId)}`);
        }catch(error){
          processing=false;
          setMessage(`Could not open container: ${error.message}`);
        }
      },()=>{}).catch(e=>{if(active)setMessage(`Camera unavailable: ${e.message}`)});
    });
    return()=>{
      active=false;
      if(scanner){
        void (async()=>{
          await startPromise;
          if(scanner.getState()===scannerStates.SCANNING||scanner.getState()===scannerStates.PAUSED)await scanner.stop();
        })().catch(error=>console.error('Failed to stop QR scanner:',error));
      }
    };
  },[secure]);
  return <section className="max-w-xl space-y-5"><h1 className="text-3xl font-bold">QR scanner</h1>{!secure?<div className="rounded-xl border border-amber-800 bg-amber-950/50 p-4 text-sm text-amber-200">Camera scanning and PWA installation require a secure browser context. Because this app intentionally supports plain HTTP on a home LAN, use your phone’s native camera to scan the sticker QR code or access the app through HTTPS when available.</div>:<div id="qr-reader" className="overflow-hidden rounded-xl bg-black min-h-64"/>}{message&&<div className="rounded-lg bg-slate-900 p-3 text-sm break-all" role="status">{message}</div>}</section>;
}

createRoot(document.getElementById('root')).render(<App/>);
