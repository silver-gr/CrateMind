import { Component, Suspense, lazy, useEffect, useRef, useState, type ReactNode } from "react";
import { DEFAULT_PREFS, usePref } from "../../lib/prefs";
import { useTheme } from "../../lib/theme";
import { AIRY_BACKGROUNDS, QUIET_BACKGROUNDS, VIVID_BACKGROUNDS, isBackgroundId, type BackgroundId } from "../backgrounds/backgrounds";
import grainUrl from "../backgrounds/grain.png";
import "../backgrounds/Backgrounds.css";

// The default, Quiet Void, is plain CSS (QuietBackground below): nothing is downloaded, no WebGL context is made and no
// frame loop runs. Only a selected WebGL renderer is downloaded and mounted; each is the corresponding React Bits source.
// (Earlier defaults: Grainient · Neon Aurora for part of 2026-12-03, Balatro before it, Soft Aurora until 2026-11-27.)
const Grainient = lazy(() => import("../backgrounds/Grainient"));
const SoftAurora = lazy(() => import("../SoftAurora"));
const Scanner = lazy(() => import("../backgrounds/Scanner"));
const Balatro = lazy(() => import("../backgrounds/Balatro"));
const Threads = lazy(() => import("../backgrounds/Threads"));
const Particles = lazy(() => import("../backgrounds/Particles"));
const Aurora = lazy(() => import("../backgrounds/Aurora"));
const PrismaticBurst = lazy(() => import("../backgrounds/PrismaticBurst"));
const FaultyTerminal = lazy(() => import("../backgrounds/FaultyTerminal"));
const Iridescence = lazy(() => import("../backgrounds/Iridescence"));
const GradientASCII = lazy(() => import("../backgrounds/GradientASCII"));
const Prism = lazy(() => import("../backgrounds/Prism"));
const Waves = lazy(() => import("../backgrounds/Waves"));
const Heatwave = lazy(() => import("../backgrounds/Heatwave"));
const LineSpiral = lazy(() => import("../backgrounds/LineSpiral"));

const isQuiet = (background: BackgroundId) => (QUIET_BACKGROUNDS as readonly string[]).includes(background);

/**
 * Quiet Void: three wide colour washes in the app's own hues (violet top left, cyan top right, a trace of chartreuse
 * below) over the page colour, under a fixed film grain. Still by default. «Drift» moves the washes a few percent over
 * about two minutes and back (one compositor transform, no script); reduced motion (OS or in-app) and a hidden page
 * hold it still.
 */
function QuietBackground({ drift, paused }: { drift: boolean; paused: boolean }) {
  return (
    <div className="cm-background-quiet" data-drift={drift ? "" : undefined} data-paused={paused ? "" : undefined}>
      <div className="cm-background-quiet-wash" />
      <div className="cm-background-quiet-grain" style={{ backgroundImage: `url(${grainUrl})` }} />
    </div>
  );
}

function StaticBackground({ reason }: { reason: string }) {
  return <div className="cm-background-static" data-background-fallback={reason} />;
}

class RendererBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() {
    return this.state.failed ? <StaticBackground reason="renderer-error" /> : this.props.children;
  }
}

function SelectedRenderer({ background, light }: { background: BackgroundId; light: boolean }) {
  // Preserve requested props; cap DPR/fps during audio playback. Iridescence
  // observes pointer movement passively without intercepting foreground controls.
  switch (background) {
    case "iridescence": return <Iridescence color="#ffffff" hueShift={-119} saturation={1.45} brightness={1} contrast={1} speed={0.75} scale={0.4} detail={8} warp={1.1} rotation={-55} mouseReact amplitude={0} stir={1.55} sheen={0.35} clickSwirl={false} grain={0.45} fade={0} />;
    // Violet: the supplied profile, click swirls included (window listeners are passive, so controls still get every click).
    case "iridescence-violet": return <Iridescence color="#a855f7" hueShift={-20} saturation={1.4} brightness={1.4} contrast={1.35} speed={0.55} scale={1.15} detail={9} warp={1.2} rotation={98} mouseReact amplitude={0.1} stir={1.2} sheen={0.3} clickSwirl grain={0.3} fade={0} />;
    case "scanner": return <Scanner color1="#06b6d4" color2="#8b5cf6" color3="#b9e54c" speed={0.16} sweepSpeed={0.10} bandDensity={16} lineWidth={1.8} sweepWidth={2.5} trail={0.8} brightness={1.15} scanline={false} grainIntensity={0.025} mouseInteraction={false} clickEffect="none" intro={false} lightMode={light} dpr={1} />;
    case "grainient": return <Grainient colors={["#071318", "#0e7490", "#2dd4bf", "#ccfbf1"]} angle={144} flow={0} bands={1} softness={1} silk={0.35} grainAmount={0.08} grainSize={1.2} grainAnimated={false} speed={0} interactive={false} clickSwirl={false} intro={false} lightMode={light} dpr={1} />;
    case "grainient-aurora": return <Grainient colors={["#05110f", "#065f46", "#34d399", "#ecfccb"]} angle={100} flow={1.1} bands={3} softness={1} silk={0.6} grainAmount={0.08} grainSize={1.2} grainAnimated speed={1} interactive={false} clickSwirl={false} intro={false} lightMode={light} dpr={1} />;
    case "threads": return <Threads color={light ? "#087e96" : "#06b6d4"} accentColor={light ? "#7a56bb" : "#b9e54c"} lineCount={90} amplitude={1.5} distance={1.1} speed={0.16} thickness={1.1} waves={3} enableMouseInteraction={false} parting={0} brightness={1.1} />;
    case "particles": return <Particles particleCount={600} particleColors={light ? ["#087e96", "#809e26", "#7951c7"] : ["#06b6d4", "#b9e54c", "#a78bfa"]} speed={0.16} particleSpread={6} cameraDistance={30} particleBaseSize={4} sizeRandomness={0} alphaParticles moveParticlesOnHover={false} clickBurst={false} connections={false} intro={false} glow={0.35} twinkle={0.15} pixelRatio={1} lightMode={light} />;
    case "aurora": return <Aurora colorStops={["#06b6d4", "#b9e54c", "#8b5cf6"]} speed={0.18} amplitude={0.8} height={0.45} blend={0.65} layers={1} brightness={0.8} mouseInteraction={false} intro={false} lightMode={light} dpr={1} />;
    case "prismatic-burst": return <PrismaticBurst colors={[]} animationType="rotate3d" intensity={2.75} speed={0.7} zoom={1.65} rayWidth={1.45} twist={-0.95} mouseInteraction={false} clickBurst intro rayCount={6} distort={3.1} flow={0.7} centerFade={1.15} glow={0.55} grain={0.75} mouseStrength={0.6} fade={0.25} lightMode={light} dpr={1} />;
    // The upstream «vortex» and «prism» presets on the demo's defaults (presets/PrismaticBurst.js); prism is the spectrum (no colours) at intensity 1.6.
    case "prismatic-burst-vortex": return <PrismaticBurst colors={["#22d3ee", "#3b82f6", "#a5f3fc"]} animationType="rotate3d" intensity={2} speed={0.4} zoom={1} rayWidth={1} rayCount={0} distort={0} twist={1.6} flow={0.6} centerFade={1} glow={0} grain={0.8} mouseInteraction={false} clickBurst intro lightMode={light} dpr={1} />;
    case "prismatic-burst-prism": return <PrismaticBurst colors={[]} animationType="rotate3d" intensity={1.6} speed={0.5} zoom={1} rayWidth={1} rayCount={0} distort={0} twist={0} flow={0} centerFade={1} glow={0} grain={0.8} mouseInteraction={false} clickBurst intro lightMode={light} dpr={1} />;
    case "faulty-terminal": return <FaultyTerminal tint="#26b910" glyphs="characters" scale={3.3} digitSize={1.25} timeScale={0.35} brightness={0.55} glow={0.6} persistence={0.5} mouseStrength={0.5} mouseGlow={0.6} curvature={0.15} vignette={0.25} clickEffect="glitch" scramble={0.6} scanlineIntensity={0.75} glitchAmount={3} flickerAmount={1.7} noiseAmp={1.3} chromaticAberration={3.1} mouseReact={false} lightMode={light} dpr={1} />;
    case "gradient-ascii": return (
      <>
        <div className="cm-background-half cm-background-half--top"><GradientASCII colors={["#1e3fd8", "#f6f8ff", "#a5d8ff", "#38bdf8"]} shape="horizon" characters=" =+xX0S8#@" cellSize={18} density={0.8} mouseInteraction={false} clickEffect="none" lightMode={light} dpr={1} /></div>
        <div className="cm-background-half cm-background-half--bottom"><GradientASCII colors={["#a855f7", "#6366f1", "#3b82f6", "#7c3aed"]} shape="rise" characters=" =+xX0S8#@" cellSize={22} density={0.8} variation={10} scrambleRadius={0.25} mouseInteraction={false} clickEffect="none" lightMode={light} dpr={1} /></div>
      </>
    );
    case "prism": return <Prism glow={1.5} colorFrequency={1.8} scale={3.2} height={6} baseWidth={3.4} animationType="3drotate" interactive={false} lightMode={light} dpr={1} />;
    case "particles-warp": return <Particles particleColors={["#6366f1", "#a855f7", "#ffffff"]} particleCount={3620} particleSpread={12.5} speed={0.6} particleBaseSize={230} glow={1.75} twinkle={0.5} moveParticlesOnHover={false} hoverEffect="attract" sizeRandomness={2} shape="sparkle" depthOfField={1.05} connections connectionDistance={160} drift="forward" driftSpeed={2.4} alphaParticles variation={8} clickBurst={false} pixelRatio={1} lightMode={light} />;
    case "waves": return <Waves lineColor="#1610b9" accentColor={light ? "#65a30d" : "#84cc16"} spacing={6} amplitude={40} twist={0.65} speed={1.6} mouseRadius={175} mouseStrength={1} lineWidth={2.75} rotation={61} scale={0.45} variation={8} bounce={0.65} fade={0.1} lightMode={light} dpr={1} />;
    // Heatwave: the «mirage» preset in the app's colours, as supplied; pointer and click waves on (window listeners, so controls still get every click).
    case "heatwave": return <Heatwave colors={["#7b15d4", "#b37bff", "#00e0f5", "#0057dc"]} source="bottom" spacing={0.6} spread={1} heat={1} speed={0.5} mouseInteraction clickWave stretch={1.4} sharpness={1.6} shimmer={1} dpr={1} />;
    // Line Spiral: the upstream «aurora» preset.
    case "line-spiral": return <LineSpiral colors={["#eafff7", "#4ff0c0", "#2f7bff"]} colorSpread={1.6} lines={6} streaks={0.8} lightMode={light} dpr={1} />;
    case "soft-aurora": return <SoftAurora color1="#06b6d4" color2="#b9e54c" speed={0.35} scale={1.5} brightness={0.8} noiseFrequency={4.5} noiseAmplitude={3.5} bandHeight={0.45} bandSpread={0.6} octaveDecay={0.36} layerOffset={0.75} colorSpeed={1} enableMouseInteraction={false} mouseInfluence={0.1} lightMode={light} />;
    case "balatro": return <Balatro pixelSize={0} crt={1} color1="#6366f1" color2="#0098ff" clickSwirl={false} mouseInteraction={false} contrast={5} speed={1.2} swirl={0.19} scale={0.95} lighting={0.6} rotationSpeed={-0.3} lightMode={light} maxDevicePixelRatio={1} />;
    // Neon Aurora: the Aurora profile in the app's own colours (night, violet, cyan, pale chartreuse), shown fuller than
    // the other Grainients (Backgrounds.css). Quiet Void's washes take their hues from it.
    default: return <Grainient colors={["#090a20", "#4a1fb5", "#00d8f0", "#e6fcb8"]} angle={100} flow={1.1} bands={3} softness={1} silk={0.6} grainAmount={0.08} grainSize={1.2} grainAnimated speed={1} interactive={false} clickSwirl={false} intro={false} lightMode={light} dpr={1} />;
  }
}

function GuardedRenderer({ background, light }: { background: BackgroundId; light: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const [lost, setLost] = useState(false);
  useEffect(() => {
    const container = ref.current;
    const onLost = (event: Event) => { event.preventDefault(); setLost(true); };
    // Context loss does not bubble; capture observes every selected canvas.
    container?.addEventListener("webglcontextlost", onLost, true);
    return () => container?.removeEventListener("webglcontextlost", onLost, true);
  }, []);
  return (
    <div ref={ref} className="cm-background-renderer">
      {lost ? <StaticBackground reason="context-lost" /> : (
        <RendererBoundary>
          <Suspense fallback={<StaticBackground reason="loading" />}>
            <SelectedRenderer background={background} light={light} />
          </Suspense>
        </RendererBoundary>
      )}
    </div>
  );
}

/** Global decorative background, shared by web and desktop. */
export default function SoftAuroraBackground() {
  const [osReduce, setOsReduce] = useState(() => window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  const [prefReduce] = usePref("reduceMotion");
  const [selected] = usePref("background");
  const [theme] = useTheme();
  const [visible, setVisible] = useState(() => !document.hidden);
  useEffect(() => {
    const media = window.matchMedia("(prefers-reduced-motion: reduce)");
    const update = () => setOsReduce(media.matches);
    media.addEventListener("change", update);
    update();
    return () => media.removeEventListener("change", update);
  }, []);
  useEffect(() => {
    const update = () => setVisible(!document.hidden);
    document.addEventListener("visibilitychange", update);
    return () => document.removeEventListener("visibilitychange", update);
  }, []);
  const background = isBackgroundId(selected) ? selected : DEFAULT_PREFS.background;
  const reduce = Boolean(osReduce || prefReduce);
  return (
    <div aria-hidden className="cm-background" data-background={background}
      data-vivid={(VIVID_BACKGROUNDS as readonly string[]).includes(background) ? "" : undefined}
      data-airy={(AIRY_BACKGROUNDS as readonly string[]).includes(background) ? "" : undefined}>
      {isQuiet(background) ? <QuietBackground drift={background === "quiet-drift" && !reduce} paused={!visible} />
        : reduce || !visible ? <StaticBackground reason={reduce ? "reduced-motion" : "page-hidden"} /> : <GuardedRenderer key={background} background={background} light={theme === "light"} />}
    </div>
  );
}
