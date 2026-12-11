import { ManageSetsList } from "./ManageSetsList";

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  openSetId: number | null;
  /** After a rename or a delete; `deleted` names the sets that are gone. */
  onChanged: (deleted: number[]) => void;
}

export default function ManageSetsDialog({ open, onOpenChange, openSetId, onChanged }: Props) {
  return <ManageSetsList dialog={{ open, onOpenChange }} openSetId={openSetId} onChanged={onChanged} />;
}
