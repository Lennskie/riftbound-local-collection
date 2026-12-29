import {randomUUID} from 'node:crypto';

function parseDomains(domains){
  return domains?JSON.parse(domains):[];
}

export function listDeckBuilderCollection(db){
  return db.prepare(`SELECT i.container_id,c.name container_name,c.type container_type,
      i.printing_id,i.finish,i.zone,i.current_quantity,
      p.card_name,p.definition_key,p.set_code,p.set_label,p.collector_num,p.image_url,p.alternate_art,
      d.type_line,d.domains,COALESCE(reserved.quantity,0) reserved_quantity
    FROM inventory i
    JOIN containers c ON c.container_id=i.container_id
    JOIN card_printings p ON p.printing_id=i.printing_id
    JOIN card_definitions d ON d.definition_key=p.definition_key
    LEFT JOIN (
      SELECT bc.container_id,bc.printing_id,bc.finish,bc.zone,COUNT(*) quantity
      FROM deck_builder_cards bc JOIN deck_builder_decks bd ON bd.deck_id=bc.deck_id
      WHERE bd.status='active' AND bc.returned=0
      GROUP BY bc.container_id,bc.printing_id,bc.finish,bc.zone
    ) reserved ON reserved.container_id=i.container_id AND reserved.printing_id=i.printing_id
      AND reserved.finish=i.finish AND reserved.zone=i.zone
    WHERE i.current_quantity>0
    ORDER BY p.card_name,c.name,p.set_code,p.collector_num,i.finish,i.zone`).all()
    .map(card=>({...card,domains:parseDomains(card.domains)}));
}

export function listDeckBuilderDecks(db){
  const decks=db.prepare(`SELECT bd.deck_id,bd.name,bd.legend_key,bd.chosen_champion_item_id,bd.status,bd.created_at,bd.updated_at,
      d.card_name legend_name,d.domains legend_domains,p.image_url legend_image_url
    FROM deck_builder_decks bd
    JOIN card_definitions d ON d.definition_key=bd.legend_key
    LEFT JOIN card_printings p ON p.definition_key=d.definition_key AND p.is_active=1
    WHERE bd.status='active'
    GROUP BY bd.deck_id
    ORDER BY bd.updated_at DESC,bd.created_at DESC`).all();
  const cards=db.prepare(`SELECT bc.item_id,bc.deck_id,bc.container_id,c.name container_name,
      bc.printing_id,bc.finish,bc.zone,bc.deck_zone,bc.returned,bc.taken_at,
      bc.import_id,p.card_name,p.definition_key,p.set_code,p.set_label,p.collector_num,p.image_url,p.alternate_art,d.type_line
    FROM deck_builder_cards bc
    LEFT JOIN containers c ON c.container_id=bc.container_id
    JOIN card_printings p ON p.printing_id=bc.printing_id
    JOIN card_definitions d ON d.definition_key=p.definition_key
    JOIN deck_builder_decks bd ON bd.deck_id=bc.deck_id
    WHERE bd.status='active' AND bc.returned=0
    ORDER BY bc.taken_at,bc.item_id`).all();
  const byDeck=new Map(decks.map(deck=>[deck.deck_id,{
    ...deck,legend_domains:parseDomains(deck.legend_domains),cards:[]
  }]));
  for(const card of cards)byDeck.get(card.deck_id)?.cards.push(card);
  return [...byDeck.values()];
}

export function getDeckBuilderDeck(db,deckId){
  return listDeckBuilderDecks(db).find(deck=>deck.deck_id===deckId)||null;
}

export function createDeckBuilderDeck(db,{name,legend_key}){
  const normalizedName=String(name||'').trim();
  const legendKey=String(legend_key||'').trim();
  if(!normalizedName||!legendKey)throw new Error('A deck name and legend are required');
  const legend=db.prepare(`SELECT definition_key FROM card_definitions
    WHERE definition_key=? AND LOWER(type_line) LIKE '%legend%'`).get(legendKey);
  if(!legend)throw new Error('A valid legend is required');
  const deckId=randomUUID();
  const create=db.transaction(()=>{
    const existing=db.prepare(`SELECT 1 FROM deck_builder_decks
      WHERE legend_key=? AND status='active'`).get(legendKey);
    if(existing)throw new Error('This legend is already assigned to an active deck');
    db.prepare('INSERT INTO deck_builder_decks(deck_id,name,legend_key) VALUES(?,?,?)')
      .run(deckId,normalizedName,legendKey);
  });
  create();
  return deckId;
}

export function renameDeckBuilderDeck(db,deckId,name){
  const normalizedName=String(name||'').trim();
  if(!normalizedName)throw new Error('A deck name is required');
  const result=db.prepare(`UPDATE deck_builder_decks SET name=?,updated_at=datetime('now')
    WHERE deck_id=? AND status='active'`).run(normalizedName,deckId);
  if(!result.changes)throw new Error('Active deck not found');
}

export function takeDeckBuilderCard(db,deckId,{container_id,printing_id,finish='normal',zone='main',deck_zone='main',quantity=1,import_id=null}){
  const count=Number(quantity);
  if(!container_id||!printing_id||!['normal','foil'].includes(finish)||
    !['main','sideboard'].includes(zone)||!['main','sideboard','champion'].includes(deck_zone)||
    !Number.isSafeInteger(count)||count<=0){
    throw new Error('A source, printing, valid finish and zone, and positive integer quantity are required');
  }
  const take=db.transaction(()=>{
    const deck=db.prepare(`SELECT bd.deck_id,bd.chosen_champion_item_id,d.card_name legend_name,d.domains legend_domains
      FROM deck_builder_decks bd JOIN card_definitions d ON d.definition_key=bd.legend_key
      WHERE bd.deck_id=? AND bd.status='active'`).get(deckId);
    if(!deck)throw new Error('Active deck not found');
    const source=db.prepare(`SELECT i.current_quantity,p.definition_key,d.domains,d.type_line
      FROM inventory i JOIN card_printings p ON p.printing_id=i.printing_id
      JOIN card_definitions d ON d.definition_key=p.definition_key
      WHERE i.container_id=? AND i.printing_id=? AND i.finish=? AND i.zone=?`).get(container_id,printing_id,finish,zone);
    if(!source)throw new Error('The selected source is not in the collection');
    if(String(source.type_line||'').toLowerCase().includes('legend')){
      throw new Error('The selected legend is represented by the deck and is not reserved from collection storage');
    }
    const legendDomains=parseDomains(deck.legend_domains);
    const cardDomains=parseDomains(source.domains);
    const typeLine=String(source.type_line||'').toLowerCase();
    const isBattlefield=typeLine.includes('battlefield');
    if(deck_zone==='sideboard'){
      if(isBattlefield||typeLine.includes('rune')){
        throw new Error('Battlefields and runes cannot go in the sideboard');
      }
      if(!legendDomains.length||cardDomains.length&&!cardDomains.every(domain=>legendDomains.includes(domain))){
        throw new Error('This card is not allowed in the selected legend’s domains');
      }
      const sideboard=db.prepare(`SELECT COUNT(*) quantity FROM deck_builder_cards
        WHERE deck_id=? AND returned=0 AND deck_zone='sideboard'`).get(deckId).quantity;
      if(sideboard+count>10)throw new Error('A deck can have at most 10 sideboard cards');
    }else if(isBattlefield){
      const battlefields=db.prepare(`SELECT COUNT(*) quantity FROM deck_builder_cards bc
        JOIN card_printings p ON p.printing_id=bc.printing_id
        JOIN card_definitions d ON d.definition_key=p.definition_key
        WHERE bc.deck_id=? AND bc.returned=0 AND LOWER(d.type_line) LIKE '%battlefield%'`).get(deckId).quantity;
      if(battlefields+count>3)throw new Error('A deck can have at most 3 battlefields');
    }else if(!legendDomains.length||cardDomains.length&&!cardDomains.every(domain=>legendDomains.includes(domain))){
      throw new Error('This card is not allowed in the selected legend’s domains');
    }
    if(deck_zone==='champion'){
      if(count!==1)throw new Error('Choose exactly one chosen champion');
      if(deck.chosen_champion_item_id)throw new Error('This deck already has a chosen champion; move it back to the main deck first');
      const character=String(deck.legend_name||'').split(',')[0].trim().toLowerCase();
      const cardName=db.prepare('SELECT card_name FROM card_printings WHERE printing_id=?').get(printing_id)?.card_name||'';
      if(typeLine!=='unit'||cardName.replace(/\s*\([^()]*\)\s*$/,'').split(',')[0].trim().toLowerCase()!==character){
        throw new Error('The chosen champion must be a unit of the legend\u2019s character');
      }
    }
    const reserved=db.prepare(`SELECT COUNT(*) quantity FROM deck_builder_cards bc
      JOIN deck_builder_decks bd ON bd.deck_id=bc.deck_id
      WHERE bd.status='active' AND bc.returned=0 AND bc.container_id=?
        AND bc.printing_id=? AND bc.finish=? AND bc.zone=?`).get(container_id,printing_id,finish,zone).quantity;
    if(source.current_quantity-reserved<count)throw new Error('Not enough unreserved copies remain in this source');
    const insert=db.prepare(`INSERT INTO deck_builder_cards
      (item_id,deck_id,container_id,printing_id,finish,zone,import_id,deck_zone) VALUES(?,?,?,?,?,?,?,?)`);
    let championItemId=null;
    for(let i=0;i<count;i++){
      const itemId=randomUUID();
      if(deck_zone==='champion')championItemId=itemId;
      insert.run(itemId,deckId,container_id,printing_id,finish,zone,import_id,deck_zone==='champion'?'main':deck_zone);
    }
    if(championItemId)db.prepare('UPDATE deck_builder_decks SET chosen_champion_item_id=? WHERE deck_id=?').run(championItemId,deckId);
    db.prepare("UPDATE deck_builder_decks SET updated_at=datetime('now') WHERE deck_id=?").run(deckId);
  });
  take();
}

export function returnDeckBuilderCard(db,deckId,itemId){
  db.prepare('UPDATE deck_builder_decks SET chosen_champion_item_id=NULL WHERE deck_id=? AND chosen_champion_item_id=?').run(deckId,itemId);
  const result=db.prepare(`UPDATE deck_builder_cards SET returned=1
    WHERE item_id=? AND deck_id=? AND returned=0
      AND EXISTS(SELECT 1 FROM deck_builder_decks WHERE deck_id=? AND status='active')`)
    .run(itemId,deckId,deckId);
  if(!result.changes)throw new Error('Active deck card not found');
  db.prepare("UPDATE deck_builder_decks SET updated_at=datetime('now') WHERE deck_id=?").run(deckId);
}

export function moveDeckBuilderCard(db,deckId,itemId,deckZone){
  if(!['main','sideboard','champion'].includes(deckZone))throw new Error('A valid deck zone is required');
  const move=db.transaction(()=>{
    const card=db.prepare(`SELECT bc.deck_zone,bd.chosen_champion_item_id,p.card_name,ld.card_name legend_name,d.domains,d.type_line,ld.domains legend_domains
      FROM deck_builder_cards bc
      JOIN deck_builder_decks bd ON bd.deck_id=bc.deck_id AND bd.status='active'
      JOIN card_printings p ON p.printing_id=bc.printing_id
      JOIN card_definitions d ON d.definition_key=p.definition_key
      JOIN card_definitions ld ON ld.definition_key=bd.legend_key
      WHERE bc.item_id=? AND bc.deck_id=? AND bc.returned=0`).get(itemId,deckId);
    if(!card)throw new Error('Active deck card not found');
    const typeLine=String(card.type_line||'').toLowerCase();
    if(deckZone==='champion'){
      const character=String(card.legend_name||'').split(',')[0].trim().toLowerCase();
      if(card.deck_zone!=='main'||typeLine!=='unit'||
        String(card.card_name).replace(/\s*\([^()]*\)\s*$/,'').split(',')[0].trim().toLowerCase()!==character){
        throw new Error('The chosen champion must be a main-deck unit of the legend\u2019s character');
      }
      db.prepare('UPDATE deck_builder_decks SET chosen_champion_item_id=?,updated_at=datetime(\'now\') WHERE deck_id=?').run(itemId,deckId);
      return;
    }
    if(card.chosen_champion_item_id===itemId){
      if(deckZone==='main'){
        db.prepare('UPDATE deck_builder_decks SET chosen_champion_item_id=NULL,updated_at=datetime(\'now\') WHERE deck_id=?').run(deckId);
        return;
      }
      db.prepare('UPDATE deck_builder_decks SET chosen_champion_item_id=NULL WHERE deck_id=?').run(deckId);
    }
    if(card.deck_zone===deckZone)return;
    if(deckZone==='sideboard'){
      if(typeLine.includes('battlefield')||typeLine.includes('rune')||typeLine.includes('legend')){
        throw new Error('Battlefields, runes and legends cannot go in the sideboard');
      }
      const legendDomains=parseDomains(card.legend_domains);
      const cardDomains=parseDomains(card.domains);
      if(!legendDomains.length||cardDomains.length&&!cardDomains.every(domain=>legendDomains.includes(domain))){
        throw new Error('This card is not allowed in the selected legend\u2019s domains');
      }
      const sideboard=db.prepare(`SELECT COUNT(*) quantity FROM deck_builder_cards
        WHERE deck_id=? AND returned=0 AND deck_zone='sideboard'`).get(deckId).quantity;
      if(sideboard+1>10)throw new Error('A deck can have at most 10 sideboard cards');
    }else if(typeLine.includes('battlefield')){
      const battlefields=db.prepare(`SELECT COUNT(*) quantity FROM deck_builder_cards bc
        JOIN card_printings p ON p.printing_id=bc.printing_id
        JOIN card_definitions d ON d.definition_key=p.definition_key
        WHERE bc.deck_id=? AND bc.returned=0 AND bc.deck_zone='main'
          AND LOWER(d.type_line) LIKE '%battlefield%'`).get(deckId).quantity;
      if(battlefields+1>3)throw new Error('A deck can have at most 3 battlefields');
    }
    db.prepare('UPDATE deck_builder_cards SET deck_zone=? WHERE item_id=? AND deck_id=? AND returned=0')
      .run(deckZone,itemId,deckId);
    db.prepare("UPDATE deck_builder_decks SET updated_at=datetime('now') WHERE deck_id=?").run(deckId);
  });
  move();
}

export function restoreDeckBuilderDeck(db,deckId){
  const restore=db.transaction(()=>{
    const result=db.prepare(`UPDATE deck_builder_decks SET status='restored',updated_at=datetime('now')
      WHERE deck_id=? AND status='active'`).run(deckId);
    if(!result.changes)throw new Error('Active deck not found');
    db.prepare('UPDATE deck_builder_cards SET returned=1 WHERE deck_id=?').run(deckId);
  });
  restore();
}

export function activeDeckBuilderReservations(db,{container_id,printing_id,finish,zone}){
  return db.prepare(`SELECT COUNT(*) quantity FROM deck_builder_cards bc
    JOIN deck_builder_decks bd ON bd.deck_id=bc.deck_id
    WHERE bd.status='active' AND bc.returned=0 AND bc.container_id=?
      AND bc.printing_id=? AND bc.finish=? AND bc.zone=?`)
    .get(container_id,printing_id,finish,zone).quantity;
}
