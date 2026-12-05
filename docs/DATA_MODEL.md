# Data Model


## Tables

- `card_definitions`: normalized card identity, type line, and catalog-provided domains.
- `card_printings`: catalog records, set/collector information, variant flags, and remote image URL.
- `containers`: physical premade decks, custom decks, and bulk boxes.
- `inventory`: quantity by container + printing + finish + `main`/`sideboard` zone. Existing inventory is migrated to `main`.
- `premade_blueprints`: locked expected definition quantities for premade and custom decks.
- `deck_builder_decks`: named Deck Builder sessions with active/restored status and their selected legend.
- `deck_builder_cards`: per-copy reservations linked to their original source container, printing, finish, and zone. Reservations do not modify `inventory`; active deck reservations reduce the quantity available to other decks.
- `catalog_meta`: sync timestamps, counts, and errors, plus `scanner_version` and `scanner_hash` for the phone scanner snapshot.

The Deck Builder uses each legend's catalog domain list to filter owned cards. Catalog synchronization stores domains from the provider feed; existing databases gain the field automatically and populate it on the next sync.

## Scanner catalogue metadata

`scanner_hash` is the SHA-1 of the stable serialized active scanner definitions and printings. `scanner_version` is a monotonically increasing integer stored as text. The version changes only when the content included in the scanner snapshot changes; ordinary catalog re-sync timestamps do not affect it.


## Definition grouping

Deck containers (`custom` and `premade`) enforce limits by normalized card definition, so normal rune printings from different sets and normal/foil finishes count together. Alternate-art runes keep a separate identity per printing. Limits are: at most 40 non-rune/non-legend/non-battlefield cards in the main deck, 12 runes total (up to 6 of each rune identity), 1 legend, 3 battlefields, 10 sideboard cards, and 3 copies of each other non-legend definition across the deck and sideboard. Bulk containers are not subject to these limits. Rune, legend, and battlefield cards are kept in the main zone and do not count toward the 40-card or 10-card limits.
