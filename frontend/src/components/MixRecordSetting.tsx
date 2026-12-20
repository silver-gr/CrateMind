import { usePref } from "../lib/prefs";
import { SettingToggle } from "./settings/SettingRow";

export function MixRecordSetting() {
  const [on, setOn] = usePref("mixDebrief");
  return <SettingToggle className="mix-record-setting [&>div]:flex-1 [&_label]:block [&_label+div]:leading-5"
    label="Καταγραφή μίξης" checked={on === true} onCheckedChange={setOn}
    help="Κρατά τοπικά τις κινήσεις των decks και του μίκτη, χωρίς ήχο, ακόμη και με κλειστό REC. Οι καταγραφές περιλαμβάνονται στα αντίγραφα ασφαλείας." />;
}
