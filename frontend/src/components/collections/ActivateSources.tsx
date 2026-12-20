import { useState } from "react";
import { Button } from "../ui/button";
import { EmptyState } from "../ui/EmptyState";
import { api } from "../../lib/api";
import { useRefreshCapabilities } from "../../lib/capabilities";
import { CloudDownload } from "../../lib/icons";

/**
 * «Πηγές» without an identity library: what the page is and «Ενεργοποίηση» (backend api/identity.py activate_sources).
 * When the activation ends the capabilities are asked again, so the page shows its lists without a reload.
 * Laid out from the left edge, every line 20 px and the button a fixed width, so each box stands on whole pixels at
 * any window size (.claude/rules/whole-pixels.md).
 */
export function ActivateSources() {
  const refresh = useRefreshCapabilities();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function activate() {
    setBusy(true);
    setError("");
    try {
      await api.activateSources();
      await refresh();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <EmptyState
      icon={CloudDownload}
      title="Η συλλογή σου, μαζί με τις υπηρεσίες"
      className="max-w-xl items-stretch text-left"
      action={
        <div className="space-y-3">
          <Button className="w-36" disabled={busy} onClick={activate} data-activate-sources>
            {busy ? "Ενεργοποίηση…" : "Ενεργοποίηση"}
          </Button>
          {error && <p role="alert" className="text-sm leading-5 text-cm-rose">{error}</p>}
        </div>
      }
    >
      <p className="leading-5">
        Εδώ μπαίνουν, δίπλα στα αρχεία σου, οι λίστες και τα Likes σου από υπηρεσίες μουσικής, και βλέπεις τι από αυτά
        έχεις τοπικά. Τα αρχεία σου δεν αλλάζουν ποτέ, και τίποτα δεν στέλνεται πουθενά αν δεν το ξεκινήσεις εσύ.
      </p>
      <p className="mt-2 leading-5">Πριν από την ενεργοποίηση κρατιέται αντίγραφο ασφαλείας της συλλογής.</p>
    </EmptyState>
  );
}
