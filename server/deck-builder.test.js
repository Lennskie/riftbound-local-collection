import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import Database from 'better-sqlite3';
import {openDb} from './db.js';
import {
  createDeckBuilderDeck,getDeckBuilderDeck,listDeckBuilderCollection,listDeckBuilderDecks,
  moveDeckBuilderCard,restoreDeckBuilderDeck,returnDeckBuilderCard,takeDeckBuilderCard
} from './deck-builder.js';
import {setInventoryQuantity} from './inventory.js';

test('existing databases gain a domains column without losing definitions',()=>{
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'deck-builder-migration-test-'));
  const filename=path.join(directory,'test.db');
  const legacyDb=new Database(filename);
  legacyDb.exec('CREATE TABLE card_definitions(definition_key TEXT PRIMARY KEY,card_name TEXT NOT NULL,type_line TEXT)');
  legacyDb.prepare('INSERT INTO card_definitions(definition_key,card_name,type_line) VALUES(?,?,?)')
    .run('legacy legend','Legacy Legend','Legend');
  legacyDb.close();
  const db=openDb(filename);
  try{
    assert.ok(db.prepare('PRAGMA table_info(card_definitions)').all().some(column=>column.name==='domains'));
    assert.deepEqual(db.prepare('SELECT definition_key,card_name,type_line FROM card_definitions').get(),{
      definition_key:'legacy legend',card_name:'Legacy Legend',type_line:'Legend'
    });
  }finally{
    db.close();fs.rmSync(directory,{recursive:true,force:true});
  }
});

test('deck builder collection includes owned cards from every container without changing inventory',()=>{
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'deck-builder-test-'));
  const db=openDb(path.join(directory,'test.db'));
  try{
    db.prepare('INSERT INTO card_definitions(definition_key,card_name,type_line,domains) VALUES(?,?,?,?)')
      .run('test card','Test Card','Unit',JSON.stringify(['Order']));
    db.prepare('INSERT INTO card_printings(printing_id,definition_key,card_name,set_code,collector_num,synced_at) VALUES(?,?,?,?,?,?)')
      .run('test-printing','test card','Test Card','TST',1,'test');
    db.prepare('INSERT INTO containers(container_id,name,type) VALUES(?,?,?)').run('box-a','Box A','bulk');
    db.prepare('INSERT INTO containers(container_id,name,type) VALUES(?,?,?)').run('deck-b','Deck B','premade');
    const insert=db.prepare('INSERT INTO inventory(container_id,printing_id,finish,zone,current_quantity) VALUES(?,?,?,?,?)');
    insert.run('box-a','test-printing','normal','main',2);
    insert.run('deck-b','test-printing','foil','sideboard',1);

    const cards=listDeckBuilderCollection(db);
    assert.deepEqual(cards.map(({container_id,current_quantity,finish,domains})=>({container_id,current_quantity,finish,domains})),[
      {container_id:'box-a',current_quantity:2,finish:'normal',domains:['Order']},
      {container_id:'deck-b',current_quantity:1,finish:'foil',domains:['Order']}
    ]);
    assert.equal(db.prepare('SELECT SUM(current_quantity) quantity FROM inventory').get().quantity,3);
  }finally{
    db.close();fs.rmSync(directory,{recursive:true,force:true});
  }
});

test('active decks share reservations and restore releases them without moving inventory',()=>{
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'deck-builder-reservation-test-'));
  const db=openDb(path.join(directory,'test.db'));
  try{
    const insertDefinition=db.prepare('INSERT INTO card_definitions(definition_key,card_name,type_line,domains) VALUES(?,?,?,?)');
    insertDefinition.run('test legend','Test Legend','Legend',JSON.stringify(['Order']));
    insertDefinition.run('other legend','Other Legend','Legend',JSON.stringify(['Order']));
    insertDefinition.run('test unit','Test Unit','Unit',JSON.stringify(['Order']));
    const insertPrinting=db.prepare('INSERT INTO card_printings(printing_id,definition_key,card_name,set_code,collector_num,synced_at) VALUES(?,?,?,?,?,?)');
    insertPrinting.run('legend-printing','test legend','Test Legend','TST',1,'test');
    insertPrinting.run('unit-printing','test unit','Test Unit','TST',2,'test');
    db.prepare('INSERT INTO containers(container_id,name,type) VALUES(?,?,?)').run('box-a','Box A','bulk');
    const insertInventory=db.prepare('INSERT INTO inventory(container_id,printing_id,finish,zone,current_quantity) VALUES(?,?,?,?,?)');
    insertInventory.run('box-a','legend-printing','normal','main',1);
    insertInventory.run('box-a','unit-printing','normal','main',2);

    const first=createDeckBuilderDeck(db,{name:'First deck',legend_key:'test legend'});
    assert.throws(()=>createDeckBuilderDeck(db,{name:'Duplicate legend deck',legend_key:'test legend'}),
      /already assigned to an active deck/);
    const second=createDeckBuilderDeck(db,{name:'Second deck',legend_key:'other legend'});
    assert.equal(listDeckBuilderCollection(db).find(card=>card.printing_id==='legend-printing').reserved_quantity,0);
    assert.throws(()=>takeDeckBuilderCard(db,first,{
      container_id:'box-a',printing_id:'legend-printing',finish:'normal',zone:'main',quantity:1
    }),/selected legend is represented by the deck/);
    const source={container_id:'box-a',printing_id:'unit-printing',finish:'normal',zone:'main'};
    takeDeckBuilderCard(db,first,{...source,quantity:1});
    takeDeckBuilderCard(db,second,{...source,quantity:1});

    assert.throws(()=>takeDeckBuilderCard(db,second,{...source,quantity:1}),/unreserved copies remain/);
    const firstItem=listDeckBuilderDecks(db).find(deck=>deck.deck_id===first).cards[0];
    returnDeckBuilderCard(db,first,firstItem.item_id);
    assert.equal(listDeckBuilderCollection(db).find(card=>card.printing_id==='unit-printing').reserved_quantity,1);
    takeDeckBuilderCard(db,first,{...source,quantity:1});
    assert.equal(listDeckBuilderCollection(db).find(card=>card.printing_id==='unit-printing').reserved_quantity,2);
    assert.equal(listDeckBuilderDecks(db).length,2);
    assert.equal(getDeckBuilderDeck(db,first).deck_id,first);
    assert.equal(db.prepare('SELECT current_quantity FROM inventory WHERE container_id=? AND printing_id=?').get('box-a','unit-printing').current_quantity,2);
    assert.throws(()=>setInventoryQuantity(db,'box-a',{...source,quantity:1}),/reserved by active Deck Builder decks/);

    restoreDeckBuilderDeck(db,first);
    assert.equal(listDeckBuilderCollection(db).find(card=>card.printing_id==='unit-printing').reserved_quantity,1);
    assert.doesNotThrow(()=>createDeckBuilderDeck(db,{name:'Replacement deck',legend_key:'test legend'}));
    restoreDeckBuilderDeck(db,second);
    assert.equal(listDeckBuilderCollection(db).find(card=>card.printing_id==='unit-printing').reserved_quantity,0);
    setInventoryQuantity(db,'box-a',{...source,quantity:1});
    assert.equal(db.prepare('SELECT current_quantity FROM inventory WHERE container_id=? AND printing_id=?').get('box-a','unit-printing').current_quantity,1);
  }finally{
    db.close();fs.rmSync(directory,{recursive:true,force:true});
  }
});

test('existing deck reservation tables gain the Riftatlas import identifier column',()=>{
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'deck-builder-import-migration-test-'));
  const filename=path.join(directory,'test.db');
  const db=openDb(filename);
  try{
    db.exec('ALTER TABLE deck_builder_cards DROP COLUMN import_id');
  }finally{
    db.close();
  }
  const migrated=openDb(filename);
  try{
    assert.ok(migrated.prepare('PRAGMA table_info(deck_builder_cards)').all()
      .some(column=>column.name==='import_id'));
    assert.doesNotThrow(()=>getDeckBuilderDeck(migrated,'missing-deck'));
  }finally{
    migrated.close();fs.rmSync(directory,{recursive:true,force:true});
  }
});

test('database migration releases legend copies reserved by the previous Deck Builder behavior',()=>{
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'deck-builder-legend-reservation-migration-test-'));
  const filename=path.join(directory,'test.db');
  const db=openDb(filename);
  db.prepare('INSERT INTO card_definitions(definition_key,card_name,type_line,domains) VALUES(?,?,?,?)')
    .run('test legend','Test Legend','Legend',JSON.stringify(['Order']));
  db.prepare('INSERT INTO card_printings(printing_id,definition_key,card_name,set_code,collector_num,synced_at) VALUES(?,?,?,?,?,?)')
    .run('legend-printing','test legend','Test Legend','TST',1,'test');
  db.prepare('INSERT INTO containers(container_id,name,type) VALUES(?,?,?)').run('box-a','Box A','bulk');
  db.prepare('INSERT INTO inventory(container_id,printing_id,finish,zone,current_quantity) VALUES(?,?,?,?,?)')
    .run('box-a','legend-printing','normal','main',1);
  db.prepare('INSERT INTO deck_builder_decks(deck_id,name,legend_key) VALUES(?,?,?)')
    .run('deck-a','Test deck','test legend');
  db.prepare(`INSERT INTO deck_builder_cards(item_id,deck_id,container_id,printing_id,finish,zone)
    VALUES(?,?,?,?,?,?)`).run('item-a','deck-a','box-a','legend-printing','normal','main');
  db.close();

  const migrated=openDb(filename);
  try{
    assert.equal(migrated.prepare("SELECT returned FROM deck_builder_cards WHERE item_id='item-a'").get().returned,1);
    assert.equal(listDeckBuilderCollection(migrated)[0].reserved_quantity,0);
    assert.equal(getDeckBuilderDeck(migrated,'deck-a').cards.length,0);
  }finally{
    migrated.close();fs.rmSync(directory,{recursive:true,force:true});
  }
});

test('deck builder allows at most 3 colorless battlefields regardless of legend domains',()=>{
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'deck-builder-battlefield-test-'));
  const db=openDb(path.join(directory,'test.db'));
  try{
    const insertDefinition=db.prepare('INSERT INTO card_definitions(definition_key,card_name,type_line,domains) VALUES(?,?,?,?)');
    insertDefinition.run('test legend','Test Legend','Legend',JSON.stringify(['Order','Mind']));
    insertDefinition.run('test battlefield','Test Battlefield','Battlefield',JSON.stringify(['Colorless']));
    const insertPrinting=db.prepare('INSERT INTO card_printings(printing_id,definition_key,card_name,set_code,collector_num,synced_at) VALUES(?,?,?,?,?,?)');
    insertPrinting.run('legend-printing','test legend','Test Legend','TST',1,'test');
    insertPrinting.run('battlefield-printing','test battlefield','Test Battlefield','TST',2,'test');
    db.prepare('INSERT INTO containers(container_id,name,type) VALUES(?,?,?)').run('box-a','Box A','bulk');
    const insertInventory=db.prepare('INSERT INTO inventory(container_id,printing_id,finish,zone,current_quantity) VALUES(?,?,?,?,?)');
    insertInventory.run('box-a','legend-printing','normal','main',1);
    insertInventory.run('box-a','battlefield-printing','normal','main',5);

    const deck=createDeckBuilderDeck(db,{name:'Battlefield deck',legend_key:'test legend'});
    const source={container_id:'box-a',printing_id:'battlefield-printing',finish:'normal',zone:'main'};
    assert.throws(()=>takeDeckBuilderCard(db,deck,{...source,quantity:4}),/at most 3 battlefields/);
    takeDeckBuilderCard(db,deck,{...source,quantity:3});
    assert.throws(()=>takeDeckBuilderCard(db,deck,{...source,quantity:1}),/at most 3 battlefields/);
    const cards=getDeckBuilderDeck(db,deck).cards;
    assert.equal(cards.length,3);
    assert.ok(cards.every(card=>card.type_line==='Battlefield'));
    returnDeckBuilderCard(db,deck,cards[0].item_id);
    takeDeckBuilderCard(db,deck,{...source,quantity:1});
    assert.equal(getDeckBuilderDeck(db,deck).cards.length,3);
  }finally{
    db.close();fs.rmSync(directory,{recursive:true,force:true});
  }
});

test('deck builder sideboard holds at most 10 main-deck-type cards in legend domains',()=>{
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'deck-builder-sideboard-test-'));
  const db=openDb(path.join(directory,'test.db'));
  try{
    const insertDefinition=db.prepare('INSERT INTO card_definitions(definition_key,card_name,type_line,domains) VALUES(?,?,?,?)');
    insertDefinition.run('test legend','Test Legend','Legend',JSON.stringify(['Order','Mind']));
    insertDefinition.run('test unit','Test Unit','Unit',JSON.stringify(['Order']));
    insertDefinition.run('off domain unit','Off Domain Unit','Unit',JSON.stringify(['Fury']));
    insertDefinition.run('test battlefield','Test Battlefield','Battlefield',JSON.stringify(['Colorless']));
    insertDefinition.run('order rune','Order Rune','Rune',JSON.stringify(['Order']));
    const insertPrinting=db.prepare('INSERT INTO card_printings(printing_id,definition_key,card_name,set_code,collector_num,synced_at) VALUES(?,?,?,?,?,?)');
    insertPrinting.run('legend-printing','test legend','Test Legend','TST',1,'test');
    insertPrinting.run('unit-printing','test unit','Test Unit','TST',2,'test');
    insertPrinting.run('off-printing','off domain unit','Off Domain Unit','TST',3,'test');
    insertPrinting.run('battlefield-printing','test battlefield','Test Battlefield','TST',4,'test');
    insertPrinting.run('rune-printing','order rune','Order Rune','TST',5,'test');
    db.prepare('INSERT INTO containers(container_id,name,type) VALUES(?,?,?)').run('box-a','Box A','bulk');
    const insertInventory=db.prepare('INSERT INTO inventory(container_id,printing_id,finish,zone,current_quantity) VALUES(?,?,?,?,?)');
    insertInventory.run('box-a','legend-printing','normal','main',1);
    insertInventory.run('box-a','unit-printing','normal','main',15);
    insertInventory.run('box-a','off-printing','normal','main',1);
    insertInventory.run('box-a','battlefield-printing','normal','main',1);
    insertInventory.run('box-a','rune-printing','normal','main',1);

    const deck=createDeckBuilderDeck(db,{name:'Sideboard deck',legend_key:'test legend'});
    const source=printing_id=>({container_id:'box-a',printing_id,finish:'normal',zone:'main',deck_zone:'sideboard'});
    assert.throws(()=>takeDeckBuilderCard(db,deck,{...source('battlefield-printing'),quantity:1}),/cannot go in the sideboard/);
    assert.throws(()=>takeDeckBuilderCard(db,deck,{...source('rune-printing'),quantity:1}),/cannot go in the sideboard/);
    assert.throws(()=>takeDeckBuilderCard(db,deck,{...source('off-printing'),quantity:1}),/not allowed in the selected legend/);
    assert.throws(()=>takeDeckBuilderCard(db,deck,{...source('unit-printing'),quantity:11}),/at most 10 sideboard cards/);
    takeDeckBuilderCard(db,deck,{...source('unit-printing'),quantity:10});
    assert.throws(()=>takeDeckBuilderCard(db,deck,{...source('unit-printing'),quantity:1}),/at most 10 sideboard cards/);
    const cards=getDeckBuilderDeck(db,deck).cards;
    assert.equal(cards.length,10);
    assert.ok(cards.every(card=>card.deck_zone==='sideboard'));
    // Main deck still takes the same card, and returning a sideboard card frees a slot.
    takeDeckBuilderCard(db,deck,{container_id:'box-a',printing_id:'unit-printing',finish:'normal',zone:'main',quantity:1});
    returnDeckBuilderCard(db,deck,cards[0].item_id);
    takeDeckBuilderCard(db,deck,{...source('unit-printing'),quantity:1});
    assert.equal(getDeckBuilderDeck(db,deck).cards.filter(card=>card.deck_zone==='sideboard').length,10);
  }finally{
    db.close();fs.rmSync(directory,{recursive:true,force:true});
  }
});

test('deck builder moves reserved cards between main deck and sideboard with validation',()=>{
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'deck-builder-move-test-'));
  const db=openDb(path.join(directory,'test.db'));
  try{
    const insertDefinition=db.prepare('INSERT INTO card_definitions(definition_key,card_name,type_line,domains) VALUES(?,?,?,?)');
    insertDefinition.run('test legend','Test Legend','Legend',JSON.stringify(['Order','Mind']));
    insertDefinition.run('test unit','Test Unit','Unit',JSON.stringify(['Order']));
    insertDefinition.run('off domain unit','Off Domain Unit','Unit',JSON.stringify(['Fury']));
    insertDefinition.run('test battlefield','Test Battlefield','Battlefield',JSON.stringify(['Colorless']));
    insertDefinition.run('order rune','Order Rune','Rune',JSON.stringify(['Order']));
    const insertPrinting=db.prepare('INSERT INTO card_printings(printing_id,definition_key,card_name,set_code,collector_num,synced_at) VALUES(?,?,?,?,?,?)');
    insertPrinting.run('legend-printing','test legend','Test Legend','TST',1,'test');
    insertPrinting.run('unit-printing','test unit','Test Unit','TST',2,'test');
    insertPrinting.run('off-printing','off domain unit','Off Domain Unit','TST',3,'test');
    insertPrinting.run('battlefield-printing','test battlefield','Test Battlefield','TST',4,'test');
    insertPrinting.run('rune-printing','order rune','Order Rune','TST',5,'test');
    db.prepare('INSERT INTO containers(container_id,name,type) VALUES(?,?,?)').run('box-a','Box A','bulk');
    const insertInventory=db.prepare('INSERT INTO inventory(container_id,printing_id,finish,zone,current_quantity) VALUES(?,?,?,?,?)');
    insertInventory.run('box-a','unit-printing','normal','main',15);
    insertInventory.run('box-a','off-printing','normal','main',1);
    insertInventory.run('box-a','battlefield-printing','normal','main',1);
    insertInventory.run('box-a','rune-printing','normal','main',1);

    const deck=createDeckBuilderDeck(db,{name:'Move deck',legend_key:'test legend'});
    const take=(printing_id,deck_zone='main',quantity=1)=>takeDeckBuilderCard(db,deck,
      {container_id:'box-a',printing_id,finish:'normal',zone:'main',deck_zone,quantity});
    const zoneOf=itemId=>getDeckBuilderDeck(db,deck).cards.find(card=>card.item_id===itemId)?.deck_zone;

    // Sideboard -> main and back.
    take('unit-printing','sideboard');
    const unit=getDeckBuilderDeck(db,deck).cards[0];
    moveDeckBuilderCard(db,deck,unit.item_id,'main');
    assert.equal(zoneOf(unit.item_id),'main');
    moveDeckBuilderCard(db,deck,unit.item_id,'sideboard');
    assert.equal(zoneOf(unit.item_id),'sideboard');
    // Moving to the zone it is already in is a no-op.
    moveDeckBuilderCard(db,deck,unit.item_id,'sideboard');
    assert.equal(zoneOf(unit.item_id),'sideboard');

    // Battlefields and runes cannot move into the sideboard.
    take('battlefield-printing');
    take('rune-printing');
    for(const card of getDeckBuilderDeck(db,deck).cards.filter(card=>card.deck_zone==='main')){
      assert.throws(()=>moveDeckBuilderCard(db,deck,card.item_id,'sideboard'),/cannot go in the sideboard/);
    }

    // Fill the sideboard to 10, then one more move in is rejected.
    take('unit-printing','sideboard',9);
    take('unit-printing');
    const extra=getDeckBuilderDeck(db,deck).cards
      .find(card=>card.deck_zone==='main'&&card.card_name==='Test Unit');
    assert.throws(()=>moveDeckBuilderCard(db,deck,extra.item_id,'sideboard'),/at most 10 sideboard cards/);
    // Moving one out frees the slot for the extra card.
    moveDeckBuilderCard(db,deck,unit.item_id,'main');
    moveDeckBuilderCard(db,deck,extra.item_id,'sideboard');
    assert.equal(getDeckBuilderDeck(db,deck).cards.filter(card=>card.deck_zone==='sideboard').length,10);

    // Unknown card / invalid zone are rejected.
    assert.throws(()=>moveDeckBuilderCard(db,deck,'missing','main'),/not found/);
    assert.throws(()=>moveDeckBuilderCard(db,deck,unit.item_id,'bench'),/valid deck zone/);
  }finally{
    db.close();fs.rmSync(directory,{recursive:true,force:true});
  }
});

test('chosen champion is stored, validated, and cleared on move to sideboard',()=>{
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'deck-builder-champion-test-'));
  const db=openDb(path.join(directory,'test.db'));
  try{
    const insertDefinition=db.prepare('INSERT INTO card_definitions(definition_key,card_name,type_line,domains) VALUES(?,?,?,?)');
    insertDefinition.run('teemo swift scout','Teemo, Swift Scout','Legend',JSON.stringify(['Mind','Chaos']));
    insertDefinition.run('teemo scout','Teemo, Scout','Unit',JSON.stringify(['Chaos']));
    insertDefinition.run('other unit','Other, Unit','Unit',JSON.stringify(['Mind']));
    const insertPrinting=db.prepare('INSERT INTO card_printings(printing_id,definition_key,card_name,set_code,collector_num,synced_at) VALUES(?,?,?,?,?,?)');
    insertPrinting.run('scout-printing','teemo scout','Teemo, Scout','TST',1,'test');
    insertPrinting.run('other-printing','other unit','Other, Unit','TST',2,'test');
    db.prepare('INSERT INTO containers(container_id,name,type) VALUES(?,?,?)').run('box','Box','bulk');
    const insertInventory=db.prepare('INSERT INTO inventory(container_id,printing_id,finish,zone,current_quantity) VALUES(?,?,?,?,?)');
    insertInventory.run('box','scout-printing','normal','main',3);
    insertInventory.run('box','other-printing','normal','main',1);
    const deckId=createDeckBuilderDeck(db,{name:'Teemo',legend_key:'teemo swift scout'});
    assert.throws(()=>takeDeckBuilderCard(db,deckId,{container_id:'box',printing_id:'other-printing',deck_zone:'champion'}),
      /legend’s character/);
    takeDeckBuilderCard(db,deckId,{container_id:'box',printing_id:'scout-printing',deck_zone:'champion'});
    takeDeckBuilderCard(db,deckId,{container_id:'box',printing_id:'scout-printing',quantity:2});
    let deck=getDeckBuilderDeck(db,deckId);
    assert.ok(deck.chosen_champion_item_id);
    assert.equal(deck.cards.length,3);
    assert.throws(()=>takeDeckBuilderCard(db,deckId,{container_id:'box',printing_id:'scout-printing',deck_zone:'champion'}),
      /already has a chosen champion/);
    moveDeckBuilderCard(db,deckId,deck.chosen_champion_item_id,'sideboard');
    deck=getDeckBuilderDeck(db,deckId);
    assert.equal(deck.chosen_champion_item_id,null);
    const mainScout=deck.cards.find(card=>card.deck_zone==='main');
    moveDeckBuilderCard(db,deckId,mainScout.item_id,'champion');
    assert.equal(getDeckBuilderDeck(db,deckId).chosen_champion_item_id,mainScout.item_id);
  }finally{
    db.close();fs.rmSync(directory,{recursive:true,force:true});
  }
});
