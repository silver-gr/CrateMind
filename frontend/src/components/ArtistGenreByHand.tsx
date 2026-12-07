import { useId, useState } from "react";
import { genreChoices, genrePickerStart } from "../lib/artistGenreResults";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "./ui/select";

/** «Ορισμός είδους» on an artist without a research finding: pick a genre of the list, or write another, and
 *  confirm it. It needs no AI model; the confirmed genre is kept by every later research run. With `current` it is
 *  «Διόρθωση» on a confirmed card: the picker opens on the present genre, and confirming it unchanged writes nothing.
 *  `compact` is a row of the «1 κομμάτι» list: a 24 px button beside the row, whose form takes the row's whole width
 *  under it (the row wraps), and `name` names the artist in the button's accessible name. */
export function ArtistGenreByHand({ current, disabled, onConfirm, compact = false, name }: {
  current?: string | null; disabled?: boolean; onConfirm: (genre: string) => void | Promise<void>;
  compact?: boolean; name?: string;
}) {
  const present = current?.trim() || "";
  const choices = genreChoices(present || null);
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [genre, setGenre] = useState("");
  const [customGenre, setCustomGenre] = useState("");
  const editorId = useId();
  const locked = disabled || saving;
  const selectedGenre = genre === "other" ? customGenre.trim() : genre;

  function open() {
    const start = genrePickerStart(present);
    setGenre(start.genre);
    setCustomGenre(start.custom);
    setError("");
    setEditing(true);
  }

  async function confirm() {
    setSaving(true);
    setError("");
    try {
      await onConfirm(selectedGenre);
      setEditing(false);
    } catch {
      setError("Το είδος δεν αποθηκεύτηκε. Δοκίμασε ξανά.");
    } finally { setSaving(false); }
  }

  const action = present ? "Διόρθωση" : "Ορισμός είδους";
  return (
    <div className={compact ? "shrink-0 has-[form]:basis-full has-[form]:px-2.5 has-[form]:pb-2" : "mt-3"} data-genre-by-hand>
      {!editing ? (
        <Button variant="outline" size={compact ? "xs" : "sm"} disabled={locked} aria-expanded={false} aria-controls={editorId}
          aria-label={name ? `${action}: ${name}` : undefined} onClick={open}>{action}</Button>
      ) : (
        <form id={editorId} className="space-y-2" onSubmit={event => { event.preventDefault(); if (selectedGenre && selectedGenre !== present && !locked) void confirm(); }}>
          <label htmlFor={`${editorId}-genre`} className="block text-xs text-cm-muted">Μουσικό είδος</label>
          <Select value={genre} onValueChange={setGenre} disabled={locked}>
            <SelectTrigger id={`${editorId}-genre`} className="w-full"><SelectValue placeholder="Επίλεξε είδος" /></SelectTrigger>
            <SelectContent>{choices.map(value => <SelectItem key={value} value={value}>{value}</SelectItem>)}<SelectItem value="other">Άλλο είδος</SelectItem></SelectContent>
          </Select>
          {genre === "other" && <Input aria-label="Άλλο μουσικό είδος" placeholder="Γράψε το μουσικό είδος…" value={customGenre} disabled={locked} maxLength={200} onChange={event => setCustomGenre(event.target.value)} autoFocus />}
          <div className="flex flex-wrap gap-2">
            <Button type="submit" size="sm" disabled={locked || !selectedGenre || selectedGenre === present}>Επιβεβαίωση είδους</Button>
            <Button type="button" variant="outline" size="sm" disabled={locked} onClick={() => setEditing(false)}>Ακύρωση</Button>
          </div>
        </form>
      )}
      {error && <p role="alert" className="mt-2 text-xs text-cm-amber">{error}</p>}
    </div>
  );
}
