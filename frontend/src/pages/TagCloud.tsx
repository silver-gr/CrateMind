import { ViewHead } from "../components/library/ViewHead";
import { TagCloudBody, useTagList } from "../components/TagCloudBody";
import type { LibraryViewProps } from "../lib/libraryViews";

/** The Tag Cloud view of the Library (therapy profile). The DJ profile opens the same body in the Library «Ετικέτες» drawer.
 *  A tag replaces the Library's search with its own and returns to the table; the tag that is the whole search shows lit. */
export default function TagCloud({ query, onQuery }: LibraryViewProps) {
  const { tags, loading } = useTagList();

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <ViewHead
        title="Ετικέτες"
        count={loading ? undefined : `${tags.length.toLocaleString("el-GR")} tags`}
        subtitle="Κάνε κλικ σε ένα tag για να δεις τα κομμάτια του στη συλλογή. Τα chips έχουν ομοιόμορφο μέγεθος — το χρώμα δείχνει κατηγορία (αισθητική μόνο)."
      />
      {/* One scroller of its own; the inner padding keeps the last chips clear of the Library's floating buttons. */}
      <div className="scroll-fade-y min-h-0 flex-1 overflow-auto px-6 py-5">
        <div className="pb-24">
          <TagCloudBody tags={tags} loading={loading} activeQuery={query} onPick={onQuery} />
        </div>
      </div>
    </div>
  );
}
