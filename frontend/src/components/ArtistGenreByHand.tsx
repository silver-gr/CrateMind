import { useId, useState } from "react";
import { genreChoices } from "../lib/artistGenreResults";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "./ui/select";

/** «Ορισμός είδους» on an artist without a research finding: pick a genre of the list, or write another, and
 *  confirm it. It needs no AI model; the confirmed genre is kept by every later research run. */
export function ArtistGenreByHand({ disabled, onConfirm }: { disabled?: boolean; onConfirm: (genre: string) => void | Promise<void> }) {
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [genre, setGenre] = useState("");
  const [customGenre, setCustomGenre] = useState("");
  const editorId = useId();
  const locked = disabled || saving;
  const selectedGenre = genre === "other" ? customGenre.trim() : genre;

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

  return (
    <div className="mt-3" data-genre-by-hand>
      {!editing ? (
        <Button variant="outline" size="sm" disabled={locked} aria-expanded={false} aria-controls={editorId} onClick={() => setEditing(true)}>Ορισμός είδους</Button>
      ) : (
        <form id={editorId} className="space-y-2" onSubmit={event => { event.preventDefault(); if (selectedGenre && !locked) void confirm(); }}>
          <label htmlFor={`${editorId}-genre`} className="block text-xs text-cm-muted">Μουσικό είδος</label>
          <Select value={genre} onValueChange={setGenre} disabled={locked}>
            <SelectTrigger id={`${editorId}-genre`} className="w-full"><SelectValue placeholder="Επίλεξε είδος" /></SelectTrigger>
            <SelectContent>{genreChoices(null).map(value => <SelectItem key={value} value={value}>{value}</SelectItem>)}<SelectItem value="other">Άλλο είδος</SelectItem></SelectContent>
          </Select>
          {genre === "other" && <Input aria-label="Άλλο μουσικό είδος" placeholder="Γράψε το μουσικό είδος…" value={customGenre} disabled={locked} maxLength={200} onChange={event => setCustomGenre(event.target.value)} autoFocus />}
          <div className="flex flex-wrap gap-2">
            <Button type="submit" size="sm" disabled={locked || !selectedGenre}>Επιβεβαίωση είδους</Button>
            <Button type="button" variant="outline" size="sm" disabled={locked} onClick={() => setEditing(false)}>Ακύρωση</Button>
          </div>
        </form>
      )}
      {error && <p role="alert" className="mt-2 text-xs text-cm-amber">{error}</p>}
    </div>
  );
}
