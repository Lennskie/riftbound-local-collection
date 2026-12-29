import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';

export function openDb(filename){
  const resolved=path.resolve(filename);
  fs.mkdirSync(path.dirname(resolved),{recursive:true});
  const db=new Database(resolved);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.exec(`
    CREATE TABLE IF NOT EXISTS card_definitions (
      definition_key TEXT PRIMARY KEY, card_name TEXT NOT NULL, type_line TEXT, domains TEXT
    );
    CREATE TABLE IF NOT EXISTS card_printings (
      printing_id TEXT PRIMARY KEY, definition_key TEXT NOT NULL, rifthunt_id TEXT,
      tcgplayer_id TEXT, card_name TEXT NOT NULL, variant_label TEXT, set_code TEXT NOT NULL,
      set_label TEXT, collector_num INTEGER NOT NULL, rarity TEXT,
      alternate_art INTEGER NOT NULL DEFAULT 0, overnumbered INTEGER NOT NULL DEFAULT 0,
      signature INTEGER NOT NULL DEFAULT 0, is_foil INTEGER NOT NULL DEFAULT 0,
      image_url TEXT, is_active INTEGER NOT NULL DEFAULT 1,
      synced_at TEXT NOT NULL, FOREIGN KEY (definition_key) REFERENCES card_definitions(definition_key)
    );
    CREATE INDEX IF NOT EXISTS idx_printings_definition ON card_printings(definition_key);
    CREATE INDEX IF NOT EXISTS idx_printings_name ON card_printings(card_name);
    CREATE TABLE IF NOT EXISTS containers (
      container_id TEXT PRIMARY KEY, name TEXT NOT NULL,
      type TEXT NOT NULL CHECK(type IN ('premade','custom','bulk')), description TEXT,
      deck_locked_at TEXT, parent_container_id TEXT REFERENCES containers(container_id) ON DELETE SET NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS inventory (
      container_id TEXT NOT NULL, printing_id TEXT NOT NULL,
      finish TEXT NOT NULL DEFAULT 'normal' CHECK(finish IN ('normal','foil')),
      zone TEXT NOT NULL DEFAULT 'main' CHECK(zone IN ('main','sideboard')),
      current_quantity INTEGER NOT NULL CHECK(current_quantity >= 0),
      PRIMARY KEY(container_id,printing_id,finish,zone),
      FOREIGN KEY(container_id) REFERENCES containers(container_id) ON DELETE CASCADE,
      FOREIGN KEY(printing_id) REFERENCES card_printings(printing_id) ON DELETE RESTRICT
    );
    CREATE TABLE IF NOT EXISTS premade_blueprints (
      container_id TEXT NOT NULL, definition_key TEXT NOT NULL, required_quantity INTEGER NOT NULL CHECK(required_quantity > 0),
      PRIMARY KEY(container_id,definition_key),
      FOREIGN KEY(container_id) REFERENCES containers(container_id) ON DELETE CASCADE,
      FOREIGN KEY(definition_key) REFERENCES card_definitions(definition_key) ON DELETE RESTRICT
    );
    CREATE TABLE IF NOT EXISTS catalog_meta (key TEXT PRIMARY KEY, value TEXT);
    CREATE TABLE IF NOT EXISTS deck_builder_decks (
      deck_id TEXT PRIMARY KEY, name TEXT NOT NULL, legend_key TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','restored')),
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY(legend_key) REFERENCES card_definitions(definition_key) ON DELETE RESTRICT
    );
    CREATE TABLE IF NOT EXISTS deck_builder_cards (
      item_id TEXT PRIMARY KEY, deck_id TEXT NOT NULL, container_id TEXT,
      printing_id TEXT NOT NULL, finish TEXT NOT NULL CHECK(finish IN ('normal','foil')),
      zone TEXT NOT NULL CHECK(zone IN ('main','sideboard')), import_id TEXT,
      deck_zone TEXT NOT NULL DEFAULT 'main' CHECK(deck_zone IN ('main','sideboard')),
      returned INTEGER NOT NULL DEFAULT 0 CHECK(returned IN (0,1)),
      taken_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY(deck_id) REFERENCES deck_builder_decks(deck_id) ON DELETE CASCADE,
      FOREIGN KEY(container_id) REFERENCES containers(container_id) ON DELETE SET NULL,
      FOREIGN KEY(printing_id) REFERENCES card_printings(printing_id) ON DELETE RESTRICT
    );
    CREATE INDEX IF NOT EXISTS idx_deck_builder_cards_deck ON deck_builder_cards(deck_id,returned);
    CREATE INDEX IF NOT EXISTS idx_deck_builder_cards_source
      ON deck_builder_cards(container_id,printing_id,finish,zone,returned);
  `);
  const inventoryColumns=db.prepare('PRAGMA table_info(inventory)').all();
  if(!inventoryColumns.some(column=>column.name==='zone')){
    db.exec(`
      ALTER TABLE inventory RENAME TO inventory_legacy;
      CREATE TABLE inventory (
        container_id TEXT NOT NULL, printing_id TEXT NOT NULL,
        finish TEXT NOT NULL DEFAULT 'normal' CHECK(finish IN ('normal','foil')),
        zone TEXT NOT NULL DEFAULT 'main' CHECK(zone IN ('main','sideboard')),
        current_quantity INTEGER NOT NULL CHECK(current_quantity >= 0),
        PRIMARY KEY(container_id,printing_id,finish,zone),
        FOREIGN KEY(container_id) REFERENCES containers(container_id) ON DELETE CASCADE,
        FOREIGN KEY(printing_id) REFERENCES card_printings(printing_id) ON DELETE RESTRICT
      );
      INSERT INTO inventory(container_id,printing_id,finish,zone,current_quantity)
        SELECT container_id,printing_id,finish,'main',current_quantity FROM inventory_legacy;
      DROP TABLE inventory_legacy;
    `);
  }
  const containerColumns=db.prepare('PRAGMA table_info(containers)').all();
  if(!containerColumns.some(column=>column.name==='deck_locked_at')){
    db.exec('ALTER TABLE containers ADD COLUMN deck_locked_at TEXT');
  }
  if(!containerColumns.some(column=>column.name==='parent_container_id')){
    db.exec('ALTER TABLE containers ADD COLUMN parent_container_id TEXT REFERENCES containers(container_id) ON DELETE SET NULL');
  }
  db.exec('CREATE INDEX IF NOT EXISTS idx_containers_parent ON containers(parent_container_id)');
  const printingColumns=db.prepare('PRAGMA table_info(card_printings)').all();
  if(!printingColumns.some(column=>column.name==='is_foil')){
    db.exec('ALTER TABLE card_printings ADD COLUMN is_foil INTEGER NOT NULL DEFAULT 0');
  }
  const definitionColumns=db.prepare('PRAGMA table_info(card_definitions)').all();
  if(!definitionColumns.some(column=>column.name==='domains')){
    db.exec('ALTER TABLE card_definitions ADD COLUMN domains TEXT');
  }
  const deckBuilderCardColumns=db.prepare('PRAGMA table_info(deck_builder_cards)').all();
  if(deckBuilderCardColumns.length&&!deckBuilderCardColumns.some(column=>column.name==='import_id')){
    db.exec('ALTER TABLE deck_builder_cards ADD COLUMN import_id TEXT');
  }
  if(deckBuilderCardColumns.length&&!deckBuilderCardColumns.some(column=>column.name==='deck_zone')){
    db.exec("ALTER TABLE deck_builder_cards ADD COLUMN deck_zone TEXT NOT NULL DEFAULT 'main' CHECK(deck_zone IN ('main','sideboard'))");
  }
  const deckColumns=db.prepare('PRAGMA table_info(deck_builder_decks)').all();
  if(deckColumns.length&&!deckColumns.some(column=>column.name==='chosen_champion_item_id')){
    db.exec('ALTER TABLE deck_builder_decks ADD COLUMN chosen_champion_item_id TEXT');
  }
  // Default existing decks to the first (alphabetical) legend-character
  // unit in the main deck, matching the old export picker default.
  const decksWithoutChampion=db.prepare(`SELECT bd.deck_id,d.card_name legend_name
    FROM deck_builder_decks bd JOIN card_definitions d ON d.definition_key=bd.legend_key
    WHERE bd.status='active' AND bd.chosen_champion_item_id IS NULL`).all();
  const mainUnits=db.prepare(`SELECT bc.item_id,p.card_name FROM deck_builder_cards bc
    JOIN card_printings p ON p.printing_id=bc.printing_id
    JOIN card_definitions d ON d.definition_key=p.definition_key
    WHERE bc.deck_id=? AND bc.returned=0 AND bc.deck_zone='main'
      AND LOWER(COALESCE(d.type_line,''))='unit' ORDER BY p.card_name,bc.taken_at`);
  const setChampion=db.prepare('UPDATE deck_builder_decks SET chosen_champion_item_id=? WHERE deck_id=?');
  for(const deck of decksWithoutChampion){
    const character=String(deck.legend_name||'').split(',')[0].trim().toLowerCase();
    const candidate=mainUnits.all(deck.deck_id)
      .find(card=>String(card.card_name).replace(/\s*\([^()]*\)\s*$/,'').split(',')[0].trim().toLowerCase()===character);
    if(candidate)setChampion.run(candidate.item_id,deck.deck_id);
  }
  db.exec(`UPDATE deck_builder_cards SET returned=1
    WHERE returned=0 AND printing_id IN (
      SELECT p.printing_id FROM card_printings p
      JOIN card_definitions d ON d.definition_key=p.definition_key
      WHERE LOWER(COALESCE(d.type_line,'')) LIKE '%legend%'
    )`);
  return db;
}
