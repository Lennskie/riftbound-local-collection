import assert from 'node:assert/strict';
import test from 'node:test';
import {championCandidates,formatRiftatlasDeck} from './deck-export.js';

const card=(card_name,type_line='Unit',zone='main',extra={})=>({card_name,type_line,zone,...extra});

const teemoDeck={
  legend_name:'Teemo, Swift Scout',
  legend_domains:['Mind','Chaos'],
  cards:[
    card('Teemo, Strategist'),card('Teemo, Strategist'),
    card('Teemo, Scout'),card('Teemo, Scout'),
    card('Bedeviling Stranger'),card('Bedeviling Stranger'),
    card("An Offer You Can't Refuse",'Spell'),
    card('Bandle Tree','Battlefield'),
    card("Bandle Scouts' Academy",'Battlefield'),
    card('Grove of the God-Willow','Battlefield'),
    card('Demon Shade','Spell','sideboard'),
    card('Temporal Breach','Spell','sideboard'),
    card('Temporal Breach','Spell','sideboard'),
    card('Temporal Breach','Spell','sideboard')
  ]
};

test('exports a deck in Riftatlas format with 6/6 runes by legend domains',()=>{
  assert.equal(formatRiftatlasDeck(teemoDeck,'Teemo, Strategist'),`Legend:
1 Teemo, Swift Scout

Champion:
1 Teemo, Strategist

MainDeck:
1 An Offer You Can't Refuse
2 Bedeviling Stranger
2 Teemo, Scout
1 Teemo, Strategist

Battlefields:
1 Bandle Scouts' Academy
1 Bandle Tree
1 Grove of the God-Willow

Runes:
6 Chaos Rune
6 Mind Rune

Sideboard:
1 Demon Shade
3 Temporal Breach
`);
});

test('omits the Sideboard section when the deck has no sideboard cards',()=>{
  const deck={...teemoDeck,cards:teemoDeck.cards.filter(c=>c.zone!=='sideboard')};
  assert.ok(!formatRiftatlasDeck(deck).includes('Sideboard:'));
});

test('single-domain legend defaults to 12 runes of that domain',()=>{
  const deck={legend_name:'Kennen, Heart of the Tempest',legend_domains:['Chaos'],cards:[card('Kennen, Keeper of Balance')]};
  assert.match(formatRiftatlasDeck(deck),/Runes:\n12 Chaos Rune\n/);
});

test('reserved runes are exported instead of the default split',()=>{
  const deck={...teemoDeck,cards:[
    ...teemoDeck.cards,
    ...Array.from({length:7},()=>card('Chaos Rune','Rune')),
    ...Array.from({length:4},()=>card('Mind Rune','Rune')),
    card('Mind Rune (Alternate Art)','Rune','main',{alternate_art:1})
  ]};
  assert.match(formatRiftatlasDeck(deck),/Runes:\n7 Chaos Rune\n4 Mind Rune\n1 Mind Rune \(Alternate Art\)\n/);
});

test('champion candidates are main-deck units sharing the legend character',()=>{
  assert.deepEqual(championCandidates(teemoDeck),['Teemo, Scout','Teemo, Strategist']);
});

test('printing variants export as the base card name',()=>{
  const deck={legend_name:'Lux, Lady of Luminosity',legend_domains:['Mind','Order'],cards:[
    card('Lux, Crownguard (Alternate Art)'),card('Lux, Crownguard')
  ]};
  const text=formatRiftatlasDeck(deck);
  assert.match(text,/Champion:\n1 Lux, Crownguard\n/);
  assert.match(text,/MainDeck:\n1 Lux, Crownguard\n/);
  assert.match(text,/Runes:\n6 Mind Rune\n6 Order Rune\n/);
});

test('three champion copies export as Champion 1 + MainDeck 2, not 4 total',()=>{
  const deck={legend_name:'Teemo, Swift Scout',legend_domains:['Mind','Chaos'],
    chosen_champion_item_id:'champ',
    cards:[{...card('Teemo, Scout'),item_id:'champ'},card('Teemo, Scout'),card('Teemo, Scout')]};
  const text=formatRiftatlasDeck(deck);
  assert.match(text,/Champion:\n1 Teemo, Scout\n/);
  assert.match(text,/MainDeck:\n2 Teemo, Scout\n/);
});
