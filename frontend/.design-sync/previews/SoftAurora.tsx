import { SoftAurora } from 'cratemind-frontend'

/**
 * «Soft Aurora», one of the backgrounds in the top bar's «Επιλογή φόντου» (not the default, which is a still
 * background in Quiet Void), with the app's own props: a WebGL aurora in cyan and chartreuse at 30 fps behind every
 * page. The shader takes hex colours, so the app passes literals here.
 */
export const AppBackground = () => {
  return (
    <div data-theme="dark" className="relative overflow-hidden rounded-lg bg-cm-bg font-sans text-cm-text" style={{ height: 320 }}>
      <div className="absolute inset-0">
        <SoftAurora color1="#06b6d4" color2="#b9e54c" speed={0.35} scale={1.5} brightness={0.8} noiseFrequency={4.5}
          noiseAmplitude={3.5} bandHeight={0.45} bandSpread={0.6} octaveDecay={0.36} layerOffset={0.75} colorSpeed={1}
          enableMouseInteraction={false} mouseInfluence={0.1} />
      </div>
      <div className="relative p-6">
        <h1 className="title-display text-2xl">Βιβλιοθήκη</h1>
        <p className="mt-1 text-sm text-cm-muted">4.526 κομμάτια</p>
      </div>
    </div>
  )
}

/** The same background on the light theme (`lightMode`). */
export const LightTheme = () => {
  return (
    <div data-theme="light" className="relative overflow-hidden rounded-lg bg-cm-bg font-sans text-cm-text" style={{ height: 240 }}>
      <div className="absolute inset-0">
        <SoftAurora color1="#06b6d4" color2="#b9e54c" speed={0.35} scale={1.5} brightness={0.8} noiseFrequency={4.5}
          noiseAmplitude={3.5} bandHeight={0.45} bandSpread={0.6} octaveDecay={0.36} layerOffset={0.75} colorSpeed={1}
          enableMouseInteraction={false} mouseInfluence={0.1} lightMode />
      </div>
      <div className="relative p-6">
        <h1 className="title-display text-2xl">Set Builder</h1>
      </div>
    </div>
  )
}
