import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {openDb} from './db.js';
import {createContainer,listContainers,moveContainer} from './containers.js';

function withDatabase(run){
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'containers-test-'));
  const db=openDb(path.join(directory,'test.db'));
  db.prepare('INSERT INTO card_definitions(definition_key,card_name,type_line) VALUES(?,?,?)').run('unit','Test Unit','Unit');
  db.prepare('INSERT INTO card_printings(printing_id,definition_key,card_name,set_code,collector_num,synced_at) VALUES(?,?,?,?,?,?)')
    .run('unit-a','unit','Test Unit','TST',1,'test');
  try{return run(db)}finally{db.close();fs.rmSync(directory,{recursive:true,force:true})}
}

test('containers nest inside other containers and move back to the top level',()=>withDatabase(db=>{
  const vault=createContainer(db,{name:'Vault',type:'bulk'});
  const shen=createContainer(db,{name:'Shen',type:'premade'});
  moveContainer(db,shen,vault);
  let listed=listContainers(db);
  assert.equal(listed.find(c=>c.container_id===shen).parent_container_id,vault);
  assert.equal(listed.find(c=>c.container_id===shen).parent_name,'Vault');
  assert.equal(listed.find(c=>c.container_id===vault).child_count,1);
  moveContainer(db,shen,null);
  listed=listContainers(db);
  assert.equal(listed.find(c=>c.container_id===shen).parent_container_id,null);
  assert.equal(listed.find(c=>c.container_id===vault).child_count,0);
}));

test('a container cannot move into itself or its own descendant',()=>withDatabase(db=>{
  const vault=createContainer(db,{name:'Vault',type:'bulk'});
  const deck=createContainer(db,{name:'Deck',type:'premade',parent_container_id:vault});
  const inner=createContainer(db,{name:'Inner',type:'bulk',parent_container_id:deck});
  assert.throws(()=>moveContainer(db,vault,vault),/inside itself/);
  assert.throws(()=>moveContainer(db,vault,inner),/own nested/);
  assert.throws(()=>moveContainer(db,vault,'missing'),/Parent container not found/);
  assert.throws(()=>moveContainer(db,'missing',vault),/Container not found/);
  // Failed moves leave the tree untouched.
  const listed=listContainers(db);
  assert.equal(listed.find(c=>c.container_id===vault).parent_container_id,null);
  assert.equal(listed.find(c=>c.container_id===deck).parent_container_id,vault);
}));

test('nested card counts are reported separately from own cards',()=>withDatabase(db=>{
  const vault=createContainer(db,{name:'Vault',type:'bulk'});
  const deck=createContainer(db,{name:'Deck',type:'premade',parent_container_id:vault});
  const inner=createContainer(db,{name:'Inner',type:'bulk',parent_container_id:deck});
  const insert=db.prepare('INSERT INTO inventory(container_id,printing_id,finish,zone,current_quantity) VALUES(?,?,?,?,?)');
  insert.run(vault,'unit-a','normal','main',2);
  insert.run(deck,'unit-a','normal','main',40);
  insert.run(inner,'unit-a','normal','main',3);
  const listed=listContainers(db);
  const byName=Object.fromEntries(listed.map(c=>[c.name,c]));
  assert.equal(byName.Vault.total_cards,2);
  assert.equal(byName.Vault.nested_cards,43);
  assert.equal(byName.Deck.total_cards,40);
  assert.equal(byName.Deck.nested_cards,3);
  assert.equal(byName.Inner.nested_cards,0);
}));
