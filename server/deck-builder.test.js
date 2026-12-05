import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import Database from 'better-sqlite3';
import {openDb} from './db.js';
import {listDeckBuilderCollection} from './deck-builder.js';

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
