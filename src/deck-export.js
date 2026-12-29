// Format a deck-builder deck as a Riftatlas decklist:
//   Legend: / Champion: / MainDeck: / Battlefields: / Runes: / Sideboard:
// with "quantity card name" lines, blank lines between sections, and
// Sideboard omitted entirely when the deck has no sideboard cards.
// The chosen champion is one of the main-deck copies: it is listed in
// Champion and deducted from MainDeck, so totals stay 39 + 1 = 40 and
// the 3-copy limit includes the champion.
// Runes default to a 6/6 split across the legend's domains (12 of a
// single domain) unless the deck has runes reserved.

function exportName(card){
  const name=String(card.card_name||'').trim();
  const isRune=String(card.type_line||'').toLowerCase().includes('rune');
  // Alternate-art runes keep their suffix so they stay distinct;
  // other printing variants (Metal, Signature, ...) export as the base card.
  if(isRune&&Number(card.alternate_art))return name;
  return name.replace(/\s*\([^()]*\)\s*$/,'').trim();
}

function groupCards(cards){
  const groups=new Map();
  for(const card of cards){
    const name=exportName(card);
    if(!name)continue;
    groups.set(name,(groups.get(name)||0)+1);
  }
  return [...groups.entries()]
    .sort(([a],[b])=>a.localeCompare(b))
    .map(([name,quantity])=>`${quantity} ${name}`);
}

const deckZoneOf=card=>card.deck_zone||card.zone||'main';

export function championCandidates(deck){
  const character=String(deck?.legend_name||'').split(',')[0].trim().toLowerCase();
  if(!character)return [];
  const names=new Map();
  for(const card of deck.cards||[]){
    if(deckZoneOf(card)==='sideboard')continue;
    if(String(card.type_line||'').toLowerCase()!=='unit')continue;
    const name=exportName(card);
    if(name.split(',')[0].trim().toLowerCase()===character)names.set(name,true);
  }
  return [...names.keys()].sort((a,b)=>a.localeCompare(b));
}

function runeLines(deck,reservedRunes){
  if(reservedRunes.length)return groupCards(reservedRunes);
  const domains=[...new Set((deck.legend_domains||[]).map(domain=>String(domain).trim()).filter(Boolean))];
  if(!domains.length)return [];
  const perDomain=Math.floor(12/domains.length);
  const lines=domains.map((domain,index)=>{
    const quantity=perDomain+(index<12-perDomain*domains.length?1:0);
    return {name:`${domain} Rune`,quantity};
  });
  return lines
    .sort((a,b)=>a.name.localeCompare(b.name))
    .map(({name,quantity})=>`${quantity} ${name}`);
}

export function formatRiftatlasDeck(deck,championName=''){
  const cards=deck?.cards||[];
  const typeOf=card=>String(card.type_line||'').toLowerCase();
  const main=cards.filter(card=>deckZoneOf(card)!=='sideboard'&&!typeOf(card).includes('battlefield')&&!typeOf(card).includes('rune')&&!typeOf(card).includes('legend'));
  const battlefields=cards.filter(card=>typeOf(card).includes('battlefield'));
  const runes=cards.filter(card=>typeOf(card).includes('rune'));
  const sideboard=cards.filter(card=>deckZoneOf(card)==='sideboard'&&!typeOf(card).includes('battlefield')&&!typeOf(card).includes('rune'));
  const chosen=deck?.chosen_champion_item_id
    ?main.find(card=>card.item_id===deck.chosen_champion_item_id):null;
  const champion=championName||(chosen?exportName(chosen):'')||championCandidates(deck)[0]||'';
  const championIndex=chosen?main.indexOf(chosen)
    :main.findIndex(card=>exportName(card)===champion);
  const mainDeck=championIndex>=0?main.filter((_,index)=>index!==championIndex):main;
  const sections=[
    ['Legend',deck?.legend_name?[`1 ${exportName({card_name:deck.legend_name})}`]:[]],
    ['Champion',champion?[`1 ${champion}`]:[]],
    ['MainDeck',groupCards(mainDeck)],
    ['Battlefields',groupCards(battlefields)],
    ['Runes',runeLines(deck||{},runes)]
  ];
  if(sideboard.length)sections.push(['Sideboard',groupCards(sideboard)]);
  return sections
    .map(([title,lines])=>[`${title}:`,...lines].join('\n'))
    .join('\n\n')+'\n';
}
