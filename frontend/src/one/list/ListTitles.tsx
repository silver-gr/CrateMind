/** The titles over the columns: a press opens a column's order and filters, ⇧ and a press orders at once. */
import { memo } from "react";
import { usePlayer, type DeckId } from "../../lib/player";
import type { ListAddress } from "../address";
import { ColumnTitle } from "../blocks/titles";
import { WordMenu } from "../blocks/word";
import { activePane } from "../keys";
import { COLUMNS, type ColumnKey } from "../layout";
import { useOneLayout } from "../useLayout";
import { isFiltered } from "./filters";
import { hasMenu, sortedBy, sortTitle, titleMenu } from "./titleMenu";

/** `deck`: the one «Μετά» counts from. */
export const ListTitles = memo(function ListTitles({ a, deck }: { a: ListAddress; deck?: DeckId }) {
  const g = useOneLayout();
  const { slots } = usePlayer();
  const decks = (["A", "B"] as const).flatMap(id => (slots[id].track ? [{ deck: id, track: slots[id].track }] : []));
  const name = (key: ColumnKey) => {
    const column = COLUMNS.find(one => one.key === key);
    return key === "fit" ? "Μετά το" : !column ? "Track" : g.big ? column.name : column.short ?? column.name;
  };
  return (
    <div data-one-head className="relative" style={{ height: g.cols }}>
      {(Object.keys(g.C) as ColumnKey[]).map(key => {
        const title = (
          <ColumnTitle slot={g.C[key]!} h={g.cols} name={name(key)} pad={key === "track" ? 12 : 0} deck={key === "fit" ? deck : undefined} plain={!hasMenu(key)}
            sorted={sortedBy(key, a)} filtered={isFiltered(a.q, key)} onSort={() => sortTitle(key, a)} />
        );
        return hasMenu(key) ? <WordMenu key={key} entries={() => titleMenu(key, a, decks)} back={activePane}>{title}</WordMenu> : <span key={key} className="contents">{title}</span>;
      })}
    </div>
  );
});
