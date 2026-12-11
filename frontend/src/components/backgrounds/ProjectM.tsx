// The ProjectM background: «Οπτικά»'s MilkDrop scene behind the app, on the master's waveform. Its time per preset,
// «Αυτόματη αλλαγή», «Μόνο αγαπημένα» and «Ανάλυση» are the scene's own preferences. Loaded and mounted only while it is
// the chosen background (SoftAuroraBackground.tsx, which unmounts it under «Οπτικά», reduced motion and a hidden page).
import { useCallback, useEffect, useRef } from "react";
import { api } from "../../lib/api";
import { openMasterWave } from "../../lib/audio/masterBus";
import { existingPlaybackContext } from "../../lib/playbackAudio";
import { getPref } from "../../lib/prefs";
import { secondsOf, setMilkdropFavourites, useMilkdropView } from "../../lib/projectm";
import { createWaveListener, silentWave, type WaveListener } from "../../lib/visualsAudio";
import MilkDropScene from "../visuals/MilkDropScene";
import { cn } from "../../lib/cn";

const SILENT = silentWave();
const options = () => ({
  auto: getPref("visualsMilkdropAuto"),
  favouritesOnly: getPref("visualsMilkdropFavouritesOnly"),
  seconds: secondsOf(getPref("visualsMilkdropSeconds")),
});

export default function ProjectM() {
  const listener = useRef<WaveListener | null>(null);
  useEffect(() => {
    // Read-only, as in «Οπτικά»: the tap opens on the first frame that finds a bus, and goes with the background.
    const made = createWaveListener(() => {
      const ctx = existingPlaybackContext();
      return ctx ? openMasterWave(ctx) : null;
    });
    listener.current = made;
    return () => { made.close(); listener.current = null; };
  }, []);
  useEffect(() => {
    let active = true;
    api.milkdrop().then(overview => { if (active) setMilkdropFavourites(overview.favourites); }, () => {});
    return () => { active = false; };
  }, []);
  const wave = useCallback(() => listener.current?.read(performance.now()) ?? SILENT, []);
  // Quiet Void lies under it: it shows until the first preset is drawn, and for as long as the folder holds none.
  const ready = useMilkdropView().state === "ready";
  return (
    <div data-projectm-background className={cn("absolute inset-0 transition-opacity duration-700", !ready && "opacity-0")}>
      <MilkDropScene background paused={false} wave={wave} options={options} />
    </div>
  );
}
