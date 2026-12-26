import 'dotenv/config';
import express from 'express';
import { createServer as createHttpsServer } from 'node:https';
import path from 'node:path';
import fs from 'node:fs';
import {randomUUID} from 'node:crypto';
import {openDb} from './db.js';
import {listCards} from './cards.js';
import {replaceBlueprint} from './blueprints.js';
import {fetchCatalog,syncCatalog} from './catalog.js';
import {summarizeDeck} from './deck-rules.js';
import {
  createDeckBuilderDeck,getDeckBuilderDeck,listDeckBuilderCollection,listDeckBuilderDecks,
  moveDeckBuilderCard,renameDeckBuilderDeck,restoreDeckBuilderDeck,returnDeckBuilderCard,takeDeckBuilderCard
} from './deck-builder.js';
import {importRiftatlasDeck,previewRiftatlasImport,resolveRiftatlas} from './riftatlas.js';
import {addInventoryBulk,changeInventoryFinish,deleteInventoryEntry,setInventoryQuantity,transferInventory} from './inventory.js';
import {createContainer,listContainers,moveContainer} from './containers.js';
import {registerScannerRoutes} from './scanner.js';

const PORT=Number(process.env.PORT||8080), HOST=process.env.HOST||'0.0.0.0';
const db=openDb(process.env.DATABASE_PATH||'data/riftbound.db');
const app=express(); app.use(express.json({limit:'20mb'}));
app.use('/api',(_req,res,next)=>{res.set('Cache-Control','no-store');next()});
const meta=k=>db.prepare('SELECT value FROM catalog_meta WHERE key=?').get(k)?.value||null;
const setMeta=(k,v)=>db.prepare(`INSERT INTO catalog_meta(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value`).run(k,String(v??''));
let syncState=meta('last_sync')?'idle':'empty'; let syncPromise=null;
async function doSync(){if(syncPromise)return syncPromise; syncState='syncing'; syncPromise=(async()=>{try{const payload=await fetchCatalog(process.env.CATALOG_API_URL||'https://api.rifthunt.com/bulk/cards');const count=syncCatalog(db,payload);syncState='idle';return count}catch(e){syncState='error';setMeta('last_error',`${new Date().toISOString()} ${e.stack||e.message}`);throw e}finally{syncPromise=null}})();return syncPromise}

app.get('/api/config',(req,res)=>res.json({base_url:process.env.BASE_URL||null}));
registerScannerRoutes(app,db);
app.get('/api/catalog/status',(req,res)=>res.json({status:syncState,last_sync:meta('last_sync'),last_count:Number(meta('last_count')||0),last_error:meta('last_error')}));
app.post('/api/catalog/sync',(req,res)=>{doSync().then(count=>res.status(202).json({status:'syncing',count})).catch(e=>res.status(502).json({error:e.message}))});
app.get('/api/cards',(req,res)=>{const q=String(req.query.q||'').trim(),set=String(req.query.set||'').trim(),limit=Math.min(200,Math.max(1,Number(req.query.limit||60))),offset=Math.max(0,Number(req.query.offset||0));res.json(listCards(db,{q,set,limit,offset}))});
app.get('/api/deck-builder/collection',(_req,res)=>res.json({cards:listDeckBuilderCollection(db)}));
app.get('/api/deck-builder/decks',(_req,res)=>res.json({decks:listDeckBuilderDecks(db)}));
app.get('/api/deck-builder/decks/:deckId',(req,res)=>{const deck=getDeckBuilderDeck(db,req.params.deckId);if(!deck)return res.status(404).json({error:'Active deck not found'});res.json({deck})});
app.post('/api/deck-builder/decks',(req,res)=>{try{const deck_id=createDeckBuilderDeck(db,req.body||{});res.status(201).json({deck_id})}catch(e){res.status(400).json({error:e.message})}});
app.put('/api/deck-builder/decks/:deckId',(req,res)=>{try{renameDeckBuilderDeck(db,req.params.deckId,req.body?.name);res.json({ok:true})}catch(e){res.status(400).json({error:e.message})}});
app.post('/api/deck-builder/decks/:deckId/cards',(req,res)=>{try{takeDeckBuilderCard(db,req.params.deckId,req.body||{});res.status(201).json({ok:true})}catch(e){res.status(400).json({error:e.message})}});
app.post('/api/deck-builder/decks/:deckId/cards/:itemId/return',(req,res)=>{try{returnDeckBuilderCard(db,req.params.deckId,req.params.itemId);res.json({ok:true})}catch(e){res.status(400).json({error:e.message})}});
app.post('/api/deck-builder/decks/:deckId/cards/:itemId/move',(req,res)=>{try{moveDeckBuilderCard(db,req.params.deckId,req.params.itemId,req.body?.deck_zone);res.json({ok:true})}catch(e){res.status(400).json({error:e.message})}});
app.post('/api/deck-builder/decks/:deckId/restore',(req,res)=>{try{restoreDeckBuilderDeck(db,req.params.deckId);res.json({ok:true})}catch(e){res.status(400).json({error:e.message})}});
app.post('/api/deck-builder/riftatlas/preview',(req,res)=>{try{res.json(resolveRiftatlas(db,req.body?.text||''))}catch(e){res.status(400).json({error:e.message})}});
app.get('/api/search',(req,res)=>{const q=String(req.query.q||'').trim();if(!q)return res.json({results:[]});const rows=db.prepare(`SELECT p.printing_id,p.card_name,p.variant_label,p.set_code,p.set_label,p.collector_num,p.image_url,i.container_id,i.finish,i.zone,i.current_quantity,c.name container_name,c.type container_type FROM card_printings p JOIN inventory i ON i.printing_id=p.printing_id JOIN containers c ON c.container_id=i.container_id WHERE p.is_active=1 AND i.current_quantity>0 AND c.container_id IS NOT NULL AND (p.card_name LIKE '%'||?||'%' OR p.definition_key LIKE '%'||?||'%') ORDER BY p.card_name,p.set_code,p.collector_num LIMIT 100`).all(q,q);res.json({results:rows})});
app.get('/api/containers',(req,res)=>res.json({containers:listContainers(db)}));
app.post('/api/containers',(req,res)=>{try{const id=createContainer(db,req.body||{});res.status(201).json({container_id:id})}catch(e){res.status(400).json({error:e.message})}});
app.post('/api/containers/:id/move',(req,res)=>{try{res.json(moveContainer(db,req.params.id,req.body?.parent_container_id??null))}catch(e){res.status(400).json({error:e.message})}});
app.get('/api/containers/:id',(req,res)=>{const c=db.prepare('SELECT * FROM containers WHERE container_id=?').get(req.params.id);if(!c)return res.status(404).json({error:'Container not found'});const inventory=db.prepare(`SELECT i.*,p.card_name,p.definition_key,p.set_code,p.set_label,p.collector_num,p.image_url,p.rarity,p.variant_label,d.type_line FROM inventory i JOIN card_printings p ON p.printing_id=i.printing_id JOIN card_definitions d ON d.definition_key=p.definition_key WHERE i.container_id=? ORDER BY i.zone,p.card_name,p.set_code,p.collector_num,i.finish`).all(req.params.id);let shortfalls=[];if(c.deck_locked_at){shortfalls=db.prepare(`SELECT b.definition_key,d.card_name,b.required_quantity,COALESCE(SUM(CASE WHEN i.container_id=? AND i.zone='main' THEN i.current_quantity ELSE 0 END),0) current_quantity,MAX(0,b.required_quantity-COALESCE(SUM(CASE WHEN i.container_id=? AND i.zone='main' THEN i.current_quantity ELSE 0 END),0)) shortfall FROM premade_blueprints b JOIN card_definitions d ON d.definition_key=b.definition_key LEFT JOIN inventory i ON i.printing_id IN (SELECT printing_id FROM card_printings WHERE definition_key=b.definition_key) WHERE b.container_id=? GROUP BY b.definition_key,d.card_name,b.required_quantity HAVING shortfall>0`).all(req.params.id,req.params.id,req.params.id);for(const card of shortfalls){card.sources=db.prepare(`SELECT i.container_id,c.name container_name,i.printing_id,i.finish,i.zone,i.current_quantity quantity,p.set_code,p.collector_num,p.image_url FROM inventory i JOIN containers c ON c.container_id=i.container_id JOIN card_printings p ON p.printing_id=i.printing_id WHERE p.definition_key=? AND i.container_id<>? AND i.current_quantity>0 ORDER BY c.name,p.set_code,p.collector_num,i.finish`).all(card.definition_key,req.params.id)}}res.json({container:c,inventory,shortfalls,deck_rules:c.type==='bulk'?null:summarizeDeck(inventory)})});
app.post('/api/containers/:id/lock',(req,res)=>{const container=db.prepare("SELECT * FROM containers WHERE container_id=? AND type IN ('custom','premade')").get(req.params.id);if(!container)return res.status(404).json({error:'Only custom and premade decks can be locked.'});const requirements=db.prepare(`SELECT p.definition_key,SUM(i.current_quantity) required_quantity FROM inventory i JOIN card_printings p ON p.printing_id=i.printing_id WHERE i.container_id=? AND i.zone='main' AND i.current_quantity>0 GROUP BY p.definition_key`).all(req.params.id);if(!requirements.length)return res.status(400).json({error:'Add cards to the main deck before locking it.'});const save=db.transaction(()=>{db.prepare('DELETE FROM premade_blueprints WHERE container_id=?').run(req.params.id);const insert=db.prepare('INSERT INTO premade_blueprints(container_id,definition_key,required_quantity) VALUES(?,?,?)');for(const row of requirements)insert.run(req.params.id,row.definition_key,row.required_quantity);db.prepare('UPDATE containers SET deck_locked_at=? WHERE container_id=?').run(new Date().toISOString(),req.params.id)});save();res.json({locked:true,deck_locked_at:db.prepare('SELECT deck_locked_at FROM containers WHERE container_id=?').get(req.params.id).deck_locked_at,requirements:requirements.length})});
app.post('/api/containers/:id/riftatlas/preview',(req,res)=>{try{res.json(previewRiftatlasImport(db,req.params.id,req.body?.text||''))}catch(e){res.status(400).json({error:e.message})}});
app.post('/api/containers/:id/riftatlas/import',(req,res)=>{try{res.json(importRiftatlasDeck(db,req.params.id,req.body?.text||''))}catch(e){res.status(400).json({error:e.message})}});
app.put('/api/containers/:id',(req,res)=>{const c=db.prepare('SELECT * FROM containers WHERE container_id=?').get(req.params.id);if(!c)return res.status(404).json({error:'Container not found'});const {name,description}=req.body||{};db.prepare('UPDATE containers SET name=COALESCE(?,name),description=COALESCE(?,description) WHERE container_id=?').run(name,description,req.params.id);res.json({ok:true})});
app.delete('/api/containers/:id',(req,res)=>{const c=db.prepare('SELECT * FROM containers WHERE container_id=?').get(req.params.id);if(!c)return res.status(404).json({error:'Container not found'});const reserved=db.prepare(`SELECT COUNT(*) n FROM deck_builder_cards bc JOIN deck_builder_decks bd ON bd.deck_id=bc.deck_id WHERE bc.container_id=? AND bc.returned=0 AND bd.status='active'`).get(req.params.id).n;if(reserved>0)return res.status(409).json({error:'Container has cards reserved by active Deck Builder decks; restore those decks first'});const children=db.prepare('SELECT COUNT(*) n FROM containers WHERE parent_container_id=?').get(req.params.id).n;if(children>0)return res.status(409).json({error:'Container has nested containers inside it; move them out first'});const count=db.prepare('SELECT COALESCE(SUM(current_quantity),0) n FROM inventory WHERE container_id=?').get(req.params.id).n;if(count>0&&req.query.force!=='true')return res.status(409).json({error:'Container is not empty; use ?force=true to delete it'});db.prepare('DELETE FROM containers WHERE container_id=?').run(req.params.id);res.status(204).end()});
app.put('/api/containers/:id/inventory',(req,res)=>{try{if(req.body?.to_finish)changeInventoryFinish(db,req.params.id,req.body||{});else setInventoryQuantity(db,req.params.id,req.body||{});res.json({ok:true})}catch(e){res.status(400).json({error:e.message})}});
app.delete('/api/containers/:id/inventory',(req,res)=>{try{if(!deleteInventoryEntry(db,req.params.id,req.query))return res.status(404).json({error:'Inventory entry not found'});res.status(204).end()}catch(e){res.status(400).json({error:e.message})}});
app.post('/api/containers/:id/inventory/bulk',(req,res)=>{try{const added=addInventoryBulk(db,req.params.id,req.body?.cards);res.json({added})}catch(e){res.status(400).json({error:e.message})}});
app.post('/api/transfer',(req,res)=>{try{transferInventory(db,req.body||{});res.json({ok:true})}catch(e){res.status(400).json({error:e.message})}});
app.post('/api/blueprints/:container_id',(req,res)=>{
	try{res.json(replaceBlueprint(db,req.params.container_id,req.body?.requirements))}
	catch(e){res.status(e.status||400).json({error:e.message})}
});

const dist=path.resolve('dist'); if(fs.existsSync(dist)){app.use(express.static(dist));app.get('*',(req,res)=>res.sendFile(path.join(dist,'index.html')))}
const keyPath=process.env.HTTPS_KEY_PATH, certPath=process.env.HTTPS_CERT_PATH;
if(Boolean(keyPath)!==Boolean(certPath)) throw new Error('Set both HTTPS_KEY_PATH and HTTPS_CERT_PATH to enable HTTPS.');
const protocol=keyPath?'https':'http';
const server=keyPath?createHttpsServer({key:fs.readFileSync(keyPath),cert:fs.readFileSync(certPath)},app):app;
server.listen(PORT,HOST,()=>{console.log(`Riftbound manager listening on ${protocol}://${HOST}:${PORT}`);if(String(process.env.CATALOG_SYNC_ON_BOOT||'true').toLowerCase()==='true'){const age=meta('last_sync')?((Date.now()-Date.parse(meta('last_sync')))/36e5):Infinity;if(age>=Number(process.env.CATALOG_MAX_AGE_HOURS||24)){doSync().catch(e=>console.error('Catalog boot sync failed:',e.message));}}});
