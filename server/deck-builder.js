export function listDeckBuilderCollection(db){
  return db.prepare(`SELECT i.container_id,c.name container_name,c.type container_type,
      i.printing_id,i.finish,i.zone,i.current_quantity,
      p.card_name,p.definition_key,p.set_code,p.set_label,p.collector_num,p.image_url,
      d.type_line,d.domains
    FROM inventory i
    JOIN containers c ON c.container_id=i.container_id
    JOIN card_printings p ON p.printing_id=i.printing_id
    JOIN card_definitions d ON d.definition_key=p.definition_key
    WHERE i.current_quantity>0
    ORDER BY p.card_name,c.name,p.set_code,p.collector_num,i.finish,i.zone`).all()
    .map(card=>({...card,domains:card.domains?JSON.parse(card.domains):[]}));
}
