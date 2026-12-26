import {randomUUID} from 'node:crypto';

const TYPES=['premade','custom','bulk'];

export function listContainers(db){
  const containers=db.prepare(`SELECT c.*,COALESCE(SUM(i.current_quantity),0) total_cards,(SELECT p.image_url FROM inventory legend_inventory JOIN card_printings p ON p.printing_id=legend_inventory.printing_id JOIN card_definitions d ON d.definition_key=p.definition_key WHERE legend_inventory.container_id=c.container_id AND legend_inventory.zone='main' AND legend_inventory.current_quantity>0 AND LOWER(d.type_line) LIKE '%legend%' ORDER BY p.card_name LIMIT 1) legend_image_url,(SELECT p.card_name FROM inventory legend_inventory JOIN card_printings p ON p.printing_id=legend_inventory.printing_id JOIN card_definitions d ON d.definition_key=p.definition_key WHERE legend_inventory.container_id=c.container_id AND legend_inventory.zone='main' AND legend_inventory.current_quantity>0 AND LOWER(d.type_line) LIKE '%legend%' ORDER BY p.card_name LIMIT 1) legend_name FROM containers c LEFT JOIN inventory i ON i.container_id=c.container_id GROUP BY c.container_id ORDER BY c.name`).all();
  const byId=new Map(containers.map(c=>[c.container_id,c]));
  const children=new Map(containers.map(c=>[c.container_id,[]]));
  for(const c of containers){
    c.parent_container_id=c.parent_container_id&&byId.has(c.parent_container_id)?c.parent_container_id:null;
    c.parent_name=c.parent_container_id?byId.get(c.parent_container_id).name:null;
    if(c.parent_container_id)children.get(c.parent_container_id).push(c);
  }
  const nestedCards=(c,seen=new Set())=>{
    if(seen.has(c.container_id))return 0;
    seen.add(c.container_id);
    return children.get(c.container_id).reduce((sum,child)=>sum+child.total_cards+nestedCards(child,seen),0);
  };
  for(const c of containers){
    c.child_count=children.get(c.container_id).length;
    // total_cards stays this container's own cards; nested_cards is everything in boxes inside it.
    c.nested_cards=nestedCards(c);
  }
  return containers;
}

function assertParent(db,containerId,parentId){
  if(parentId===null||parentId===undefined||parentId==='')return null;
  if(parentId===containerId)throw new Error('A container cannot be moved inside itself.');
  const parent=db.prepare('SELECT container_id,parent_container_id FROM containers WHERE container_id=?').get(parentId);
  if(!parent)throw new Error('Parent container not found.');
  // Walking up from the new parent must never reach the container being moved,
  // otherwise the parent would end up inside its own descendant.
  const seen=new Set();
  let current=parent;
  while(current){
    if(current.container_id===containerId)throw new Error('A container cannot be moved inside one of its own nested containers.');
    if(seen.has(current.container_id))break;
    seen.add(current.container_id);
    current=current.parent_container_id
      ?db.prepare('SELECT container_id,parent_container_id FROM containers WHERE container_id=?').get(current.parent_container_id)
      :null;
  }
  return parentId;
}

export function createContainer(db,{name,type,description='',parent_container_id=null}={}){
  if(!name||!TYPES.includes(type))throw new Error('name and valid type are required');
  const parentId=assertParent(db,null,parent_container_id);
  const id=randomUUID();
  db.prepare('INSERT INTO containers(container_id,name,type,description,parent_container_id) VALUES(?,?,?,?,?)')
    .run(id,name,type,description,parentId);
  return id;
}

export function moveContainer(db,containerId,parentContainerId){
  const container=db.prepare('SELECT container_id FROM containers WHERE container_id=?').get(containerId);
  if(!container)throw new Error('Container not found.');
  const parentId=assertParent(db,containerId,parentContainerId);
  db.prepare('UPDATE containers SET parent_container_id=? WHERE container_id=?').run(parentId,containerId);
  return {container_id:containerId,parent_container_id:parentId};
}
