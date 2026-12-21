import { useState } from "react";
import MixDebriefDialog from "./MixDebriefDialog";
import { Button } from "./ui/button";
import { usePref } from "../lib/prefs";
import { SettingToggle } from "./settings/SettingRow";

export function MixRecordSetting() {
  const [on, setOn] = usePref("mixDebrief");
  const [manage, setManage] = useState(false);
  return <>
    <SettingToggle className="mix-record-setting [&>div]:flex-1 [&_label]:block [&_label+div]:leading-5"
    label="Καταγραφή μίξης" checked={on === true} onCheckedChange={setOn}
    help="Κρατά τοπικά τις κινήσεις των decks και του μίκτη, χωρίς ήχο, ακόμη και με κλειστό REC. Άνοιξε τον απολογισμό στο Ιστορικό. Οι καταγραφές κρατιούνται όλες ώσπου να τις διαγράψεις, περίπου 35 MB για κάθε ώρα, και μπαίνουν στα αντίγραφα ασφαλείας." />
    <div className="px-4"><Button className="w-60" size="sm" variant="outline" data-unlinked-logs
      onClick={() => setManage(true)}>Καταγραφές χωρίς session</Button></div>
    {manage && <MixDebriefDialog onClose={() => setManage(false)} />}
  </>;
}
